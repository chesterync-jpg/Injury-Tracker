import { useMemo, useState } from 'react';
import { Filter, MapPin, Plus } from 'lucide-react';
import { AnatomyLayer } from '../lib/anatomyNaming';
import { computeInjuryDurationSummary } from '../lib/injuryHistory';
import {
  CheckInRecord,
  getPinVisualStyle,
  getTodayIso,
  INJURY_STATUSES,
  InjuryRecord,
  InjuryStatus,
  parseSkillTags,
  SKILL_TAG_PRESETS,
  TreatmentRecord,
} from '../types/injury';

interface InjuryListPanelProps {
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
  treatments: TreatmentRecord[];
  selectedInjuryId: string | null;
  onSelectInjury: (injury: InjuryRecord) => void;
  onStartPinMode: () => void;
}

export function InjuryListPanel({
  injuries,
  checkIns,
  treatments,
  selectedInjuryId,
  onSelectInjury,
  onStartPinMode,
}: InjuryListPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | InjuryStatus>('All');
  const [layerFilter, setLayerFilter] = useState<'All' | AnatomyLayer>('All');
  const [skillFilter, setSkillFilter] = useState<string>('All');

  const allSkillOptions = useMemo(() => {
    const set = new Set<string>(SKILL_TAG_PRESETS);
    for (const inj of injuries) {
      for (const tag of parseSkillTags(inj.skillTag)) {
        set.add(tag);
      }
    }
    return Array.from(set);
  }, [injuries]);

  const checkInsByInjury = useMemo(() => {
    const map = new Map<string, CheckInRecord[]>();
    for (const ci of checkIns) {
      const list = map.get(ci.injuryId);
      if (list) list.push(ci);
      else map.set(ci.injuryId, [ci]);
    }
    return map;
  }, [checkIns]);

  const treatmentCountsByInjury = useMemo(() => {
    const map = new Map<string, number>();
    for (const tr of treatments) {
      map.set(tr.injuryId, (map.get(tr.injuryId) ?? 0) + 1);
    }
    return map;
  }, [treatments]);
  const todayIso = getTodayIso();

  const countsByStatus = useMemo(() => {
    const counts = { Active: 0, Healing: 0, Resolved: 0 };
    for (const inj of injuries) {
      counts[inj.status] += 1;
    }
    return counts;
  }, [injuries]);

  const filtered = useMemo(() => {
    return injuries
      .filter((inj) => (statusFilter === 'All' ? true : inj.status === statusFilter))
      .filter((inj) => (layerFilter === 'All' ? true : inj.layer === layerFilter))
      .filter((inj) =>
        skillFilter === 'All' ? true : parseSkillTags(inj.skillTag).includes(skillFilter)
      )
      .sort((a, b) => {
        // Active first, then Healing, then Resolved; newest date first within each
        const order: Record<InjuryStatus, number> = { Active: 0, Healing: 1, Resolved: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return b.date.localeCompare(a.date);
      });
  }, [injuries, statusFilter, layerFilter, skillFilter]);

  const hasFilters = statusFilter !== 'All' || layerFilter !== 'All' || skillFilter !== 'All';

  return (
    <div className="flex h-full flex-col">
      {/* Compact Filter Controls */}
      <div className="space-y-2.5 border-b border-stone-200/80 px-4 py-3">
        {/* Status filter pills */}
        <div className="flex flex-wrap gap-1.5">
          <FilterChip
            active={statusFilter === 'All'}
            onClick={() => setStatusFilter('All')}
            label={`All (${injuries.length})`}
          />
          {INJURY_STATUSES.map((st) => (
            <FilterChip
              key={st}
              active={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              label={`${st} (${countsByStatus[st]})`}
            />
          ))}
        </div>

        {/* Layer + Skill Tag row */}
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[11px]">
            {(['All', 'Muscle', 'Bone', 'Joint'] as const).map((layer) => (
              <button
                key={layer}
                type="button"
                onClick={() => setLayerFilter(layer)}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  layerFilter === layer
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {layer}
              </button>
            ))}
          </div>

          <div className="relative flex-1">
            <Filter className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-stone-400" />
            <select
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              aria-label="Filter by calisthenics skill"
              className="w-full rounded-lg border border-stone-200 bg-white py-1 pl-6 pr-2 text-[11px] font-medium text-stone-700 focus:border-stone-900 focus:outline-none"
            >
              <option value="All">All Skills</option>
              {allSkillOptions.map((skill) => (
                <option key={skill} value={skill}>
                  {skill}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Scrollable Injury Cards */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-200 bg-stone-50/50 px-4 py-10 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 text-stone-500">
              <MapPin className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-stone-800">
              {injuries.length === 0 ? 'No injuries logged yet' : 'No matching injuries'}
            </p>
            <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-stone-500">
              {injuries.length === 0
                ? 'Tap "Place Pin" and click any muscle, bone, or joint on the 3D body to log a tweak.'
                : 'Try clearing one of your status, layer, or skill filters.'}
            </p>
            {injuries.length === 0 ? (
              <button
                type="button"
                onClick={onStartPinMode}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Place Injury Pin
              </button>
            ) : (
              hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('All');
                    setLayerFilter('All');
                    setSkillFilter('All');
                  }}
                  className="mt-3 text-xs font-semibold text-stone-700 underline"
                >
                  Reset Filters
                </button>
              )
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((inj) => {
              const visual = getPinVisualStyle(inj.severity, inj.status);
              const tags = parseSkillTags(inj.skillTag);
              const injCheckIns = checkInsByInjury.get(inj.id) ?? [];
              const ciCount = injCheckIns.length;
              const trCount = treatmentCountsByInjury.get(inj.id) ?? 0;
              const durationInfo = computeInjuryDurationSummary(inj, injCheckIns, todayIso);
              const isSelected = inj.id === selectedInjuryId;
              const countParts: string[] = [];
              if (ciCount > 0) countParts.push(`${ciCount} check-in${ciCount === 1 ? '' : 's'}`);
              if (trCount > 0) countParts.push(`${trCount} treatment${trCount === 1 ? '' : 's'}`);

              return (
                <button
                  key={inj.id}
                  type="button"
                  onClick={() => onSelectInjury(inj)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? 'border-stone-900 bg-stone-50 shadow-xs'
                      : 'border-stone-200/90 bg-white hover:border-stone-300 hover:bg-stone-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: visual.hex,
                          opacity: visual.opacity,
                        }}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-stone-900">
                          {inj.bodyPart}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-500">
                          {inj.nature} · {inj.layer} · {inj.date}
                          {durationInfo.shortLabel ? ` · ${durationInfo.shortLabel}` : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${visual.badgeClass}`}
                    >
                      {inj.status === 'Resolved' ? 'Resolved' : `${inj.severity}/10`}
                    </span>
                  </div>

                  {(tags.length > 0 || countParts.length > 0) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-5">
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600"
                        >
                          {tag}
                        </span>
                      ))}
                      {countParts.length > 0 && (
                        <span className="ml-auto text-[10px] font-medium text-stone-400">
                          {countParts.join(' · ')}
                        </span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
        active
          ? 'border-stone-900 bg-stone-900 text-white'
          : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
      }`}
    >
      {label}
    </button>
  );
}
