import { CheckInRecord, InjuryRecord } from '../types/injury';

const GUEST_STORAGE_KEY = 'kinetic3d_guest_data_v1';
const SHEET_CACHE_KEY = 'kinetic3d_sheet_cache_v1';

export interface StoredInjuryData {
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
}

export interface SheetCacheData extends StoredInjuryData {
  spreadsheetId: string;
  syncedAt: string;
}

export function loadGuestData(): StoredInjuryData {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return { injuries: [], checkIns: [] };
    const parsed = JSON.parse(raw) as Partial<StoredInjuryData>;
    return {
      injuries: Array.isArray(parsed.injuries) ? parsed.injuries : [],
      checkIns: Array.isArray(parsed.checkIns) ? parsed.checkIns : [],
    };
  } catch {
    return { injuries: [], checkIns: [] };
  }
}

export function saveGuestData(data: StoredInjuryData): void {
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn('Failed to save guest data to localStorage:', err);
  }
}

export function clearGuestData(): void {
  try {
    localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function loadSheetCache(): SheetCacheData | null {
  try {
    const raw = localStorage.getItem(SHEET_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SheetCacheData>;
    if (!parsed.spreadsheetId) return null;
    return {
      spreadsheetId: parsed.spreadsheetId,
      injuries: Array.isArray(parsed.injuries) ? parsed.injuries : [],
      checkIns: Array.isArray(parsed.checkIns) ? parsed.checkIns : [],
      syncedAt: parsed.syncedAt ?? '',
    };
  } catch {
    return null;
  }
}

export function saveSheetCache(cache: SheetCacheData): void {
  try {
    localStorage.setItem(SHEET_CACHE_KEY, JSON.stringify(cache));
  } catch (err) {
    console.warn('Failed to save sheet cache to localStorage:', err);
  }
}

export function clearSheetCache(): void {
  try {
    localStorage.removeItem(SHEET_CACHE_KEY);
  } catch {
    // ignore
  }
}
