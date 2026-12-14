import type { SharedMemory } from '../types';

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

export function validDay(value: string, today: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value > today) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value);
}

// Treat local calendar labels as UTC midnights so DST never changes a day count.
export function milestone(start: string, today: string) {
  if (!validDay(start, today)) return null;
  const year = Number(today.slice(0, 4));
  function anniversary(y: number) {
    const candidate = y + start.slice(4);
    // Celebrate leap-day anniversaries on February 28 in non-leap years.
    return new Date(candidate).getUTCMonth() === Number(start.slice(5, 7)) - 1
      ? candidate
      : y + '-02-28';
  }
  let next = anniversary(year);
  if (next < today || next === start) next = anniversary(year + 1);
  return {
    days: (Date.parse(today) - Date.parse(start)) / 86400000,
    remaining: (Date.parse(next) - Date.parse(today)) / 86400000,
  };
}

export function timeline(items: SharedMemory[], query = '') {
  const term = query.trim().toLowerCase();
  return items
    .filter((item) =>
      [item.title, item.description, item.memoryDate].some((field) =>
        field?.toLowerCase().includes(term)
      )
    )
    .sort(
      (a, b) =>
        b.memoryDate.localeCompare(a.memoryDate) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id)
    );
}
