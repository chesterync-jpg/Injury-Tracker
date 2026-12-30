import * as THREE from 'three';

export interface ComputePinDirectionOptions {
  /** Pin anchor point in `modelGroup` local coordinates. */
  localPoint: THREE.Vector3;
  /** Active anatomy meshes eligible for collision probing. */
  meshes: THREE.Mesh[];
  /** Root transform group that holds both anatomy meshes and pins. */
  modelGroup: THREE.Object3D;
  /** Optional local-space outward face normal from a live raycast hit. */
  surfaceNormalHint?: THREE.Vector3;
  /** When true (e.g. hover preview), accept a clear `surfaceNormalHint` immediately. */
  fast?: boolean;
}

const FIBONACCI_COUNT = 26;
const NEIGHBOR_COS_THRESHOLD = Math.cos((46 * Math.PI) / 180); // ~0.695
const PROBE_RADIUS = 0.065;
const ORIGIN_OFFSET = 0.0015;
const RAY_FAR = 0.6;
const MAX_CLEARANCE = 0.12;
const OPEN_MIN_DIST = 0.024;
const CLAMP_DIST = 0.055;
const BALL_CLEAR_DEFAULT = 0.04;
const BALL_CLEAR_SOLVED = 0.038;
const CORRIDOR_RING_COUNT = 6;
const CORRIDOR_COS_TILT = Math.cos((24 * Math.PI) / 180);
const CORRIDOR_SIN_TILT = Math.sin((24 * Math.PI) / 180);

