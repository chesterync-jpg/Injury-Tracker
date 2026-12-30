import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  AnatomyHitInfo,
  AnatomyLayer,
  formatAnatomyName,
  isEnvelopeTissue,
} from '../lib/anatomyNaming';
import {
  AnatomyMeshCandidate,
  AnatomyPinResolver,
  findBestAnatomyCandidate,
  parseSubRegionHint,
  resolveMeshSurfacePoint,
} from '../lib/anatomySearch';
import { morphMaleToFemale, unmorphFemaleToMale } from '../lib/femaleMorph';
import {
  computeFallbackPushpinDirection,
  computePerpendicularPinDirection,
} from '../lib/pinOrientation';
import { getStylePreset } from '../lib/styles';
import {
  BodySex,
  getPinVisualStyle,
  InjuryRecord,
  PendingPinPlacement,
} from '../types/injury';

export type CameraPreset = 'front' | 'back' | 'left' | 'right' | 'upper' | 'reset';

interface Viewport3DProps {
  bodySex: BodySex;
  injuries: InjuryRecord[];
  selectedInjuryId: string | null;
  repositioningInjuryId?: string | null;
  pinMode: boolean;
  pendingPin: PendingPinPlacement | null;
  muscleOpacity: number;
  showBones: boolean;
  showJoints: boolean;
  cameraPreset: { preset: CameraPreset; seq: number };
  focusPoint: { x: number; y: number; z: number; layer?: AnatomyLayer; seq: number } | null;
  onPlacePin: (placement: PendingPinPlacement) => void;
  onSelectInjury: (id: string) => void;
  onHoverStructure?: (hit: AnatomyHitInfo | null) => void;
  onResolverReady?: (resolver: AnatomyPinResolver) => void;
}

const DRAG_THRESHOLD_PX = 30;
const WARM_CLAY = getStylePreset('clay');
const UP_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Builds a sleek miniature `📍` pushpin with its needle tip anchored at local (0, 0, 0).
 */
function createPushpinGroup(options: {
  color: string;
  opacity: number;
  headRadius: number;
  selected: boolean;
  injuryId?: string;
  emissive?: string;
  emissiveIntensity?: number;
}): THREE.Group {
  const { color, opacity, headRadius, selected, injuryId, emissive, emissiveIntensity } = options;
  const group = new THREE.Group();
  const isTransparent = opacity < 0.99;

  if (injuryId) {
    group.userData.injuryId = injuryId;
  }

  // Tiny entry dot right on the surface contact point
  const entryDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.002, 10, 10),
    new THREE.MeshBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: Math.max(0.15, 0.6 * opacity),
    })
  );
  entryDot.position.y = 0.0008;
  if (injuryId) entryDot.userData.injuryId = injuryId;
  group.add(entryDot);

  // Sleek metallic pin shaft
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.001, 0.00035, 0.021, 10),
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.78,
      roughness: 0.24,
      transparent: isTransparent,
      opacity,
    })
  );
  shaft.position.y = 0.0105;
  if (injuryId) shaft.userData.injuryId = injuryId;
  group.add(shaft);

  // Glossy round `📍` pushpin head
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(headRadius, 22, 22),
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color),
      emissive: emissive ? new THREE.Color(emissive) : new THREE.Color(0x000000),
      emissiveIntensity: emissive ? emissiveIntensity ?? 0.28 : 0,
      roughness: 0.18,
      metalness: 0.05,
      clearcoat: 0.75,
      clearcoatRoughness: 0.12,
      transparent: isTransparent,
      opacity,
    })
  );
  head.position.y = 0.023;
  if (injuryId) head.userData.injuryId = injuryId;
  group.add(head);

  // Crisp selection ring only when selected
  if (selected) {
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(headRadius * 1.28, headRadius * 1.62, 28),
      new THREE.MeshBasicMaterial({
        color: 0x1c1917,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      })
    );
    halo.name = 'pinHalo';
    halo.position.y = 0.023;
    if (injuryId) halo.userData.injuryId = injuryId;
    group.add(halo);
  }

  // Generous invisible touch hitbox so small `📍` pins stay effortless to tap on mobile
  if (injuryId) {
    const hitbox = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 10),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    hitbox.position.y = 0.016;
    hitbox.userData.injuryId = injuryId;
    group.add(hitbox);
  }

  return group;
}

/**
 * Climbs the full 3D object parent hierarchy to resolve the authoritative Z-Anatomy
 * structure name (`userData.za_name`, including `.l` / `.r` side markers) and
 * its anatomy layer (`Muscle`, `Bone`, or `Joint`).
 */
function resolveMeshMetadata(obj: THREE.Object3D): { rawName: string; layer: AnatomyLayer } | null {
  let curr: THREE.Object3D | null = obj;
  let zaNameFound = '';
  let fallbackName = '';
  let foundLayer: AnatomyLayer | null = null;

  while (curr) {
    if (!foundLayer && curr.userData?.anatomyLayer) {
      foundLayer = curr.userData.anatomyLayer as AnatomyLayer;
    }
    if (!zaNameFound && typeof curr.userData?.za_name === 'string' && curr.userData.za_name.trim()) {
      zaNameFound = curr.userData.za_name.trim();
    }
    if (
      !fallbackName &&
      curr.name &&
      !/^(scene|root|mesh|node|primitive|group|modelgroup|rawanatomy|maleroot|femaleroot)/i.test(
        curr.name
      )
    ) {
      fallbackName = curr.name.trim();
    }
    if (zaNameFound && foundLayer) break;
    curr = curr.parent;
  }

  const rawName = zaNameFound || fallbackName;
  if (!rawName || !foundLayer) return null;
  return { rawName, layer: foundLayer };
}

