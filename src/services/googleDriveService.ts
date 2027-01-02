import { AnatomyLayer } from '../lib/anatomyNaming';
import {
  CheckInRecord,
  InjuryRecord,
  InjuryStatus,
  TREATMENT_TYPE_PRESETS,
  TreatmentRecord,
  TreatmentType,
} from '../types/injury';
import {
  clearGoogleSession,
  loadGoogleSession,
  saveGoogleSession,
} from './localStorageService';

export const SPREADSHEET_TITLE = 'Kinetic3D_Injury_Log';
export const INJURIES_SHEET = 'Injuries';
export const CHECKINS_SHEET = 'CheckIns';
export const TREATMENTS_SHEET = 'Treatments';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_SAFETY_BUFFER_MS = 60_000;
const PROACTIVE_REFRESH_LEAD_MS = 5 * 60_000;

const INJURIES_HEADERS = [
  'id',
  'date',
  'bodyPart',
  'layer',
  'nature',
  'severity',
  'duration',
  'skillTag',
  'status',
  'remarks',
  'posX',
  'posY',
  'posZ',
];

const CHECKINS_HEADERS = ['checkInId', 'injuryId', 'date', 'severity', 'status', 'notes'];
const TREATMENTS_HEADERS = ['treatmentId', 'injuryId', 'date', 'type', 'notes'];

export class AuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Tap reconnect to continue syncing.') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            prompt?: string;
            hint?: string;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

// Hydrate persisted Google session immediately so reloads within 1h stay logged in seamlessly
const initialSession = loadGoogleSession();
let accessToken: string | null = initialSession?.accessToken ?? null;
let tokenExpiresAt = initialSession?.expiresAt ?? 0;
let userEmail: string | null = initialSession?.email ?? null;
let persistedSpreadsheetId: string | null = initialSession?.spreadsheetId ?? null;
let gisLoadPromise: Promise<void> | null = null;
let silentRefreshPromise: Promise<boolean> | null = null;
let refreshTimerId: number | null = null;
let refreshCallbacks: {
  onRefreshed?: () => void;
  onRefreshFailed?: () => void;
} = {};

let sheetMetaCache: {
  spreadsheetId: string;
  injuriesSheetId: number;
  checkInsSheetId: number;
  treatmentsSheetId: number;
} | null = null;

function persistSession(partial?: {
  accessToken?: string | null;
  expiresAt?: number;
  email?: string | null;
  spreadsheetId?: string | null;
}): void {
  if (partial?.accessToken !== undefined) accessToken = partial.accessToken;
  if (partial?.expiresAt !== undefined) tokenExpiresAt = partial.expiresAt;
  if (partial?.email !== undefined) userEmail = partial.email;
  if (partial?.spreadsheetId !== undefined) persistedSpreadsheetId = partial.spreadsheetId;

  saveGoogleSession({
    connected: true,
    accessToken,
    expiresAt: tokenExpiresAt,
    email: userEmail,
    spreadsheetId: persistedSpreadsheetId,
  });
}

export function getStoredUserEmail(): string | null {
  return userEmail;
}

export function getConfiguredGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isGoogleAuthConfigured(): boolean {
  return getConfiguredGoogleClientId().length > 0;
}

export function hasValidAccessToken(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - TOKEN_SAFETY_BUFFER_MS);
}

export function isTokenExpiringSoon(withinMs = PROACTIVE_REFRESH_LEAD_MS): boolean {
  return !accessToken || Date.now() >= tokenExpiresAt - withinMs;
}

export function stopProactiveRefreshTimer(): void {
  if (refreshTimerId !== null) {
    window.clearTimeout(refreshTimerId);
    refreshTimerId = null;
  }
}

export function startProactiveRefreshTimer(
  onRefreshed?: () => void,
  onRefreshFailed?: () => void
): void {
  if (onRefreshed || onRefreshFailed) {
    refreshCallbacks = { onRefreshed, onRefreshFailed };
  }
  stopProactiveRefreshTimer();

  if (!accessToken || tokenExpiresAt <= 0) return;

  const delayMs = Math.max(15_000, tokenExpiresAt - Date.now() - PROACTIVE_REFRESH_LEAD_MS);
  refreshTimerId = window.setTimeout(async () => {
    refreshTimerId = null;
    const ok = await trySilentGoogleRefresh();
    if (ok) {
      refreshCallbacks.onRefreshed?.();
    } else {
      refreshCallbacks.onRefreshFailed?.();
    }
  }, delayMs);
}

