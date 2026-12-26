export type AnatomyLayer = 'Muscle' | 'Bone' | 'Joint';

export interface AnatomyHitInfo {
  rawName: string;
  displayName: string;
  side: 'Left' | 'Right' | 'Center';
  layer: AnatomyLayer;
  localPoint: { x: number; y: number; z: number };
}

const ENVELOPE_KEYWORDS = [
  'fascia',
  'bursa',
  'septum',
  'retinaculum',
  'sheath',
  'aponeurosis',
  'membrane',
];

/**
 * Identifies thin enveloping tissues (fasciae, bursae, fibrous sheaths)
 * that obscure underlying sculpted muscles if left visible.
 */
export function isEnvelopeTissue(rawName: string): boolean {
  const lower = rawName.toLowerCase();
  return ENVELOPE_KEYWORDS.some((kw) => lower.includes(kw));
}

const REGION_MAP: Array<{ match: RegExp; region: string }> = [
  // Shoulders & Rotator Cuff
  { match: /\bdeltoid\b/i, region: 'Shoulder' },
  { match: /\b(supraspinatus|infraspinatus|teres minor|subscapularis)\b/i, region: 'Rotator Cuff' },
  { match: /\bteres major\b/i, region: 'Upper Back / Shoulder' },
  { match: /\bclavicle\b/i, region: 'Collarbone' },
  { match: /\bscapula\b/i, region: 'Shoulder Blade' },
  { match: /\b(acromioclavicular|glenohumeral|coracoacromial|coracoclavicular)\b/i, region: 'Shoulder Joint' },

  // Chest
  { match: /\bpectoralis\b/i, region: 'Chest' },
  { match: /\bserratus anterior\b/i, region: 'Side Rib / Serratus' },
  { match: /\bsternum|manubrium|xiphoid\b/i, region: 'Sternum' },
  { match: /\brib\b/i, region: 'Rib Cage' },

  // Arms & Elbows
  { match: /\bbiceps brachii\b/i, region: 'Bicep' },
  { match: /\bbrachialis\b/i, region: 'Upper Arm' },
  { match: /\bcoracobrachialis\b/i, region: 'Inner Upper Arm' },
  { match: /\btriceps brachii\b/i, region: 'Triceps' },
  { match: /\banconeus\b/i, region: 'Elbow' },
  { match: /\bhumerus\b/i, region: 'Upper Arm Bone' },
  { match: /\b(ulnar collateral|radial collateral|annular ligament of radius|elbow)\b/i, region: 'Elbow Joint' },

  // Forearms, Wrists & Hands
  { match: /\bbrachioradialis\b/i, region: 'Forearm' },
  { match: /\b(flexor carpi|flexor digitorum|pronator teres|palmaris longus|pronator quadratus)\b/i, region: 'Forearm Flexor' },
  { match: /\b(extensor carpi|extensor digitorum|supinator|extensor indicis|extensor pollicis)\b/i, region: 'Forearm Extensor' },
  { match: /\b(radius|ulna)\b/i, region: 'Forearm Bone' },
  { match: /\b(scaphoid|lunate|triquetrum|pisiform|trapezium|trapezoid|capitate|hamate|carpal|radiocarpal|wrist)\b/i, region: 'Wrist' },
  { match: /\b(metacarpal|phalanx.*hand|pollicis|interossei|lumbrical|thenar|hypothenar|abductor digiti minimi.*hand)\b/i, region: 'Hand / Fingers' },

  // Back & Spine
  { match: /\blatissimus dorsi\b/i, region: 'Lat' },
  { match: /\btrapezius\b/i, region: 'Trap / Upper Back' },
  { match: /\brhomboid\b/i, region: 'Upper Back' },
  { match: /\blevator scapulae\b/i, region: 'Neck / Shoulder' },
  { match: /\b(erector spinae|iliocostalis|longissimus|spinalis|multifidus|quadratus lumborum)\b/i, region: 'Lower / Mid Back' },
  { match: /\b(cervical vertebra|atlas|axis)\b/i, region: 'Neck Spine' },
  { match: /\bthoracic vertebra\b/i, region: 'Upper / Mid Spine' },
  { match: /\blumbar vertebra\b/i, region: 'Lower Spine' },
  { match: /\bsacrum|coccyx\b/i, region: 'Sacrum / Pelvis' },

  // Core / Abs
  { match: /\brectus abdominis\b/i, region: 'Abs' },
  { match: /\b(external oblique|internal oblique|transversus abdominis)\b/i, region: 'Obliques / Core' },
  { match: /\b(psoas|iliacus|iliopsoas)\b/i, region: 'Hip Flexor' },

  // Neck & Head
  { match: /\b(sternocleidomastoid|scalene|splenius)\b/i, region: 'Neck' },
  { match: /\b(frontal|parietal|temporal|occipital|mandible|maxilla|zygomatic|skull|cranium)\b/i, region: 'Head / Skull' },

  // Hips, Glutes & Legs
  { match: /\bgluteus\b/i, region: 'Glute' },
  { match: /\b(piriformis|gemellus|obturator|quadratus femoris|tensor fasciae latae)\b/i, region: 'Hip' },
  { match: /\b(hip bone|ilium|ischium|pubis|pelvis|acetabular|iliofemoral)\b/i, region: 'Hip / Pelvis' },
  { match: /\b(rectus femoris|vastus lateralis|vastus medialis|vastus intermedius|sartorius)\b/i, region: 'Quad' },
  { match: /\b(biceps femoris|semitendinosus|semimembranosus)\b/i, region: 'Hamstring' },
  { match: /\b(adductor|gracilis|pectineus)\b/i, region: 'Groin / Adductor' },
  { match: /\bfemur\b/i, region: 'Thigh Bone' },
  { match: /\b(patella|cruciate|meniscus|patellar|knee)\b/i, region: 'Knee' },
  { match: /\b(gastrocnemius|soleus|plantaris|achilles|calcaneal)\b/i, region: 'Calf' },
  { match: /\b(tibialis|fibularis|peroneus|extensor hallucis|extensor digitorum longus)\b/i, region: 'Shin / Lower Leg' },
  { match: /\b(tibia|fibula)\b/i, region: 'Lower Leg Bone' },
  { match: /\b(talus|calcaneus|tibiotalar|talofibular|deltoid ligament|ankle)\b/i, region: 'Ankle' },
  { match: /\b(metatarsal|tarsal|navicular|cuboid|cuneiform|foot|hallucis|plantar)\b/i, region: 'Foot' },
];