function resolvePinId(obj: THREE.Object3D): string | null {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (typeof curr.userData?.injuryId === 'string') {
      return curr.userData.injuryId;
    }
    curr = curr.parent;
  }
  return null;
}

function mapPinPositionForSex(
  x: number,
  y: number,
  z: number,
  layer: AnatomyLayer,
  bodySex: BodySex
): THREE.Vector3 {
  const vec = new THREE.Vector3(x, y, z);
  return bodySex === 'female' ? morphMaleToFemale(vec, layer === 'Muscle', vec) : vec;
}

export function Viewport3D({
  bodySex,
  injuries,
  selectedInjuryId,
  repositioningInjuryId,
  pinMode,
  pendingPin,
  muscleOpacity,
  showBones,
  showJoints,
  cameraPreset,
  focusPoint,
  onPlacePin,
  onSelectInjury,
  onHoverStructure,
  onResolverReady,
}: Viewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pinDirCacheRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const [anatomyVersion, setAnatomyVersion] = useState(0);
  const [loadingText, setLoadingText] = useState<string>('Loading Warm Studio Clay anatomy...');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hoveredPinTooltip, setHoveredPinTooltip] = useState<{
    injury: InjuryRecord;
    x: number;
    y: number;
  } | null>(null);

  const musclesVisible = muscleOpacity > 0.05;
  const musclesOpaque = muscleOpacity > 0.85;

  const stateRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    renderer: THREE.WebGLRenderer;
    modelGroup: THREE.Group;
    maleRoot: THREE.Group;
    femaleRoot: THREE.Group;
    maleMuscleGroup: THREE.Group;
    maleBoneGroup: THREE.Group;
    maleJointGroup: THREE.Group;
    femaleMuscleGroup: THREE.Group;
    femaleBoneGroup: THREE.Group;
    femaleJointGroup: THREE.Group;
    pinsGroup: THREE.Group;
    muscleMaterial: THREE.MeshPhysicalMaterial;
    boneMaterial: THREE.MeshStandardMaterial;
    jointMaterial: THREE.MeshStandardMaterial;
    hoverPin: THREE.Group;
    pendingPinGroup: THREE.Group;
    maleMuscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }>;
    maleBoneMeshes: THREE.Mesh[];
    maleJointMeshes: THREE.Mesh[];
    femaleMuscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }>;
    femaleBoneMeshes: THREE.Mesh[];
    femaleJointMeshes: THREE.Mesh[];
    femaleGeometries: THREE.BufferGeometry[];
    maleLoaded: boolean;
    femaleBuilt: boolean;
    cameraAnim: {
      active: boolean;
      startPos: THREE.Vector3;
      endPos: THREE.Vector3;
      startTarget: THREE.Vector3;
      endTarget: THREE.Vector3;
      progress: number;
    };
  } | null>(null);

  const propsRef = useRef({
    bodySex,
    injuries,
    pinMode,
    repositioningInjuryId,
    muscleOpacity,
    showBones,
    showJoints,
    onPlacePin,
    onSelectInjury,
    onHoverStructure,
    onResolverReady,
  });
  propsRef.current = {
    bodySex,
    injuries,
    pinMode,
    repositioningInjuryId,
    muscleOpacity,
    showBones,
    showJoints,
    onPlacePin,
    onSelectInjury,
    onHoverStructure,
    onResolverReady,
  };

  const getCollisionMeshesForLayer = (
    s: NonNullable<typeof stateRef.current>,
    sex: BodySex,
    layer: AnatomyLayer,
    isMusclesVisible: boolean,
    isMusclesOpaque: boolean,
    isBonesVisible: boolean,
    isJointsVisible: boolean
  ): THREE.Mesh[] => {
    if (sex === 'female' ? !s.femaleBuilt : !s.maleLoaded) return [];

    const targets: THREE.Mesh[] = [];
    const muscleList = sex === 'female' ? s.femaleMuscleMeshes : s.maleMuscleMeshes;
    const boneList = sex === 'female' ? s.femaleBoneMeshes : s.maleBoneMeshes;
    const jointList = sex === 'female' ? s.femaleJointMeshes : s.maleJointMeshes;

    if (isMusclesVisible && (layer === 'Muscle' || isMusclesOpaque)) {
      for (const entry of muscleList) {
        if (!entry.isEnvelope && entry.mesh.visible) {
          targets.push(entry.mesh);
        }
      }
    }
    if (isBonesVisible) {
      for (const mesh of boneList) {
        if (mesh.visible) targets.push(mesh);
      }
    }
    if (isJointsVisible) {
      for (const mesh of jointList) {
        if (mesh.visible) targets.push(mesh);
      }
    }
    return targets;
  };

  /**
   * Builds the complete, anatomically accurate Female body by cloning our loaded
   * Z-Anatomy male muscle/bone/joint hierarchy (preserving all 714 muscles, 575 bones,
   * and 349 ligaments — including every head, face, neck, and shoulder muscle) and
   * sculpting vertices through `morphMaleToFemale`.
   */
  const buildMorphedFemaleFromMale = (s: NonNullable<typeof stateRef.current>) => {
    if (s.femaleBuilt || !s.maleLoaded) return;

    s.modelGroup.updateMatrixWorld(true);
    const invModelWorld = s.modelGroup.matrixWorld.clone().invert();

    s.femaleRoot.scale.copy(s.maleRoot.scale);
    s.femaleRoot.position.copy(s.maleRoot.position);
    s.femaleRoot.quaternion.copy(s.maleRoot.quaternion);

    const morphLayer = (
      sourceGroup: THREE.Group,
      targetGroup: THREE.Group,
      layer: AnatomyLayer,
      isMuscle: boolean,
      material: THREE.Material
    ) => {
      const cloned = sourceGroup.clone(true);
      cloned.userData.anatomyLayer = layer;
      targetGroup.add(cloned);
      s.femaleRoot.updateMatrixWorld(true);

      const toModel = new THREE.Matrix4();
      const fromModel = new THREE.Matrix4();
      const v = new THREE.Vector3();

      cloned.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        const geom = mesh.geometry.clone();
        s.femaleGeometries.push(geom);
        mesh.geometry = geom;
        mesh.material = material;
        mesh.castShadow = layer !== 'Joint';
        mesh.receiveShadow = true;

        toModel.multiplyMatrices(invModelWorld, mesh.matrixWorld);
        fromModel.copy(toModel).invert();

        const posAttr = geom.attributes.position as THREE.BufferAttribute | undefined;
        if (posAttr) {
          for (let i = 0; i < posAttr.count; i++) {
            v.fromBufferAttribute(posAttr, i).applyMatrix4(toModel);
            morphMaleToFemale(v, isMuscle, v);
            v.applyMatrix4(fromModel);
            posAttr.setXYZ(i, v.x, v.y, v.z);
          }
          posAttr.needsUpdate = true;
          geom.computeVertexNormals();
          geom.computeBoundingBox();
          geom.computeBoundingSphere();
        }

        if (isMuscle) {
          const meta = resolveMeshMetadata(mesh);
          const env = meta ? isEnvelopeTissue(meta.rawName) : false;
          mesh.visible = !env;
          s.femaleMuscleMeshes.push({ mesh, isEnvelope: env });
        } else if (layer === 'Bone') {
          s.femaleBoneMeshes.push(mesh);
        } else {
          s.femaleJointMeshes.push(mesh);
        }
      });
    };

    morphLayer(s.maleBoneGroup, s.femaleBoneGroup, 'Bone', false, s.boneMaterial);
    morphLayer(s.maleMuscleGroup, s.femaleMuscleGroup, 'Muscle', true, s.muscleMaterial);
    morphLayer(s.maleJointGroup, s.femaleJointGroup, 'Joint', false, s.jointMaterial);

    s.femaleMuscleGroup.visible = propsRef.current.muscleOpacity > 0.02;
    s.femaleBoneGroup.visible = propsRef.current.showBones;
    s.femaleJointGroup.visible = propsRef.current.showJoints;
    s.femaleBuilt = true;
  };

  // Mount Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
      36,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.05,
      50
    );
    camera.position.set(0, 1.05, 3.15);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = WARM_CLAY.lighting.envIntensity;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.target.set(0, 0.92, 0);
    controls.minDistance = 0.55;
    controls.maxDistance = 5.5;
    controls.maxPolarAngle = Math.PI * 0.88;
    controls.update();

    // Option A — Warm Studio Clay 3-point gallery lighting
    const hemiLight = new THREE.HemisphereLight(
      WARM_CLAY.lighting.hemiSky,
      WARM_CLAY.lighting.hemiGround,
      WARM_CLAY.lighting.hemiIntensity
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(
      WARM_CLAY.lighting.keyColor,
      WARM_CLAY.lighting.keyIntensity
    );
    keyLight.position.set(2.4, 3.6, 2.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.camera.left = -1.4;
    keyLight.shadow.camera.right = 1.4;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -0.4;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(
      WARM_CLAY.lighting.fillColor,
      WARM_CLAY.lighting.fillIntensity
    );
    fillLight.position.set(-2.6, 1.8, 1.6);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(
      WARM_CLAY.lighting.rimColor,
      WARM_CLAY.lighting.rimIntensity
    );
    rimLight.position.set(-0.6, 2.6, -2.8);
    scene.add(rimLight);

    // Gallery floor shadow catcher + subtle pedestal ring
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.6, 48),
      new THREE.ShadowMaterial({ opacity: WARM_CLAY.scene.floorShadowOpacity })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.56, 0.57, 64),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.06,
        side: THREE.DoubleSide,
      })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = 0.001;
    scene.add(floorRing);

    // Model group (pins live directly in modelGroup local space)
    const modelGroup = new THREE.Group();
    modelGroup.name = 'modelGroup';
    scene.add(modelGroup);

    // Male root (Z-Anatomy)
    const maleRoot = new THREE.Group();
    maleRoot.name = 'maleRoot';
    maleRoot.visible = propsRef.current.bodySex === 'male';
    modelGroup.add(maleRoot);

    const maleMuscleGroup = new THREE.Group();
    maleMuscleGroup.userData.anatomyLayer = 'Muscle';
    maleRoot.add(maleMuscleGroup);

    const maleBoneGroup = new THREE.Group();
    maleBoneGroup.userData.anatomyLayer = 'Bone';
    maleRoot.add(maleBoneGroup);

    const maleJointGroup = new THREE.Group();
    maleJointGroup.userData.anatomyLayer = 'Joint';
    maleRoot.add(maleJointGroup);

    // Female root (full Z-Anatomy sculpt, built lazily on first switch to Female)
    const femaleRoot = new THREE.Group();
    femaleRoot.name = 'femaleRoot';
    femaleRoot.visible = propsRef.current.bodySex === 'female';
    modelGroup.add(femaleRoot);

    const femaleMuscleGroup = new THREE.Group();
    femaleMuscleGroup.userData.anatomyLayer = 'Muscle';
    femaleRoot.add(femaleMuscleGroup);

    const femaleBoneGroup = new THREE.Group();
    femaleBoneGroup.userData.anatomyLayer = 'Bone';
    femaleRoot.add(femaleBoneGroup);

    const femaleJointGroup = new THREE.Group();
    femaleJointGroup.userData.anatomyLayer = 'Joint';
    femaleRoot.add(femaleJointGroup);

    const pinsGroup = new THREE.Group();
    pinsGroup.name = 'pinsGroup';
    modelGroup.add(pinsGroup);

    // Warm Studio Clay monocolor materials
    const muscleMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(WARM_CLAY.materials.muscle.color),
      roughness: WARM_CLAY.materials.muscle.roughness,
      metalness: WARM_CLAY.materials.muscle.metalness,
      sheen: WARM_CLAY.materials.muscle.sheen ?? 0.18,
      sheenColor: new THREE.Color(WARM_CLAY.materials.muscle.sheenColor ?? '#f5e8df'),
      transparent: false,
      opacity: 1,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    const boneMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(WARM_CLAY.materials.bone.color),
      roughness: WARM_CLAY.materials.bone.roughness,
      metalness: WARM_CLAY.materials.bone.metalness,
    });

    const jointMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(WARM_CLAY.materials.joint.color),
      roughness: WARM_CLAY.materials.joint.roughness,
      metalness: WARM_CLAY.materials.joint.metalness,
    });

    // Translucent miniature blue `📍` pushpin preview for hover in Pin Placement Mode
    const hoverPin = createPushpinGroup({
      color: '#2563eb',
      emissive: '#1d4ed8',
      emissiveIntensity: 0.3,
      opacity: 0.72,
      headRadius: 0.0085,
      selected: false,
    });
    hoverPin.visible = false;
    modelGroup.add(hoverPin);

    // Pending (unsaved) miniature blue `📍` pushpin
    const pendingPinGroup = createPushpinGroup({
      color: '#2563eb',
      emissive: '#1e40af',
      emissiveIntensity: 0.35,
      opacity: 0.96,
      headRadius: 0.0095,
      selected: true,
    });
    pendingPinGroup.visible = false;
    modelGroup.add(pendingPinGroup);

    const maleMuscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }> = [];
    const maleBoneMeshes: THREE.Mesh[] = [];
    const maleJointMeshes: THREE.Mesh[] = [];
    const femaleMuscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }> = [];
    const femaleBoneMeshes: THREE.Mesh[] = [];
    const femaleJointMeshes: THREE.Mesh[] = [];
    const femaleGeometries: THREE.BufferGeometry[] = [];

    const cameraAnim = {
      active: false,
      startPos: new THREE.Vector3(),
      endPos: new THREE.Vector3(),
      startTarget: new THREE.Vector3(),
      endTarget: new THREE.Vector3(),
      progress: 1,
    };

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    const currentState = {
      scene,
      camera,
      controls,
      renderer,
      modelGroup,
      maleRoot,
      femaleRoot,
      maleMuscleGroup,
      maleBoneGroup,
      maleJointGroup,
      femaleMuscleGroup,
      femaleBoneGroup,
      femaleJointGroup,
      pinsGroup,
      muscleMaterial,
      boneMaterial,
      jointMaterial,
      hoverPin,
      pendingPinGroup,
      maleMuscleMeshes,
      maleBoneMeshes,
      maleJointMeshes,
      femaleMuscleMeshes,
      femaleBoneMeshes,
      femaleJointMeshes,
      femaleGeometries,
      maleLoaded: false,
      femaleBuilt: false,
      cameraAnim,
    };
    stateRef.current = currentState;

    const modelBase = `${import.meta.env.BASE_URL}models/z-anatomy/`;
    let cancelled = false;

    const loadMaleModels = async () => {
      try {
        setLoadingText('Loading 3D Anatomy (6.1 MB Draco)...');
        const [skelGltf, muscGltf, jointGltf] = await Promise.all([
          gltfLoader.loadAsync(`${modelBase}skeletal.glb`),
          gltfLoader.loadAsync(`${modelBase}muscular.glb`),
          gltfLoader.loadAsync(`${modelBase}joints.glb`),
        ]);
        if (cancelled) return;

        maleBoneGroup.add(skelGltf.scene);
        skelGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.material = boneMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            maleBoneMeshes.push(mesh);
          }
        });

        maleMuscleGroup.add(muscGltf.scene);
        muscGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            const meta = resolveMeshMetadata(mesh);
            const env = meta ? isEnvelopeTissue(meta.rawName) : false;
            mesh.material = muscleMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.visible = !env;
            maleMuscleMeshes.push({ mesh, isEnvelope: env });
          }
        });

        maleJointGroup.add(jointGltf.scene);
        jointGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.material = jointMaterial;
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            maleJointMeshes.push(mesh);
          }
        });

        // Normalize combined body upright so feet sit at y = 0, height = 1.82
        maleRoot.updateMatrixWorld(true);
        const box = new THREE.Box3();
        box.expandByObject(maleBoneGroup);
        box.expandByObject(maleMuscleGroup);

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const scale = size.y > 0 ? 1.82 / size.y : 1;
        maleRoot.scale.setScalar(scale);
        maleRoot.position.set(
          -center.x * scale,
          -box.min.y * scale,
          -center.z * scale
        );
        modelGroup.updateMatrixWorld(true);

        maleBoneGroup.visible = propsRef.current.showBones;
        maleJointGroup.visible = propsRef.current.showJoints;
        currentState.maleLoaded = true;

        // Build anatomical name -> 3D outer-surface resolver for Gemini deep links & Sheet auto-pinning
        const candidates: AnatomyMeshCandidate[] = [];
        for (const entry of maleMuscleMeshes) {
          if (entry.isEnvelope) continue;
          const meta = resolveMeshMetadata(entry.mesh);
          if (!meta) continue;
          const formatted = formatAnatomyName(meta.rawName);
          candidates.push({
            mesh: entry.mesh,
            rawName: meta.rawName,
            displayName: formatted.displayName,
            side: formatted.side,
            layer: 'Muscle',
          });
        }
        for (const mesh of maleBoneMeshes) {
          const meta = resolveMeshMetadata(mesh);
          if (!meta) continue;
          const formatted = formatAnatomyName(meta.rawName);
          candidates.push({
            mesh,
            rawName: meta.rawName,
            displayName: formatted.displayName,
            side: formatted.side,
            layer: 'Bone',
          });
        }
        for (const mesh of maleJointMeshes) {
          const meta = resolveMeshMetadata(mesh);
          if (!meta) continue;
          const formatted = formatAnatomyName(meta.rawName);
          candidates.push({
            mesh,
            rawName: meta.rawName,
            displayName: formatted.displayName,
            side: formatted.side,
            layer: 'Joint',
          });
        }

        const resolver: AnatomyPinResolver = (query, preferredLayer, contextText) => {
          const best = findBestAnatomyCandidate(query, candidates, preferredLayer);
          if (!best) return null;
          const hint = parseSubRegionHint(query, contextText);
          return resolveMeshSurfacePoint(best, modelGroup, hint);
        };
        propsRef.current.onResolverReady?.(resolver);

        // If the user persisted Female mode in localStorage, sculpt immediately after male loads
        if (propsRef.current.bodySex === 'female') {
          setLoadingText('Sculpting Female 3D Anatomy...');
          buildMorphedFemaleFromMale(currentState);
          femaleRoot.visible = true;
          maleRoot.visible = false;
        }

        setAnatomyVersion((v) => v + 1);
        setLoadingText('');
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load Z-Anatomy models:', err);
          setLoadError(err instanceof Error ? err.message : 'Failed to load 3D anatomy');
        }
      }
    };

    loadMaleModels();

    // Unified PointerEvents raycasting (30px drag-vs-click threshold)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownX = 0;
    let pointerDownY = 0;
    let isPointerDown = false;

    const setRaycasterFromEvent = (e: PointerEvent): DOMRect | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      return rect;
    };

    const getPickableAnatomyMeshes = (): THREE.Object3D[] => {
      const targets: THREE.Object3D[] = [];
      const isFemale = propsRef.current.bodySex === 'female';
      const activeMuscleGroup = isFemale ? femaleMuscleGroup : maleMuscleGroup;
      const activeBoneGroup = isFemale ? femaleBoneGroup : maleBoneGroup;
      const activeJointGroup = isFemale ? femaleJointGroup : maleJointGroup;

      if (propsRef.current.muscleOpacity > 0.05 && activeMuscleGroup.visible) {
        const list = isFemale ? femaleMuscleMeshes : maleMuscleMeshes;
        for (const entry of list) {
          if (entry.mesh.visible) targets.push(entry.mesh);
        }
      }
      if (propsRef.current.showBones && activeBoneGroup.visible) {
        const list = isFemale ? femaleBoneMeshes : maleBoneMeshes;
        for (const m of list) {
          if (m.visible) targets.push(m);
        }
      }
      if (propsRef.current.showJoints && activeJointGroup.visible) {
        const list = isFemale ? femaleJointMeshes : maleJointMeshes;
        for (const m of list) {
          if (m.visible) targets.push(m);
        }
      }
      return targets;
    };

    const normalMatrix = new THREE.Matrix3();
    const invModelWorldQuat = new THREE.Quaternion();

    const raycastAnatomy = (
      e: PointerEvent
    ): {
      hitInfo: AnatomyHitInfo;
      surfacePoint: THREE.Vector3;
      surfaceNormal?: THREE.Vector3;
    } | null => {
      if (!setRaycasterFromEvent(e)) return null;
      const targets = getPickableAnatomyMeshes();
      if (targets.length === 0) return null;

      const hits = raycaster.intersectObjects(targets, false);
      for (const hit of hits) {
        const meta = resolveMeshMetadata(hit.object);
        if (!meta) continue;
        const surfacePoint = modelGroup.worldToLocal(hit.point.clone());
        let surfaceNormal: THREE.Vector3 | undefined;
        if (hit.face) {
          normalMatrix.getNormalMatrix(hit.object.matrixWorld);
          const worldNormal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
          if (worldNormal.dot(raycaster.ray.direction) > 0) {
            worldNormal.negate();
          }
          modelGroup.getWorldQuaternion(invModelWorldQuat).invert();
          surfaceNormal = worldNormal.applyQuaternion(invModelWorldQuat).normalize();
        }
        // Store canonical male-space coordinates so pins stay glued across Male ↔ Female toggles
        const canonical =
          propsRef.current.bodySex === 'female'
            ? unmorphFemaleToMale(surfacePoint, meta.layer === 'Muscle')
            : surfacePoint;
        const formatted = formatAnatomyName(meta.rawName);
        return {
          surfacePoint,
          surfaceNormal,
          hitInfo: {
            rawName: meta.rawName,
            displayName: formatted.displayName,
            side: formatted.side,
            layer: meta.layer,
            localPoint: {
              x: Number(canonical.x.toFixed(4)),
              y: Number(canonical.y.toFixed(4)),
              z: Number(canonical.z.toFixed(4)),
            },
          },
        };
      }
      return null;
    };

    const raycastPins = (e: PointerEvent): { injuryId: string; rect: DOMRect } | null => {
      const rect = setRaycasterFromEvent(e);
      if (!rect || pinsGroup.children.length === 0) return null;
      const hits = raycaster.intersectObjects(pinsGroup.children, true);
      for (const hit of hits) {
        const id = resolvePinId(hit.object);
        if (id) return { injuryId: id, rect };
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      isPointerDown = true;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      cameraAnim.active = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isPointerDown) return;

      if (propsRef.current.pinMode || propsRef.current.repositioningInjuryId) {
        setHoveredPinTooltip(null);
        const result = raycastAnatomy(e);
        if (result) {
          const sp = result.surfacePoint;
          const hoverMeshes = getCollisionMeshesForLayer(
            currentState,
            propsRef.current.bodySex,
            result.hitInfo.layer,
            propsRef.current.muscleOpacity > 0.05,
            propsRef.current.muscleOpacity > 0.85,
            propsRef.current.showBones,
            propsRef.current.showJoints
          );
          const dir = computePerpendicularPinDirection({
            localPoint: sp,
            meshes: hoverMeshes,
            modelGroup,
            surfaceNormalHint: result.surfaceNormal,
            fast: true,
          });
          hoverPin.position.copy(sp);
          hoverPin.quaternion.setFromUnitVectors(UP_AXIS, dir);
          hoverPin.visible = true;
          renderer.domElement.style.cursor = 'crosshair';
          propsRef.current.onHoverStructure?.(result.hitInfo);
        } else {
          hoverPin.visible = false;
          renderer.domElement.style.cursor = 'grab';
          propsRef.current.onHoverStructure?.(null);
        }
      } else {
        hoverPin.visible = false;
        propsRef.current.onHoverStructure?.(null);
        const pinHit = raycastPins(e);
        if (pinHit) {
          const injury = propsRef.current.injuries.find((i) => i.id === pinHit.injuryId);
          if (injury) {
            setHoveredPinTooltip({
              injury,
              x: e.clientX - pinHit.rect.left,
              y: e.clientY - pinHit.rect.top,
            });
            renderer.domElement.style.cursor = 'pointer';
            return;
          }
        }
        setHoveredPinTooltip(null);
        renderer.domElement.style.cursor = 'grab';
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isPointerDown) return;
      isPointerDown = false;
      const dist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (dist > DRAG_THRESHOLD_PX) return;

      if (propsRef.current.pinMode || propsRef.current.repositioningInjuryId) {
        const result = raycastAnatomy(e);
        if (result) {
          const hit = result.hitInfo;
          propsRef.current.onPlacePin({
            bodyPart: hit.displayName,
            rawMeshName: hit.rawName,
            layer: hit.layer,
            posX: hit.localPoint.x,
            posY: hit.localPoint.y,
            posZ: hit.localPoint.z,
          });
        }
      } else {
        const pinHit = raycastPins(e);
        if (pinHit) {
          propsRef.current.onSelectInjury(pinHit.injuryId);
        }
      }
    };

    const onPointerLeave = () => {
      hoverPin.visible = false;
      setHoveredPinTooltip(null);
      propsRef.current.onHoverStructure?.(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (cameraAnim.active) {
        cameraAnim.progress = Math.min(1, cameraAnim.progress + 0.08);
        const t = 1 - Math.pow(1 - cameraAnim.progress, 3);
        camera.position.lerpVectors(cameraAnim.startPos, cameraAnim.endPos, t);
        controls.target.lerpVectors(cameraAnim.startTarget, cameraAnim.endTarget, t);
        if (cameraAnim.progress >= 1) {
          cameraAnim.active = false;
        }
      }
      for (const child of pinsGroup.children) {
        const ring = child.getObjectByName('pinHalo');
        if (ring) ring.lookAt(camera.position);
      }
      if (pendingPinGroup.visible) {
        const ring = pendingPinGroup.getObjectByName('pinHalo');
        if (ring) ring.lookAt(camera.position);
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      dracoLoader.dispose();
      pmrem.dispose();
      envTex.dispose();
      for (const g of femaleGeometries) {
        g.dispose();
      }
      muscleMaterial.dispose();
      boneMaterial.dispose();
      jointMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      stateRef.current = null;
    };
  }, []);

  // Toggle Male/Female visibility and lazily sculpt Female model from loaded Z-Anatomy
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;

    if (bodySex === 'female' && s.maleLoaded && !s.femaleBuilt) {
      setLoadingText('Sculpting Female 3D Anatomy...');
      // Yield one frame so the loading badge renders cleanly before vertex sculpting
      const timer = window.setTimeout(() => {
        if (stateRef.current !== s) return;
        buildMorphedFemaleFromMale(s);
        s.maleRoot.visible = false;
        s.femaleRoot.visible = true;
        setAnatomyVersion((v) => v + 1);
        setLoadingText('');
      }, 16);
      return () => window.clearTimeout(timer);
    }

    s.maleRoot.visible = bodySex === 'male';
    s.femaleRoot.visible = bodySex === 'female' && s.femaleBuilt;
    if (s.maleLoaded && (bodySex === 'male' || s.femaleBuilt)) {
      setLoadingText('');
    }
  }, [bodySex]);

  // Sync Anatomy Layers across both Male & Female roots
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const musclesVisible = muscleOpacity > 0.02;
    s.maleMuscleGroup.visible = musclesVisible;
    s.femaleMuscleGroup.visible = musclesVisible;
    s.muscleMaterial.opacity = muscleOpacity;
    s.muscleMaterial.transparent = muscleOpacity < 0.99;
    s.muscleMaterial.depthWrite = muscleOpacity > 0.85;
    s.muscleMaterial.needsUpdate = true;

    s.maleBoneGroup.visible = showBones;
    s.femaleBoneGroup.visible = showBones;
    s.maleJointGroup.visible = showJoints;
    s.femaleJointGroup.visible = showJoints;
  }, [muscleOpacity, showBones, showJoints]);

  // Sync pending pin marker (mapped smoothly across Male ↔ Female)
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    if (pendingPin) {
      s.modelGroup.updateMatrixWorld(true);
      const renderPos = mapPinPositionForSex(
        pendingPin.posX,
        pendingPin.posY,
        pendingPin.posZ,
        pendingPin.layer,
        bodySex
      );
      const meshes = getCollisionMeshesForLayer(
        s,
        bodySex,
        pendingPin.layer,
        musclesVisible,
        musclesOpaque,
        showBones,
        showJoints
      );
      const dir = computePerpendicularPinDirection({
        localPoint: renderPos,
        meshes,
        modelGroup: s.modelGroup,
      });
      s.pendingPinGroup.position.copy(renderPos);
      s.pendingPinGroup.quaternion.setFromUnitVectors(UP_AXIS, dir);
      s.pendingPinGroup.visible = true;
    } else {
      s.pendingPinGroup.visible = false;
    }
    if (!pinMode && !repositioningInjuryId) {
      s.hoverPin.visible = false;
    }
  }, [
    pendingPin,
    pinMode,
    repositioningInjuryId,
    bodySex,
    anatomyVersion,
    musclesVisible,
    musclesOpaque,
    showBones,
    showJoints,
  ]);

  // Sync saved 3D `📍` injury pushpins mapped accurately onto the active Male/Female surface
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;

    while (s.pinsGroup.children.length > 0) {
      const child = s.pinsGroup.children[0];
      s.pinsGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material.dispose();
          }
        }
      });
    }

    s.modelGroup.updateMatrixWorld(true);
    const meshCache = new Map<AnatomyLayer, THREE.Mesh[]>();
    const getMeshesCached = (layer: AnatomyLayer): THREE.Mesh[] => {
      let cached = meshCache.get(layer);
      if (!cached) {
        cached = getCollisionMeshesForLayer(
          s,
          bodySex,
          layer,
          musclesVisible,
          musclesOpaque,
          showBones,
          showJoints
        );
        meshCache.set(layer, cached);
      }
      return cached;
    };

    for (const injury of injuries) {
      const visual = getPinVisualStyle(injury.severity, injury.status);
      const isSelected = injury.id === selectedInjuryId;
      const isRepositioning = injury.id === repositioningInjuryId;
      const headRadius = isSelected
        ? 0.0108
        : injury.status === 'Resolved'
        ? 0.007
        : 0.0085;

      const renderPos = mapPinPositionForSex(
        injury.posX,
        injury.posY,
        injury.posZ,
        injury.layer,
        bodySex
      );
      const meshes = getMeshesCached(injury.layer);
      let dir: THREE.Vector3;
      if (meshes.length > 0) {
        const cache = pinDirCacheRef.current;
        if (cache.size > 400) cache.clear();
        const cacheKey = `${bodySex}|${anatomyVersion}|${musclesVisible ? 1 : 0}|${musclesOpaque ? 1 : 0}|${showBones ? 1 : 0}|${showJoints ? 1 : 0}|${injury.layer}|${injury.posX}|${injury.posY}|${injury.posZ}`;
        const cachedDir = cache.get(cacheKey);
        if (cachedDir) {
          dir = cachedDir;
        } else {
          dir = computePerpendicularPinDirection({
            localPoint: renderPos,
            meshes,
            modelGroup: s.modelGroup,
          });
          cache.set(cacheKey, dir.clone());
        }
      } else {
        dir = computeFallbackPushpinDirection(renderPos);
      }

      const pinHolder = createPushpinGroup({
        color: visual.hex,
        opacity: isRepositioning ? 0.32 : visual.opacity,
        headRadius,
        selected: isSelected && !isRepositioning,
        injuryId: injury.id,
      });
      pinHolder.position.copy(renderPos);
      pinHolder.quaternion.setFromUnitVectors(UP_AXIS, dir);

      s.pinsGroup.add(pinHolder);
    }
  }, [
    injuries,
    selectedInjuryId,
    repositioningInjuryId,
    bodySex,
    anatomyVersion,
    musclesVisible,
    musclesOpaque,
    showBones,
    showJoints,
  ]);

  // Smooth camera preset transitions
  useEffect(() => {
    const s = stateRef.current;
    if (!s || cameraPreset.seq === 0) return;

    const targetMap: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
      front: { pos: [0, 1.02, 3.1], target: [0, 0.92, 0] },
      back: { pos: [0, 1.02, -3.1], target: [0, 0.92, 0] },
      left: { pos: [3.1, 1.02, 0], target: [0, 0.92, 0] },
      right: { pos: [-3.1, 1.02, 0], target: [0, 0.92, 0] },
      upper: { pos: [0.3, 1.38, 1.42], target: [0, 1.28, 0] },
      reset: { pos: [0, 1.05, 3.15], target: [0, 0.92, 0] },
    };

    const dest = targetMap[cameraPreset.preset];
    s.cameraAnim.startPos.copy(s.camera.position);
    s.cameraAnim.endPos.set(...dest.pos);
    s.cameraAnim.startTarget.copy(s.controls.target);
    s.cameraAnim.endTarget.set(...dest.target);
    s.cameraAnim.progress = 0;
    s.cameraAnim.active = true;
  }, [cameraPreset]);

  // Focus camera gently toward a selected injury pin (mapped for active Male/Female body)
  useEffect(() => {
    const s = stateRef.current;
    if (!s || !focusPoint) return;

    const target = mapPinPositionForSex(
      focusPoint.x,
      focusPoint.y,
      focusPoint.z,
      focusPoint.layer ?? 'Muscle',
      bodySex
    );
    const hasLoadedMeshes = bodySex === 'female' ? s.femaleBuilt : s.maleLoaded;
    let camPos: THREE.Vector3;
    if (hasLoadedMeshes) {
      s.modelGroup.updateMatrixWorld(true);
      const meshes = getCollisionMeshesForLayer(
        s,
        bodySex,
        focusPoint.layer ?? 'Muscle',
        propsRef.current.muscleOpacity > 0.05,
        propsRef.current.muscleOpacity > 0.85,
        propsRef.current.showBones,
        propsRef.current.showJoints
      );
      const viewDir = computePerpendicularPinDirection({
        localPoint: target,
        meshes,
        modelGroup: s.modelGroup,
      });
      viewDir.y = THREE.MathUtils.clamp(viewDir.y, -0.25, 0.35);
      if (viewDir.lengthSq() < 1e-6) {
        viewDir.set(0, 0.14, 1).normalize();
      } else {
        viewDir.normalize();
      }
      camPos = target.clone().addScaledVector(viewDir, 1.25);
    } else {
      const radial = new THREE.Vector3(target.x, 0, target.z);
      if (radial.lengthSq() < 0.002) {
        radial.set(0, 0, 1);
      } else {
        radial.normalize();
      }
      camPos = target
        .clone()
        .addScaledVector(radial, 1.25)
        .add(new THREE.Vector3(0, 0.14, 0));
    }

    s.cameraAnim.startPos.copy(s.camera.position);
    s.cameraAnim.endPos.copy(camPos);
    s.cameraAnim.startTarget.copy(s.controls.target);
    s.cameraAnim.endTarget.copy(target);
    s.cameraAnim.progress = 0;
    s.cameraAnim.active = true;
  }, [focusPoint, bodySex]);

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: WARM_CLAY.scene.backdropCss }}
    >
      <div ref={containerRef} className="h-full w-full touch-none" />

      {/* Hover pin tooltip in Browse Mode */}
      {hoveredPinTooltip && !pinMode && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg border border-stone-200 bg-white/95 px-2.5 py-1.5 text-xs shadow-md backdrop-blur-sm"
          style={{
            left: hoveredPinTooltip.x,
            top: Math.max(48, hoveredPinTooltip.y - 12),
          }}
        >
          <p className="font-semibold text-stone-900">{hoveredPinTooltip.injury.bodyPart}</p>
          <p className="text-[11px] text-stone-500">
            {hoveredPinTooltip.injury.nature} · {hoveredPinTooltip.injury.status} ·{' '}
            {hoveredPinTooltip.injury.severity}/10
          </p>
        </div>
      )}

      {loadingText && !loadError && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#f5f1eb]/85 backdrop-blur-sm">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-stone-300 border-t-stone-900" />
          <p className="mt-3 text-sm font-medium text-stone-700">{loadingText}</p>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/90 p-6">
          <div className="max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <p className="font-semibold">3D Model Load Error</p>
            <p className="mt-1">{loadError}</p>
          </div>
        </div>
      )}
    </div>
  );
}