export function clearAccessToken(): void {
  stopProactiveRefreshTimer();
  refreshCallbacks = {};
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken);
    } catch {
      // ignore revoke errors
    }
  }
  accessToken = null;
  tokenExpiresAt = 0;
  userEmail = null;
  persistedSpreadsheetId = null;
  sheetMetaCache = null;
  clearGoogleSession();
}

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Identity Services')),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Could not load Google Identity Services (check your internet connection).'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Silently refreshes the Google OAuth access token using `prompt: 'none'` and the
 * stored account email hint. Returns `true` if a fresh token was obtained, or `false`
 * cleanly if browser privacy rules (e.g. Safari ITP) or session expiry require user click.
 */
export function trySilentGoogleRefresh(): Promise<boolean> {
  if (!isGoogleAuthConfigured()) return Promise.resolve(false);
  if (silentRefreshPromise) return silentRefreshPromise;

  silentRefreshPromise = (async () => {
    try {
      await loadGisScript();
      const oauth2 = window.google?.accounts?.oauth2;
      const clientId = getConfiguredGoogleClientId();
      if (!oauth2 || !clientId) return false;

      const ok = await new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (result: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(result);
        };

        const timer = window.setTimeout(() => finish(false), 6000);

        try {
          const client = oauth2.initTokenClient({
            client_id: clientId,
            scope: DRIVE_FILE_SCOPE,
            prompt: 'none',
            hint: userEmail ?? undefined,
            callback: (resp) => {
              if (resp.error || !resp.access_token) {
                finish(false);
                return;
              }
              const expiresInSec = resp.expires_in ?? 3500;
              persistSession({
                accessToken: resp.access_token,
                expiresAt: Date.now() + expiresInSec * 1000,
              });
              startProactiveRefreshTimer();
              finish(true);
            },
            error_callback: () => {
              finish(false);
            },
          });

          client.requestAccessToken({
            prompt: 'none',
            hint: userEmail ?? undefined,
          });
        } catch {
          finish(false);
        }
      });

      return ok;
    } catch {
      return false;
    } finally {
      silentRefreshPromise = null;
    }
  })();

  return silentRefreshPromise;
}

/**
 * Triggers Google Identity Services OAuth 2.0 popup requesting ONLY drive.file scope.
 */
export async function requestGoogleAccessToken(
  prompt: '' | 'consent' | 'select_account' = '',
  hint?: string
): Promise<string> {
  const clientId = getConfiguredGoogleClientId();
  if (!clientId) {
    throw new Error('VITE_GOOGLE_CLIENT_ID is not configured in .env.local.');
  }

  await loadGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services failed to initialize.');
  }

  const effectiveHint = hint ?? (prompt === 'select_account' ? undefined : userEmail ?? undefined);

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
          return;
        }
        const expiresInSec = resp.expires_in ?? 3500;
        persistSession({
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInSec * 1000,
        });
        startProactiveRefreshTimer();
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || 'Google sign-in popup was closed before completing.'));
      },
    });

    client.requestAccessToken({ prompt, hint: effectiveHint });
  });
}

/**
 * Fetches the signed-in user's email address using only the existing `drive.file`
 * scope (`drive/v3/about?fields=user`), storing it strictly as a local GIS refresh hint.
 */
export async function fetchAndPersistUserEmail(): Promise<string | null> {
  try {
    const info = await googleFetch<{
      user?: { emailAddress?: string; displayName?: string };
    }>('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)');
    const email = info.user?.emailAddress?.trim() || null;
    if (email) {
      persistSession({ email });
    }
    return email;
  } catch {
    return userEmail;
  }
}