function toTitleCase(input: string): string {
  const minor = new Set(['of', 'the', 'and', 'in', 'to', 'for', 'on', 'with']);
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Formats a raw Z-Anatomy mesh name into athlete-friendly English + specific structure,
 * e.g. "Clavicular head of pectoralis major muscle.r" ->
 *      "Right Chest — Pectoralis Major (Clavicular Head)"
 */
export function formatAnatomyName(rawName: string): {
  displayName: string;
  side: 'Left' | 'Right' | 'Center';
} {
  let clean = rawName.trim();
  let side: 'Left' | 'Right' | 'Center' = 'Center';

  // Detect Z-Anatomy .l / .r suffixes (sometimes followed by .001)
  const suffixMatch = clean.match(/\.(l|r)(?:\.\d+)?$/i);
  if (suffixMatch) {
    side = suffixMatch[1].toLowerCase() === 'l' ? 'Left' : 'Right';
    clean = clean.slice(0, suffixMatch.index).trim();
  } else if (/^left[\s_-]/i.test(clean)) {
    side = 'Left';
    clean = clean.replace(/^left[\s_-]+/i, '').trim();
  } else if (/^right[\s_-]/i.test(clean)) {
    side = 'Right';
    clean = clean.replace(/^right[\s_-]+/i, '').trim();
  }

  // Strip wrapping parentheses & trailing Blender numeric suffixes like .001
  clean = clean.replace(/\.\d+$/, '').replace(/^\((.*)\)$/, '$1').trim();
  clean = clean.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');

  // Remove redundant trailing "muscle" or "bone" for crisp structure name
  const structureRaw = clean.replace(/\s+muscle$/i, '').trim();

  // Rearrange "<Subpart> of <Main Structure>" -> "<Main Structure> (<Subpart>)"
  let structurePretty = toTitleCase(structureRaw);
  const ofPartMatch = structureRaw.match(/^((?:clavicular|sternal|abdominal|acromial|spinal|scapular|long|short|lateral|medial|humeral|ulnar|radial|upper|lower|descending|ascending|transverse|superior|inferior|anterior|posterior)[^,]*?(?:head|part|belly))\s+of\s+(.+)$/i);
  if (ofPartMatch) {
    const sub = toTitleCase(ofPartMatch[1]);
    const main = toTitleCase(ofPartMatch[2].replace(/\s+muscle$/i, ''));
    structurePretty = `${main} (${sub})`;
  }

  // Look up athlete-friendly region
  const regionEntry = REGION_MAP.find((entry) => entry.match.test(clean));
  const sidePrefix = side === 'Center' ? '' : `${side} `;

  if (regionEntry) {
    // Avoid duplicate phrasing like "Right Clavicle — Clavicle"
    if (regionEntry.region.toLowerCase() === structurePretty.toLowerCase()) {
      return { displayName: `${sidePrefix}${structurePretty}`.trim(), side };
    }
    return {
      displayName: `${sidePrefix}${regionEntry.region} — ${structurePretty}`.trim(),
      side,
    };
  }

  return {
    displayName: `${sidePrefix}${structurePretty}`.trim(),
    side,
  };
}

/**
 * Formats an `open-anatomy-3d` catalog key + label (e.g. key="deltoid_l",
 * catalogLabel="Deltoid (Shoulder) (L)") into athlete-friendly English with
 * side prefix, e.g. "Left Shoulder — Deltoid".
 */
export function formatOpenAnatomyLabel(
  key: string,
  catalogLabel?: string
): {
  displayName: string;
  side: 'Left' | 'Right' | 'Center';
} {
  if (!catalogLabel || !catalogLabel.trim()) {
    return formatAnatomyName(key);
  }

  let side: 'Left' | 'Right' | 'Center' = 'Center';
  let label = catalogLabel.trim();

  if (/\(L\)\s*$/i.test(label) || /_l$/i.test(key.trim())) {
    side = 'Left';
    label = label.replace(/\s*\(L\)\s*$/i, '').trim();
  } else if (/\(R\)\s*$/i.test(label) || /_r$/i.test(key.trim())) {
    side = 'Right';
    label = label.replace(/\s*\(R\)\s*$/i, '').trim();
  }

  const sidePrefix = side === 'Center' ? '' : `${side} `;

  // Reorder "Deltoid (Shoulder)" or "Chest (Pectoral) Muscle" cleanly
  const parenMatch = label.match(/^([^(]+?)\s*\(([^)]+)\)\s*(.*)$/);
  if (parenMatch) {
    const first = parenMatch[1].trim();
    const inside = parenMatch[2].trim();
    const tail = parenMatch[3].trim();

    if (inside.toLowerCase() === 'pectoral') {
      return {
        displayName: `${sidePrefix}${first} — ${inside}${tail ? ` ${tail}` : ''}`.trim(),
        side,
      };
    }

    if (/^(shoulder|neck|lower back|upper back|chest)$/i.test(inside)) {
      const combinedFirst = tail ? `${first} ${tail}` : first;
      return {
        displayName: `${sidePrefix}${inside} — ${combinedFirst}`.trim(),
        side,
      };
    }

    // Default clean form: "Left Hamstrings — Back Thigh", "Right Hip Flexor — Iliopsoas"
    return {
      displayName: `${sidePrefix}${first}${tail ? ` ${tail}` : ''} — ${inside}`.trim(),
      side,
    };
  }

  return {
    displayName: `${sidePrefix}${label}`.trim(),
    side,
  };
}
