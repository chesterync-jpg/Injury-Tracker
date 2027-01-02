import { AnatomyLayer } from '../lib/anatomyNaming';

export type InjuryStatus = 'Active' | 'Healing' | 'Resolved';
export type BodySex = 'male' | 'female';

export interface InjuryRecord {
  id: string;
  date: string; // YYYY-MM-DD
  bodyPart: string;
  layer: AnatomyLayer;
  nature: string;
  severity: number; // 1-10
  duration: string;
  skillTag: string; // comma-separated multi-select tags for Sheets compatibility
  status: InjuryStatus;
  remarks: string;
  posX: number;
  posY: number;
  posZ: number;
}

export interface CheckInRecord {
  checkInId: string;
  injuryId: string;
  date: string; // YYYY-MM-DD
  severity: number; // 1-10
  status: InjuryStatus;
  notes: string;
}

export const TREATMENT_TYPE_PRESETS = [
  'Acupuncture',
  'Physiotherapy',
  'TCM',
  'Others',
] as const;

export type TreatmentType = (typeof TREATMENT_TYPE_PRESETS)[number];

export interface TreatmentRecord {
  treatmentId: string;
  injuryId: string;
  date: string; // YYYY-MM-DD
  type: TreatmentType;
  notes: string;
}

export function getTreatmentBadgeClass(type: TreatmentType): string {
  switch (type) {
    case 'Acupuncture':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'Physiotherapy':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'TCM':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Others':
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

export interface PendingPinPlacement {
  bodyPart: string;
  rawMeshName: string;
  layer: AnatomyLayer;
  posX: number;
  posY: number;
  posZ: number;
  prefill?: {
    date?: string;
    nature?: string;
    severity?: number;
    duration?: string;
    skillTag?: string;
    status?: InjuryStatus;
    remarks?: string;
    fromGemini?: boolean;
  };
}

export const SKILL_TAG_PRESETS = [
  'Planche',
  'Front Lever',
  'Muscle-Up',
  'Handstand',
  'Iron Cross',
  'Weighted Pull-Up',
  'Dips',
  'Back Lever',
  'Human Flag',
  'Rings',
] as const;

export const INJURY_NATURE_PRESETS = [
  'Tendonitis',
  'Strain',
  'Sprain',
  'Impingement',
  'Tear',
  'Soreness',
  'Joint Pain',
  'Nerve',
] as const;

export const INJURY_STATUSES: InjuryStatus[] = ['Active', 'Healing', 'Resolved'];

export function parseSkillTags(skillTag: string): string[] {
  return skillTag
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

export function serializeSkillTags(tags: string[]): string {
  const unique = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  return unique.join(', ');
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns hex color & opacity for 3D pin rendering:
 * - Resolved: muted translucent slate gray
 * - Active / Healing: 1-10 severity scale (emerald -> amber -> orange -> crimson)
 */
export function getPinVisualStyle(
  severity: number,
  status: InjuryStatus
): { hex: string; opacity: number; badgeClass: string } {
  if (status === 'Resolved') {
    return {
      hex: '#64748b',
      opacity: 0.52,
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }
  const s = Math.max(1, Math.min(10, Math.round(severity)));
  if (s <= 3) {
    return {
      hex: '#16a34a',
      opacity: 1,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (s <= 5) {
    return {
      hex: '#d97706',
      opacity: 1,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (s <= 7) {
    return {
      hex: '#ea580c',
      opacity: 1,
      badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
    };
  }
  return {
    hex: '#dc2626',
    opacity: 1,
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  };
}
