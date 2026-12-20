import { AnatomyLayer } from '../lib/anatomyNaming';
import { CheckInRecord, InjuryRecord, InjuryStatus } from '../types/injury';

export const SPREADSHEET_TITLE = 'Kinetic3D_Injury_Log';
export const INJURIES_SHEET = 'Injuries';
export const CHECKINS_SHEET = 'CheckIns';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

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
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let gisLoadPromise: Promise<void> | null = null;
let sheetMetaCache: {
  spreadsheetId: string;
  injuriesSheetId: number;
  checkInsSheetId: number;
} | null = null;

export function getConfiguredGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isGoogleAuthConfigured(): boolean {
  return getConfiguredGoogleClientId().length > 0;
}

export function hasValidAccessToken(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 60_000);
}

export function clearAccessToken(): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken);
    } catch {
      // ignore revoke errors
    }
  }
  accessToken = null;
  tokenExpiresAt = 0;
  sheetMetaCache = null;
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
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services')), {
        once: true,
      });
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
 * Triggers Google Identity Services OAuth 2.0 popup requesting ONLY drive.file scope.
 */
export async function requestGoogleAccessToken(prompt: '' | 'consent' | 'select_account' = ''): Promise<string> {
  const clientId = getConfiguredGoogleClientId();
  if (!clientId) {
    throw new Error('VITE_GOOGLE_CLIENT_ID is not configured in .env.local.');
  }

  await loadGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services failed to initialize.');
  }

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
          return;
        }
        accessToken = resp.access_token;
        const expiresInSec = resp.expires_in ?? 3500;
        tokenExpiresAt = Date.now() + expiresInSec * 1000;
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || 'Google sign-in popup was closed before completing.'));
      },
    });

    client.requestAccessToken({ prompt });
  });
}

async function googleFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (!hasValidAccessToken() || !accessToken) {
    throw new AuthExpiredError();
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    accessToken = null;
    tokenExpiresAt = 0;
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
    return { spreadsheetId: existing.id, created: false };
  }

  // Create fresh two-tab spreadsheet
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
      ],
    }),
  });

  const injuriesTab = created.sheets.find((s) => s.properties.title === INJURIES_SHEET);
  const checkInsTab = created.sheets.find((s) => s.properties.title === CHECKINS_SHEET);
  sheetMetaCache = {
    spreadsheetId: created.spreadsheetId,
    injuriesSheetId: injuriesTab?.properties.sheetId ?? 0,
    checkInsSheetId: checkInsTab?.properties.sheetId ?? 1,
  };

  // Write standardized header rows to both tabs
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${created.spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `${INJURIES_SHEET}!A1:M1`, values: [INJURIES_HEADERS] },
          { range: `${CHECKINS_SHEET}!A1:F1`, values: [CHECKINS_HEADERS] },
        ],
      }),
    }
  );

  return { spreadsheetId: created.spreadsheetId, created: true };
}

