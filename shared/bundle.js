// Sync bundle encoding/decoding (F7). Transport-agnostic text payloads:
// a human-readable block followed by one machine line "RSTK1:<base64url>".

import { BUNDLE_PREFIX, BUNDLE_TOKEN_RE } from './constants.js';

export function encodeBundle(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return BUNDLE_PREFIX + b64;
}

export function decodeBundle(text) {
  const m = String(text || '').match(BUNDLE_TOKEN_RE);
  if (!m) return null;
  let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || payload.v !== 1 || !payload.bundle_id) return null;
    return payload;
  } catch {
    return null;
  }
}

export function humanBlock({ storeName, lines, headerSuffix }) {
  const header = storeName ? `Restock (${storeName})` : `Restock${headerSuffix ? ' ' + headerSuffix : ''}`;
  const body = lines.map((l) => {
    const note = l.note ? ` (${l.note})` : '';
    const qty = l.qty && l.qty !== 1 ? ` x${l.qty}` : l.qty === 1 ? ' x1' : '';
    const unit = l.unit ? ` ${l.unit}` : '';
    return `- ${l.name}${note}${qty}${unit}`;
  });
  return [header, ...body].join('\n');
}
