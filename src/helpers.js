export async function shareText(text) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // fall through to clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function daysAgo(iso, nowIso) {
  if (!iso) return null;
  const days = Math.floor((Date.parse(nowIso || new Date().toISOString()) - Date.parse(iso)) / 86400000);
  return days;
}

export function fmtDay(iso) {
  return String(iso || '').slice(0, 10);
}

export const SOURCE_BADGES = {
  parsed: { label: 'parsed', cls: 'bg-sky-100 text-sky-700' },
  cadence: { label: 'due', cls: 'bg-amber-100 text-amber-700' },
  stock: { label: 'stock', cls: 'bg-violet-100 text-violet-700' },
  synced: { label: 'synced', cls: 'bg-emerald-100 text-emerald-700' },
};