async function googleFetch<T>(
  url: string,
  init: RequestInit = {},
  options: { allowInteractiveFallback?: boolean; _retried401?: boolean } = {}
): Promise<T> {
  if (!hasValidAccessToken() || !accessToken) {
    const refreshed = await trySilentGoogleRefresh();
    if (!refreshed) {
      if (options.allowInteractiveFallback) {
        await requestGoogleAccessToken('', userEmail ?? undefined);
      } else {
        throw new AuthExpiredError();
      }
    }
  }

  if (!accessToken) {
    throw new AuthExpiredError();
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    persistSession({ accessToken: null, expiresAt: 0 });
    if (!options._retried401) {
      const refreshed = await trySilentGoogleRefresh();
      if (refreshed) {
        return googleFetch<T>(url, init, { ...options, _retried401: true });
      }
    }
    throw new AuthExpiredError();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Google API error (${res.status}): ${text.slice(0, 240)}`);
  }
  return (await res.json()) as T;
}

/**
 * Searches the user's Google Drive for `Kinetic3D_Injury_Log`.
 * If not found, creates it with both `Injuries` and `CheckIns` tabs + header rows.
 */
export async function findOrCreateSpreadsheet(): Promise<{
  spreadsheetId: string;
  created: boolean;
}> {
  const q = encodeURIComponent(
    `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`
  );
  const listResp = await googleFetch<{ files?: Array<{ id: string; name: string }> }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive&orderBy=modifiedTime desc`
  );

  const existing = listResp.files?.[0];
  if (existing?.id) {
    await ensureTabsAndHeaders(existing.id);
    persistSession({ spreadsheetId: existing.id });
    return { spreadsheetId: existing.id, created: false };
  }

  // Create fresh three-tab spreadsheet
  const created = await googleFetch<{
    spreadsheetId: string;
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: SPREADSHEET_TITLE },
      sheets: [
        { properties: { title: INJURIES_SHEET, gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: CHECKINS_SHEET, gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: TREATMENTS_SHEET, gridProperties: { frozenRowCount: 1 } } },
      ],
    }),
  });

  const injuriesTab = created.sheets.find((s) => s.properties.title === INJURIES_SHEET);
  const checkInsTab = created.sheets.find((s) => s.properties.title === CHECKINS_SHEET);
  const treatmentsTab = created.sheets.find((s) => s.properties.title === TREATMENTS_SHEET);
  sheetMetaCache = {
    spreadsheetId: created.spreadsheetId,
    injuriesSheetId: injuriesTab?.properties.sheetId ?? 0,
    checkInsSheetId: checkInsTab?.properties.sheetId ?? 1,
    treatmentsSheetId: treatmentsTab?.properties.sheetId ?? 2,
  };

  // Write standardized header rows to all three tabs
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${created.spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `${INJURIES_SHEET}!A1:M1`, values: [INJURIES_HEADERS] },
          { range: `${CHECKINS_SHEET}!A1:F1`, values: [CHECKINS_HEADERS] },
          { range: `${TREATMENTS_SHEET}!A1:E1`, values: [TREATMENTS_HEADERS] },
        ],
      }),
    }
  );

  persistSession({ spreadsheetId: created.spreadsheetId });
  return { spreadsheetId: created.spreadsheetId, created: true };
}

