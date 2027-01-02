import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  Crosshair,
  ExternalLink,
  Layers,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { CameraPreset, Viewport3D } from './components/Viewport3D';
import { CalendarDayPicker, DateToolMode } from './components/CalendarDayPicker';
import { DayTimelineSlider } from './components/DayTimelineSlider';
import { InjuryForm } from './components/InjuryForm';
import { CheckInDraft, InjuryDetailPanel } from './components/InjuryDetailPanel';
import { InjuryListPanel } from './components/InjuryListPanel';
import { AnatomyHitInfo, AnatomyLayer } from './lib/anatomyNaming';
import { AnatomyPinResolver, needsCoordinateResolution } from './lib/anatomySearch';
import {
  clearDeepLinkFromUrl,
  DeepLinkIntent,
  findBestMatchingInjuryForCheckIn,
  GEMINI_GEM_INSTRUCTIONS,
  parseDeepLinkFromUrl,
} from './lib/deepLink';
import {
  computeRecoveryDurationForSheet,
  formatDisplayDate,
  getActiveAndHealingForDate,
} from './lib/injuryHistory';
import {
  BodySex,
  CheckInRecord,
  getTodayIso,
  InjuryRecord,
  InjuryStatus,
  PendingPinPlacement,
  TreatmentRecord,
} from './types/injury';
import {
  clearGuestData,
  clearSheetCache,
  loadGoogleSession,
  loadGuestData,
  loadSheetCache,
  saveGuestData,
  saveSheetCache,
} from './services/localStorageService';
import {
  appendCheckInRow,
  appendGuestImportBatch,
  appendInjuryRow,
  appendTreatmentRow,
  AuthExpiredError,
  backfillInjuryRowInSheet,
  clearAccessToken,
  deleteCheckInRow,
  deleteInjuryAndCheckIns,
  deleteTreatmentRow,
  fetchAllSheetData,
  fetchAndPersistUserEmail,
  findOrCreateSpreadsheet,
  getSpreadsheetUrl,
  hasValidAccessToken,
  isGoogleAuthConfigured,
  isTokenExpiringSoon,
  requestGoogleAccessToken,
  startProactiveRefreshTimer,
  stopProactiveRefreshTimer,
  trySilentGoogleRefresh,
  updateInjuryRow,
} from './services/googleDriveService';

const BODY_SEX_STORAGE_KEY = 'kinetic3d_body_sex_v1';

type AuthMode = 'guest' | 'google';
type DrawerHeight = 'collapsed' | 'half' | 'expanded';

