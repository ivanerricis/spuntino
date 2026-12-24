import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isDue, nextSlot, previousSlot } from './schedule';

/** Clock changes in Italy: 28 March 2027 at 02:00 → 03:00, 31 October 2027 at 03:00 → 02:00. */
describe('schedule across the clock changes (Europe/Rome)', () => {
  const before = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Europe/Rome';
  });
  afterAll(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });

  const daily = { frequency: 'daily' as const, timeLocal: '02:30', weekday: null };
  /** Sunday, the day of both changes. */
  const weekly = { frequency: 'weekly' as const, timeLocal: '02:30', weekday: 7 };
  const at = (month: number, day: number, hour: number, minute = 0) => new Date(2027, month - 1, day, hour, minute);
  const local = (d: Date) => `${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${d.getMinutes()}`;

  it('runs with the time zone of the test', () => {
    // Otherwise everything below would pass without testing anything.
    expect([at(1, 15, 12).getTimezoneOffset(), at(7, 15, 12).getTimezoneOffset()]).toEqual([-60, -120]);
  });

  // Hours, not dates: the table is built before beforeAll sets the time zone.
  it.each([1, 3])('March, daily at %i:00: the slot of the day before keeps its time, so no extra backup', (hour) => {
    const now = at(3, 28, hour);
    expect(local(previousSlot(daily, now))).toBe('3-27 2:30');
    const ran = { enabled: true, now, settingsUpdatedAt: at(3, 1, 0), lastScheduledStart: at(3, 27, 2, 30) };
    expect(isDue({ ...daily, enabled: true }, ran)).toBe(false);
  });

  it('March, daily: the missing 02:30 happens at 03:30, then 02:30 again', () => {
    expect(local(previousSlot(daily, at(3, 28, 4)))).toBe('3-28 3:30');
    expect(local(nextSlot(daily, at(3, 27, 3)))).toBe('3-28 3:30');
    expect(local(nextSlot(daily, at(3, 28, 4)))).toBe('3-29 2:30');
    expect(local(previousSlot(daily, at(3, 29, 1)))).toBe('3-28 3:30');
  });

  it('March, weekly: last and next Sunday keep their time', () => {
    expect(local(previousSlot(weekly, at(3, 28, 3)))).toBe('3-21 2:30');
    expect(local(nextSlot(weekly, at(3, 28, 4)))).toBe('4-4 2:30');
    expect(local(previousSlot(weekly, at(4, 3, 12)))).toBe('3-28 3:30');
    expect(local(nextSlot(weekly, at(3, 22, 12)))).toBe('3-28 3:30');
  });

  it('October: the hour that comes twice gives one slot only', () => {
    const first = previousSlot(daily, at(10, 31, 4));
    expect(local(first)).toBe('10-31 2:30');
    // One hour later the wall clock says 02:30 again.
    const again = new Date(first.getTime() + 3_600_000);
    expect(previousSlot(daily, again)).toEqual(first);
    expect(local(nextSlot(daily, again))).toBe('11-1 2:30');
    expect(local(previousSlot(weekly, again))).toBe('10-31 2:30');
    expect(local(nextSlot(weekly, again))).toBe('11-7 2:30');
  });
});