async function ensureTabsAndHeaders(
  spreadsheetId: string,
  options: { allowInteractiveFallback?: boolean } = {}
): Promise<{
  injuriesSheetId: number;
  checkInsSheetId: number;
  treatmentsSheetId: number;
}> {
  if (sheetMetaCache && sheetMetaCache.spreadsheetId === spreadsheetId) {
    return {
      injuriesSheetId: sheetMetaCache.injuriesSheetId,
      checkInsSheetId: sheetMetaCache.checkInsSheetId,
      treatmentsSheetId: sheetMetaCache.treatmentsSheetId,
    };
  }

  const meta = await googleFetch<{
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    {},
    options
  );

  let injuriesTab = meta.sheets.find((s) => s.properties.title === INJURIES_SHEET);
  let checkInsTab = meta.sheets.find((s) => s.properties.title === CHECKINS_SHEET);
  let treatmentsTab = meta.sheets.find((s) => s.properties.title === TREATMENTS_SHEET);

  const requests: Array<Record<string, unknown>> = [];
  if (!injuriesTab) {
    requests.push({
      addSheet: { properties: { title: INJURIES_SHEET, gridProperties: { frozenRowCount: 1 } } },
    });
  }
  if (!checkInsTab) {
    requests.push({
      addSheet: { properties: { title: CHECKINS_SHEET, gridProperties: { frozenRowCount: 1 } } },
    });
  }
  if (!treatmentsTab) {
    requests.push({
      addSheet: { properties: { title: TREATMENTS_SHEET, gridProperties: { frozenRowCount: 1 } } },
    });
  }

  if (requests.length > 0) {
    const updated = await googleFetch<{
      replies: Array<{ addSheet?: { properties: { sheetId: number; title: string } } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      },
      options
    );

    for (const reply of updated.replies ?? []) {
      const props = reply.addSheet?.properties;
      if (props?.title === INJURIES_SHEET) injuriesTab = { properties: props };
      if (props?.title === CHECKINS_SHEET) checkInsTab = { properties: props };
      if (props?.title === TREATMENTS_SHEET) treatmentsTab = { properties: props };
    }

    const headerUpdates: Array<{ range: string; values: string[][] }> = [];
    if (
      requests.some(
        (r) => (r.addSheet as { properties: { title: string } })?.properties.title === INJURIES_SHEET
      )
    ) {
      headerUpdates.push({ range: `${INJURIES_SHEET}!A1:M1`, values: [INJURIES_HEADERS] });
    }
    if (
      requests.some(
        (r) => (r.addSheet as { properties: { title: string } })?.properties.title === CHECKINS_SHEET
      )
    ) {
      headerUpdates.push({ range: `${CHECKINS_SHEET}!A1:F1`, values: [CHECKINS_HEADERS] });
    }
    if (
      requests.some(
        (r) => (r.addSheet as { properties: { title: string } })?.properties.title === TREATMENTS_SHEET
      )
    ) {
      headerUpdates.push({ range: `${TREATMENTS_SHEET}!A1:E1`, values: [TREATMENTS_HEADERS] });
    }
    if (headerUpdates.length > 0) {
      await googleFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
        {
          method: 'POST',
          body: JSON.stringify({ valueInputOption: 'RAW', data: headerUpdates }),
        },
        options
      );
    }
  }

  sheetMetaCache = {
    spreadsheetId,
    injuriesSheetId: injuriesTab?.properties.sheetId ?? 0,
    checkInsSheetId: checkInsTab?.properties.sheetId ?? 1,
    treatmentsSheetId: treatmentsTab?.properties.sheetId ?? 2,
  };
  return {
    injuriesSheetId: sheetMetaCache.injuriesSheetId,
    checkInsSheetId: sheetMetaCache.checkInsSheetId,
    treatmentsSheetId: sheetMetaCache.treatmentsSheetId,
  };
}

function injuryToRow(injury: InjuryRecord): (string | number)[] {
  return [
    injury.id,
    injury.date,
    injury.bodyPart,
    injury.layer,
    injury.nature,
    injury.severity,
    injury.duration,
    injury.skillTag,
    injury.status,
    injury.remarks,
    injury.posX,
    injury.posY,
    injury.posZ,
  ];
}

function rowToInjury(row: string[], sheetRowNum: number): InjuryRecord | null {
  const rawId = (row[0] ?? '').trim();
  const bodyPart = (row[2] ?? '').trim();
  // Skip completely empty rows, but allow manually/Gemini-added Sheet rows missing an ID
  if (!rawId && !bodyPart) return null;
  const id = rawId || `pin_sheet_${sheetRowNum}`;
  const layerRaw = (row[3] ?? 'Muscle').trim();
  const layer: AnatomyLayer =
    layerRaw === 'Bone' || layerRaw === 'Joint' ? layerRaw : 'Muscle';
  const statusRaw = (row[8] ?? 'Active').trim();
  const status: InjuryStatus =
    statusRaw === 'Healing' || statusRaw === 'Resolved' ? statusRaw : 'Active';

  return {
    id,
    date: (row[1] ?? '').trim(),
    bodyPart: bodyPart || 'Unknown Structure',
    layer,
    nature: (row[4] ?? '').trim(),
    severity: Math.max(1, Math.min(10, Number(row[5]) || 5)),
    duration: (row[6] ?? '').trim(),
    skillTag: (row[7] ?? '').trim(),
    status,
    remarks: (row[9] ?? '').trim(),
    posX: Number(row[10]) || 0,
    posY: Number(row[11]) || 0,
    posZ: Number(row[12]) || 0,
  };
}

