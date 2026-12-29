import { AnatomyLayer } from './anatomyNaming';
import { InjuryRecord, InjuryStatus } from '../types/injury';

export type DeepLinkIntent =
  | {
      type: 'add';
      bodyPart: string;
      layer?: AnatomyLayer;
      date?: string;
      nature?: string;
      severity?: number;
      duration?: string;
      skillTag?: string;
      status?: InjuryStatus;
      remarks?: string;
    }
  | {
      type: 'checkin';
      injuryId?: string;
      bodyPart?: string;
      date?: string;
      severity?: number;
      status?: InjuryStatus;
      notes?: string;
    };

function parseLayer(val: string | null): AnatomyLayer | undefined {
  if (!val) return undefined;
  const lower = val.trim().toLowerCase();
  if (lower === 'muscle') return 'Muscle';
  if (lower === 'bone') return 'Bone';
  if (lower === 'joint') return 'Joint';
  return undefined;
}

function parseStatus(val: string | null): InjuryStatus | undefined {
  if (!val) return undefined;
  const lower = val.trim().toLowerCase();
  if (lower === 'active') return 'Active';
  if (lower === 'healing') return 'Healing';
  if (lower === 'resolved') return 'Resolved';
  return undefined;
}

function parseSeverity(val: string | null): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(1, Math.min(10, Math.round(n)));
}

function parseDateIso(val: string | null): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined;
}

export function parseDeepLinkFromUrl(search: string): DeepLinkIntent | null {
  if (!search || search.length <= 1) return null;
  const params = new URLSearchParams(search);
  const action = (params.get('action') ?? '').trim().toLowerCase();

  const isAdd = params.get('add') === '1' || params.get('add') === 'true' || action === 'add';
  const isCheckIn =
    params.get('checkin') === '1' || params.get('checkin') === 'true' || action === 'checkin';

  if (isCheckIn) {
    const injuryId = params.get('injuryId')?.trim() || undefined;
    const bodyPart = params.get('bodyPart')?.trim() || undefined;
    if (!injuryId && !bodyPart) return null;
    return {
      type: 'checkin',
      injuryId,
      bodyPart,
      date: parseDateIso(params.get('date')),
      severity: parseSeverity(params.get('severity')),
      status: parseStatus(params.get('status')),
      notes: (params.get('notes') ?? params.get('remarks'))?.trim() || undefined,
    };
  }

  if (isAdd) {
    const bodyPart = params.get('bodyPart')?.trim() || '';
    if (!bodyPart) return null;
    return {
      type: 'add',
      bodyPart,
      layer: parseLayer(params.get('layer')),
      date: parseDateIso(params.get('date')),
      nature: params.get('nature')?.trim() || undefined,
      severity: parseSeverity(params.get('severity')),
      duration: params.get('duration')?.trim() || undefined,
      skillTag: params.get('skillTag')?.trim() || undefined,
      status: parseStatus(params.get('status')),
      remarks: (params.get('remarks') ?? params.get('notes'))?.trim() || undefined,
    };
  }

  return null;
}

export function clearDeepLinkFromUrl(): void {
  try {
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  } catch {
    // ignore history errors
  }
}

function sideOf(text: string): 'Left' | 'Right' | null {
  if (/\bleft\b/i.test(text)) return 'Left';
  if (/\bright\b/i.test(text)) return 'Right';
  return null;
}

function tokensOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && t !== 'left' && t !== 'right');
}

/**
 * Matches a check-in deep link to the most relevant existing injury pin,
 * prioritizing Active and Healing injuries over Resolved ones.
 */
export function findBestMatchingInjuryForCheckIn(
  injuries: InjuryRecord[],
  intent: { injuryId?: string; bodyPart?: string }
): InjuryRecord | null {
  if (injuries.length === 0) return null;

  if (intent.injuryId) {
    const exact = injuries.find((i) => i.id === intent.injuryId);
    if (exact) return exact;
  }

  if (!intent.bodyPart) return null;

  const query = intent.bodyPart.trim();
  const queryLower = query.toLowerCase();
  const desiredSide = sideOf(query);
  const queryTokens = tokensOf(query);

  let best: InjuryRecord | null = null;
  let bestScore = -Infinity;

  for (const inj of injuries) {
    const partLower = inj.bodyPart.toLowerCase();
    let score = 0;

    if (partLower === queryLower) score += 80;
    else if (partLower.includes(queryLower) || queryLower.includes(partLower)) score += 45;

    let hits = 0;
    for (const tok of queryTokens) {
      if (partLower.includes(tok)) {
        score += 20;
        hits += 1;
      }
    }
    if (hits === 0 && score < 40) continue;

    const injSide = sideOf(inj.bodyPart);
    if (desiredSide && injSide) {
      if (desiredSide === injSide) score += 30;
      else score -= 60;
    }

    // Strongly prefer Active/Healing injuries when logging a check-in
    if (inj.status === 'Active') score += 25;
    else if (inj.status === 'Healing') score += 18;
    else score -= 10;

    if (score > bestScore) {
      bestScore = score;
      best = inj;
    }
  }

  return best && bestScore > 0 ? best : null;
}

export const GEMINI_GEM_INSTRUCTIONS = `You are the Kinetic3D Injury Logger skill for a calisthenics athlete.
When the user describes an injury/tweak (text or marked-up photo) or a recovery update/check-in, ALWAYS use @Google Sheets to append the new row(s) directly to the user's spreadsheet named "Kinetic3D_Injury_Log".

1. For a NEW injury, append a row to the "Injuries" tab (columns A to M, in this exact order):
   - A (id): unique ID like "pin_YYYYMMDD_HHMM" (e.g. "pin_20261229_2300"; if multiple injuries, add _1, _2)
   - B (date): YYYY-MM-DD (default to today if unspecified)
   - C (bodyPart): athlete-friendly name WITH Left or Right side (e.g. "Right Forearm Extensor", "Right Forearm Flexor", "Right Bicep", "Left Shoulder", "Right Clavicle", "Left Rotator Cuff", "Lower Back", "Left Knee")
   - D (layer): Muscle, Bone, or Joint
   - E (nature): e.g. Tendonitis, Strain, Sprain, Impingement, Tear, Soreness, Joint Pain, Nerve
   - F (severity): integer 1–10 (use 5 as default if not stated and note it)
   - G (duration): e.g. "1 week", "2 weeks", "Ongoing"
   - H (skillTag): comma-separated skills (Planche, Front Lever, Muscle-Up, Handstand, Iron Cross, Weighted Pull-Up, Dips, Back Lever, Human Flag, Rings, or custom)
   - I (status): Active, Healing, or Resolved
   - J (remarks): brief athlete note
   - K (posX): LEAVE BLANK (Kinetic3D auto-pins onto the 3D body)
   - L (posY): LEAVE BLANK
   - M (posZ): LEAVE BLANK

2. For a RECOVERY UPDATE / CHECK-IN on an existing injury:
   - Look up the matching active injury's "id" in the "Injuries" tab first.
   - Append a row to the "CheckIns" tab (columns A to F, in this exact order):
     A (checkInId): "ci_YYYYMMDD_HHMM"
     B (injuryId): matching id from Injuries tab
     C (date): YYYY-MM-DD
     D (severity): integer 1–10
     E (status): Active, Healing, or Resolved
     F (notes): brief progress note
   - Also update that injury's severity (col F) and status (col I) in the "Injuries" tab if possible.

After writing to the Sheet, reply concisely with a summary of each row added and remind the user to open Kinetic3D (https://chesterync-jpg.github.io/Injury-Tracker/) to see the auto-placed 3D pins.`;
