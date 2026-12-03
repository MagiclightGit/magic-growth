export const OUTREACH_TIMEZONE = 'America/New_York';

export const OUTREACH_SEND_WINDOWS = [
  {
    id: 'morning',
    label: '美东上午',
    start: '09:00',
    end: '11:00',
    startMinutes: 9 * 60,
    endMinutes: 11 * 60,
  },
  {
    id: 'afternoon',
    label: '美东下午',
    start: '13:30',
    end: '15:30',
    startMinutes: 13 * 60 + 30,
    endMinutes: 15 * 60 + 30,
  },
  {
    id: 'evening',
    label: '美东晚上',
    start: '19:00',
    end: '20:30',
    startMinutes: 19 * 60,
    endMinutes: 20 * 60 + 30,
  },
] as const;

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  isoWeekday: number; // 1 = Mon .. 7 = Sun
};

const weekdayMap: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

const easternFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: OUTREACH_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});

export function getEasternParts(date: Date): ZonedParts {
  const parts = easternFormatter.formatToParts(date);
  const pick = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? '';
  const hourRaw = Number(pick('hour'));
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(pick('minute')),
    second: Number(pick('second')),
    isoWeekday: weekdayMap[pick('weekday')] ?? 1,
  };
}

/**
 * Convert a wall-clock date/time in America/New_York to an exact UTC Date,
 * accurately respecting EST (-05:00) and EDT (-04:00).
 */
export function easternWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = targetAsUtc + 5 * 60 * 60_000; // start near EST
  for (let i = 0; i < 3; i++) {
    const actual = getEasternParts(new Date(guess));
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  delta: number,
) {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    isoWeekday: d.getUTCDay() === 0 ? 7 : d.getUTCDay(),
  };
}

export function isWithinEasternSendWindow(
  date: Date,
  weekdaysOnly = false,
): boolean {
  const parts = getEasternParts(date);
  if (weekdaysOnly && parts.isoWeekday > 5) return false;
  const minutes = parts.hour * 60 + parts.minute + parts.second / 60;
  return OUTREACH_SEND_WINDOWS.some(
    (window) => minutes >= window.startMinutes && minutes < window.endMinutes,
  );
}

export function pickRandomEasternSendTime(options?: {
  from?: Date;
  minDaysOffset?: number;
  weekdaysOnly?: boolean;
  random?: () => number;
}): Date {
  const from = options?.from ?? new Date();
  const minDaysOffset = Math.max(0, Math.floor(options?.minDaysOffset ?? 0));
  const weekdaysOnly = options?.weekdaysOnly ?? false;
  const random = options?.random ?? Math.random;

  const baseParts = getEasternParts(from);
  const startDayOffset = minDaysOffset;

  for (let extra = 0; extra <= 14; extra++) {
    const day = addCalendarDays(
      baseParts.year,
      baseParts.month,
      baseParts.day,
      startDayOffset + extra,
    );
    if (weekdaysOnly && day.isoWeekday > 5) continue;

    const isSameDayAsNow = startDayOffset + extra === 0;
    const minUtcMs = isSameDayAsNow ? from.getTime() : 0;

    const candidates = OUTREACH_SEND_WINDOWS.map((window) => {
      const startUtc = easternWallTimeToUtc(
        day.year,
        day.month,
        day.day,
        Math.floor(window.startMinutes / 60),
        window.startMinutes % 60,
        0,
      ).getTime();
      const endUtc = easternWallTimeToUtc(
        day.year,
        day.month,
        day.day,
        Math.floor(window.endMinutes / 60),
        window.endMinutes % 60,
        0,
      ).getTime();
      const effectiveStart = Math.max(startUtc, minUtcMs);
      return { effectiveStart, endUtc };
    }).filter(
      ({ effectiveStart, endUtc }) => endUtc - effectiveStart >= 60_000,
    );

    if (!candidates.length) continue;

    const pickIndex = Math.min(
      candidates.length - 1,
      Math.floor(random() * candidates.length),
    );
    const chosen = candidates[pickIndex]!;
    const spanSeconds = Math.max(
      1,
      Math.floor((chosen.endUtc - chosen.effectiveStart) / 1000),
    );
    const offsetSeconds = Math.min(
      spanSeconds - 1,
      Math.floor(random() * spanSeconds),
    );
    return new Date(chosen.effectiveStart + offsetSeconds * 1000);
  }

  return new Date(from.getTime() + Math.max(1, minDaysOffset) * 86_400_000);
}