function checkInToRow(c: CheckInRecord): (string | number)[] {
  return [c.checkInId, c.injuryId, c.date, c.severity, c.status, c.notes];
}

function rowToCheckIn(row: string[]): CheckInRecord | null {
  const checkInId = (row[0] ?? '').trim();
  const injuryId = (row[1] ?? '').trim();
  if (!checkInId || !injuryId) return null;
  const statusRaw = (row[4] ?? 'Active').trim();
  const status: InjuryStatus =
    statusRaw === 'Healing' || statusRaw === 'Resolved' ? statusRaw : 'Active';

  return {
    checkInId,
    injuryId,
    date: (row[2] ?? '').trim(),
    severity: Math.max(1, Math.min(10, Number(row[3]) || 5)),
    status,
    notes: (row[5] ?? '').trim(),
  };
}

function treatmentToRow(t: TreatmentRecord): string[] {
  return [t.treatmentId, t.injuryId, t.date, t.type, t.notes];
}

function rowToTreatment(row: string[]): TreatmentRecord | null {
  const treatmentId = (row[0] ?? '').trim();
  const injuryId = (row[1] ?? '').trim();
  if (!treatmentId || !injuryId) return null;
  const typeRaw = (row[3] ?? '').trim();
  const type: TreatmentType = (TREATMENT_TYPE_PRESETS as readonly string[]).includes(typeRaw)
    ? (typeRaw as TreatmentType)
    : 'Others';

  return {
    treatmentId,
    injuryId,
    date: (row[2] ?? '').trim(),
    type,
    notes: (row[4] ?? '').trim(),
  };
}

export async function fetchAllSheetData(
  spreadsheetId: string,
  options: { allowInteractiveFallback?: boolean } = {}
): Promise<{
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
  treatments: TreatmentRecord[];
}> {
  await ensureTabsAndHeaders(spreadsheetId, options);

  const r1 = encodeURIComponent(`${INJURIES_SHEET}!A2:M`);
  const r2 = encodeURIComponent(`${CHECKINS_SHEET}!A2:F`);
  const r3 = encodeURIComponent(`${TREATMENTS_SHEET}!A2:E`);
  const resp = await googleFetch<{
    valueRanges?: Array<{ values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?ranges=${r1}&ranges=${r2}&ranges=${r3}`,
    {},
    options
  );

  const injuryRows = resp.valueRanges?.[0]?.values ?? [];
  const checkInRows = resp.valueRanges?.[1]?.values ?? [];
  const treatmentRows = resp.valueRanges?.[2]?.values ?? [];

  const injuries = injuryRows
    .map((row, idx) => rowToInjury(row, idx + 2))
    .filter((item): item is InjuryRecord => item !== null);
  const checkIns = checkInRows
    .map(rowToCheckIn)
    .filter((item): item is CheckInRecord => item !== null);
  const treatments = treatmentRows
    .map(rowToTreatment)
    .filter((item): item is TreatmentRecord => item !== null);

  return { injuries, checkIns, treatments };
}

export async function appendInjuryRow(spreadsheetId: string, injury: InjuryRecord): Promise<void> {
  const range = encodeURIComponent(`${INJURIES_SHEET}!A:M`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [injuryToRow(injury)] }),
    },
    { allowInteractiveFallback: true }
  );
}

export async function appendGuestImportBatch(
  spreadsheetId: string,
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[],
  treatments: TreatmentRecord[] = []
): Promise<void> {
  if (injuries.length > 0) {
    const range = encodeURIComponent(`${INJURIES_SHEET}!A:M`);
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: injuries.map(injuryToRow) }),
      },
      { allowInteractiveFallback: true }
    );
  }
  if (checkIns.length > 0) {
    const range = encodeURIComponent(`${CHECKINS_SHEET}!A:F`);
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: checkIns.map(checkInToRow) }),
      },
      { allowInteractiveFallback: true }
    );
  }
  if (treatments.length > 0) {
    await ensureTabsAndHeaders(spreadsheetId, { allowInteractiveFallback: true });
    const range = encodeURIComponent(`${TREATMENTS_SHEET}!A:E`);
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: treatments.map(treatmentToRow) }),
      },
      { allowInteractiveFallback: true }
    );
  }
}

export async function updateInjuryRow(spreadsheetId: string, injury: InjuryRecord): Promise<void> {
  const idColRange = encodeURIComponent(`${INJURIES_SHEET}!A:A`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${idColRange}`,
    {},
    { allowInteractiveFallback: true }
  );
  const rows = resp.values ?? [];
  const rowIndex = rows.findIndex((r) => (r[0] ?? '').trim() === injury.id);
  if (rowIndex < 1) {
    await appendInjuryRow(spreadsheetId, injury);
    return;
  }

  const sheetRowNum = rowIndex + 1;
  const targetRange = encodeURIComponent(`${INJURIES_SHEET}!A${sheetRowNum}:M${sheetRowNum}`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${targetRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [injuryToRow(injury)] }),
    },
    { allowInteractiveFallback: true }
  );
}

