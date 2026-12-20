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
import { getStylePreset } from '../lib/styles';
import {
  getPinVisualStyle,
  InjuryRecord,
  PendingPinPlacement,
} from '../types/injury';

export type CameraPreset = 'front' | 'back' | 'left' | 'right' | 'upper' | 'reset';

interface Viewport3DProps {
  injuries: InjuryRecord[];
  selectedInjuryId: string | null;
  pinMode: boolean;
  pendingPin: PendingPinPlacement | null;
  muscleOpacity: number;
  showBones: boolean;
  showJoints: boolean;
  cameraPreset: { preset: CameraPreset; seq: number };
  focusPoint: { x: number; y: number; z: number; seq: number } | null;
  onPlacePin: (placement: PendingPinPlacement) => void;
  onSelectInjury: (id: string) => void;
  onHoverStructure?: (hit: AnatomyHitInfo | null) => void;
}

const DRAG_THRESHOLD_PX = 30;
const WARM_CLAY = getStylePreset('clay');

/**
 * Climbs the full 3D object parent hierarchy to resolve the authoritative Z-Anatomy
 * structure name (`userData.za_name`, which includes `.l` / `.r` side markers) and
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
      !/^(scene|root|mesh|node|primitive|group|modelgroup|rawanatomy)/i.test(curr.name)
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

export function Viewport3D({
  injuries,
  selectedInjuryId,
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
}: Viewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadingText, setLoadingText] = useState<string>('Loading Warm Studio Clay anatomy...');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hoveredPinTooltip, setHoveredPinTooltip] = useState<{
    injury: InjuryRecord;
    x: number;
    y: number;
  } | null>(null);

  const stateRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    renderer: THREE.WebGLRenderer;
    modelGroup: THREE.Group;
    muscleGroup: THREE.Group;
    boneGroup: THREE.Group;
    jointGroup: THREE.Group;
    pinsGroup: THREE.Group;
    muscleMaterial: THREE.MeshPhysicalMaterial;
    hoverDot: THREE.Mesh;
    pendingDot: THREE.Mesh;
    muscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }>;
    boneMeshes: THREE.Mesh[];
    jointMeshes: THREE.Mesh[];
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
    injuries,
    pinMode,
    muscleOpacity,
    showBones,
    showJoints,
    onPlacePin,
    onSelectInjury,
    onHoverStructure,
  });
  propsRef.current = {
    injuries,
    pinMode,
    muscleOpacity,
    showBones,
    showJoints,
    onPlacePin,
    onSelectInjury,
    onHoverStructure,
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

    const rawAnatomy = new THREE.Group();
    rawAnatomy.name = 'rawAnatomy';
    modelGroup.add(rawAnatomy);

    const muscleGroup = new THREE.Group();
    muscleGroup.userData.anatomyLayer = 'Muscle';
    rawAnatomy.add(muscleGroup);

    const boneGroup = new THREE.Group();
    boneGroup.userData.anatomyLayer = 'Bone';
    rawAnatomy.add(boneGroup);

    const jointGroup = new THREE.Group();
    jointGroup.userData.anatomyLayer = 'Joint';
    rawAnatomy.add(jointGroup);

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

    // Blue translucent preview dot for Pin Placement Mode hover
    const hoverDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 20, 20),
      new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.72,
        roughness: 0.3,
      })
    );
    hoverDot.visible = false;
    modelGroup.add(hoverDot);

    // Pending (unsaved) blue pin marker
    const pendingDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.019, 24, 24),
      new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x1e40af,
        emissiveIntensity: 0.4,
        roughness: 0.25,
      })
    );
    const pendingHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.023, 0.03, 28),
      new THREE.MeshBasicMaterial({
        color: 0x2563eb,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    pendingDot.add(pendingHalo);
    pendingDot.visible = false;
    modelGroup.add(pendingDot);

    const muscleMeshes: Array<{ mesh: THREE.Mesh; isEnvelope: boolean }> = [];
    const boneMeshes: THREE.Mesh[] = [];
    const jointMeshes: THREE.Mesh[] = [];

    const cameraAnim = {
      active: false,
      startPos: new THREE.Vector3(),
      endPos: new THREE.Vector3(),
      startTarget: new THREE.Vector3(),
      endTarget: new THREE.Vector3(),
      progress: 1,
    };

    stateRef.current = {
      scene,
      camera,
      controls,
      renderer,
      modelGroup,
      muscleGroup,
      boneGroup,
      jointGroup,
      pinsGroup,
      muscleMaterial,
      hoverDot,
      pendingDot,
      muscleMeshes,
      boneMeshes,
      jointMeshes,
      cameraAnim,
    };

    // Load bundled Z-Anatomy Draco GLBs using BASE_URL-safe paths
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    const modelBase = `${import.meta.env.BASE_URL}models/z-anatomy/`;
    let cancelled = false;

    const loadModels = async () => {
      try {
        setLoadingText('Loading 3D Anatomy (6.1 MB Draco)...');
        const [skelGltf, muscGltf, jointGltf] = await Promise.all([
          gltfLoader.loadAsync(`${modelBase}skeletal.glb`),
          gltfLoader.loadAsync(`${modelBase}muscular.glb`),
          gltfLoader.loadAsync(`${modelBase}joints.glb`),
        ]);
        if (cancelled) return;

        boneGroup.add(skelGltf.scene);
        skelGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.material = boneMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            boneMeshes.push(mesh);
          }
        });

        muscleGroup.add(muscGltf.scene);
        muscGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            const meta = resolveMeshMetadata(mesh);
            const env = meta ? isEnvelopeTissue(meta.rawName) : false;
            mesh.material = muscleMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.visible = !env;
            muscleMeshes.push({ mesh, isEnvelope: env });
          }
        });

        jointGroup.add(jointGltf.scene);
        jointGltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.material = jointMaterial;
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            jointMeshes.push(mesh);
          }
        });

        // Normalize combined body upright so feet sit at y = 0, height = 1.82
        rawAnatomy.updateMatrixWorld(true);
        const box = new THREE.Box3();
        box.expandByObject(boneGroup);
        box.expandByObject(muscleGroup);

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const scale = size.y > 0 ? 1.82 / size.y : 1;
        rawAnatomy.scale.setScalar(scale);
        rawAnatomy.position.set(
          -center.x * scale,
          -box.min.y * scale,
          -center.z * scale
        );
        modelGroup.updateMatrixWorld(true);

        boneGroup.visible = propsRef.current.showBones;
        jointGroup.visible = propsRef.current.showJoints;
        setLoadingText('');
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load Z-Anatomy models:', err);
          setLoadError(err instanceof Error ? err.message : 'Failed to load 3D anatomy');
        }
      }
    };

    loadModels();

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
      // Ignore hidden or fully transparent muscle meshes so users pin directly onto bones/joints
      if (propsRef.current.muscleOpacity > 0.05 && muscleGroup.visible) {
        for (const entry of muscleMeshes) {
          if (entry.mesh.visible) targets.push(entry.mesh);
        }
      }
      if (propsRef.current.showBones && boneGroup.visible) {
        for (const m of boneMeshes) {
          if (m.visible) targets.push(m);
        }
      }
      if (propsRef.current.showJoints && jointGroup.visible) {
        for (const m of jointMeshes) {
          if (m.visible) targets.push(m);
        }
      }
      return targets;
    };

    const raycastAnatomy = (e: PointerEvent): AnatomyHitInfo | null => {
      if (!setRaycasterFromEvent(e)) return null;
      const targets = getPickableAnatomyMeshes();
      if (targets.length === 0) return null;

      const hits = raycaster.intersectObjects(targets, false);
      for (const hit of hits) {
        const meta = resolveMeshMetadata(hit.object);
        if (!meta) continue;
        const local = modelGroup.worldToLocal(hit.point.clone());
        const formatted = formatAnatomyName(meta.rawName);
        return {
          rawName: meta.rawName,
          displayName: formatted.displayName,
          side: formatted.side,
          layer: meta.layer,
          localPoint: {
            x: Number(local.x.toFixed(4)),
            y: Number(local.y.toFixed(4)),
            z: Number(local.z.toFixed(4)),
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

      if (propsRef.current.pinMode) {
        // In Pin Placement Mode, strictly ignore existing injury pins and show translucent blue dot
        setHoveredPinTooltip(null);
        const hit = raycastAnatomy(e);
        if (hit) {
          hoverDot.position.set(hit.localPoint.x, hit.localPoint.y, hit.localPoint.z);
          hoverDot.visible = true;
          renderer.domElement.style.cursor = 'crosshair';
        } else {
          hoverDot.visible = false;
          renderer.domElement.style.cursor = 'grab';
        }
        propsRef.current.onHoverStructure?.(hit);
      } else {
        // In Browse Mode, allow hovering/selecting existing injury pins
        hoverDot.visible = false;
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

      if (propsRef.current.pinMode) {
        const hit = raycastAnatomy(e);
        if (hit) {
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
      hoverDot.visible = false;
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
      // Keep pin halo rings facing the camera
      for (const child of pinsGroup.children) {
        const ring = child.getObjectByName('pinHalo');
        if (ring) ring.lookAt(camera.position);
      }
      if (pendingDot.visible) {
        pendingHalo.lookAt(camera.position);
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

  // Sync Anatomy Layers
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    s.muscleGroup.visible = muscleOpacity > 0.02;
    s.muscleMaterial.opacity = muscleOpacity;
    s.muscleMaterial.transparent = muscleOpacity < 0.99;
    s.muscleMaterial.depthWrite = muscleOpacity > 0.85;
    s.muscleMaterial.needsUpdate = true;

    s.boneGroup.visible = showBones;
    s.jointGroup.visible = showJoints;
  }, [muscleOpacity, showBones, showJoints]);

  // Sync pending pin marker
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    if (pendingPin) {
      s.pendingDot.position.set(pendingPin.posX, pendingPin.posY, pendingPin.posZ);
      s.pendingDot.visible = true;
    } else {
      s.pendingDot.visible = false;
    }
    if (!pinMode) {
      s.hoverDot.visible = false;
    }
  }, [pendingPin, pinMode]);

  // Sync saved 3D injury pins in modelGroup local coordinates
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

    for (const injury of injuries) {
      const visual = getPinVisualStyle(injury.severity, injury.status);
      const isSelected = injury.id === selectedInjuryId;
      const radius = isSelected ? 0.024 : injury.status === 'Resolved' ? 0.017 : 0.02;

      const pinHolder = new THREE.Group();
      pinHolder.position.set(injury.posX, injury.posY, injury.posZ);
      pinHolder.userData.injuryId = injury.id;

      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 24, 24),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(visual.hex),
          roughness: 0.28,
          metalness: 0.05,
          transparent: visual.opacity < 1,
          opacity: visual.opacity,
        })
      );
      sphere.userData.injuryId = injury.id;
      pinHolder.add(sphere);

      // Crisp halo ring (stone-900 when selected, gallery-white otherwise)
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(radius * 1.2, radius * (isSelected ? 1.65 : 1.45), 28),
        new THREE.MeshBasicMaterial({
          color: isSelected ? 0x1c1917 : 0xffffff,
          transparent: true,
          opacity: isSelected ? 0.92 : visual.opacity * 0.88,
          side: THREE.DoubleSide,
        })
      );
      halo.name = 'pinHalo';
      halo.userData.injuryId = injury.id;
      pinHolder.add(halo);

      s.pinsGroup.add(pinHolder);
    }
  }, [injuries, selectedInjuryId]);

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

  // Focus camera gently toward a selected injury pin
  useEffect(() => {
    const s = stateRef.current;
    if (!s || !focusPoint) return;

    const target = new THREE.Vector3(focusPoint.x, focusPoint.y, focusPoint.z);
    // Position camera slightly in front/side along the radial direction from spine
    const radial = new THREE.Vector3(focusPoint.x, 0, focusPoint.z);
    if (radial.lengthSq() < 0.002) {
      radial.set(0, 0, 1);
    } else {
      radial.normalize();
    }
    const camPos = target
      .clone()
      .addScaledVector(radial, 1.25)
      .add(new THREE.Vector3(0, 0.14, 0));

    s.cameraAnim.startPos.copy(s.camera.position);
    s.cameraAnim.endPos.copy(camPos);
    s.cameraAnim.startTarget.copy(s.controls.target);
    s.cameraAnim.endTarget.copy(target);
    s.cameraAnim.progress = 0;
    s.cameraAnim.active = true;
  }, [focusPoint]);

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
