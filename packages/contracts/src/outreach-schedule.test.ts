import { describe, expect, it } from 'vitest';
import {
  getEasternParts,
  isWithinEasternSendWindow,
  pickRandomEasternSendTime,
} from './outreach-schedule.js';

describe('US Eastern outreach random send scheduler', () => {
  it('picks a random timestamp inside one of the three ET windows when starting before 09:00 ET', () => {
    // 2026-12-03 07:00 EST (UTC-5) = 12:00Z
    const base = new Date('2026-12-03T12:00:00Z');
    for (const r of [0, 0.34, 0.7, 0.99]) {
      const picked = pickRandomEasternSendTime({
        from: base,
        random: () => r,
      });
      expect(picked.getTime()).toBeGreaterThanOrEqual(base.getTime());
      expect(isWithinEasternSendWindow(picked)).toBe(true);
      const parts = getEasternParts(picked);
      expect(parts.year).toBe(2026);
      expect(parts.month).toBe(12);
      expect(parts.day).toBe(3);
    }
  });

  it('rolls over to the next day when past 20:30 ET', () => {
    // 2026-12-03 21:00 EST = 2026-12-04T02:00:00Z
    const base = new Date('2026-12-04T02:00:00Z');
    const picked = pickRandomEasternSendTime({
      from: base,
      random: () => 0.5,
    });
    expect(isWithinEasternSendWindow(picked)).toBe(true);
    const parts = getEasternParts(picked);
    expect(parts.day).toBe(4);
  });

  it('handles remaining windows on the same day when called mid-afternoon ET', () => {
    // 2026-12-03 16:00 EST = 21:00Z -> only evening 19:00-20:30 ET remains today
    const base = new Date('2026-12-03T21:00:00Z');
    const picked = pickRandomEasternSendTime({
      from: base,
      random: () => 0.5,
    });
    const parts = getEasternParts(picked);
    expect(parts.day).toBe(3);
    expect(parts.hour).toBeGreaterThanOrEqual(19);
    expect(isWithinEasternSendWindow(picked)).toBe(true);
  });

  it('respects minDaysOffset and weekdaysOnly across weekends', () => {
    // 2026-12-03 is Thursday; +3 days = Sunday Dec 6 -> should skip to Monday Dec 7
    const base = new Date('2026-12-03T15:00:00Z');
    const picked = pickRandomEasternSendTime({
      from: base,
      minDaysOffset: 3,
      weekdaysOnly: true,
      random: () => 0.2,
    });
    const parts = getEasternParts(picked);
    expect(parts.day).toBe(7);
    expect(parts.isoWeekday).toBe(1);
    expect(isWithinEasternSendWindow(picked, true)).toBe(true);
  });

  it('handles US Eastern Daylight Saving Time (EDT, UTC-4) accurately', () => {
    // 2026-07-15 08:00 EDT = 12:00Z
    const base = new Date('2026-07-15T12:00:00Z');
    const picked = pickRandomEasternSendTime({
      from: base,
      random: () => 0, // selects 09:00:00 EDT = 13:00:00Z
    });
    expect(picked.toISOString()).toBe('2026-07-15T13:00:00.000Z');
    expect(isWithinEasternSendWindow(picked)).toBe(true);
  });
});