async function ensureTabsAndHeaders(spreadsheetId: string): Promise<{
  injuriesSheetId: number;
  checkInsSheetId: number;
}> {
  if (sheetMetaCache && sheetMetaCache.spreadsheetId === spreadsheetId) {
    return {
      injuriesSheetId: sheetMetaCache.injuriesSheetId,
      checkInsSheetId: sheetMetaCache.checkInsSheetId,
    };
  }

  const meta = await googleFetch<{
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`
  );

  let injuriesTab = meta.sheets.find((s) => s.properties.title === INJURIES_SHEET);
  let checkInsTab = meta.sheets.find((s) => s.properties.title === CHECKINS_SHEET);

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

  if (requests.length > 0) {
    const updated = await googleFetch<{
      replies: Array<{ addSheet?: { properties: { sheetId: number; title: string } } }>;
    }>(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });

    for (const reply of updated.replies ?? []) {
      const props = reply.addSheet?.properties;
      if (props?.title === INJURIES_SHEET) injuriesTab = { properties: props };
      if (props?.title === CHECKINS_SHEET) checkInsTab = { properties: props };
    }

    const headerUpdates: Array<{ range: string; values: string[][] }> = [];
    if (requests.some((r) => (r.addSheet as { properties: { title: string } })?.properties.title === INJURIES_SHEET)) {
      headerUpdates.push({ range: `${INJURIES_SHEET}!A1:M1`, values: [INJURIES_HEADERS] });
    }
    if (requests.some((r) => (r.addSheet as { properties: { title: string } })?.properties.title === CHECKINS_SHEET)) {
      headerUpdates.push({ range: `${CHECKINS_SHEET}!A1:F1`, values: [CHECKINS_HEADERS] });
    }
    if (headerUpdates.length > 0) {
      await googleFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
        {
          method: 'POST',
          body: JSON.stringify({ valueInputOption: 'RAW', data: headerUpdates }),
        }
      );
    }
  }

  sheetMetaCache = {
    spreadsheetId,
    injuriesSheetId: injuriesTab?.properties.sheetId ?? 0,
    checkInsSheetId: checkInsTab?.properties.sheetId ?? 1,
  };
  return {
    injuriesSheetId: sheetMetaCache.injuriesSheetId,
    checkInsSheetId: sheetMetaCache.checkInsSheetId,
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

function rowToInjury(row: string[]): InjuryRecord | null {
  const id = (row[0] ?? '').trim();
  if (!id) return null;
  const layerRaw = (row[3] ?? 'Muscle').trim();
  const layer: AnatomyLayer =
    layerRaw === 'Bone' || layerRaw === 'Joint' ? layerRaw : 'Muscle';
  const statusRaw = (row[8] ?? 'Active').trim();
  const status: InjuryStatus =
    statusRaw === 'Healing' || statusRaw === 'Resolved' ? statusRaw : 'Active';

  return {
    id,
    date: (row[1] ?? '').trim(),
    bodyPart: (row[2] ?? 'Unknown Structure').trim(),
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

export async function fetchAllSheetData(spreadsheetId: string): Promise<{
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
}> {
  const r1 = encodeURIComponent(`${INJURIES_SHEET}!A2:M`);
  const r2 = encodeURIComponent(`${CHECKINS_SHEET}!A2:F`);
  const resp = await googleFetch<{
    valueRanges?: Array<{ values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?ranges=${r1}&ranges=${r2}`
  );

  const injuryRows = resp.valueRanges?.[0]?.values ?? [];
  const checkInRows = resp.valueRanges?.[1]?.values ?? [];

  const injuries = injuryRows
    .map(rowToInjury)
    .filter((item): item is InjuryRecord => item !== null);
  const checkIns = checkInRows
    .map(rowToCheckIn)
    .filter((item): item is CheckInRecord => item !== null);

  return { injuries, checkIns };
}

export async function appendInjuryRow(spreadsheetId: string, injury: InjuryRecord): Promise<void> {
  const range = encodeURIComponent(`${INJURIES_SHEET}!A:M`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [injuryToRow(injury)] }),
    }
  );
}

export async function appendGuestImportBatch(
  spreadsheetId: string,
  injuries: InjuryRecord[],
  checkIns: CheckInRecord[]
): Promise<void> {
  if (injuries.length > 0) {
    const range = encodeURIComponent(`${INJURIES_SHEET}!A:M`);
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: injuries.map(injuryToRow) }),
      }
    );
  }
  if (checkIns.length > 0) {
    const range = encodeURIComponent(`${CHECKINS_SHEET}!A:F`);
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: checkIns.map(checkInToRow) }),
      }
    );
  }
}

export async function updateInjuryRow(spreadsheetId: string, injury: InjuryRecord): Promise<void> {
  const idColRange = encodeURIComponent(`${INJURIES_SHEET}!A:A`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${idColRange}`
  );
  const rows = resp.values ?? [];
  const rowIndex = rows.findIndex((r) => (r[0] ?? '').trim() === injury.id);
  if (rowIndex < 1) {
    // Fallback: append if not present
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
    }
  );
}

export async function deleteInjuryAndCheckIns(
  spreadsheetId: string,
  injuryId: string
): Promise<void> {
  const { injuriesSheetId, checkInsSheetId } = await ensureTabsAndHeaders(spreadsheetId);
  const r1 = encodeURIComponent(`${INJURIES_SHEET}!A:A`);
  const r2 = encodeURIComponent(`${CHECKINS_SHEET}!B:B`);
  const resp = await googleFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?ranges=${r1}&ranges=${r2}`
  );

  const injuryIds = resp.valueRanges?.[0]?.values ?? [];
  const checkInInjuryIds = resp.valueRanges?.[1]?.values ?? [];

  const requests: Array<Record<string, unknown>> = [];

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
      }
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
    }
  );
}

export async function deleteCheckInRow(
  spreadsheetId: string,
  checkInId: string
): Promise<void> {
  const { checkInsSheetId } = await ensureTabsAndHeaders(spreadsheetId);
  const colRange = encodeURIComponent(`${CHECKINS_SHEET}!A:A`);
  const resp = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${colRange}`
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
    }
  );
}

export function getSpreadsheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
}
