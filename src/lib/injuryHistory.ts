import {
  CheckInRecord,
  getTodayIso,
  InjuryRecord,
  InjuryStatus,
  TreatmentRecord,
} from '../types/injury';

export interface ReconstructedInjuryState {
  status: InjuryStatus;
  severity: number;
}

export function parseDurationDays(duration: string): number | null {
  const trimmed = duration.trim();
  if (!trimmed) return null;

  const dayMatch = trimmed.match(/(\d+)\s*days?/i);
  if (dayMatch) return Math.max(1, Number(dayMatch[1]));

  const weekMatch = trimmed.match(/(\d+)\s*(?:weeks?|wks?|w)\b/i);
  if (weekMatch) return Math.max(1, Number(weekMatch[1]) * 7);

  const monthMatch = trimmed.match(/(\d+)\s*(?:months?|mos?)\b/i);
  if (monthMatch) return Math.max(1, Number(monthMatch[1]) * 30);

  return null;
}

function inferResolvedDate(
  injury: InjuryRecord,
  sortedCheckIns: CheckInRecord[],
  todayIso: string
): string {
  for (let i = sortedCheckIns.length - 1; i >= 0; i--) {
    if (sortedCheckIns[i].status === 'Resolved' && sortedCheckIns[i].date) {
      return sortedCheckIns[i].date;
    }
  }

  const parsedDays = parseDurationDays(injury.duration);
  if (parsedDays !== null) {
    const candidate = addCalendarDays(injury.date, parsedDays);
    if (sortedCheckIns.length > 0) {
      const lastCiDate = sortedCheckIns[sortedCheckIns.length - 1].date;
      if (lastCiDate && lastCiDate >= candidate) {
        return addCalendarDays(lastCiDate, 1);
      }
    }
    return candidate;
  }

  if (sortedCheckIns.length > 0) {
    const lastCiDate = sortedCheckIns[sortedCheckIns.length - 1].date;
    if (lastCiDate) {
      return addCalendarDays(lastCiDate, 1);
    }
  }

  return todayIso;
}

/**
 * Reconstructs an injury's status and severity on a specific YYYY-MM-DD date.
 * Returns null if the injury had not occurred yet on that date.
 */
