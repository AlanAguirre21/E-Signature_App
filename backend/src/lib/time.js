import { config } from '../config/index.js';

function parts(date) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]));
}

/** Short zone label. Mexico City has no DST since 2022, so this is CST. */
export function tzLabel(date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: config.timeZone, timeZoneName: 'short' })
    .formatToParts(date)
    .find((p) => p.type === 'timeZoneName')?.value;
  return name && !name.startsWith('GMT') ? name : 'CST';
}

/** UI format DD/MM/YYYY HH:mm (spec §25.5). */
export function formatUi(date) {
  const p = parts(new Date(date));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

export function formatDate(date) {
  const p = parts(new Date(date));
  return `${p.day}/${p.month}/${p.year}`;
}

export function formatTime(date) {
  const p = parts(new Date(date));
  return `${p.hour}:${p.minute}`;
}

/** Stamp format YYYY-MM-DD HH:mm CST (spec §15). */
export function formatStamp(date) {
  const d = new Date(date);
  const p = parts(d);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${tzLabel(d)}`;
}

export const addMinutes = (d, m) => new Date(new Date(d).getTime() + m * 60_000);
export const addHours = (d, h) => addMinutes(d, h * 60);
export const addDays = (d, n) => addMinutes(d, n * 1440);
