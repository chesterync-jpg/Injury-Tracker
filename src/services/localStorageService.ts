import { CheckInRecord, InjuryRecord, TreatmentRecord } from '../types/injury';

const GUEST_STORAGE_KEY = 'kinetic3d_guest_data_v1';
const SHEET_CACHE_KEY = 'kinetic3d_sheet_cache_v1';
const GOOGLE_SESSION_KEY = 'kinetic3d_google_session_v1';

export interface StoredInjuryData {
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
  treatments: TreatmentRecord[];
}

export interface SheetCacheData extends StoredInjuryData {
  spreadsheetId: string;
  syncedAt: string;
}

export interface StoredGoogleSession {
  connected: boolean;
  accessToken: string | null;
  expiresAt: number;
  email: string | null;
  spreadsheetId: string | null;
}

export function loadGuestData(): StoredInjuryData {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return { injuries: [], checkIns: [], treatments: [] };
    const parsed = JSON.parse(raw) as Partial<StoredInjuryData>;
    return {
      injuries: Array.isArray(parsed.injuries) ? parsed.injuries : [],
      checkIns: Array.isArray(parsed.checkIns) ? parsed.checkIns : [],
      treatments: Array.isArray(parsed.treatments) ? parsed.treatments : [],
    };
  } catch {
    return { injuries: [], checkIns: [], treatments: [] };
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
      treatments: Array.isArray(parsed.treatments) ? parsed.treatments : [],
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

export function loadGoogleSession(): StoredGoogleSession | null {
  try {
    const raw = localStorage.getItem(GOOGLE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGoogleSession>;
    if (!parsed.connected) return null;
    return {
      connected: true,
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : null,
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      email: typeof parsed.email === 'string' ? parsed.email : null,
      spreadsheetId: typeof parsed.spreadsheetId === 'string' ? parsed.spreadsheetId : null,
    };
  } catch {
    return null;
  }
}

export function saveGoogleSession(session: StoredGoogleSession): void {
  try {
    localStorage.setItem(GOOGLE_SESSION_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('Failed to save Google session to localStorage:', err);
  }
}

export function clearGoogleSession(): void {
  try {
    localStorage.removeItem(GOOGLE_SESSION_KEY);
  } catch {
    // ignore
  }
}