// Precompute 26 evenly distributed Fibonacci-sphere unit directions once.
const FIBONACCI_DIRS: THREE.Vector3[] = (() => {
  const dirs: THREE.Vector3[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < FIBONACCI_COUNT; i++) {
    const y = 1 - (i / (FIBONACCI_COUNT - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    dirs.push(new THREE.Vector3(Math.cos(theta) * radiusAtY, y, Math.sin(theta) * radiusAtY).normalize());
  }
  return dirs;
})();

// Precompute neighbor indices within a 46° cone for each Fibonacci direction.
const FIBONACCI_NEIGHBORS: number[][] = FIBONACCI_DIRS.map((dir) => {
  const neighbors: number[] = [];
  for (let j = 0; j < FIBONACCI_COUNT; j++) {
    if (dir.dot(FIBONACCI_DIRS[j]) >= NEIGHBOR_COS_THRESHOLD) {
      neighbors.push(j);
    }
  }
  return neighbors;
});

// Precompute sin/cos offsets for the 6-ray pin-head corridor check.
const CORRIDOR_ANGLES: Array<{ cos: number; sin: number }> = Array.from(
  { length: CORRIDOR_RING_COUNT },
  (_, k) => {
    const angle = (k * Math.PI * 2) / CORRIDOR_RING_COUNT;
    return { cos: Math.cos(angle), sin: Math.sin(angle) };
  }
);

// Reusable scratch math objects to keep GC overhead low during hover/rebuild.
const _raycaster = new THREE.Raycaster();
const _worldPoint = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const _sampleDir = new THREE.Vector3();
const _bentNormal = new THREE.Vector3();
const _worldHint = new THREE.Vector3();
const _faceNormal = new THREE.Vector3();
const _tangentU = new THREE.Vector3();
const _tangentV = new THREE.Vector3();
const _tempSphere = new THREE.Sphere();
const _tempBox = new THREE.Box3();
const _normalMatrix = new THREE.Matrix3();
const _modelWorldQuat = new THREE.Quaternion();
const _invModelWorldQuat = new THREE.Quaternion();
const _refUp = new THREE.Vector3(0, 1, 0);
const _refX = new THREE.Vector3(1, 0, 0);

/**
 * Fallback centerline radial heuristic used only before 3D anatomy meshes load
 * or when a point is completely enclosed inside geometry.
 */
export function computeFallbackPushpinDirection(localPoint: THREE.Vector3): THREE.Vector3 {
  const horizLenSq = localPoint.x * localPoint.x + localPoint.z * localPoint.z;
  if (horizLenSq < 0.0004) {
    return new THREE.Vector3(0, 0.32, 1).normalize();
  }
  const dir = new THREE.Vector3(localPoint.x, 0, localPoint.z).normalize();
  dir.y = 0.32;
  return dir.normalize();
}

function buildTangentBasis(dir: THREE.Vector3, outU: THREE.Vector3, outV: THREE.Vector3): void {
  const ref = Math.abs(dir.y) > 0.9 ? _refX : _refUp;
  outU.crossVectors(ref, dir).normalize();
  outV.crossVectors(dir, outU).normalize();
}

/**
 * Computes a unit direction in `modelGroup` local space that points roughly
 * perpendicular away from the local tissue surface while keeping the entire
 * pushpin shaft and head clear of neighboring muscles, tendons, and bones.
 */
export function computePerpendicularPinDirection({
  localPoint,
  meshes,
  modelGroup,
  surfaceNormalHint,
  fast = false,
}: ComputePinDirectionOptions): THREE.Vector3 {
  if (meshes.length === 0) {
    return computeFallbackPushpinDirection(localPoint);
  }

  _worldPoint.copy(localPoint).applyMatrix4(modelGroup.matrixWorld);
  modelGroup.getWorldQuaternion(_modelWorldQuat);
  _invModelWorldQuat.copy(_modelWorldQuat).invert();

  const nearbyMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i];
    if (!mesh.visible) continue;
    const geom = mesh.geometry;
    if (!geom.boundingSphere) {
      geom.computeBoundingSphere();
    }
    const bs = geom.boundingSphere;
    if (!bs) continue;
    _tempSphere.copy(bs).applyMatrix4(mesh.matrixWorld);
    const maxDist = _tempSphere.radius + PROBE_RADIUS;
    if (_tempSphere.center.distanceToSquared(_worldPoint) > maxDist * maxDist) {
      continue;
    }
    if (!geom.boundingBox) {
      geom.computeBoundingBox();
    }
    if (geom.boundingBox) {
      _tempBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld).expandByScalar(PROBE_RADIUS);
      if (!_tempBox.containsPoint(_worldPoint)) {
        continue;
      }
    }
    nearbyMeshes.push(mesh);
  }

  if (nearbyMeshes.length === 0) {
    if (surfaceNormalHint && surfaceNormalHint.lengthSq() > 1e-6) {
      return surfaceNormalHint.clone().normalize();
    }
    return computeFallbackPushpinDirection(localPoint);
  }

  const savedSides = new Map<THREE.Material, THREE.Side>();
  const setDoubleSide = (mat: THREE.Material) => {
    if (!savedSides.has(mat)) {
      savedSides.set(mat, mat.side);
      mat.side = THREE.DoubleSide;
    }
  };

  for (let i = 0; i < nearbyMeshes.length; i++) {
    const mat = nearbyMeshes[i].material;
    if (Array.isArray(mat)) {
      for (let j = 0; j < mat.length; j++) {
        setDoubleSide(mat[j]);
      }
    } else if (mat) {
      setDoubleSide(mat);
    }
  }

  const probeDirectionClearance = (worldDir: THREE.Vector3): number => {
    _rayOrigin.copy(_worldPoint).addScaledVector(worldDir, ORIGIN_OFFSET);
    _raycaster.set(_rayOrigin, worldDir);
    _raycaster.near = 0.0001;
    _raycaster.far = RAY_FAR;

    const hits = _raycaster.intersectObjects(nearbyMeshes, false);
    if (hits.length === 0) return MAX_CLEARANCE;

    const hit = hits[0];
    if (hit.face) {
      _normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      _faceNormal.copy(hit.face.normal).applyMatrix3(_normalMatrix).normalize();
      if (_faceNormal.dot(worldDir) > 0.05) {
        return 0;
      }
    }
    return Math.min(hit.distance, MAX_CLEARANCE);
  };

  const isBallCorridorClear = (
    worldDir: THREE.Vector3,
    requiredClearance = BALL_CLEAR_DEFAULT
  ): boolean => {
    if (probeDirectionClearance(worldDir) < requiredClearance) {
      return false;
    }
    buildTangentBasis(worldDir, _tangentU, _tangentV);
    for (let k = 0; k < CORRIDOR_RING_COUNT; k++) {
      const { cos, sin } = CORRIDOR_ANGLES[k];
      _sampleDir
        .copy(worldDir)
        .multiplyScalar(CORRIDOR_COS_TILT)
        .addScaledVector(_tangentU, cos * CORRIDOR_SIN_TILT)
        .addScaledVector(_tangentV, sin * CORRIDOR_SIN_TILT)
        .normalize();
      if (probeDirectionClearance(_sampleDir) < requiredClearance) {
        return false;
      }
    }
    return true;
  };

  const hasHint = Boolean(surfaceNormalHint && surfaceNormalHint.lengthSq() > 1e-6);
  if (hasHint && surfaceNormalHint) {
    _worldHint.copy(surfaceNormalHint).normalize().applyQuaternion(_modelWorldQuat).normalize();
  }

  let chosenWorldDir: THREE.Vector3 | null = null;

  try {
    // Fast path for live hover preview when the hit normal is already unobstructed.
    if (fast && hasHint && isBallCorridorClear(_worldHint, BALL_CLEAR_DEFAULT)) {
      return surfaceNormalHint!.clone().normalize();
    }

    const clearances = new Float32Array(FIBONACCI_COUNT);
    let maxClearance = 0;
    _bentNormal.set(0, 0, 0);

    for (let i = 0; i < FIBONACCI_COUNT; i++) {
      const d = FIBONACCI_DIRS[i];
      const c = probeDirectionClearance(d);
      clearances[i] = c;
      if (c > maxClearance) maxClearance = c;
      if (c >= OPEN_MIN_DIST) {
        const weight = Math.min(c, CLAMP_DIST) / CLAMP_DIST;
        _bentNormal.addScaledVector(d, weight);
      }
    }

    if (maxClearance <= 0) {
      return computeFallbackPushpinDirection(localPoint);
    }

    const hasBent = _bentNormal.lengthSq() > 1e-6;
    if (hasBent) {
      _bentNormal.normalize();
      if (hasHint && probeDirectionClearance(_worldHint) >= BALL_CLEAR_SOLVED) {
        _bentNormal.addScaledVector(_worldHint, 0.4).normalize();
      }
      if (isBallCorridorClear(_bentNormal, BALL_CLEAR_SOLVED)) {
        chosenWorldDir = _bentNormal.clone();
      }
    }

    if (!chosenWorldDir) {
      const coneMin = new Float32Array(FIBONACCI_COUNT);
      const coneAvg = new Float32Array(FIBONACCI_COUNT);

      for (let i = 0; i < FIBONACCI_COUNT; i++) {
        const neighbors = FIBONACCI_NEIGHBORS[i];
        let minC = Infinity;
        let sumClamped = 0;
        for (let k = 0; k < neighbors.length; k++) {
          const nc = clearances[neighbors[k]];
          if (nc < minC) minC = nc;
          sumClamped += Math.min(nc, CLAMP_DIST);
        }
        coneMin[i] = minC;
        coneAvg[i] = sumClamped / Math.max(neighbors.length, 1);
      }

      const alignRef = hasBent ? _bentNormal : hasHint ? _worldHint : null;

      // First prefer candidates whose entire 46° cone is ball-clear.
      let bestClearIdx = -1;
      let bestClearScore = -Infinity;
      for (let i = 0; i < FIBONACCI_COUNT; i++) {
        if (coneMin[i] < BALL_CLEAR_SOLVED) continue;
        const score = alignRef ? FIBONACCI_DIRS[i].dot(alignRef) : coneAvg[i];
        if (score > bestClearScore) {
          bestClearScore = score;
          bestClearIdx = i;
        }
      }

      if (bestClearIdx >= 0) {
        chosenWorldDir = FIBONACCI_DIRS[bestClearIdx].clone();
      } else {
        // Tight crevice / inter-tendon groove fallback: maximize open cone + clearance.
        let bestIdx = 0;
        let bestScore = -Infinity;
        for (let i = 0; i < FIBONACCI_COUNT; i++) {
          const alignBonus = alignRef ? FIBONACCI_DIRS[i].dot(alignRef) : 0;
          const score =
            0.65 * (coneAvg[i] / CLAMP_DIST) +
            0.35 * (Math.min(clearances[i], CLAMP_DIST) / CLAMP_DIST) +
            0.12 * alignBonus;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        chosenWorldDir = FIBONACCI_DIRS[bestIdx].clone();
      }
    }
  } finally {
    savedSides.forEach((origSide, mat) => {
      mat.side = origSide;
    });
  }

  return chosenWorldDir.applyQuaternion(_invModelWorldQuat).normalize();
}
