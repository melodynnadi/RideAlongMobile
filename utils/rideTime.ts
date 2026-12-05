// A ride's scheduled start from its stored date ("2026-12-05") and time ("6:00 PM" from the
// apps, or "18:00" from recurring schedules), in the phone's local time.
// Splitting "6:00 PM" on ':' gives NaN minutes, which broke the cancellation-fee warning
// and the driver no-show button; use this instead. (The server does the same in Central
// time: server/services/rideTime.js.)

/** "6:00 PM", "6:00PM", "18:00" → minutes after midnight; null if unparseable. */
export function parseTimeToMinutes(time: unknown): number | null {
  if (typeof time !== 'string') return null;
  const t = time.trim().toUpperCase();
  const m12 = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (m12) {
    let h = Number(m12[1]);
    const min = Number(m12[2]);
    if (h < 1 || h > 12 || min > 59) return null;
    if (m12[3] === 'PM' && h !== 12) h += 12;
    if (m12[3] === 'AM' && h === 12) h = 0;
    return h * 60 + min;
  }
  const m24 = t.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    return h > 23 || min > 59 ? null : h * 60 + min;
  }
  return null;
}

/** The ride's start as a Date, or null without a YYYY-MM-DD date. No usable time = midnight. */
export function rideStartDate(date: unknown, time?: unknown): Date | null {
  const d = typeof date === 'string' ? date.trim().match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!d) return null;
  const minutes = parseTimeToMinutes(time) ?? 0;
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Math.floor(minutes / 60), minutes % 60, 0, 0);
}

/** Hours from now until the ride, or null if its date is unknown. */
export function hoursUntilRide(date: unknown, time?: unknown): number | null {
  const start = rideStartDate(date, time);
  return start ? (start.getTime() - Date.now()) / 3600000 : null;
}
