import { CheckInRecord, InjuryRecord, InjuryStatus } from '../types/injury';

export interface ReconstructedInjuryState {
  status: InjuryStatus;
  severity: number;
}

/**
 * Reconstructs an injury's status and severity on a specific YYYY-MM-DD date.
 * Returns null if the injury had not occurred yet on that date.
 */
export function getInjuryStateOnDate(
  injury: InjuryRecord,
  injuryCheckIns: CheckInRecord[],
  dateIso: string
): ReconstructedInjuryState | null {
  if (!injury.date || dateIso < injury.date) {
    return null;
  }

  const sorted = [...injuryCheckIns].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.checkInId.localeCompare(b.checkInId);
  });

  let latestOnOrBefore: CheckInRecord | null = null;
  for (const ci of sorted) {
    if (ci.date <= dateIso) {
      latestOnOrBefore = ci;
    }
  }

  if (latestOnOrBefore) {
    return {
      status: latestOnOrBefore.status,
      severity: latestOnOrBefore.severity,
    };
  }

  if (sorted.length === 0) {
    return {
      status: injury.status,
      severity: injury.severity,
    };
  }

  // Check-ins exist only after `dateIso`, so the injury was Active on `dateIso`
  return {
    status: 'Active',
    severity: injury.severity,
  };
}

/**
 * Returns injuries that were Active or Healing on `dateIso`, with status and
 * severity reconstructed as of that date.
 */
export function getActiveAndHealingForDate(
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[],
  dateIso: string
): InjuryRecord[] {
  const byInjury = new Map<string, CheckInRecord[]>();
  for (const ci of checkIns) {
    const list = byInjury.get(ci.injuryId);
    if (list) {
      list.push(ci);
    } else {
      byInjury.set(ci.injuryId, [ci]);
    }
  }

  const result: InjuryRecord[] = [];
  for (const injury of injuries) {
    const state = getInjuryStateOnDate(injury, byInjury.get(injury.id) ?? [], dateIso);
    if (state && (state.status === 'Active' || state.status === 'Healing')) {
      result.push({
        ...injury,
        status: state.status,
        severity: state.severity,
      });
    }
  }
  return result;
}

/**
 * Computes Active and Healing injury counts for every day in the given calendar
 * month (0-indexed month) so calendar day cells can render status dots.
 */
export function getMonthDayStatuses(
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[],
  year: number,
  monthZeroIndexed: number
): Record<string, { active: number; healing: number }> {
  const byInjury = new Map<string, CheckInRecord[]>();
  for (const ci of checkIns) {
    const list = byInjury.get(ci.injuryId);
    if (list) {
      list.push(ci);
    } else {
      byInjury.set(ci.injuryId, [ci]);
    }
  }

  const daysInMonth = new Date(year, monthZeroIndexed + 1, 0).getDate();
  const monthStr = String(monthZeroIndexed + 1).padStart(2, '0');
  const map: Record<string, { active: number; healing: number }> = {};

  for (let day = 1; day <= daysInMonth; day++) {
    const dateIso = `${year}-${monthStr}-${String(day).padStart(2, '0')}`;
    let active = 0;
    let healing = 0;
    for (const injury of injuries) {
      const state = getInjuryStateOnDate(injury, byInjury.get(injury.id) ?? [], dateIso);
      if (state?.status === 'Active') active += 1;
      else if (state?.status === 'Healing') healing += 1;
    }
    if (active > 0 || healing > 0) {
      map[dateIso] = { active, healing };
    }
  }

  return map;
}

/**
 * Formats YYYY-MM-DD as "Dec 20, 2026" (or "Dec 20" when includeYear is false).
 */
export function formatDisplayDate(dateIso: string, includeYear = true): string {
  const match = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateIso;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, month, day);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}
