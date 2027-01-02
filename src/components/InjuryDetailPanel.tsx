import { FormEvent, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Calendar,
  Clock,
  Crosshair,
  HeartPulse,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { computeInjuryDurationSummary } from '../lib/injuryHistory';
import {
  CheckInRecord,
  getPinVisualStyle,
  getTodayIso,
  getTreatmentBadgeClass,
  INJURY_STATUSES,
  InjuryRecord,
  InjuryStatus,
  parseSkillTags,
  TREATMENT_TYPE_PRESETS,
  TreatmentRecord,
  TreatmentType,
} from '../types/injury';

export interface CheckInDraft {
  date?: string;
  severity?: number;
  status?: InjuryStatus;
  notes?: string;
  fromGemini?: boolean;
  seq: number;
}

interface InjuryDetailPanelProps {
  injury: InjuryRecord;
  checkIns: CheckInRecord[];
  treatments: TreatmentRecord[];
  saving: boolean;
  initialCheckInDraft?: CheckInDraft | null;
  onClearCheckInDraft?: () => void;
  onBack: () => void;
  onEdit: () => void;
  onStartReposition: () => void;
  onQuickStatusChange: (status: InjuryStatus) => Promise<void>;
  onDeleteInjury: () => Promise<void>;
  onAddCheckIn: (checkIn: CheckInRecord) => Promise<void>;
  onDeleteCheckIn: (checkInId: string) => Promise<void>;
  onAddTreatment: (treatment: TreatmentRecord) => Promise<void>;
  onDeleteTreatment: (treatmentId: string) => Promise<void>;
}

const TREATMENT_NOTES_PLACEHOLDER: Record<TreatmentType, string> = {
  Acupuncture: 'e.g. Dry needling forearm extensors + cupping...',
  Physiotherapy: 'e.g. Eccentric wrist curls, nerve glides, manual release...',
  TCM: 'e.g. Dit Da Jow, herbal plaster, tuina massage...',
  Others: 'Specify treatment & notes (e.g. Sports massage, Shockwave, Osteopathy...)',
};

export function InjuryDetailPanel({
  injury,
  checkIns,
  treatments,
  saving,
  initialCheckInDraft,
  onClearCheckInDraft,
  onBack,
  onEdit,
  onStartReposition,
  onQuickStatusChange,
  onDeleteInjury,
  onAddCheckIn,
  onDeleteCheckIn,
  onAddTreatment,
  onDeleteTreatment,
}: InjuryDetailPanelProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [activeTab, setActiveTab] = useState<'checkins' | 'treatments'>('checkins');
  const [showCheckInForm, setShowCheckInForm] = useState(Boolean(initialCheckInDraft));
  const [showTreatmentForm, setShowTreatmentForm] = useState(false);

  const [ciDate, setCiDate] = useState(initialCheckInDraft?.date ?? getTodayIso());
  const [ciSeverity, setCiSeverity] = useState(initialCheckInDraft?.severity ?? injury.severity);
  const [ciStatus, setCiStatus] = useState<InjuryStatus>(
    initialCheckInDraft?.status ?? injury.status
  );
  const [ciNotes, setCiNotes] = useState(initialCheckInDraft?.notes ?? '');

  const [trDate, setTrDate] = useState(getTodayIso());
  const [trType, setTrType] = useState<TreatmentType>('Physiotherapy');
  const [trNotes, setTrNotes] = useState('');

  useEffect(() => {
    setConfirmDelete(false);
    setShowTreatmentForm(false);
    setTrNotes('');
    setTrDate(getTodayIso());
    setActiveTab('checkins');
  }, [injury.id]);

  useEffect(() => {
    if (!initialCheckInDraft) return;
    setActiveTab('checkins');
    setShowCheckInForm(true);
    setCiDate(initialCheckInDraft.date ?? getTodayIso());
    setCiSeverity(initialCheckInDraft.severity ?? injury.severity);
    setCiStatus(initialCheckInDraft.status ?? injury.status);
    setCiNotes(initialCheckInDraft.notes ?? '');
  }, [initialCheckInDraft, injury.severity, injury.status]);

  const visual = getPinVisualStyle(injury.severity, injury.status);
  const tags = parseSkillTags(injury.skillTag);
  const durationSummary = computeInjuryDurationSummary(injury, checkIns, getTodayIso());

  const sortedCheckIns = [...checkIns].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.checkInId.localeCompare(a.checkInId);
  });

  const sortedTreatments = [...treatments].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.treatmentId.localeCompare(a.treatmentId);
  });

  const treatmentCounts = TREATMENT_TYPE_PRESETS.map((type) => ({
    type,
    count: sortedTreatments.filter((t) => t.type === type).length,
  })).filter((entry) => entry.count > 0);

  const handleCheckInSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const record: CheckInRecord = {
      checkInId: `ci_${Date.now()}`,
      injuryId: injury.id,
      date: ciDate,
      severity: ciSeverity,
      status: ciStatus,
      notes: ciNotes.trim(),
    };
    await onAddCheckIn(record);
    setCiNotes('');
    setShowCheckInForm(false);
    onClearCheckInDraft?.();
  };

  const handleTreatmentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedNotes = trNotes.trim();
    if (trType === 'Others' && !trimmedNotes) return;
    const record: TreatmentRecord = {
      treatmentId: `tr_${Date.now()}`,
      injuryId: injury.id,
      date: trDate,
      type: trType,
      notes: trimmedNotes,
    };
    await onAddTreatment(record);
    setTrNotes('');
    setShowTreatmentForm(false);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-stone-200/80 px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Injuries
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onStartReposition}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-blue-700 transition hover:bg-blue-50"
            title="Move this pin to a more exact spot on the 3D body"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Move Pin
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </button>
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-lg p-1.5 text-stone-400 transition hover:bg-red-50 hover:text-red-600"
              title="Delete injury"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <div className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5">
              <button
                type="button"
                disabled={saving}
                onClick={onDeleteInjury}
                className="text-[11px] font-semibold text-red-700 hover:underline"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="ml-1 text-[11px] text-stone-500 hover:text-stone-800"
              >
                No
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {/* Core Summary */}
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-600">
              {injury.layer}
            </span>
            <span className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
              {injury.nature}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${visual.badgeClass}`}
            >
              Severity {injury.severity}/10
            </span>
          </div>
          <h2 className="mt-2 text-base font-semibold leading-snug text-stone-900">
            {injury.bodyPart}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-stone-500">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-stone-400" />
              {injury.date}
            </span>
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                durationSummary.isResolved ? 'text-emerald-700' : 'text-stone-600'
              }`}
            >
              <Clock className="h-3.5 w-3.5 opacity-70" />
              {durationSummary.label}
            </span>
          </div>
        </div>

        {/* Quick Status Toggle */}
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            Injury Status
          </p>
          <div className="grid grid-cols-3 rounded-xl border border-stone-200 bg-stone-100/80 p-1">
            {INJURY_STATUSES.map((st) => {
              const active = injury.status === st;
              return (
                <button
                  key={st}
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (!active) onQuickStatusChange(st);
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {st}
                </button>
              );
            })}
          </div>
        </div>

        {/* Skill Tags */}
        {tags.length > 0 && (
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              Calisthenics Skills
            </p>
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-xs font-medium text-stone-700"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Remarks */}
        {injury.remarks && (
          <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              Notes
            </p>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-stone-700">
              {injury.remarks}
            </p>
          </div>
        )}

        {/* Recovery Check-Ins & Treatments Tabs */}
        <div className="border-t border-stone-200/80 pt-4">
          <div className="mb-3 grid grid-cols-2 rounded-xl border border-stone-200 bg-stone-100/80 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('checkins')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                activeTab === 'checkins'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Check-Ins ({sortedCheckIns.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('treatments')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                activeTab === 'treatments'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <HeartPulse className="h-3.5 w-3.5" />
              Treatments ({sortedTreatments.length})
            </button>
          </div>

          {activeTab === 'checkins' ? (
            <>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-stone-500" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    Recovery Check-Ins ({sortedCheckIns.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCiDate(getTodayIso());
                    setCiSeverity(injury.severity);
                    setCiStatus(injury.status);
                    setShowCheckInForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-stone-800"
                >
                  <Plus className="h-3 w-3" />
                  Log Check-In
                </button>
              </div>

              {showCheckInForm && (
                <form
                  onSubmit={handleCheckInSubmit}
                  className="mb-4 space-y-3 rounded-xl border border-stone-300 bg-white p-3 shadow-xs"
                >
                  {initialCheckInDraft?.fromGemini && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 py-1.5 text-[11px] font-medium text-indigo-900">
                      <Sparkles className="h-3 w-3 shrink-0 text-indigo-600" />
                      Pre-filled check-in from Gemini — confirm &amp; save
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-stone-600">
                        Date
                      </label>
                      <input
                        type="date"
                        required
                        value={ciDate}
                        onChange={(e) => setCiDate(e.target.value)}
                        className="w-full rounded-lg border border-stone-300 px-2 py-1 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-stone-600">
                        Status
                      </label>
                      <select
                        value={ciStatus}
                        onChange={(e) => setCiStatus(e.target.value as InjuryStatus)}
                        className="w-full rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                      >
                        {INJURY_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-stone-600">Current Severity</span>
                      <span className="font-semibold text-stone-800">{ciSeverity} / 10</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={ciSeverity}
                      onChange={(e) => setCiSeverity(Number(e.target.value))}
                      className="w-full cursor-pointer"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-stone-600">
                      Progress Notes
                    </label>
                    <textarea
                      rows={2}
                      value={ciNotes}
                      onChange={(e) => setCiNotes(e.target.value)}
                      placeholder="e.g. Pain-free on band warmups, light tuck planche OK..."
                      className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowCheckInForm(false)}
                      className="rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-600 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-stone-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Save Check-In'}
                    </button>
                  </div>
                  <p className="text-[10px] text-stone-400">
                    Appends to the CheckIns tab and updates this pin&apos;s current severity &amp; status.
                  </p>
                </form>
              )}

              {sortedCheckIns.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stone-200 p-3 text-center text-xs text-stone-400">
                  No recovery check-ins yet. Log updates as pain changes from Active → Healing → Resolved.
                </p>
              ) : (
                <ol className="relative space-y-3 border-l border-stone-200 pl-4">
                  {sortedCheckIns.map((ci) => {
                    const ciVisual = getPinVisualStyle(ci.severity, ci.status);
                    return (
                      <li key={ci.checkInId} className="relative rounded-xl border border-stone-200/80 bg-white p-2.5">
                        <span
                          className="absolute -left-[21px] top-3 h-2.5 w-2.5 rounded-full border-2 border-white"
                          style={{ backgroundColor: ciVisual.hex }}
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-semibold text-stone-700">{ci.date}</span>
                            <span
                              className={`rounded-full border px-1.5 py-0.2 text-[10px] font-semibold ${ciVisual.badgeClass}`}
                            >
                              {ci.severity}/10
                            </span>
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                              {ci.status}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => onDeleteCheckIn(ci.checkInId)}
                            className="rounded p-1 text-stone-300 transition hover:bg-red-50 hover:text-red-500"
                            title="Delete check-in"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        {ci.notes && (
                          <p className="mt-1.5 text-xs leading-relaxed text-stone-600">{ci.notes}</p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <HeartPulse className="h-3.5 w-3.5 text-stone-500" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    Treatment Log ({sortedTreatments.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTrDate(getTodayIso());
                    setShowTreatmentForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-stone-800"
                >
                  <Plus className="h-3 w-3" />
                  Log Treatment
                </button>
              </div>

              {treatmentCounts.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {treatmentCounts.map(({ type, count }) => (
                    <span
                      key={type}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getTreatmentBadgeClass(
                        type
                      )}`}
                    >
                      {count} {type}
                    </span>
                  ))}
                </div>
              )}

              {showTreatmentForm && (
                <form
                  onSubmit={handleTreatmentSubmit}
                  className="mb-4 space-y-3 rounded-xl border border-stone-300 bg-white p-3 shadow-xs"
                >
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-stone-600">
                      Treatment Type
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {TREATMENT_TYPE_PRESETS.map((type) => {
                        const selected = trType === type;
                        return (
                          <button
                            key={type}
                            type="button"
                            onClick={() => setTrType(type)}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                              selected
                                ? 'border-stone-900 bg-stone-900 text-white'
                                : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-300 hover:bg-stone-100'
                            }`}
                          >
                            {type}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-stone-600">
                      Date
                    </label>
                    <input
                      type="date"
                      required
                      value={trDate}
                      onChange={(e) => setTrDate(e.target.value)}
                      className="w-full rounded-lg border border-stone-300 px-2 py-1 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-stone-600">
                      {trType === 'Others'
                        ? 'Treatment Details & Notes (Required)'
                        : 'Session Notes (Optional)'}
                    </label>
                    <textarea
                      rows={2}
                      required={trType === 'Others'}
                      value={trNotes}
                      onChange={(e) => setTrNotes(e.target.value)}
                      placeholder={TREATMENT_NOTES_PLACEHOLDER[trType]}
                      className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowTreatmentForm(false)}
                      className="rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-600 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving || (trType === 'Others' && !trNotes.trim())}
                      className="rounded-lg bg-stone-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Save Treatment'}
                    </button>
                  </div>
                  <p className="text-[10px] text-stone-400">
                    Saves to the Treatments tab linked to this injury.
                  </p>
                </form>
              )}

              {sortedTreatments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stone-200 p-3 text-center text-xs text-stone-400">
                  No treatments logged yet. Track Acupuncture, Physiotherapy, TCM, or custom sessions here.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {sortedTreatments.map((tr) => (
                    <div
                      key={tr.treatmentId}
                      className="rounded-xl border border-stone-200/80 bg-white p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getTreatmentBadgeClass(
                              tr.type
                            )}`}
                          >
                            {tr.type}
                          </span>
                          <span className="text-[11px] font-semibold text-stone-700">
                            {tr.date}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => onDeleteTreatment(tr.treatmentId)}
                          className="rounded p-1 text-stone-300 transition hover:bg-red-50 hover:text-red-500"
                          title="Delete treatment"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      {tr.notes && (
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-stone-600">
                          {tr.notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
