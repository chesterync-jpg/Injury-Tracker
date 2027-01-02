import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import {
  addCalendarDays,
  diffCalendarDays,
  formatDisplayDate,
  getTimelineBounds,
} from '../lib/injuryHistory';
import { CheckInRecord, getTodayIso, InjuryRecord, TreatmentRecord } from '../types/injury';

interface DayTimelineSliderProps {
  selectedDate: string | null;
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
  treatments: TreatmentRecord[];
  activeCount: number;
  healingCount: number;
  onSelectDate: (dateIso: string | null) => void;
}

export function DayTimelineSlider({
  selectedDate,
  injuries,
  checkIns,
  treatments,
  activeCount,
  healingCount,
  onSelectDate,
}: DayTimelineSliderProps) {
  const todayIso = getTodayIso();
  const [isPlaying, setIsPlaying] = useState(false);

  const { minDate, maxDate, totalDays } = useMemo(
    () => getTimelineBounds(injuries, checkIns, treatments, todayIso, selectedDate),
    [injuries, checkIns, treatments, todayIso, selectedDate]
  );

  const currentIndex = useMemo(() => {
    if (!selectedDate) return totalDays;
    return Math.max(0, Math.min(totalDays, diffCalendarDays(minDate, selectedDate)));
  }, [selectedDate, minDate, totalDays]);

  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      const next = currentIndexRef.current + 1;
      if (next > totalDays) {
        setIsPlaying(false);
        return;
      }
      onSelectDate(addCalendarDays(minDate, next));
      if (next >= totalDays) {
        setIsPlaying(false);
      }
    }, 450);
    return () => window.clearInterval(timer);
  }, [isPlaying, minDate, totalDays, onSelectDate]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (selectedDate === null || currentIndex >= totalDays) {
      onSelectDate(minDate);
    }
    setIsPlaying(true);
  };

  const handleStep = (delta: number) => {
    setIsPlaying(false);
    const base = selectedDate === null ? totalDays : currentIndex;
    const next = Math.max(0, Math.min(totalDays, base + delta));
    onSelectDate(addCalendarDays(minDate, next));
  };

  const handleScrub = (nextIndex: number) => {
    setIsPlaying(false);
    const clamped = Math.max(0, Math.min(totalDays, nextIndex));
    onSelectDate(addCalendarDays(minDate, clamped));
  };

  const handleResetAll = () => {
    setIsPlaying(false);
    onSelectDate(null);
  };

  const summaryText = selectedDate
    ? activeCount + healingCount > 0
      ? `${activeCount} Active · ${healingCount} Healing`
      : 'Clear day'
    : 'Scrub days';

  return (
    <div className="fixed inset-x-3 bottom-[68px] z-20 mx-auto max-w-md rounded-2xl border border-stone-200/90 bg-white/92 px-3 py-2 shadow-lg backdrop-blur-md md:absolute md:inset-x-auto md:bottom-4 md:left-1/2 md:w-[420px] md:-translate-x-1/2">
      <div className="flex items-center justify-between gap-2">
        {/* Playback & Step Controls */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause day playback' : 'Play day timeline'}
            title={isPlaying ? 'Pause' : 'Play across days'}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-stone-900 text-white transition hover:bg-stone-800"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />}
          </button>
          <button
            type="button"
            onClick={() => handleStep(-1)}
            disabled={selectedDate !== null && currentIndex <= 0}
            aria-label="Previous day"
            title="Previous day"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => handleStep(1)}
            disabled={selectedDate !== null && currentIndex >= totalDays}
            aria-label="Next day"
            title="Next day"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Center Date & Status Summary */}
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-xs font-semibold leading-tight text-stone-900">
            {selectedDate ? formatDisplayDate(selectedDate) : 'All Time'}
          </p>
          <p className="truncate text-[10px] font-medium text-stone-500">{summaryText}</p>
        </div>

        {/* Right Reset */}
        <div className="flex w-[48px] items-center justify-end">
          {selectedDate !== null && (
            <button
              type="button"
              onClick={handleResetAll}
              title="Show all injuries across all time"
              className="inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[10px] font-semibold text-stone-700 transition hover:bg-stone-100"
            >
              All
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      </div>

      {/* Day Range Slider */}
      <div className="mt-1.5">
        <input
          type="range"
          min={0}
          max={totalDays}
          value={currentIndex}
          onChange={(e) => handleScrub(Number(e.target.value))}
          aria-label="View injuries by day"
          className="h-1.5 w-full cursor-pointer accent-stone-900"
        />
        <div className="mt-0.5 flex items-center justify-between text-[10px] font-medium text-stone-400">
          <span>{formatDisplayDate(minDate, false)}</span>
          <span>{formatDisplayDate(maxDate, false)}</span>
        </div>
      </div>
    </div>
  );
}
