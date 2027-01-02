import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import { formatDisplayDate, getMonthDayStatuses } from '../lib/injuryHistory';
import { CheckInRecord, getTodayIso, InjuryRecord } from '../types/injury';

export type DateToolMode = 'closed' | 'calendar' | 'slider';

interface CalendarDayPickerProps {
  mode: DateToolMode;
  selectedDate: string | null;
  injuries: InjuryRecord[];
  checkIns: CheckInRecord[];
  onToggleMode: () => void;
  onCloseCalendar: () => void;
  onSelectDate: (dateIso: string | null) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export function CalendarDayPicker({
  mode,
  selectedDate,
  injuries,
  checkIns,
  onToggleMode,
  onCloseCalendar,
  onSelectDate,
}: CalendarDayPickerProps) {
  const todayIso = getTodayIso();
  const isCalendarOpen = mode === 'calendar';

  const initialParts = (selectedDate ?? todayIso).split('-').map(Number);
  const [viewYear, setViewYear] = useState(initialParts[0] || new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState((initialParts[1] || new Date().getMonth() + 1) - 1);

  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isCalendarOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onCloseCalendar();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isCalendarOpen, onCloseCalendar]);

  useEffect(() => {
    if (!isCalendarOpen) return;
    const parts = (selectedDate ?? todayIso).split('-').map(Number);
    if (parts[0] && parts[1]) {
      setViewYear(parts[0]);
      setViewMonth(parts[1] - 1);
    }
  }, [isCalendarOpen, selectedDate, todayIso]);

  const monthStatuses = useMemo(
    () => getMonthDayStatuses(injuries, checkIns, viewYear, viewMonth),
    [injuries, checkIns, viewYear, viewMonth]
  );

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const monthStr = String(viewMonth + 1).padStart(2, '0');

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handlePickDay = (dateIso: string | null) => {
    onSelectDate(dateIso);
    onCloseCalendar();
  };

  const isHighlighted = mode !== 'closed' || Boolean(selectedDate);
  const buttonTitle =
    mode === 'closed'
      ? 'Open calendar day view'
      : mode === 'calendar'
      ? 'Switch to day slider'
      : 'Close day slider';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={onToggleMode}
        title={buttonTitle}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold shadow-sm backdrop-blur-md transition sm:px-3 sm:py-2 ${
          isHighlighted
            ? 'border-stone-900 bg-stone-900 text-white hover:bg-stone-800'
            : 'border-stone-200/90 bg-white/90 text-stone-800 hover:bg-white'
        }`}
      >
        {mode === 'closed' ? (
          <>
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {selectedDate ? formatDisplayDate(selectedDate, false) : 'Calendar'}
            </span>
            {selectedDate && (
              <span className="text-[11px] sm:hidden">
                {formatDisplayDate(selectedDate, false)}
              </span>
            )}
          </>
        ) : mode === 'calendar' ? (
          <>
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>Slider</span>
          </>
        ) : (
          <>
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>{selectedDate ? formatDisplayDate(selectedDate, false) : 'Slider'}</span>
            <X className="h-3 w-3 shrink-0 opacity-80" />
          </>
        )}
      </button>

      {isCalendarOpen && (
        <div className="absolute left-0 top-full z-40 mt-2 w-[272px] rounded-2xl border border-stone-200 bg-white/95 p-3 shadow-xl backdrop-blur-md">
          {/* Month Header */}
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="Previous month"
              className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-stone-900">{monthLabel}</span>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="Next month"
              className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="mb-1 grid grid-cols-7 text-center">
            {WEEKDAYS.map((wd) => (
              <span key={wd} className="text-[10px] font-semibold uppercase text-stone-400">
                {wd}
              </span>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {Array.from({ length: firstDayOfWeek }).map((_, idx) => (
              <span key={`empty-${idx}`} className="h-8" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const dateIso = `${viewYear}-${monthStr}-${String(day).padStart(2, '0')}`;
              const status = monthStatuses[dateIso];
              const isSelected = selectedDate === dateIso;
              const isToday = todayIso === dateIso;

              return (
                <button
                  key={dateIso}
                  type="button"
                  onClick={() => handlePickDay(dateIso)}
                  className={`relative flex h-8 flex-col items-center justify-center rounded-lg text-[11px] font-medium transition ${
                    isSelected
                      ? 'bg-stone-900 font-semibold text-white'
                      : isToday
                      ? 'border border-stone-400 text-stone-900 hover:bg-stone-100'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="leading-none">{day}</span>
                  {status && (
                    <span className="mt-0.5 flex items-center gap-0.5">
                      {status.active > 0 && (
                        <span
                          className={`h-1 w-1 rounded-full ${
                            isSelected ? 'bg-red-300' : 'bg-red-500'
                          }`}
                        />
                      )}
                      {status.healing > 0 && (
                        <span
                          className={`h-1 w-1 rounded-full ${
                            isSelected ? 'bg-amber-300' : 'bg-amber-500'
                          }`}
                        />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="mt-2.5 flex items-center justify-center gap-3 border-t border-stone-200/70 pt-2 text-[10px] text-stone-500">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Active
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Healing
            </span>
          </div>

          {/* Quick Shortcuts */}
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handlePickDay(todayIso)}
              className="flex-1 rounded-lg border border-stone-200 bg-stone-50 py-1.5 text-[11px] font-semibold text-stone-700 transition hover:bg-stone-100"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handlePickDay(null)}
              className={`flex-1 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
                selectedDate === null
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-100'
              }`}
            >
              All Time
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
