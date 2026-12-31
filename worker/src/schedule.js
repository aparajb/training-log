// Pure scheduling helpers: no KV, no network, so they can be unit tested.

export const WINDOW_MIN = 30;

// Local wall-clock parts of `now` (ms) in IANA zone `tz`
export function localParts(now, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, dow, minutes: (+p.hour % 24) * 60 + +p.minute };
}

export const toMinutes = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// Reminders of `sub` that should go out at `now`: on one of their days, at or up to 30 min past
// their time, not already sent today, and (if skipIfDone) today not marked done.
export function dueReminders(sub, now) {
  const { date, dow, minutes } = localParts(now, sub.tz);
  const lastSent = sub.lastSent || {};
  return (sub.reminders || []).filter(r => {
    const late = minutes - toMinutes(r.time);
    return r.days.includes(dow) && late >= 0 && late < WINDOW_MIN
      && lastSent[r.id] !== date
      && !(r.skipIfDone && sub.doneDate === date);
  }).map(r => ({ reminder: r, date }));
}

export function validTz(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}
