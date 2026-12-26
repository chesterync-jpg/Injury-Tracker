import * as THREE from 'three';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function gauss(val: number, center: number, sigma: number): number {
  const d = (val - center) / sigma;
  return Math.exp(-0.5 * d * d);
}

/**
 * Smoothly morphs a vertex/coordinate from the normalized Z-Anatomy male body
 * space (`y ∈ [0, 1.82]`, `x = 0` midline, `+Z` front, `-Z` back) into natural
 * anatomical female proportions while preserving ALL 714 muscles, 575 bones,
 * and 349 ligaments (head, face, neck, shoulders, core, hips, limbs).
 *
 * When `isMuscle` is `true`, a subtle paired anterior chest contour is added;
 * bones/joints stay strictly skeletal so Bone-only view remains accurate.
 */
export function morphMaleToFemale(
  pos: THREE.Vector3,
  isMuscle: boolean,
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  const x = pos.x;
  const y = pos.y;
  const z = pos.z;
  const absX = Math.abs(x);

  // Smooth torso-vs-arm mask so hanging arms follow narrower shoulders cleanly
  // without getting pinched at the waist or flared outward by the hips.
  const splitX = 0.165 + 0.03 * smoothstep(1.3, 0.9, y);
  const armMask =
    smoothstep(splitX - 0.025, splitX + 0.035, absX) *
    smoothstep(0.62, 0.76, y) *
    (1 - smoothstep(1.48, 1.56, y));
  const torsoMask = 1 - armMask;

  // Base graceful stature (~4.5% shorter, feet pinned at y = 0)
  let ny = y * 0.955;

  // Base frame slenderness
  let sx = 0.95;
  let sz = 0.94;

  // Jaw / lower face refinement (preserves all cranial & facial muscles)
  const jawG = gauss(y, 1.63, 0.045);
  sx -= 0.04 * jawG;
  sz -= 0.03 * jawG;

  // Slender neck
  const neckG = gauss(y, 1.54, 0.055);
  sx -= 0.09 * neckG;
  sz -= 0.07 * neckG;

  // Narrower shoulders & upper ribcage
  sx -= 0.09 * gauss(y, 1.41, 0.105) * torsoMask;
  sz -= 0.05 * gauss(y, 1.38, 0.1) * torsoMask;

  // Tapered waist
  const waistG = gauss(y, 1.11, 0.085) * torsoMask;
  sx -= 0.12 * waistG;
  sz -= 0.08 * waistG;

  // Broader female pelvis & hips
  sx += 0.12 * gauss(y, 0.87, 0.105) * torsoMask;

  // Fuller posterior glutes
  const gluteMask = smoothstep(-0.01, -0.05, z);
  sz += 0.11 * gauss(y, 0.85, 0.095) * torsoMask * gluteMask;

  // Upper thighs -> slender knees & calves
  sx += 0.055 * gauss(y, 0.72, 0.1) * torsoMask;
  const kneeG = gauss(y, 0.48, 0.09);
  sx -= 0.04 * kneeG;
  sz -= 0.04 * kneeG;
  const calfG = gauss(y, 0.24, 0.12);
  sx -= 0.05 * calfG;
  sz -= 0.05 * calfG;

  // Torso/head/pelvis/leg transformed coordinates
  const tx = x * sx;
  const tz = z * sz;

  // Arm shifted smoothly inward to stay attached to narrower shoulders & slimmed slightly
  const signX = x < 0 ? -1 : 1;
  const armCenterAbsX = 0.205 + 0.065 * smoothstep(1.38, 0.92, y);
  const inwardShift = 0.019 * (0.65 + 0.35 * smoothstep(0.95, 1.45, y));
  const ax = signX * (armCenterAbsX - inwardShift + (absX - armCenterAbsX) * 0.93);
  const az = z * 0.92;

  let nx = tx * torsoMask + ax * armMask;
  let nz = tz * torsoMask + az * armMask;

  // Subtle sculpted female anterior chest contour (muscle layer only)
  if (isMuscle) {
    const midlineClear = smoothstep(0.008, 0.036, absX);
    const frontMask = smoothstep(0.025, 0.085, z);
    const chestMound =
      gauss(absX, 0.068, 0.042) *
      gauss(y, 1.322, 0.05) *
      midlineClear *
      frontMask *
      torsoMask;
    nz += 0.028 * chestMound;
    ny -= 0.006 * chestMound;
  }

  return out.set(nx, ny, nz);
}

/**
 * Inverts `morphMaleToFemale` using an 8-iteration damped fixed-point solver so
 * pins placed on the Female body store exact canonical `(posX, posY, posZ)`
 * coordinates and remain glued to the surface across Male ↔ Female switches.
 */
export function unmorphFemaleToMale(
  femalePos: THREE.Vector3,
  isMuscle: boolean,
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  const guess = out.copy(femalePos);
  const mapped = new THREE.Vector3();

  for (let i = 0; i < 8; i++) {
    morphMaleToFemale(guess, isMuscle, mapped);
    guess.x += (femalePos.x - mapped.x) * 0.85;
    guess.y += (femalePos.y - mapped.y) * 0.85;
    guess.z += (femalePos.z - mapped.z) * 0.85;
  }

  return guess;
}