export default function App() {
  // Data state
  const [injuries, setInjuries] = useState<InjuryRecord[]>([]);
  const [checkIns, setCheckIns] = useState<CheckInRecord[]>([]);
  const [treatments, setTreatments] = useState<TreatmentRecord[]>([]);

  // Auth & Sync state
  const [authMode, setAuthMode] = useState<AuthMode>('guest');
  const [spreadsheetId, setSpreadsheetId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [guestImportOffer, setGuestImportOffer] = useState<{
    injuries: InjuryRecord[];
    checkIns: CheckInRecord[];
    treatments: TreatmentRecord[];
  } | null>(null);
  const [showPrivacyModal, setShowPrivacyModal] = useState<boolean>(false);
  const [showGeminiModal, setShowGeminiModal] = useState<boolean>(false);
  const [copiedGemPrompt, setCopiedGemPrompt] = useState<boolean>(false);
  const [initialLoadDone, setInitialLoadDone] = useState<boolean>(false);

  // Anatomy surface resolver (for Gemini deep links & unpinned Sheet auto-pinning)
  const resolverRef = useRef<AnatomyPinResolver | null>(null);
  const [resolverReady, setResolverReady] = useState<boolean>(false);
  const autoPinnedIdsRef = useRef<Set<string>>(new Set());
  const [pendingDeepLink, setPendingDeepLink] = useState<DeepLinkIntent | null>(() =>
    typeof window !== 'undefined' ? parseDeepLinkFromUrl(window.location.search) : null
  );
  const [checkInDraft, setCheckInDraft] = useState<CheckInDraft | null>(null);

  // 3D Viewport & Anatomy Layer state
  const [bodySex, setBodySex] = useState<BodySex>(() => {
    try {
      const saved = localStorage.getItem(BODY_SEX_STORAGE_KEY);
      return saved === 'female' ? 'female' : 'male';
    } catch {
      return 'male';
    }
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [dateToolMode, setDateToolMode] = useState<DateToolMode>('closed');
  const [pinMode, setPinMode] = useState<boolean>(false);
  const [pendingPin, setPendingPin] = useState<PendingPinPlacement | null>(null);
  const [hoverStructure, setHoverStructure] = useState<AnatomyHitInfo | null>(null);
  const [muscleOpacity, setMuscleOpacity] = useState<number>(1.0);
  const [showBones, setShowBones] = useState<boolean>(true);
  const [showJoints, setShowJoints] = useState<boolean>(false);
  const [layersPopoverOpen, setLayersPopoverOpen] = useState<boolean>(false);
  const [cameraPreset, setCameraPreset] = useState<{ preset: CameraPreset; seq: number }>({
    preset: 'reset',
    seq: 0,
  });
  const [focusPoint, setFocusPoint] = useState<{
    x: number;
    y: number;
    z: number;
    layer?: AnatomyLayer;
    seq: number;
  } | null>(null);

  // Selection & UI mode state
  const [selectedInjuryId, setSelectedInjuryId] = useState<string | null>(null);
  const [editingInjuryId, setEditingInjuryId] = useState<string | null>(null);
  const [drawerHeight, setDrawerHeight] = useState<DrawerHeight>('collapsed');
  const [repositionState, setRepositionState] = useState<{
    injuryId: string;
    returnToEdit: boolean;
    draftPlacement: PendingPinPlacement | null;
    updateBodyPartName: boolean;
  } | null>(null);
  const [editPositionOverride, setEditPositionOverride] = useState<PendingPinPlacement | null>(
    null
  );

  const googleConfigured = isGoogleAuthConfigured();

  const handleChangeBodySex = useCallback((next: BodySex) => {
    setBodySex(next);
    try {
      localStorage.setItem(BODY_SEX_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const persistLocal = useCallback(
    (
      nextInjuries: InjuryRecord[],
      nextCheckIns: CheckInRecord[],
      nextTreatments: TreatmentRecord[],
      mode: AuthMode,
      sheetId: string | null
    ) => {
      if (mode === 'guest') {
        saveGuestData({
          injuries: nextInjuries,
          checkIns: nextCheckIns,
          treatments: nextTreatments,
        });
      } else if (sheetId) {
        saveSheetCache({
          spreadsheetId: sheetId,
          injuries: nextInjuries,
          checkIns: nextCheckIns,
          treatments: nextTreatments,
          syncedAt: new Date().toISOString(),
        });
      }
    },
    []
  );

  const syncSheetById = useCallback(
    async (sheetId: string, options: { allowInteractiveFallback?: boolean; silent?: boolean } = {}) => {
      if (!options.silent) {
        setSyncError(null);
        setSyncing(true);
      }
      try {
        const sheetData = await fetchAllSheetData(sheetId, {
          allowInteractiveFallback: options.allowInteractiveFallback,
        });
        setInjuries(sheetData.injuries);
        setCheckIns(sheetData.checkIns);
        setTreatments(sheetData.treatments);
        setSessionExpired(false);
        saveSheetCache({
          spreadsheetId: sheetId,
          injuries: sheetData.injuries,
          checkIns: sheetData.checkIns,
          treatments: sheetData.treatments,
          syncedAt: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          setSessionExpired(true);
        } else if (!options.silent) {
          setSyncError(err instanceof Error ? err.message : 'Failed to sync from Google Sheets.');
        }
      } finally {
        if (!options.silent) {
          setSyncing(false);
        }
      }
    },
    []
  );

  // Initialize from persistent Google session / cache or Guest localStorage
  useEffect(() => {
    const guest = loadGuestData();
    const cached = loadSheetCache();
    const savedSession = loadGoogleSession();
    const activeSheetId = savedSession?.spreadsheetId ?? cached?.spreadsheetId ?? null;

    if (savedSession?.connected && activeSheetId) {
      setInjuries(cached?.injuries ?? []);
      setCheckIns(cached?.checkIns ?? []);
      setTreatments(cached?.treatments ?? []);
      setSpreadsheetId(activeSheetId);
      setAuthMode('google');
      setSessionExpired(false); // Optimistic while restoring/refreshing silently

      let cancelled = false;
      const restore = async () => {
        if (hasValidAccessToken()) {
          startProactiveRefreshTimer(
            () => {
              setSessionExpired(false);
              void syncSheetById(activeSheetId, { silent: true });
            },
            () => setSessionExpired(true)
          );
          await syncSheetById(activeSheetId, { silent: true });
          if (!cancelled) setInitialLoadDone(true);
          return;
        }
        const refreshed = await trySilentGoogleRefresh();
        if (cancelled) return;
        if (refreshed) {
          startProactiveRefreshTimer(
            () => {
              setSessionExpired(false);
              void syncSheetById(activeSheetId, { silent: true });
            },
            () => setSessionExpired(true)
          );
          await syncSheetById(activeSheetId, { silent: true });
        } else {
          setSessionExpired(true);
        }
        if (!cancelled) setInitialLoadDone(true);
      };

      void restore();
      return () => {
        cancelled = true;
        stopProactiveRefreshTimer();
      };
    }

    if (cached && cached.injuries.length > 0 && guest.injuries.length === 0) {
      setInjuries(cached.injuries);
      setCheckIns(cached.checkIns);
      setTreatments(cached.treatments);
      setSpreadsheetId(cached.spreadsheetId);
      setAuthMode('google');
      setSessionExpired(true);
    } else {
      setInjuries(guest.injuries);
      setCheckIns(guest.checkIns);
      setTreatments(guest.treatments);
      setAuthMode('guest');
    }
    setInitialLoadDone(true);
  }, [syncSheetById]);

  // Auto-refresh token & Sheet whenever the user returns to the app tab/PWA
  useEffect(() => {
    if (authMode !== 'google' || !spreadsheetId) return;

    const handleVisibility = async () => {
      if (document.visibilityState !== 'visible') return;
      if (isTokenExpiringSoon()) {
        const ok = await trySilentGoogleRefresh();
        if (ok) {
          setSessionExpired(false);
          await syncSheetById(spreadsheetId, { silent: true });
        } else {
          setSessionExpired(true);
        }
      } else {
        await syncSheetById(spreadsheetId, { silent: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [authMode, spreadsheetId, syncSheetById]);

  // Sign in or reconnect with Google OAuth (drive.file only)
  const handleGoogleSignIn = async (isReconnect = false) => {
    setSyncError(null);
    setSyncing(true);
    try {
      await requestGoogleAccessToken(isReconnect ? '' : 'select_account');
      setSessionExpired(false);

      // Fetch user email strictly as a local hint for future silent refreshes
      void fetchAndPersistUserEmail();

      const { spreadsheetId: sheetId } = await findOrCreateSpreadsheet();
      setSpreadsheetId(sheetId);

      const sheetData = await fetchAllSheetData(sheetId);
      setInjuries(sheetData.injuries);
      setCheckIns(sheetData.checkIns);
      setTreatments(sheetData.treatments);
      setAuthMode('google');
      saveSheetCache({
        spreadsheetId: sheetId,
        injuries: sheetData.injuries,
        checkIns: sheetData.checkIns,
        treatments: sheetData.treatments,
        syncedAt: new Date().toISOString(),
      });

      startProactiveRefreshTimer(
        () => {
          setSessionExpired(false);
          void syncSheetById(sheetId, { silent: true });
        },
        () => setSessionExpired(true)
      );

      // Offer to import local Guest Mode pins if any exist
      const localGuest = loadGuestData();
      if (localGuest.injuries.length > 0) {
        setGuestImportOffer(localGuest);
      }
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setSessionExpired(true);
      } else {
        setSyncError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleRefreshSheet = async () => {
    if (authMode !== 'google' || !spreadsheetId) return;
    await syncSheetById(spreadsheetId, { allowInteractiveFallback: true });
  };

  const handleSignOut = () => {
    clearAccessToken();
    clearSheetCache();
    setAuthMode('guest');
    setSpreadsheetId(null);
    setSessionExpired(false);
    setGuestImportOffer(null);
    setSelectedInjuryId(null);
    setEditingInjuryId(null);
    const guest = loadGuestData();
    setInjuries(guest.injuries);
    setCheckIns(guest.checkIns);
    setTreatments(guest.treatments);
  };

  const handleImportGuestPins = async () => {
    if (!guestImportOffer || !spreadsheetId) return;
    setSaving(true);
    setSyncError(null);
    try {
      await appendGuestImportBatch(
        spreadsheetId,
        guestImportOffer.injuries,
        guestImportOffer.checkIns,
        guestImportOffer.treatments
      );
      const mergedInjuries = [...injuries, ...guestImportOffer.injuries];
      const mergedCheckIns = [...checkIns, ...guestImportOffer.checkIns];
      const mergedTreatments = [...treatments, ...guestImportOffer.treatments];
      setInjuries(mergedInjuries);
      setCheckIns(mergedCheckIns);
      setTreatments(mergedTreatments);
      persistLocal(mergedInjuries, mergedCheckIns, mergedTreatments, 'google', spreadsheetId);
      clearGuestData();
      setGuestImportOffer(null);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setSessionExpired(true);
      } else {
        setSyncError(err instanceof Error ? err.message : 'Failed to import guest pins.');
      }
    } finally {
      setSaving(false);
    }
  };

  // Wrapper for write operations to catch 1-hour OAuth expiry cleanly
  const runWrite = async (fn: () => Promise<void>) => {
    setSaving(true);
    setSyncError(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setSessionExpired(true);
      } else {
        setSyncError(err instanceof Error ? err.message : 'Failed to save changes.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDateToolMode = useCallback(() => {
    setDateToolMode((prev) =>
      prev === 'closed' ? 'calendar' : prev === 'calendar' ? 'slider' : 'closed'
    );
  }, []);

  const handleCloseDateTool = useCallback(() => {
    setDateToolMode('closed');
  }, []);

  // Pin Placement & CRUD handlers
  const handleTogglePinMode = () => {
    setPinMode((prev) => {
      const next = !prev;
      if (next) {
        setSelectedInjuryId(null);
        setEditingInjuryId(null);
        setPendingPin(null);
        setDateToolMode('closed');
        setDrawerHeight('collapsed'); // Unobstructed mobile body for tapping
      } else {
        setPendingPin(null);
      }
      return next;
    });
  };

  // Option 1: Consume Gemini Chat / Gem deep links (?add=1&... or ?checkin=1&...)
  useEffect(() => {
    if (!pendingDeepLink || !resolverReady) return;
    if (pendingDeepLink.type === 'checkin' && !initialLoadDone) return;

    const resolver = resolverRef.current;
    if (!resolver) return;

    const intent = pendingDeepLink;
    setPendingDeepLink(null);
    clearDeepLinkFromUrl();

    if (intent.type === 'checkin') {
      const match = findBestMatchingInjuryForCheckIn(injuries, intent);
      if (match) {
        setPinMode(false);
        setPendingPin(null);
        setEditingInjuryId(null);
        setSelectedDate(null);
        setSelectedInjuryId(match.id);
        setCheckInDraft((prev) => ({
          date: intent.date,
          severity: intent.severity,
          status: intent.status,
          notes: intent.notes,
          fromGemini: true,
          seq: (prev?.seq ?? 0) + 1,
        }));
        setDrawerHeight('half');
        setFocusPoint((prev) => ({
          x: match.posX,
          y: match.posY,
          z: match.posZ,
          layer: match.layer,
          seq: (prev?.seq ?? 0) + 1,
        }));
        return;
      }
      // No existing injury matched -> fall through gracefully to pre-filled New Pin
    }

    const bodyPartQuery = intent.bodyPart ?? '';
    if (!bodyPartQuery) return;
    const resolved = resolver(
      bodyPartQuery,
      intent.type === 'add' ? intent.layer : undefined,
      intent.type === 'add' ? intent.remarks : intent.notes
    );

    const nextPending: PendingPinPlacement = {
      bodyPart: resolved?.displayName ?? bodyPartQuery,
      rawMeshName: resolved?.rawName ?? '',
      layer: resolved?.layer ?? (intent.type === 'add' ? intent.layer : undefined) ?? 'Muscle',
      posX: resolved?.posX ?? 0,
      posY: resolved?.posY ?? 0.92,
      posZ: resolved?.posZ ?? 0.1,
      prefill: {
        date: intent.date,
        nature: intent.type === 'add' ? intent.nature : undefined,
        severity: intent.severity,
        duration: intent.type === 'add' ? intent.duration : undefined,
        skillTag: intent.type === 'add' ? intent.skillTag : undefined,
        status: intent.status,
        remarks: intent.type === 'add' ? intent.remarks : intent.notes,
        fromGemini: true,
      },
    };

    setSelectedDate(null);
    setSelectedInjuryId(null);
    setEditingInjuryId(null);
    setCheckInDraft(null);
    setPinMode(true);
    setPendingPin(nextPending);
    setDrawerHeight('half');
    setFocusPoint((prev) => ({
      x: nextPending.posX,
      y: nextPending.posY,
      z: nextPending.posZ,
      layer: nextPending.layer,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, [pendingDeepLink, resolverReady, initialLoadDone, injuries]);

  // Option 2: Auto-pin any injury rows missing (posX, posY, posZ) (e.g. added via Gemini in Sheets)
  useEffect(() => {
    if (!resolverReady || injuries.length === 0) return;
    const resolver = resolverRef.current;
    if (!resolver) return;

    const updatedMap = new Map<string, InjuryRecord>();
    for (const inj of injuries) {
      if (!needsCoordinateResolution(inj)) continue;
      if (autoPinnedIdsRef.current.has(inj.id)) continue;
      autoPinnedIdsRef.current.add(inj.id);

      const resolved = resolver(inj.bodyPart, inj.layer, inj.remarks);
      if (!resolved) continue;

      updatedMap.set(inj.id, {
        ...inj,
        layer: resolved.layer,
        posX: resolved.posX,
        posY: resolved.posY,
        posZ: resolved.posZ,
      });
    }

    if (updatedMap.size === 0) return;

    const nextInjuries = injuries.map((inj) => updatedMap.get(inj.id) ?? inj);
    setInjuries(nextInjuries);
    persistLocal(nextInjuries, checkIns, treatments, authMode, spreadsheetId);

    if (authMode === 'google' && spreadsheetId && hasValidAccessToken()) {
      for (const updated of updatedMap.values()) {
        void backfillInjuryRowInSheet(spreadsheetId, updated).catch((err) => {
          console.warn('Could not backfill auto-pinned row:', err);
        });
      }
    }
  }, [injuries, resolverReady, authMode, spreadsheetId, checkIns, treatments, persistLocal]);

  const handleResolverReady = useCallback((resolver: AnatomyPinResolver) => {
    resolverRef.current = resolver;
    setResolverReady(true);
  }, []);

  const handleCopyGemPrompt = async () => {
    try {
      await navigator.clipboard.writeText(GEMINI_GEM_INSTRUCTIONS);
      setCopiedGemPrompt(true);
      window.setTimeout(() => setCopiedGemPrompt(false), 2000);
    } catch {
      // Fallback: ignore if clipboard blocked
    }
  };

  const withAutoDuration = (
    existing: InjuryRecord,
    nextStatus: InjuryStatus,
    resolvedDateIso?: string
  ): InjuryRecord => {
    if (nextStatus === 'Resolved') {
      if (existing.status !== 'Resolved' || !existing.duration.trim()) {
        return {
          ...existing,
          status: nextStatus,
          duration: computeRecoveryDurationForSheet(
            existing.date,
            resolvedDateIso ?? getTodayIso()
          ),
        };
      }
      return { ...existing, status: nextStatus };
    }
    if (existing.status === 'Resolved') {
      return { ...existing, status: nextStatus, duration: '' };
    }
    return { ...existing, status: nextStatus };
  };

  const handleStartReposition = (injuryId: string, returnToEdit: boolean) => {
    const target = injuries.find((i) => i.id === injuryId);
    if (!target) return;
    setPinMode(false);
    setPendingPin(null);
    setCheckInDraft(null);
    setDateToolMode('closed');
    setRepositionState({
      injuryId,
      returnToEdit,
      draftPlacement: null,
      updateBodyPartName: false,
    });
    setDrawerHeight('collapsed'); // Fullscreen 3D body for precise thumb placement
    setFocusPoint((prev) => ({
      x: target.posX,
      y: target.posY,
      z: target.posZ,
      layer: target.layer,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleCancelReposition = () => {
    const returnToEdit = repositionState?.returnToEdit ?? false;
    setRepositionState(null);
    setDrawerHeight(returnToEdit ? 'expanded' : 'half');
  };

  const handleConfirmReposition = async () => {
    if (!repositionState?.draftPlacement) return;
    const existing = injuries.find((i) => i.id === repositionState.injuryId);
    if (!existing) {
      setRepositionState(null);
      return;
    }
    const placement = repositionState.draftPlacement;
    const updated: InjuryRecord = {
      ...existing,
      layer: placement.layer,
      posX: placement.posX,
      posY: placement.posY,
      posZ: placement.posZ,
      bodyPart: repositionState.updateBodyPartName ? placement.bodyPart : existing.bodyPart,
    };
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await updateInjuryRow(spreadsheetId, updated);
      }
      const nextInjuries = injuries.map((i) => (i.id === updated.id ? updated : i));
      setInjuries(nextInjuries);
      persistLocal(nextInjuries, checkIns, treatments, authMode, spreadsheetId);
      setRepositionState(null);
      setSelectedInjuryId(updated.id);
      setDrawerHeight('half');
    });
  };

  const handlePlacePin = (placement: PendingPinPlacement) => {
    if (repositionState) {
      if (repositionState.returnToEdit) {
        setEditPositionOverride(placement);
        setRepositionState(null);
        setDrawerHeight('expanded');
      } else {
        setRepositionState((prev) => (prev ? { ...prev, draftPlacement: placement } : null));
      }
      return;
    }

    setPendingPin((prev) => ({
      ...placement,
      // Preserve Gemini pre-filled form data when nudging the pin position on the 3D body
      prefill: prev?.prefill,
    }));
    setSelectedInjuryId(null);
    setEditingInjuryId(null);
    setCheckInDraft(null);
    setDrawerHeight('expanded');
  };

  const handleCreateInjury = async (record: InjuryRecord) => {
    const normalized =
      record.status === 'Resolved' && !record.duration.trim()
        ? { ...record, duration: computeRecoveryDurationForSheet(record.date, getTodayIso()) }
        : record;
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await appendInjuryRow(spreadsheetId, normalized);
      }
      const nextInjuries = [...injuries, normalized];
      setInjuries(nextInjuries);
      persistLocal(nextInjuries, checkIns, treatments, authMode, spreadsheetId);
      setPendingPin(null);
      setPinMode(false);
      setSelectedInjuryId(normalized.id);
      setDrawerHeight('half');
    });
  };

  const handleUpdateInjury = async (updated: InjuryRecord) => {
    const prev = injuries.find((i) => i.id === updated.id);
    const finalized = prev ? withAutoDuration(prev, updated.status) : updated;
    const recordToSave: InjuryRecord = {
      ...updated,
      duration: finalized.duration,
    };
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await updateInjuryRow(spreadsheetId, recordToSave);
      }
      const nextInjuries = injuries.map((i) => (i.id === recordToSave.id ? recordToSave : i));
      setInjuries(nextInjuries);
      persistLocal(nextInjuries, checkIns, treatments, authMode, spreadsheetId);
      setEditingInjuryId(null);
      setEditPositionOverride(null);
      setSelectedInjuryId(recordToSave.id);
    });
  };

  const handleQuickStatusChange = async (injury: InjuryRecord, status: InjuryStatus) => {
    const updated = withAutoDuration(injury, status);
    await handleUpdateInjury(updated);
  };

  const handleDeleteInjury = async (injuryId: string) => {
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await deleteInjuryAndCheckIns(spreadsheetId, injuryId);
      }
      const nextInjuries = injuries.filter((i) => i.id !== injuryId);
      const nextCheckIns = checkIns.filter((c) => c.injuryId !== injuryId);
      const nextTreatments = treatments.filter((t) => t.injuryId !== injuryId);
      setInjuries(nextInjuries);
      setCheckIns(nextCheckIns);
      setTreatments(nextTreatments);
      persistLocal(nextInjuries, nextCheckIns, nextTreatments, authMode, spreadsheetId);
      setSelectedInjuryId(null);
      setEditingInjuryId(null);
    });
  };

  const handleAddCheckIn = async (injury: InjuryRecord, checkIn: CheckInRecord) => {
    await runWrite(async () => {
      const baseParent = withAutoDuration(injury, checkIn.status, checkIn.date);
      const updatedParent: InjuryRecord = {
        ...baseParent,
        severity: checkIn.severity,
        status: checkIn.status,
      };
      if (authMode === 'google' && spreadsheetId) {
        await appendCheckInRow(spreadsheetId, checkIn);
        await updateInjuryRow(spreadsheetId, updatedParent);
      }
      const nextCheckIns = [...checkIns, checkIn];
      const nextInjuries = injuries.map((i) => (i.id === injury.id ? updatedParent : i));
      setCheckIns(nextCheckIns);
      setInjuries(nextInjuries);
      persistLocal(nextInjuries, nextCheckIns, treatments, authMode, spreadsheetId);
    });
  };

  const handleDeleteCheckIn = async (checkInId: string) => {
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await deleteCheckInRow(spreadsheetId, checkInId);
      }
      const nextCheckIns = checkIns.filter((c) => c.checkInId !== checkInId);
      setCheckIns(nextCheckIns);
      persistLocal(injuries, nextCheckIns, treatments, authMode, spreadsheetId);
    });
  };

  const handleAddTreatment = async (treatment: TreatmentRecord) => {
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await appendTreatmentRow(spreadsheetId, treatment);
      }
      const nextTreatments = [...treatments, treatment];
      setTreatments(nextTreatments);
      persistLocal(injuries, checkIns, nextTreatments, authMode, spreadsheetId);
    });
  };

  const handleDeleteTreatment = async (treatmentId: string) => {
    await runWrite(async () => {
      if (authMode === 'google' && spreadsheetId) {
        await deleteTreatmentRow(spreadsheetId, treatmentId);
      }
      const nextTreatments = treatments.filter((t) => t.treatmentId !== treatmentId);
      setTreatments(nextTreatments);
      persistLocal(injuries, checkIns, nextTreatments, authMode, spreadsheetId);
    });
  };

  const handleSelectInjury = (injury: InjuryRecord) => {
    setPinMode(false);
    setPendingPin(null);
    setEditingInjuryId(null);
    setSelectedInjuryId(injury.id);
    setDrawerHeight('half');
    setFocusPoint((prev) => ({
      x: injury.posX,
      y: injury.posY,
      z: injury.posZ,
      layer: injury.layer,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleSelectDate = useCallback((dateIso: string | null) => {
    setSelectedDate(dateIso);
    setSelectedInjuryId(null);
    setEditingInjuryId(null);
  }, []);

  const handleSelectInjuryById = (id: string) => {
    const found = injuries.find((i) => i.id === id);
    if (found) handleSelectInjury(found);
  };

  const triggerCamera = (preset: CameraPreset) => {
    setCameraPreset((prev) => ({ preset, seq: prev.seq + 1 }));
  };

  const visibleInjuries = selectedDate
    ? getActiveAndHealingForDate(injuries, checkIns, selectedDate)
    : injuries;

  const selectedInjury = injuries.find((i) => i.id === selectedInjuryId) ?? null;
  const editingInjury = injuries.find((i) => i.id === editingInjuryId) ?? null;
  const selectedCheckIns = selectedInjury
    ? checkIns.filter((c) => c.injuryId === selectedInjury.id)
    : [];
  const selectedTreatments = selectedInjury
    ? treatments.filter((t) => t.injuryId === selectedInjury.id)
    : [];

  const activeCount = visibleInjuries.filter((i) => i.status === 'Active').length;
  const healingCount = visibleInjuries.filter((i) => i.status === 'Healing').length;

  const mobileDrawerHeightClass =
    drawerHeight === 'expanded'
      ? 'h-[82%]'
      : drawerHeight === 'half'
      ? 'h-[50%]'
      : 'h-[58px] overflow-hidden';

  const cycleDrawer = () => {
    setDrawerHeight((prev) =>
      prev === 'collapsed' ? 'half' : prev === 'half' ? 'expanded' : 'collapsed'
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#f5f1eb] text-stone-900 md:flex-row">
      {/* Main 3D Warm Studio Clay Viewport */}
      <main className="relative h-full w-full flex-1 md:order-2">
        <Viewport3D
          bodySex={bodySex}
          injuries={visibleInjuries}
          selectedInjuryId={selectedInjuryId}
          repositioningInjuryId={repositionState?.injuryId ?? null}
          pinMode={pinMode}
          pendingPin={repositionState?.draftPlacement ?? pendingPin}
          muscleOpacity={muscleOpacity}
          showBones={showBones}
          showJoints={showJoints}
          cameraPreset={cameraPreset}
          focusPoint={focusPoint}
          onPlacePin={handlePlacePin}
          onSelectInjury={handleSelectInjuryById}
          onHoverStructure={setHoverStructure}
          onResolverReady={handleResolverReady}
        />

        {/* Top-Left: Pin Placement Mode Toggle + Calendar Day-View Picker */}
        <div className="absolute left-3 top-3 z-20 flex flex-col items-start gap-2 sm:left-4 sm:top-4">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleTogglePinMode}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur-md transition sm:gap-2 sm:px-3.5 sm:py-2 ${
                pinMode
                  ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : 'border-stone-200/90 bg-white/90 text-stone-900 hover:bg-white'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">{pinMode ? 'Tap Body' : 'Pin'}</span>
              <span className="hidden sm:inline">
                {pinMode ? 'Pin Mode Active — Tap Body' : 'Place Injury Pin'}
              </span>
            </button>

            <CalendarDayPicker
              mode={dateToolMode}
              selectedDate={selectedDate}
              injuries={injuries}
              checkIns={checkIns}
              onToggleMode={handleToggleDateToolMode}
              onCloseCalendar={handleCloseDateTool}
              onSelectDate={handleSelectDate}
            />
          </div>

          {dateToolMode === 'slider' && !pinMode && !repositionState && (
            <DayTimelineSlider
              selectedDate={selectedDate}
              injuries={injuries}
              checkIns={checkIns}
              treatments={treatments}
              activeCount={activeCount}
              healingCount={healingCount}
              onSelectDate={handleSelectDate}
            />
          )}

          {pinMode && hoverStructure && (
            <div className="pointer-events-none max-w-[260px] rounded-xl border border-blue-200 bg-white/95 px-3 py-1.5 text-xs shadow-sm backdrop-blur-md">
              <p className="font-semibold text-stone-900">{hoverStructure.displayName}</p>
              <p className="text-[10px] text-blue-600">
                {hoverStructure.layer} layer · Click to drop pin
              </p>
            </div>
          )}
        </div>

        {/* Top-Right: Camera Presets + Collapsible Anatomy Layers Popover */}
        <div className="absolute right-3 top-3 z-20 flex flex-col items-end gap-2 sm:right-4 sm:top-4">
          <div className="flex items-center gap-0.5 rounded-xl border border-stone-200/90 bg-white/90 p-1 shadow-xs backdrop-blur-md sm:gap-1">
            {(
              [
                ['front', 'Front', false],
                ['back', 'Back', false],
                ['left', 'L', true],
                ['right', 'R', true],
                ['upper', 'Upper', false],
              ] as Array<[CameraPreset, string, boolean]>
            ).map(([key, label, desktopOnly]) => (
              <button
                key={key}
                type="button"
                onClick={() => triggerCamera(key)}
                className={`${
                  desktopOnly ? 'hidden sm:inline-block' : ''
                } rounded-lg px-2 py-1 text-[11px] font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 sm:px-2.5 sm:text-xs`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => triggerCamera('reset')}
              title="Reset Camera"
              className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-stone-200" />
            <button
              type="button"
              onClick={() => setLayersPopoverOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition sm:text-xs ${
                layersPopoverOpen
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Layers</span>
            </button>
          </div>

          {layersPopoverOpen && (
            <div className="w-64 rounded-2xl border border-stone-200 bg-white/95 p-3.5 shadow-lg backdrop-blur-md">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                Body Model
              </p>
              <div className="mb-3 grid grid-cols-2 rounded-xl border border-stone-200 bg-stone-100/80 p-0.5">
                {(['male', 'female'] as BodySex[]).map((sex) => (
                  <button
                    key={sex}
                    type="button"
                    onClick={() => handleChangeBodySex(sex)}
                    className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                      bodySex === sex
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    {sex}
                  </button>
                ))}
              </div>

              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                Anatomy Layers
              </p>

              <div className="mb-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-stone-700">Muscle Opacity</span>
                  <span className="font-mono text-stone-500">
                    {Math.round(muscleOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(muscleOpacity * 100)}
                  onChange={(e) => setMuscleOpacity(Number(e.target.value) / 100)}
                  className="w-full cursor-pointer"
                />
                <p className="mt-0.5 text-[10px] text-stone-400">
                  Drag to 0% to pin directly onto bones &amp; joints.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-700">
                  <span>Skeleton Bones</span>
                  <input
                    type="checkbox"
                    checked={showBones}
                    onChange={(e) => setShowBones(e.target.checked)}
                    className="h-3.5 w-3.5 accent-stone-900"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-700">
                  <span>Joints &amp; Ligaments</span>
                  <input
                    type="checkbox"
                    checked={showJoints}
                    onChange={(e) => setShowJoints(e.target.checked)}
                    className="h-3.5 w-3.5 accent-stone-900"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Floating Reposition Pin Confirmation Bar (Detail View -> Move Pin) */}
        {repositionState && !repositionState.returnToEdit && (
          <div className="fixed inset-x-3 bottom-[70px] z-40 mx-auto max-w-md rounded-2xl border border-blue-200 bg-white/95 p-3.5 shadow-xl backdrop-blur-md md:absolute md:inset-x-auto md:bottom-5 md:left-1/2 md:w-[380px] md:-translate-x-1/2">
            {!repositionState.draftPlacement ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                    <Crosshair className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-stone-900">Move Pin Mode</p>
                    <p className="text-[11px] text-stone-500">
                      Tap the exact pain spot on the 3D body
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelReposition}
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-600">
                      New Pin Spot — Tap elsewhere to adjust
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-stone-900">
                      {repositionState.draftPlacement.bodyPart}
                    </p>
                    <p className="font-mono text-[10px] text-stone-400">
                      {repositionState.draftPlacement.layer} · (
                      {repositionState.draftPlacement.posX.toFixed(2)},{' '}
                      {repositionState.draftPlacement.posY.toFixed(2)},{' '}
                      {repositionState.draftPlacement.posZ.toFixed(2)})
                    </p>
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-stone-600">
                  <input
                    type="checkbox"
                    checked={repositionState.updateBodyPartName}
                    onChange={(e) =>
                      setRepositionState((prev) =>
                        prev ? { ...prev, updateBodyPartName: e.target.checked } : null
                      )
                    }
                    className="h-3.5 w-3.5 accent-stone-900"
                  />
                  <span>Also update body part name to match</span>
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleCancelReposition}
                    className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleConfirmReposition}
                    className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Pin Location'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Desktop Sidebar (Left) / Mobile Collapsible Bottom Drawer */}
      <aside
        className={`fixed inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl border-t border-stone-200 bg-white/95 shadow-2xl backdrop-blur-md transition-[height] duration-300 md:static md:order-1 md:h-full md:w-[400px] md:shrink-0 md:rounded-none md:border-r md:border-t-0 md:shadow-none ${mobileDrawerHeightClass}`}
      >
        {/* Mobile Drawer Handle Bar */}
        <div
          onClick={cycleDrawer}
          className="flex h-[58px] shrink-0 cursor-pointer flex-col items-center justify-center border-b border-stone-200/70 px-4 md:hidden"
        >
          <div className="mb-1.5 h-1 w-10 rounded-full bg-stone-300" />
          <div className="flex w-full items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-stone-900">Kinetic3D</span>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600">
                {activeCount} Active · {healingCount} Healing
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-stone-500">
              {drawerHeight === 'expanded' ? (
                <>
                  Hide <ChevronDown className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  {drawerHeight === 'collapsed' ? 'Open Log' : 'Expand'}{' '}
                  <ChevronUp className="h-3.5 w-3.5" />
                </>
              )}
            </span>
          </div>
        </div>

        {/* Collapsible Inner Body (always visible on desktop, hidden when collapsed on mobile) */}
        <div
          className={`${
            drawerHeight === 'collapsed' ? 'hidden md:flex' : 'flex'
          } min-h-0 flex-1 flex-col`}
        >
        {/* App Brand + Auth / Google Drive Sync Header */}
        <div className="hidden border-b border-stone-200/80 px-4 py-3.5 md:block">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold tracking-tight text-stone-900">
                Kinetic3D Injury Tracker
              </h1>
              <p className="text-[11px] text-stone-500">
                {selectedDate
                  ? `${formatDisplayDate(selectedDate, false)} · ${activeCount} Active · ${healingCount} Healing`
                  : `${activeCount} Active · ${healingCount} Healing · ${injuries.length} Total`}
              </p>
            </div>
            <button
              type="button"
              onClick={handleTogglePinMode}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                pinMode
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'bg-stone-900 text-white hover:bg-stone-800'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              {pinMode ? 'Cancel Pin' : 'New Pin'}
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-stone-500">Body Model</span>
            <div className="grid w-36 grid-cols-2 rounded-lg border border-stone-200 bg-stone-100/80 p-0.5">
              {(['male', 'female'] as BodySex[]).map((sex) => (
                <button
                  key={sex}
                  type="button"
                  onClick={() => handleChangeBodySex(sex)}
                  className={`rounded-md py-1 text-[11px] font-semibold capitalize transition ${
                    bodySex === sex
                      ? 'bg-white text-stone-900 shadow-2xs'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {sex}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Google Drive Sync Strip */}
        <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 bg-stone-50/80 px-4 py-2 text-xs">
          {authMode === 'google' ? (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span className="truncate font-medium text-stone-700">
                  {sessionExpired ? 'Drive Cached (Paused)' : 'Google Drive Synced'}
                </span>
                {spreadsheetId && (
                  <a
                    href={getSpreadsheetUrl(spreadsheetId)}
                    target="_blank"
                    rel="noreferrer"
                    title="Open Kinetic3D_Injury_Log in Google Sheets"
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-stone-500 hover:text-stone-900"
                  >
                    Sheet
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowGeminiModal(true)}
                  title="Connect Gemini Chat (Gem deep links & auto-pin)"
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50"
                >
                  <Sparkles className="h-3 w-3" />
                  Gemini
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleRefreshSheet}
                  title="Sync from Google Sheets"
                  className="rounded-md p-1 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-40"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out to Guest Mode"
                  className="rounded-md p-1 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <CloudOff className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                <span className="truncate font-medium text-stone-600">Guest Mode (Local)</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowGeminiModal(true)}
                  title="Connect Gemini Chat (Gem deep links & auto-pin)"
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50"
                >
                  <Sparkles className="h-3 w-3" />
                  Gemini
                </button>
                {googleConfigured ? (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => setShowPrivacyModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-800 shadow-2xs transition hover:bg-stone-100 disabled:opacity-50"
                  >
                    <LogIn className="h-3 w-3" />
                    {syncing ? 'Connecting...' : 'Sign in with Google'}
                  </button>
                ) : (
                  <span
                    title="Add VITE_GOOGLE_CLIENT_ID to .env.local to enable Google Drive Sheets sync"
                    className="rounded bg-stone-200/70 px-2 py-0.5 text-[10px] font-medium text-stone-500"
                  >
                    Add Client ID for Drive Sync
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {/* One-tap Reconnect Banner on 1-hour OAuth Expiry */}
        {sessionExpired && authMode === 'google' && (
          <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              Drive session expired
            </span>
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleGoogleSignIn(true)}
              className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              Reconnect
            </button>
          </div>
        )}

        {/* Guest -> Google Import Prompt */}
        {guestImportOffer && authMode === 'google' && (
          <div className="flex items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            <div className="min-w-0">
              <p className="font-semibold">
                Import {guestImportOffer.injuries.length} local Guest{' '}
                {guestImportOffer.injuries.length === 1 ? 'injury' : 'injuries'}?
              </p>
              <p className="text-[10px] text-blue-700">
                Copy them into your Google Sheet now.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGuestImportOffer(null)}
                className="rounded-md px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
              >
                Skip
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleImportGuestPins}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
              >
                <Upload className="h-3 w-3" />
                Import
              </button>
            </div>
          </div>
        )}

        {/* Sync Error Alert */}
        {syncError && (
          <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-[11px] text-red-800">
            <span className="truncate">{syncError}</span>
            <button
              type="button"
              onClick={() => setSyncError(null)}
              className="shrink-0 font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Calendar Day-View Active Filter Banner */}
        {selectedDate && (
          <div className="flex items-center justify-between gap-2 border-b border-stone-200 bg-stone-900 px-4 py-2 text-xs text-white">
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium">
              <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-stone-300" />
              <span className="truncate">
                {formatDisplayDate(selectedDate)} · Active &amp; Healing only
              </span>
            </span>
            <button
              type="button"
              onClick={() => handleSelectDate(null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white transition hover:bg-white/25"
            >
              Show All
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Dynamic Panel Content: Create Form | Edit Form | Detail + CheckIns | Filterable List */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {pendingPin ? (
            <InjuryForm
              key={pendingPin.prefill?.fromGemini ? 'create-gemini' : 'create-manual'}
              mode="create"
              pendingPin={pendingPin}
              defaultDate={selectedDate ?? undefined}
              saving={saving}
              onSubmit={handleCreateInjury}
              onCancel={() => {
                setPendingPin(null);
              }}
            />
          ) : editingInjury ? (
            <InjuryForm
              mode="edit"
              existingInjury={editingInjury}
              overridePlacement={editPositionOverride}
              saving={saving}
              onStartReposition={() => handleStartReposition(editingInjury.id, true)}
              onSubmit={handleUpdateInjury}
              onCancel={() => {
                setEditingInjuryId(null);
                setEditPositionOverride(null);
                setRepositionState(null);
              }}
            />
          ) : selectedInjury ? (
            <InjuryDetailPanel
              injury={selectedInjury}
              checkIns={selectedCheckIns}
              treatments={selectedTreatments}
              saving={saving}
              initialCheckInDraft={checkInDraft}
              onClearCheckInDraft={() => setCheckInDraft(null)}
              onBack={() => {
                setSelectedInjuryId(null);
                setCheckInDraft(null);
                setRepositionState(null);
              }}
              onEdit={() => {
                setEditPositionOverride(null);
                setEditingInjuryId(selectedInjury.id);
              }}
              onStartReposition={() => handleStartReposition(selectedInjury.id, false)}
              onQuickStatusChange={(st) => handleQuickStatusChange(selectedInjury, st)}
              onDeleteInjury={() => handleDeleteInjury(selectedInjury.id)}
              onAddCheckIn={(ci) => handleAddCheckIn(selectedInjury, ci)}
              onDeleteCheckIn={handleDeleteCheckIn}
              onAddTreatment={handleAddTreatment}
              onDeleteTreatment={handleDeleteTreatment}
            />
          ) : (
            <InjuryListPanel
              injuries={visibleInjuries}
              checkIns={checkIns}
              treatments={treatments}
              selectedInjuryId={selectedInjuryId}
              onSelectInjury={handleSelectInjury}
              onStartPinMode={handleTogglePinMode}
            />
          )}
        </div>

        {/* Discreet Attribution Footer (Desktop) */}
        <div className="hidden border-t border-stone-200/70 bg-stone-50/70 px-4 py-2 text-[10px] text-stone-400 md:block">
          <div className="flex items-center justify-between gap-2">
            <span>Z-Anatomy (CC BY-SA 4.0) / BodyParts3D (CC BY-SA 2.1 JP)</span>
            <a
              href={`${import.meta.env.BASE_URL}privacy.html`}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 font-medium text-stone-500 hover:text-stone-900 hover:underline"
            >
              Privacy
            </a>
          </div>
        </div>
        </div>
      </aside>

      {/* Privacy & Confidential Google Drive Storage Notice Modal */}
      {showPrivacyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4 backdrop-blur-xs"
          onClick={() => setShowPrivacyModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-stone-900">
                  Your Data Stays 100% Private
                </h2>
                <p className="mt-0.5 text-xs text-stone-500">
                  Private Google Drive Storage Notice
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2.5 rounded-xl border border-stone-200/80 bg-stone-50/80 p-3.5 text-xs leading-relaxed text-stone-700">
              <p>
                All of your injury logs and recovery check-ins are saved{' '}
                <strong className="font-semibold text-stone-900">
                  confidentially in your own Google Drive
                </strong>{' '}
                (in a private Google Sheet named{' '}
                <span className="font-mono text-[11px] text-stone-900">
                  Kinetic3D_Injury_Log
                </span>
                ).
              </p>
              <p>
                <strong className="font-semibold text-stone-900">
                  Not disclosed to other people or the developer:
                </strong>{' '}
                This app has no central database or external backend — your health data is never
                shared with, viewable by, or disclosed to the developer or any third party.
              </p>
              <p className="text-[11px] text-stone-500">
                We request only minimal <span className="font-mono">drive.file</span> permission,
                which accesses exclusively the single spreadsheet created by this app and never
                your other Google Drive files.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPrivacyModal(false)}
                className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => {
                  setShowPrivacyModal(false);
                  void handleGoogleSignIn(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-stone-800 disabled:opacity-50"
              >
                <LogIn className="h-3.5 w-3.5" />
                Continue with Google
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Connect Gemini Chat / Gem Setup Modal */}
      {showGeminiModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4 backdrop-blur-xs"
          onClick={() => setShowGeminiModal(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-stone-900">
                    Log Injuries from Gemini App
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Direct @Google Sheets Skill + automatic 3D pinning
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGeminiModal(false)}
                className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-3 overflow-y-auto pr-1 text-xs leading-relaxed text-stone-700">
              <ol className="list-decimal space-y-1.5 pl-4">
                <li>
                  Copy the Skill instructions below into your Gemini Skill (or Gem) with{' '}
                  <strong>@Google Sheets</strong> linked to{' '}
                  <span className="font-mono">Kinetic3D_Injury_Log</span>.
                </li>
                <li>
                  Chat or upload a <strong>marked-up photo</strong> (red line/circle on the pain
                  spot) — Gemini writes the row to <strong>Injuries</strong> with a pinpoint{' '}
                  <span className="font-mono">[pin: y=0.XX, ...]</span> tag and leaves{' '}
                  <span className="font-mono">posX, posY, posZ</span> blank.
                </li>
                <li>
                  Open or refresh Kinetic3D — every new row automatically resolves onto the
                  matching 3D muscle/bone and saves its coordinates back to the Sheet.
                </li>
              </ol>

              <div className="relative rounded-xl border border-stone-200 bg-stone-50 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    Gemini Skill Instructions (@Google Sheets)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyGemPrompt}
                    className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-stone-800"
                  >
                    {copiedGemPrompt ? (
                      <>
                        <Check className="h-3 w-3" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy Prompt
                      </>
                    )}
                  </button>
                </div>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-stone-700">
                  {GEMINI_GEM_INSTRUCTIONS}
                </pre>
              </div>

              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-[11px] text-emerald-900">
                <strong className="font-semibold">Sheet Auto-Pinning (Option 2):</strong> Any row
                added directly to your{' '}
                <span className="font-mono">Kinetic3D_Injury_Log</span> Google Sheet with blank{' '}
                <span className="font-mono">posX, posY, posZ</span> automatically resolves onto
                the matching 3D muscle/bone when you open the app and saves its coordinates back.
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGeminiModal(false)}
                className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