/**
 * Safely backfills auto-resolved `(posX, posY, posZ)` (and generated `id` if blank)
 * onto an existing Google Sheet row without ever creating duplicate rows.
 */
export async function backfillInjuryRowInSheet(
  spreadsheetId: string,
  injury: InjuryRecord
): Promise<boolean> {
  const range = encodeURIComponent(`${INJURIES_SHEET}!A:C`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
    {},
    { allowInteractiveFallback: false }
  );
  const rows = resp.values ?? [];

  let rowIndex = rows.findIndex((r, i) => i >= 1 && (r[0] ?? '').trim() === injury.id);

  // If the Sheet row had a blank ID, match by synthesized sheet row number or bodyPart + date
  if (rowIndex < 1 && injury.id.startsWith('pin_sheet_')) {
    const candidateNum = Number(injury.id.replace('pin_sheet_', ''));
    if (Number.isInteger(candidateNum) && candidateNum >= 2 && candidateNum <= rows.length) {
      const candidateRow = rows[candidateNum - 1];
      if (
        !(candidateRow?.[0] ?? '').trim() &&
        (candidateRow?.[2] ?? '').trim().toLowerCase() === injury.bodyPart.toLowerCase()
      ) {
        rowIndex = candidateNum - 1;
      }
    }
  }

  if (rowIndex < 1) {
    rowIndex = rows.findIndex(
      (r, i) =>
        i >= 1 &&
        !(r[0] ?? '').trim() &&
        (r[2] ?? '').trim().toLowerCase() === injury.bodyPart.toLowerCase() &&
        (r[1] ?? '').trim() === injury.date
    );
  }

  if (rowIndex < 1) return false;

  const sheetRowNum = rowIndex + 1;
  const targetRange = encodeURIComponent(`${INJURIES_SHEET}!A${sheetRowNum}:M${sheetRowNum}`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${targetRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [injuryToRow(injury)] }),
    },
    { allowInteractiveFallback: false }
  );
  return true;
}

