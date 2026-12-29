import { FormEvent, useState } from 'react';
import { Check, Plus, Sparkles, X } from 'lucide-react';
import {
  getPinVisualStyle,
  getTodayIso,
  INJURY_NATURE_PRESETS,
  INJURY_STATUSES,
  InjuryRecord,
  InjuryStatus,
  parseSkillTags,
  PendingPinPlacement,
  serializeSkillTags,
  SKILL_TAG_PRESETS,
} from '../types/injury';

interface InjuryFormProps {
  mode: 'create' | 'edit';
  pendingPin?: PendingPinPlacement | null;
  existingInjury?: InjuryRecord | null;
  defaultDate?: string;
  saving: boolean;
  onSubmit: (record: InjuryRecord) => Promise<void> | void;
  onCancel: () => void;
}

const DURATION_SUGGESTIONS = ['3 days', '1 week', '2 weeks', '1 month', 'Ongoing'];

export function InjuryForm({
  mode,
  pendingPin,
  existingInjury,
  defaultDate,
  saving,
  onSubmit,
  onCancel,
}: InjuryFormProps) {
  const prefill = pendingPin?.prefill;
  const [bodyPart, setBodyPart] = useState(
    existingInjury?.bodyPart ?? pendingPin?.bodyPart ?? ''
  );
  const [date, setDate] = useState(
    existingInjury?.date ?? prefill?.date ?? defaultDate ?? getTodayIso()
  );
  const [nature, setNature] = useState(existingInjury?.nature ?? prefill?.nature ?? 'Tendonitis');
  const [severity, setSeverity] = useState(existingInjury?.severity ?? prefill?.severity ?? 5);
  const [duration, setDuration] = useState(existingInjury?.duration ?? prefill?.duration ?? '1 week');
  const [selectedTags, setSelectedTags] = useState<string[]>(
    existingInjury
      ? parseSkillTags(existingInjury.skillTag)
      : prefill?.skillTag
      ? parseSkillTags(prefill.skillTag)
      : []
  );
  const [customTagInput, setCustomTagInput] = useState('');
  const [status, setStatus] = useState<InjuryStatus>(
    existingInjury?.status ?? prefill?.status ?? 'Active'
  );
  const [remarks, setRemarks] = useState(existingInjury?.remarks ?? prefill?.remarks ?? '');

  const layer = existingInjury?.layer ?? pendingPin?.layer ?? 'Muscle';
  const posX = existingInjury?.posX ?? pendingPin?.posX ?? 0;
  const posY = existingInjury?.posY ?? pendingPin?.posY ?? 0;
  const posZ = existingInjury?.posZ ?? pendingPin?.posZ ?? 0;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const addCustomTag = () => {
    const trimmed = customTagInput.trim();
    if (!trimmed) return;
    if (!selectedTags.includes(trimmed)) {
      setSelectedTags((prev) => [...prev, trimmed]);
    }
    setCustomTagInput('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!bodyPart.trim()) return;

    const record: InjuryRecord = {
      id: existingInjury?.id ?? `pin_${Date.now()}`,
      date,
      bodyPart: bodyPart.trim(),
      layer,
      nature: nature.trim() || 'Unspecified',
      severity,
      duration: duration.trim(),
      skillTag: serializeSkillTags(selectedTags),
      status,
      remarks: remarks.trim(),
      posX,
      posY,
      posZ,
    };
    await onSubmit(record);
  };

  const severityVisual = getPinVisualStyle(severity, status);
  const customOnlyTags = selectedTags.filter(
    (t) => !(SKILL_TAG_PRESETS as readonly string[]).includes(t)
  );

  return (
    <form onSubmit={handleSubmit} className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-stone-200/80 px-4 py-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
            {mode === 'create' ? 'New 3D Injury Pin' : 'Edit Injury'}
          </p>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700">
              {layer}
            </span>
            <span className="font-mono text-[10px] text-stone-400">
              ({posX.toFixed(2)}, {posY.toFixed(2)}, {posZ.toFixed(2)})
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
          aria-label="Cancel"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {mode === 'create' && prefill?.fromGemini && (
          <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-3 py-2 text-[11px] leading-relaxed text-indigo-900">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <span>
              <strong>Pre-filled from Gemini</strong> — review details, tap the 3D body if you
              want to nudge the pin spot, then hit Save.
            </span>
          </div>
        )}

        {/* Auto-detected Body Part */}
        <div>
          <label className="mb-1 block text-xs font-semibold text-stone-700">
            Body Part / Structure
          </label>
          <input
            type="text"
            required
            value={bodyPart}
            onChange={(e) => setBodyPart(e.target.value)}
            placeholder="e.g. Right Bicep — Biceps Brachii"
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:outline-none"
          />
          {pendingPin?.rawMeshName && mode === 'create' && (
            <p className="mt-1 text-[10px] text-stone-400">
              Detected mesh: <span className="font-mono">{pendingPin.rawMeshName}</span>
            </p>
          )}
        </div>

        {/* Date & Status */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-700">Date</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-900 focus:border-stone-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-700">Status</label>
            <div className="grid grid-cols-3 rounded-lg border border-stone-200 bg-stone-100/80 p-0.5">
              {INJURY_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className={`rounded-md py-1 text-[11px] font-medium transition ${
                    status === st
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Severity Slider */}
        <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-xs font-semibold text-stone-700">Severity (1–10)</label>
            <span
              className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${severityVisual.badgeClass}`}
            >
              {severity} / 10
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            value={severity}
            onChange={(e) => setSeverity(Number(e.target.value))}
            className="w-full cursor-pointer"
          />
          <div className="mt-0.5 flex justify-between text-[10px] text-stone-400">
            <span>1 Mild</span>
            <span>5 Moderate</span>
            <span>10 Severe</span>
          </div>
        </div>

        {/* Injury Nature (Presets + Custom) */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-stone-700">
            Nature of Injury
          </label>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {INJURY_NATURE_PRESETS.map((preset) => {
              const active = nature.toLowerCase() === preset.toLowerCase();
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNature(preset)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={nature}
            onChange={(e) => setNature(e.target.value)}
            placeholder="Or type a custom injury nature..."
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
          />
        </div>

        {/* Recovery Duration */}
        <div>
          <label className="mb-1 block text-xs font-semibold text-stone-700">
            Estimated / Actual Duration
          </label>
          <input
            type="text"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            placeholder="e.g. 2 weeks"
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900 focus:border-stone-900 focus:outline-none"
          />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {DURATION_SUGGESTIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDuration(d)}
                className="rounded-md bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600 hover:bg-stone-200"
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        {/* Multi-select Calisthenics Skill Tags + Custom */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-stone-700">
            Calisthenics Skill Tags <span className="font-normal text-stone-400">(multi-select)</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {SKILL_TAG_PRESETS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                  }`}
                >
                  {active && <Check className="h-2.5 w-2.5" />}
                  {tag}
                </button>
              );
            })}
            {customOnlyTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                className="inline-flex items-center gap-1 rounded-full border border-stone-900 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-white"
              >
                {tag}
                <X className="h-2.5 w-2.5" />
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            <input
              type="text"
              value={customTagInput}
              onChange={(e) => setCustomTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustomTag();
                }
              }}
              placeholder="Add custom movement (e.g. Ring L-Sit)..."
              className="flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
            />
            <button
              type="button"
              onClick={addCustomTag}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>
        </div>

        {/* Remarks */}
        <div>
          <label className="mb-1 block text-xs font-semibold text-stone-700">Remarks / Notes</label>
          <textarea
            rows={3}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g. Felt sharp pull during RTO planche lean on rings..."
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center gap-2 border-t border-stone-200/80 bg-stone-50/70 px-4 py-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !bodyPart.trim()}
          className="flex-1 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-stone-800 disabled:opacity-50"
        >
          {saving ? 'Saving...' : mode === 'create' ? 'OK — Save Injury' : 'Save Changes'}
        </button>
      </div>
    </form>
  );
}
