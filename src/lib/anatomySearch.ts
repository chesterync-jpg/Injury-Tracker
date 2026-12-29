import * as THREE from 'three';
import { AnatomyLayer } from './anatomyNaming';

export interface AnatomyMeshCandidate {
  mesh: THREE.Mesh;
  rawName: string;
  displayName: string;
  side: 'Left' | 'Right' | 'Center';
  layer: AnatomyLayer;
}

export interface ResolvedAnatomyPin {
  rawName: string;
  displayName: string;
  side: 'Left' | 'Right' | 'Center';
  layer: AnatomyLayer;
  posX: number;
  posY: number;
  posZ: number;
}

export interface SubRegionHint {
  yFraction: number; // 0.0 = distal/bottom, 0.5 = mid-belly, 1.0 = proximal/top
  hasExplicitY: boolean;
  mlBias: 'medial' | 'lateral' | null;
  apBias: 'anterior' | 'posterior' | null;
}

export type AnatomyPinResolver = (
  bodyPartQuery: string,
  preferredLayer?: AnatomyLayer,
  contextText?: string
) => ResolvedAnatomyPin | null;

const SYNONYM_MAP: Array<{ match: RegExp; keywords: string[]; preferredLayer?: AnatomyLayer }> = [
  // Shoulders & Deltoids
  {
    match: /\b(front|anterior)\s+(delt|deltoid|shoulder)\b/i,
    keywords: ['clavicular part of deltoid', 'deltoid'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(rear|posterior)\s+(delt|deltoid|shoulder)\b/i,
    keywords: ['scapular spinal part of deltoid', 'deltoid'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(side|lateral|mid|middle)\s+(delt|deltoid|shoulder)\b/i,
    keywords: ['acromial part of deltoid', 'deltoid'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\brotator\s+cuff\b/i,
    keywords: ['supraspinatus', 'infraspinatus', 'teres minor', 'subscapularis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(shoulder\s+blade|scapula)\b/i,
    keywords: ['scapula'],
    preferredLayer: 'Bone',
  },
  {
    match: /\b(collar\s*bone|clavicle)\b/i,
    keywords: ['clavicle'],
    preferredLayer: 'Bone',
  },
  {
    match: /\b(shoulder|deltoid|delt|delts)\b/i,
    keywords: ['acromial part of deltoid', 'clavicular part of deltoid', 'deltoid', 'scapular spinal part of deltoid'],
  },

  // Chest
  {
    match: /\b(upper\s+chest|upper\s+pec)\b/i,
    keywords: ['clavicular head of pectoralis major', 'pectoralis major'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(chest|pec|pecs|pectoral|pectoralis)\b/i,
    keywords: ['sternocostal head of pectoralis major', 'pectoralis major', 'clavicular head of pectoralis major'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\bserratus\b/i,
    keywords: ['serratus anterior'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\bsternum\b/i,
    keywords: ['body of sternum', 'manubrium', 'sternum'],
    preferredLayer: 'Bone',
  },
  {
    match: /\b(rib|ribs|ribcage|rib\s+cage)\b/i,
    keywords: ['fifth rib', 'sixth rib', 'seventh rib', 'rib'],
    preferredLayer: 'Bone',
  },

  // Arms & Elbows
  {
    match: /\b(bicep|biceps)\b(?!\s+femoris)/i,
    keywords: ['long head of biceps brachii', 'short head of biceps brachii', 'biceps brachii', 'brachialis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(tricep|triceps)\b/i,
    keywords: ['lateral head of triceps brachii', 'long head of triceps brachii', 'medial head of triceps brachii', 'triceps brachii'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(pronator\s+teres|proximal\s+medial\s+forearm)\b/i,
    keywords: ['superficial head of pronator teres', 'pronator teres', 'flexor carpi radialis', 'humeral head of flexor carpi ulnaris'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(golfer'?s?\s+elbow|medial\s+elbow|inner\s+elbow|forearm\s+flexor|wrist\s+flexor|medial(?:\s+proximal)?\s+forearm)\b/i,
    keywords: ['flexor carpi radialis', 'flexor carpi ulnaris', 'pronator teres', 'flexor digitorum'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(tennis\s+elbow|lateral\s+elbow|outer\s+elbow|forearm\s+extensor|wrist\s+extensor|dorsal(?:\s+distal)?\s+forearm|back\s+of\s+(?:the\s+)?forearm)\b/i,
    keywords: ['extensor carpi radialis longus', 'extensor carpi radialis brevis', 'extensor carpi radialis', 'extensor digitorum', 'brachioradialis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\bforearm\b/i,
    keywords: ['brachioradialis', 'flexor carpi radialis', 'extensor carpi radialis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\belbow\b/i,
    keywords: ['anconeus', 'ulnar collateral ligament', 'radial collateral ligament', 'humerus', 'ulna'],
  },

  // Wrist & Hand
  {
    match: /\bwrist\b/i,
    keywords: ['scaphoid', 'lunate', 'radiocarpal', 'radius', 'flexor carpi radialis'],
  },
  {
    match: /\b(hand|finger|fingers|thumb|palm)\b/i,
    keywords: ['metacarpal', 'phalanx', 'pollicis', 'interossei'],
  },

  // Back & Spine
  {
    match: /\b(lat|lats|latissimus)\b/i,
    keywords: ['latissimus dorsi'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(trap|traps|trapezius|upper\s+back)\b/i,
    keywords: ['descending part of trapezius', 'trapezius', 'transverse part of trapezius', 'rhomboid'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\brhomboid\b/i,
    keywords: ['rhomboid major', 'rhomboid minor', 'rhomboid'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(lower\s+back|lumbar|low\s+back)\b/i,
    keywords: ['iliocostalis lumborum', 'longissimus thoracis', 'quadratus lumborum', 'erector spinae', 'lumbar vertebra'],
  },
  {
    match: /\bspine\b/i,
    keywords: ['thoracic vertebra', 'lumbar vertebra', 'cervical vertebra'],
    preferredLayer: 'Bone',
  },
  {
    match: /\bneck\b/i,
    keywords: ['sternocleidomastoid', 'splenius capitis', 'cervical vertebra'],
  },

  // Core / Abs
  {
    match: /\b(abs|abdominals|core|stomach|six\s*pack)\b/i,
    keywords: ['rectus abdominis', 'external oblique'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(oblique|obliques)\b/i,
    keywords: ['external oblique', 'internal oblique'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\bhip\s+flexor\b/i,
    keywords: ['iliopsoas', 'psoas major', 'iliacus'],
    preferredLayer: 'Muscle',
  },

  // Hips, Glutes & Legs
  {
    match: /\b(groin|adductor|adductors)\b/i,
    keywords: ['adductor longus', 'adductor magnus', 'gracilis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(glute|glutes|butt|gluteal)\b/i,
    keywords: ['gluteus maximus', 'gluteus medius'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(hip|hips|pelvis)\b/i,
    keywords: ['gluteus medius', 'hip bone', 'tensor fasciae latae'],
  },
  {
    match: /\b(quad|quads|quadriceps|front\s+thigh|thigh)\b/i,
    keywords: ['rectus femoris', 'vastus lateralis', 'vastus medialis'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(hamstring|hamstrings|back\s+thigh)\b/i,
    keywords: ['biceps femoris', 'semitendinosus', 'semimembranosus'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\b(knee|kneecap|patella)\b/i,
    keywords: ['patella', 'patellar ligament', 'femur'],
  },
  {
    match: /\bachilles\b/i,
    keywords: ['calcaneal tendon', 'gastrocnemius', 'soleus'],
  },
  {
    match: /\b(calf|calves)\b/i,
    keywords: ['gastrocnemius', 'soleus'],
    preferredLayer: 'Muscle',
  },
  {
    match: /\bshin\b/i,
    keywords: ['tibialis anterior', 'tibia'],
  },
  {
    match: /\bankle\b/i,
    keywords: ['tibiotalar', 'talus', 'calcaneus', 'tibiofibular'],
  },
  {
    match: /\b(foot|feet|arch|toe|toes)\b/i,
    keywords: ['metatarsal', 'calcaneus', 'plantar'],
  },
];

const BONE_TERM_RE = /\b(bone|clavicle|collarbone|scapula|rib|sternum|humerus|radius|ulna|carpal|scaphoid|lunate|metacarpal|phalanx|vertebra|spine|sacrum|coccyx|pelvis|femur|patella|kneecap|tibia|fibula|talus|calcaneus|metatarsal|skull|jaw|mandible)\b/i;

const ANTERIOR_RE = /\b(pectoralis|biceps brachii|brachialis|rectus abdominis|external oblique|rectus femoris|vastus|sternum|clavicle|patella|tibialis anterior|deltoid.*clavicular|iliacus|psoas|adductor)\b/i;
const POSTERIOR_RE = /\b(trapezius|latissimus|rhomboid|triceps|gluteus|hamstring|biceps femoris|semitendinosus|semimembranosus|gastrocnemius|soleus|scapula|erector|iliocostalis|longissimus|lumbar|thoracic|cervical|scapular spinal|infraspinatus|teres)\b/i;

const STOP_WORDS = new Set(['left', 'right', 'l', 'r', 'the', 'of', 'and', 'in', 'a', 'muscle', 'bone', 'joint', 'pain', 'injury', 'tweak', 'strain']);

function extractSide(query: string): 'Left' | 'Right' | null {
  const trimmed = query.trim();
  if (/\.l(?:\.\d+)?$/i.test(trimmed) || /\bleft\b/i.test(trimmed) || /\(l\)/i.test(trimmed)) {
    return 'Left';
  }
  if (/\.r(?:\.\d+)?$/i.test(trimmed) || /\bright\b/i.test(trimmed) || /\(r\)/i.test(trimmed)) {
    return 'Right';
  }
  return null;
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * Matches a human-friendly body part string (e.g. `"Right Bicep"`, `"Left Clavicle"`,
 * `"Lower Back"`) against loaded Z-Anatomy mesh candidates.
 */
export function findBestAnatomyCandidate(
  query: string,
  candidates: AnatomyMeshCandidate[],
  preferredLayer?: AnatomyLayer
): AnatomyMeshCandidate | null {
  const cleanQuery = query.trim();
  if (!cleanQuery || candidates.length === 0) return null;

  const lowerQuery = cleanQuery.toLowerCase();
  const desiredSide = extractSide(cleanQuery);
  const queryTokens = tokenize(cleanQuery);
  const queryHintsBone = BONE_TERM_RE.test(cleanQuery);

  // Collect ordered synonym keywords (earlier entries get slightly higher priority)
  const synonymKeywords: Array<{ kw: string; weight: number }> = [];
  let synonymLayer: AnatomyLayer | undefined;
  for (const entry of SYNONYM_MAP) {
    if (entry.match.test(cleanQuery)) {
      if (!synonymLayer && entry.preferredLayer) {
        synonymLayer = entry.preferredLayer;
      }
      entry.keywords.forEach((kw, idx) => {
        synonymKeywords.push({ kw: kw.toLowerCase(), weight: Math.max(24, 52 - idx * 6) });
      });
    }
  }

  const effectiveLayer = preferredLayer ?? synonymLayer ?? (queryHintsBone ? 'Bone' : undefined);

  let best: AnatomyMeshCandidate | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const rawLower = cand.rawName.toLowerCase();
    const dispLower = cand.displayName.toLowerCase();
    let score = 0;

    // Exact / strong substring matches on full display or raw name
    if (dispLower === lowerQuery || rawLower === lowerQuery) {
      score += 120;
    } else if (dispLower.includes(lowerQuery) && lowerQuery.length >= 4) {
      score += 65;
    } else if (rawLower.includes(lowerQuery.replace(/\b(left|right)\b/g, '').trim()) && lowerQuery.length >= 4) {
      score += 55;
    }

    // Synonym keyword matching (ordered priority)
    let matchedSynonym = false;
    for (const syn of synonymKeywords) {
      if (rawLower.includes(syn.kw) || dispLower.includes(syn.kw)) {
        score += syn.weight;
        matchedSynonym = true;
        break;
      }
    }

    // Token overlap
    let tokenHits = 0;
    for (const tok of queryTokens) {
      if (rawLower.includes(tok) || dispLower.includes(tok)) {
        score += 18;
        tokenHits += 1;
      }
    }

    // Skip completely unrelated candidates
    if (!matchedSynonym && tokenHits === 0 && score < 50) {
      continue;
    }

    // Avoid accidentally matching `biceps femoris` when user only says `bicep` / `biceps`
    if (/\bbiceps?\b/i.test(cleanQuery) && !/\b(femoris|hamstring|leg|thigh)\b/i.test(cleanQuery)) {
      if (rawLower.includes('femoris')) score -= 90;
    }
    // Avoid matching bursa/fascia even if present
    if (rawLower.includes('bursa') || rawLower.includes('fascia')) {
      score -= 80;
    }
    // Prefer major bellies over tiny foot/ear/hand slips unless specifically asked
    if (rawLower.includes('foot') && !/\b(foot|feet|toe|ankle|arch)\b/i.test(cleanQuery)) {
      score -= 40;
    }

    // Side preference
    if (desiredSide) {
      if (cand.side === desiredSide) {
        score += 45;
      } else if (cand.side !== 'Center') {
        score -= 90;
      }
    } else {
      // Deterministic symmetry when no side specified
      if (cand.side === 'Center' || cand.side === 'Right') score += 5;
    }

    // Layer preference
    if (effectiveLayer && cand.layer === effectiveLayer) {
      score += 25;
    } else if (queryHintsBone && cand.layer === 'Bone') {
      score += 20;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best && bestScore > 0 ? best : null;
}

/**
 * Parses pinpoint sub-region cues from `bodyPart` and optional `remarks`/`contextText`
 * (including structured Gemini photo-markup tags like `[pin: y=0.82, medial, anterior]`)
 * so pins land on the exact part of the muscle rather than its generic center.
 */
export function parseSubRegionHint(bodyPart: string, contextText?: string): SubRegionHint {
  const combined = `${bodyPart} ${contextText ?? ''}`;
  let yFraction = 0.5;
  let hasExplicitY = false;
  let mlBias: 'medial' | 'lateral' | null = null;
  let apBias: 'anterior' | 'posterior' | null = null;

  // 1. Highest priority: structured Gemini locator tag [pin: ...] or [loc: ...]
  const tagMatch = combined.match(/\[(?:pin|loc)\s*:\s*([^\]]+)\]/i);
  if (tagMatch) {
    const inside = tagMatch[1];
    const yMatch = inside.match(/y\s*=\s*(\d*\.?\d+)\s*(%?)/i);
    if (yMatch) {
      let val = Number(yMatch[1]);
      if (yMatch[2] === '%' || val > 1) val /= 100;
      if (Number.isFinite(val)) {
        yFraction = Math.max(0.08, Math.min(0.92, val));
        hasExplicitY = true;
      }
    } else if (/\b(very\s+proximal|topmost|origin)\b/i.test(inside)) {
      yFraction = 0.85;
      hasExplicitY = true;
    } else if (/\b(proximal|upper|top|high|superior)\b/i.test(inside)) {
      yFraction = 0.8;
      hasExplicitY = true;
    } else if (/\b(very\s+distal|insertion)\b/i.test(inside)) {
      yFraction = 0.15;
      hasExplicitY = true;
    } else if (/\b(distal|lower|bottom|inferior)\b/i.test(inside)) {
      yFraction = 0.2;
      hasExplicitY = true;
    }

    if (/\b(medial|inner|ulnar)\b/i.test(inside)) mlBias = 'medial';
    else if (/\b(lateral|outer|radial)\b/i.test(inside)) mlBias = 'lateral';

    if (/\b(anterior|front|volar|palmar|ventral)\b/i.test(inside)) apBias = 'anterior';
    else if (/\b(posterior|back|dorsal|rear)\b/i.test(inside)) apBias = 'posterior';
  }

  // 2. Fallback / supplement from natural language phrasing
  if (!hasExplicitY) {
    if (/\b(very\s+proximal|topmost|origin)\b/i.test(combined)) {
      yFraction = 0.85;
    } else if (/\b(proximal|upper|top|high|superior)\b/i.test(combined)) {
      yFraction = 0.8;
    } else if (/\b(very\s+distal|insertion)\b/i.test(combined)) {
      yFraction = 0.15;
    } else if (/\b(distal|lower|bottom|inferior)\b/i.test(combined)) {
      yFraction = 0.2;
    } else {
      const lower = combined.toLowerCase();
      if (/\b(forearm|pronator|flexor carpi|extensor carpi|brachioradialis)\b/.test(lower)) {
        if (/\bnear\s+(?:the\s+)?elbow\b/.test(lower)) yFraction = 0.82;
        else if (/\bnear\s+(?:the\s+)?wrist\b/.test(lower)) yFraction = 0.18;
      } else if (/\b(bicep|tricep|upper arm|brachialis|humerus)\b/.test(lower)) {
        if (/\bnear\s+(?:the\s+)?shoulder\b/.test(lower)) yFraction = 0.82;
        else if (/\bnear\s+(?:the\s+)?elbow\b/.test(lower)) yFraction = 0.18;
      } else if (/\b(thigh|quad|hamstring|femur|adductor)\b/.test(lower)) {
        if (/\bnear\s+(?:the\s+)?hip\b/.test(lower)) yFraction = 0.82;
        else if (/\bnear\s+(?:the\s+)?knee\b/.test(lower)) yFraction = 0.18;
      } else if (/\b(calf|shin|gastrocnemius|soleus|tibialis|tibia)\b/.test(lower)) {
        if (/\bnear\s+(?:the\s+)?knee\b/.test(lower)) yFraction = 0.82;
        else if (/\bnear\s+(?:the\s+)?ankle\b/.test(lower)) yFraction = 0.18;
      }
    }
  }

  if (!mlBias) {
    if (/\b(medial|inner|inside|ulnar)\b/i.test(combined)) mlBias = 'medial';
    else if (/\b(lateral|outer|outside|radial)\b/i.test(combined)) mlBias = 'lateral';
  }

  if (!apBias) {
    if (/\b(anterior|front|volar|palmar|ventral)\b/i.test(combined)) apBias = 'anterior';
    else if (/\b(posterior|back|dorsal|rear)\b/i.test(combined)) apBias = 'posterior';
  }

  return { yFraction, hasExplicitY, mlBias, apBias };
}

/**
 * Resolves a pinpoint outer-surface 3D coordinate on the chosen mesh using
 * vertex slicing along the vertical fraction (`yFraction`) plus medial/lateral
 * and anterior/posterior directional biasing.
 */
export function resolveMeshSurfacePoint(
  candidate: AnatomyMeshCandidate,
  modelGroup: THREE.Group,
  hint?: SubRegionHint
): ResolvedAnatomyPin {
  modelGroup.updateMatrixWorld(true);
  candidate.mesh.updateMatrixWorld(true);

  const invModelWorld = modelGroup.matrixWorld.clone().invert();
  const toModel = new THREE.Matrix4().multiplyMatrices(invModelWorld, candidate.mesh.matrixWorld);
  const posAttr = candidate.mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;

  const effHint: SubRegionHint = hint ?? {
    yFraction: 0.5,
    hasExplicitY: false,
    mlBias: null,
    apBias: null,
  };

  // Extract mesh vertices in modelGroup local space
  const modelVerts: THREE.Vector3[] = [];
  let minY = Infinity;
  let maxY = -Infinity;

  if (posAttr && posAttr.count > 0) {
    for (let i = 0; i < posAttr.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(posAttr, i).applyMatrix4(toModel);
      modelVerts.push(v);
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }

  const worldBox = new THREE.Box3().setFromObject(candidate.mesh);
  const worldCenter = new THREE.Vector3();
  worldBox.getCenter(worldCenter);
  const fallbackLocalCenter = modelGroup.worldToLocal(worldCenter.clone());

  let sliceCenter = fallbackLocalCenter.clone();
  let sliceVerts: THREE.Vector3[] = [];

  if (modelVerts.length > 0 && Number.isFinite(minY) && Number.isFinite(maxY)) {
    const height = Math.max(0.001, maxY - minY);
    const targetY = minY + height * effHint.yFraction;
    const bandHalf = Math.max(0.015, height * 0.14);

    sliceVerts = modelVerts.filter((v) => Math.abs(v.y - targetY) <= bandHalf);
    if (sliceVerts.length < 6) {
      sliceVerts = [...modelVerts]
        .sort((a, b) => Math.abs(a.y - targetY) - Math.abs(b.y - targetY))
        .slice(0, Math.min(12, modelVerts.length));
    }

    sliceCenter.set(0, 0, 0);
    for (const v of sliceVerts) sliceCenter.add(v);
    sliceCenter.divideScalar(sliceVerts.length);
  }

  const nameBlob = `${candidate.rawName} ${candidate.displayName}`.toLowerCase();
  const outwardLocal = new THREE.Vector3(0, 0, 0);

  // Anterior / Posterior bias
  if (effHint.apBias === 'anterior') {
    outwardLocal.z = 0.85;
  } else if (effHint.apBias === 'posterior') {
    outwardLocal.z = -0.85;
  } else if (ANTERIOR_RE.test(nameBlob)) {
    outwardLocal.z = 0.75;
  } else if (POSTERIOR_RE.test(nameBlob)) {
    outwardLocal.z = -0.75;
  } else {
    outwardLocal.z = sliceCenter.z;
  }

  // Medial / Lateral bias (Right side is negative X, Left side is positive X)
  if (effHint.mlBias === 'medial') {
    outwardLocal.x = candidate.side === 'Right' ? 0.8 : candidate.side === 'Left' ? -0.8 : 0;
  } else if (effHint.mlBias === 'lateral') {
    outwardLocal.x = candidate.side === 'Right' ? -0.8 : candidate.side === 'Left' ? 0.8 : 0;
  } else {
    outwardLocal.x = Math.abs(sliceCenter.x) > 0.02 ? Math.sign(sliceCenter.x) * 0.35 : 0;
  }

  if (outwardLocal.lengthSq() < 0.001) {
    outwardLocal.set(0, 0, 1);
  }
  outwardLocal.normalize();

  // Select slice anchor vertex biased toward the requested face when explicit bias exists
  let sliceAnchor = sliceCenter.clone();
  if (sliceVerts.length > 0 && (effHint.mlBias || effHint.apBias)) {
    let bestDot = -Infinity;
    const tmp = new THREE.Vector3();
    for (const v of sliceVerts) {
      const d = tmp.subVectors(v, sliceCenter).dot(outwardLocal);
      if (d > bestDot) {
        bestDot = d;
        sliceAnchor.copy(v);
      }
    }
  }

  const directions: THREE.Vector3[] = [
    outwardLocal,
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(candidate.side === 'Left' ? 1 : -1, 0, 0),
    new THREE.Vector3(candidate.side === 'Left' ? -1 : 1, 0, 0),
    new THREE.Vector3(0, 1, 0),
  ];

  const raycaster = new THREE.Raycaster();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(modelGroup.matrixWorld);
  const targetWorld = modelGroup.localToWorld(sliceAnchor.clone());
  let resolvedLocal = sliceAnchor.clone();
  let hitFound = false;

  for (const dirLocal of directions) {
    const dirWorld = dirLocal.clone().applyMatrix3(normalMatrix).normalize();
    const originWorld = targetWorld.clone().addScaledVector(dirWorld, 0.8);
    raycaster.set(originWorld, dirWorld.clone().negate());

    const hits = raycaster.intersectObject(candidate.mesh, false);
    if (hits.length > 0) {
      resolvedLocal = modelGroup.worldToLocal(hits[0].point.clone());
      hitFound = true;
      break;
    }
  }

  if (!hitFound && sliceVerts.length > 0) {
    resolvedLocal = sliceAnchor.clone();
  }

  return {
    rawName: candidate.rawName,
    displayName: candidate.displayName,
    side: candidate.side,
    layer: candidate.layer,
    posX: Number(resolvedLocal.x.toFixed(4)),
    posY: Number(resolvedLocal.y.toFixed(4)),
    posZ: Number(resolvedLocal.z.toFixed(4)),
  };
}

/**
 * Returns true if an injury row lacks valid 3D coordinates (e.g., added directly
 * in Google Sheets or via Gemini in Sheets with blank posX/posY/posZ).
 */
export function needsCoordinateResolution(injury: {
  posX: number;
  posY: number;
  posZ: number;
}): boolean {
  return (
    Math.abs(injury.posX) < 0.0001 &&
    Math.abs(injury.posY) < 0.0001 &&
    Math.abs(injury.posZ) < 0.0001
  );
}