export function getInjuryStateOnDate(
  injury: InjuryRecord,
  injuryCheckIns: CheckInRecord[],
  dateIso: string,
  todayIso: string = getTodayIso()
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

  const hasResolvedCheckIn = sorted.some((ci) => ci.status === 'Resolved');
  if (injury.status === 'Resolved' && !hasResolvedCheckIn) {
    const inferredResolvedDate = inferResolvedDate(injury, sorted, todayIso);
    if (dateIso >= inferredResolvedDate) {
      return {
        status: 'Resolved',
        severity: injury.severity,
      };
    }
    if (latestOnOrBefore) {
      return {
        status: latestOnOrBefore.status,
        severity: latestOnOrBefore.severity,
      };
    }
    return {
      status: 'Active',
      severity: injury.severity,
    };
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
  let initialSeverity = injury.severity;
  if (injury.status === 'Resolved' && injury.severity <= 1) {
    const earliestNonResolved = sorted.find((ci) => ci.status !== 'Resolved');
    if (earliestNonResolved) {
      initialSeverity = earliestNonResolved.severity;
    }
  }

  return {
    status: 'Active',
    severity: initialSeverity,
  };
}

/**
 * Returns injuries that were Active or Healing on `dateIso`, with status and
 * severity reconstructed as of that date.
 */
export function getActiveAndHealingForDate(
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[],
  dateIso: string,
  todayIso: string = getTodayIso()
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
    const state = getInjuryStateOnDate(injury, byInjury.get(injury.id) ?? [], dateIso, todayIso);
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

function parseIsoToLocalMidnight(dateIso: string): Date | null {
  const match = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function diffCalendarDays(startIso: string, endIso: string): number {
  const start = parseIsoToLocalMidnight(startIso);
  const end = parseIsoToLocalMidnight(endIso);
  if (!start || !end) return 0;
  const ms = end.getTime() - start.getTime();
  return Math.max(0, Math.round(ms / 86_400_000));
}

function formatLocalDateToIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Adds a signed integer number of calendar days to a YYYY-MM-DD string using
 * local date arithmetic so DST transitions never shift the day.
 */
export function addCalendarDays(baseIso: string, offsetDays: number): string {
  const parsed = parseIsoToLocalMidnight(baseIso);
  if (!parsed) return baseIso;
  const shifted = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate() + offsetDays
  );
  return formatLocalDateToIso(shifted);
}

/**
 * Computes inclusive timeline slider bounds spanning all recorded injuries,
 * check-ins, treatments, and optional selectedDate (minimum 6-day window).
 */
export function getTimelineBounds(
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[],
  treatments: TreatmentRecord[],
  todayIso: string,
  selectedDate?: string | null
): { minDate: string; maxDate: string; totalDays: number } {
  const validDates: string[] = [];
  const pushIfValid = (val?: string | null) => {
    if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      validDates.push(val);
    }
  };

  for (const inj of injuries) pushIfValid(inj.date);
  for (const ci of checkIns) pushIfValid(ci.date);
  for (const tr of treatments) pushIfValid(tr.date);
  pushIfValid(selectedDate);

  let maxDate = /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? todayIso : formatLocalDateToIso(new Date());
  for (const d of validDates) {
    if (d > maxDate) maxDate = d;
  }

  let earliest = maxDate;
  for (const d of validDates) {
    if (d < earliest) earliest = d;
  }

  const floorDate = addCalendarDays(maxDate, -6);
  const minDate = earliest < floorDate ? earliest : floorDate;
  const totalDays = Math.max(1, diffCalendarDays(minDate, maxDate));

  return { minDate, maxDate, totalDays };
}

export function formatDurationDays(days: number): string {
  const safe = Math.max(1, Math.round(days));
  if (safe === 1) return '1 day';
  if (safe < 14) return `${safe} days`;
  const weeks = Math.floor(safe / 7);
  const rem = safe % 7;
  if (rem === 0) return `${safe} days (${weeks} wks)`;
  return `${safe} days (${weeks}w ${rem}d)`;
}

/**
 * Computes the formatted recovery duration stored in Sheet column G (`duration`)
 * when an injury transitions to `Resolved`.
 */
export function computeRecoveryDurationForSheet(
  startIso: string,
  resolvedIso: string
): string {
  const days = Math.max(1, diffCalendarDays(startIso, resolvedIso));
  return formatDurationDays(days);
}

/**
 * Returns a human-friendly live or resolved recovery duration summary for UI display.
 */
export function computeInjuryDurationSummary(
  injury: InjuryRecord,
  injuryCheckIns: CheckInRecord[],
  todayIso: string
): { label: string; shortLabel: string; isResolved: boolean; days: number; resolvedDate: string | null } {
  if (injury.status === 'Resolved') {
    const resolvedCheckIns = injuryCheckIns
      .filter((ci) => ci.status === 'Resolved' && Boolean(ci.date))
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.checkInId.localeCompare(b.checkInId);
      });
    const latestResolved = resolvedCheckIns[resolvedCheckIns.length - 1];
    if (latestResolved) {
      const days = Math.max(1, diffCalendarDays(injury.date, latestResolved.date));
      const formatted = formatDurationDays(days);
      return {
        label: `Recovered in ${formatted}`,
        shortLabel: formatted,
        isResolved: true,
        days,
        resolvedDate: latestResolved.date,
      };
    }
    if (injury.duration.trim()) {
      const clean = injury.duration.trim();
      return {
        label: `Recovered in ${clean}`,
        shortLabel: clean,
        isResolved: true,
        days: 0,
        resolvedDate: null,
      };
    }
    return {
      label: 'Resolved',
      shortLabel: 'Resolved',
      isResolved: true,
      days: 0,
      resolvedDate: null,
    };
  }

  const elapsed = diffCalendarDays(injury.date, todayIso);
  if (elapsed <= 0) {
    return {
      label: 'Ongoing · Day 1',
      shortLabel: 'Day 1',
      isResolved: false,
      days: 0,
      resolvedDate: null,
    };
  }
  const formatted = formatDurationDays(elapsed);
  return {
    label: `Ongoing · ${formatted}`,
    shortLabel: elapsed < 14 ? `${elapsed}d` : `${Math.floor(elapsed / 7)}w`,
    isResolved: false,
    days: elapsed,
    resolvedDate: null,
  };
}