export async function deleteInjuryAndCheckIns(
  spreadsheetId: string,
  injuryId: string
): Promise<void> {
  const { injuriesSheetId, checkInsSheetId, treatmentsSheetId } = await ensureTabsAndHeaders(
    spreadsheetId,
    { allowInteractiveFallback: true }
  );
  const r1 = encodeURIComponent(`${INJURIES_SHEET}!A:A`);
  const r2 = encodeURIComponent(`${CHECKINS_SHEET}!B:B`);
  const r3 = encodeURIComponent(`${TREATMENTS_SHEET}!B:B`);
  const resp = await googleFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?ranges=${r1}&ranges=${r2}&ranges=${r3}`,
    {},
    { allowInteractiveFallback: true }
  );

  const injuryIds = resp.valueRanges?.[0]?.values ?? [];
  const checkInInjuryIds = resp.valueRanges?.[1]?.values ?? [];
  const treatmentInjuryIds = resp.valueRanges?.[2]?.values ?? [];

  const requests: Array<Record<string, unknown>> = [];

  // Delete matching Treatments bottom-to-top
  for (let i = treatmentInjuryIds.length - 1; i >= 1; i--) {
    if ((treatmentInjuryIds[i]?.[0] ?? '').trim() === injuryId) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: treatmentsSheetId,
            dimension: 'ROWS',
            startIndex: i,
            endIndex: i + 1,
          },
        },
      });
    }
  }

  // Delete matching CheckIns bottom-to-top
  for (let i = checkInInjuryIds.length - 1; i >= 1; i--) {
    if ((checkInInjuryIds[i]?.[0] ?? '').trim() === injuryId) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: checkInsSheetId,
            dimension: 'ROWS',
            startIndex: i,
            endIndex: i + 1,
          },
        },
      });
    }
  }

  // Delete matching Injury row bottom-to-top
  for (let i = injuryIds.length - 1; i >= 1; i--) {
    if ((injuryIds[i]?.[0] ?? '').trim() === injuryId) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: injuriesSheetId,
            dimension: 'ROWS',
            startIndex: i,
            endIndex: i + 1,
          },
        },
      });
    }
  }

  if (requests.length > 0) {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      },
      { allowInteractiveFallback: true }
    );
  }
}

export async function appendCheckInRow(
  spreadsheetId: string,
  checkIn: CheckInRecord
): Promise<void> {
  const range = encodeURIComponent(`${CHECKINS_SHEET}!A:F`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [checkInToRow(checkIn)] }),
    },
    { allowInteractiveFallback: true }
  );
}

export async function deleteCheckInRow(
  spreadsheetId: string,
  checkInId: string
): Promise<void> {
  const { checkInsSheetId } = await ensureTabsAndHeaders(spreadsheetId, {
    allowInteractiveFallback: true,
  });
  const colRange = encodeURIComponent(`${CHECKINS_SHEET}!A:A`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${colRange}`,
    {},
    { allowInteractiveFallback: true }
  );
  const rows = resp.values ?? [];
  const idx = rows.findIndex((r, i) => i >= 1 && (r[0] ?? '').trim() === checkInId);
  if (idx < 1) return;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: checkInsSheetId,
                dimension: 'ROWS',
                startIndex: idx,
                endIndex: idx + 1,
              },
            },
          },
        ],
      }),
    },
    { allowInteractiveFallback: true }
  );
}

export async function appendTreatmentRow(
  spreadsheetId: string,
  treatment: TreatmentRecord
): Promise<void> {
  await ensureTabsAndHeaders(spreadsheetId, { allowInteractiveFallback: true });
  const range = encodeURIComponent(`${TREATMENTS_SHEET}!A:E`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [treatmentToRow(treatment)] }),
    },
    { allowInteractiveFallback: true }
  );
}

export async function deleteTreatmentRow(
  spreadsheetId: string,
  treatmentId: string
): Promise<void> {
  const { treatmentsSheetId } = await ensureTabsAndHeaders(spreadsheetId, {
    allowInteractiveFallback: true,
  });
  const colRange = encodeURIComponent(`${TREATMENTS_SHEET}!A:A`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${colRange}`,
    {},
    { allowInteractiveFallback: true }
  );
  const rows = resp.values ?? [];
  const idx = rows.findIndex((r, i) => i >= 1 && (r[0] ?? '').trim() === treatmentId);
  if (idx < 1) return;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: treatmentsSheetId,
                dimension: 'ROWS',
                startIndex: idx,
                endIndex: idx + 1,
              },
            },
          },
        ],
      }),
    },
    { allowInteractiveFallback: true }
  );
}

export function getSpreadsheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
}
