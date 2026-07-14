import React, { useEffect, useState, useCallback, useRef } from 'react';
import { rpc } from '../rpc.js';
import { shareText, daysAgo, SOURCE_BADGES } from '../helpers.js';
import { UNSORTED_CATEGORY } from '../../shared/constants.js';

// ---------------------------------------------------------------- share modal
export function ShareModal({ text, title, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 p-3" data-testid="share-modal" role="dialog" aria-modal="true" aria-label="Share sync bundle">
      <div className="bg-white rounded-2xl p-4 w-full max-w-md shadow-xl">
        <h2 className="font-bold text-lg mb-2">{title || 'Share sync bundle'}</h2>
        <p className="text-sm text-slate-600 mb-2">Send this to the other phone (WhatsApp works great). It imports it via Share → Restock, or by pasting into its Import screen.</p>
        <textarea
          readOnly
          data-testid="bundle-text"
          className="w-full h-40 border border-slate-300 rounded-xl p-2 text-xs font-mono mb-3"
          value={text}
          onFocus={(e) => e.target.select()}
        />
        <div className="flex gap-2">
          <button
            className="flex-1 bg-emerald-600 text-white rounded-xl py-3 font-semibold active:bg-emerald-700"
            onClick={async () => {
              const r = await shareText(text);
              if (r === 'copied') setCopied(true);
              else if (r === 'shared') onClose();
            }}
          >
            Share
          </button>
          <button
            className="flex-1 bg-slate-100 text-slate-800 rounded-xl py-3 font-semibold active:bg-slate-200"
            onClick={async () => {
              try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* textarea select is the fallback */ }
            }}
          >
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
          <button className="px-4 bg-slate-100 rounded-xl font-semibold active:bg-slate-200" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- add box
function AddBox({ tripMode, categories, onDone }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [creating, setCreating] = useState(false);
  const [category, setCategory] = useState(categories[0] || 'Other');
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (!query) { setResults([]); return; }
    const mySeq = ++seq.current;
    rpc('searchItems', { query }).then((rows) => {
      if (seq.current === mySeq) setResults(rows);
    });
  }, [q]);

  const reset = () => { setQ(''); setResults([]); setCreating(false); };

  const add = async (payload) => {
    const entry = await rpc('addListEntry', payload);
    let eventId = null;
    if (tripMode) {
      // Spontaneous buys: add + check in one step.
      const res = await rpc('checkEntry', { entryId: entry.entry_id });
      eventId = res.eventId;
    }
    reset();
    onDone(eventId, entry);
  };

  return (
    <div className="relative">
      <input
        data-testid="add-box"
        aria-label="Add to shopping list"
        className="w-full border border-slate-300 rounded-xl px-4 py-3 text-lg bg-white"
        placeholder={tripMode ? 'Add & check (bought something extra?)' : 'Add to list…'}
        value={q}
        onChange={(e) => { setQ(e.target.value); setCreating(false); }}
      />
      {q.trim() && (
        <div className="absolute z-20 inset-x-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden" data-testid="add-suggestions">
          {results.map((r) => (
            <button
              key={r.id}
              data-testid="suggestion-item"
              className="w-full text-left px-4 py-3 border-b border-slate-100 active:bg-emerald-50"
              onClick={() => add({ itemId: r.id })}
            >
              <span className="font-medium">{r.name}</span>
              <span className="text-xs text-slate-500 ml-2">{r.category}</span>
            </button>
          ))}
          {!creating ? (
            <div className="flex">
              <button
                data-testid="create-new-item"
                className="flex-1 text-left px-4 py-3 text-emerald-700 font-medium active:bg-emerald-50"
                onClick={() => setCreating(true)}
              >
                + New item “{q.trim()}”
              </button>
              <button
                data-testid="add-free-text"
                className="px-4 py-3 text-slate-600 active:bg-slate-50"
                onClick={() => add({ freeText: q.trim() })}
              >
                as text
              </button>
            </div>
          ) : (
            <div className="p-3 flex gap-2 items-center bg-emerald-50/50">
              <select
                data-testid="new-item-category"
                className="border border-slate-300 rounded-lg px-2 py-2 flex-1 bg-white"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {categories.map((c) => <option key={c}>{c}</option>)}
              </select>
              <button
                data-testid="confirm-new-item"
                className="bg-emerald-600 text-white rounded-lg px-4 py-2 font-semibold"
                onClick={() => add({ newItem: { name: q.trim(), category } })}
              >
                Create
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- entry rows
function Badge({ source }) {
  const b = SOURCE_BADGES[source];
  if (!b) return null;
  return <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${b.cls}`}>{b.label}</span>;
}

function EntryRow({ entry, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(entry.qty);
  const [note, setNote] = useState(entry.note || '');

  const name = entry.item_name || entry.free_text || '?';
  return (
    <div className="bg-white border-b border-slate-100" data-testid="list-entry" data-entry-id={entry.entry_id}>
      <button className="w-full text-left px-4 py-3 flex items-center gap-2" onClick={() => setEditing(!editing)}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium truncate">{name}</span>
            {!!entry.check_first && <span className="text-amber-600 font-bold" title="check first" data-testid="check-first-badge">?</span>}
            <Badge source={entry.source} />
          </div>
          {entry.note && <div className="text-sm text-slate-500 truncate">{entry.note}</div>}
        </div>
        <span className="text-slate-600 text-sm shrink-0">{entry.qty}{entry.unit ? ` ${entry.unit}` : '×'}</span>
      </button>
      {editing && (
        <div className="px-4 pb-3 flex gap-2 items-center">
          <input
            type="number" step="any" min="0"
            className="w-20 border border-slate-300 rounded-lg px-2 py-2"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            data-testid="entry-qty"
          />
          <input
            className="flex-1 border border-slate-300 rounded-lg px-2 py-2"
            placeholder="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            className="bg-emerald-600 text-white rounded-lg px-3 py-2 font-semibold"
            data-testid="entry-save"
            onClick={async () => {
              await rpc('updateListEntry', { entryId: entry.entry_id, qty: parseFloat(qty) || 1, note: note || null });
              setEditing(false);
              onChanged();
            }}
          >
            Save
          </button>
          <button
            className="text-red-600 px-2 py-2"
            data-testid="entry-remove"
            onClick={async () => {
              await rpc('removeListEntry', { entryId: entry.entry_id });
              onChanged();
            }}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

function TripRow({ entry, checked, onCheck }) {
  const name = entry.item_name || entry.free_text || '?';
  return (
    <div className={`flex items-center gap-3 px-4 py-4 border-b border-slate-100 ${checked ? 'bg-slate-50 opacity-60' : 'bg-white'}`} data-testid={checked ? 'trip-entry-checked' : 'trip-entry'}>
      <button
        aria-label={`check ${name}`}
        data-testid="trip-checkbox"
        disabled={checked}
        onClick={() => onCheck(entry)}
        className={`w-9 h-9 rounded-lg border-2 shrink-0 flex items-center justify-center text-xl
          ${checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 bg-white active:bg-emerald-50'}`}
      >
        {checked ? '✓' : ''}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className={`text-lg font-medium truncate ${checked ? 'line-through' : ''}`}>{name}</span>
          {!!entry.check_first && <span className="text-amber-600 font-bold text-lg">?</span>}
        </div>
        {entry.note && <div className="text-sm text-slate-500 truncate">{entry.note}</div>}
      </div>
      <span className="text-slate-600 shrink-0">{entry.qty}{entry.unit ? ` ${entry.unit}` : '×'}</span>
    </div>
  );
}

// Inline qty/price editor after a check-off. Price is optional and skippable
// with one tap; never blocks the flow. Undo reverses a mis-tap on the spot
// (the purchase has not been shared yet, so it can safely be deleted).
function PurchaseEditor({ pending, onDone, onUndo }) {
  const [qty, setQty] = useState(pending.qty);
  const [price, setPrice] = useState('');
  return (
    <div className="fixed bottom-16 inset-x-0 px-3 z-40" data-testid="purchase-editor">
      <div className="bg-slate-800 text-white rounded-2xl p-3 shadow-xl flex items-center gap-2 max-w-md mx-auto">
        <button
          aria-label={`undo checking off ${pending.name}`}
          className="px-2 py-2 text-amber-300 font-semibold"
          data-testid="purchase-undo"
          onClick={onUndo}
        >
          Undo
        </button>
        <span className="font-medium truncate flex-1">{pending.name}</span>
        <input
          type="number" step="any" min="0" inputMode="decimal"
          className="w-16 rounded-lg px-2 py-2 text-slate-900 bg-white"
          value={qty}
          data-testid="purchase-qty"
          onChange={(e) => setQty(e.target.value)}
        />
        <input
          type="number" step="any" min="0" inputMode="decimal"
          placeholder="€"
          className="w-20 rounded-lg px-2 py-2 text-slate-900 bg-white"
          value={price}
          data-testid="purchase-price"
          onChange={(e) => setPrice(e.target.value)}
        />
        <button
          className="bg-emerald-500 rounded-lg px-3 py-2 font-semibold"
          data-testid="purchase-save"
          onClick={() => onDone({ qty: parseFloat(qty) || pending.qty, price: price === '' ? undefined : parseFloat(price) })}
        >
          OK
        </button>
        <button className="px-2 py-2 text-slate-300" data-testid="purchase-skip" onClick={() => onDone(null)}>
          Skip
        </button>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- screen
export default function ListScreen() {
  const [data, setData] = useState(null);
  const [share, setShare] = useState(null);
  const [storePicker, setStorePicker] = useState(false);
  const [storeId, setStoreId] = useState('');
  const [dueOpen, setDueOpen] = useState(true);
  const [staplesOpen, setStaplesOpen] = useState(false);
  const [pending, setPending] = useState(null); // {eventId, name, qty}

  const refresh = useCallback(async () => setData(await rpc('listScreen')), []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500" data-testid="list-loading">Loading…</div>;

  const tripMode = !!data.trip;
  const groups = new Map();
  for (const e of data.entries) {
    const cat = e.item_id ? (e.item_category || 'Other') : UNSORTED_CATEGORY;
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(e);
  }

  const checkEntry = async (entry) => {
    const res = await rpc('checkEntry', { entryId: entry.entry_id });
    setPending({
      eventId: res.eventId,
      entryId: entry.entry_id,
      name: entry.item_name || entry.free_text,
      qty: res.entry.qty,
    });
    refresh();
  };

  const lowStaples = data.staples.filter((s) => s.min_stock != null && (s.stock ?? 0) < s.min_stock);

  return (
    <div className="max-w-md mx-auto">
      <header className={`sticky top-0 z-30 px-3 pt-3 pb-2 ${tripMode ? 'bg-emerald-700' : 'bg-slate-50'}`}>
        {tripMode && (
          <div className="flex items-center justify-between text-white mb-2" data-testid="trip-banner">
            <span className="font-bold text-lg flex-1 truncate">
              Trip{data.trip.storeName ? ` · ${data.trip.storeName}` : ''}
            </span>
            {data.checkedThisTrip.length === 0 && (
              <button
                data-testid="cancel-trip"
                className="text-emerald-100 underline mr-3 py-2"
                onClick={async () => {
                  await rpc('cancelTrip');
                  refresh();
                }}
              >
                Cancel
              </button>
            )}
            <button
              data-testid="finish-trip"
              className="bg-white text-emerald-800 rounded-xl px-4 py-2 font-bold active:bg-emerald-100"
              onClick={async () => {
                const res = await rpc('finishTrip');
                setPending(null);
                // Sharing is the natural closing act of every trip.
                const shared = await shareText(res.bundleText);
                setShare({ text: res.bundleText, title: shared === 'shared' ? 'Shared ✓ — share again?' : 'Trip done — share with the other phone' });
                refresh();
              }}
            >
              Finish trip
            </button>
          </div>
        )}
        <AddBox
          tripMode={tripMode}
          categories={data.categories}
          onDone={(eventId, entry) => {
            // Spontaneous trip-mode buys get the same qty/price/undo editor
            // as a normal check-off.
            if (eventId && entry) {
              setPending({
                eventId,
                entryId: entry.entry_id,
                name: entry.item_name || entry.free_text,
                qty: entry.qty,
              });
            }
            refresh();
          }}
        />
      </header>

      {!tripMode && (
        <>
          {data.due.length > 0 && (
            <section className="mx-3 mt-2 bg-amber-50 border border-amber-200 rounded-xl overflow-hidden" data-testid="due-section">
              <button className="w-full flex justify-between items-center px-4 py-2 font-semibold text-amber-800" onClick={() => setDueOpen(!dueOpen)}>
                <span>Due ({data.due.length})</span>
                <span>{dueOpen ? '▾' : '▸'}</span>
              </button>
              {dueOpen && data.due.map((d) => (
                <div key={d.itemId} className="flex items-center gap-2 px-4 py-2 border-t border-amber-100" data-testid="due-item" data-item-name={d.name}>
                  <div className="flex-1 min-w-0">
                    <span className="font-medium">{d.name}</span>
                    {d.overdue && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold" data-testid="overdue-badge">overdue</span>}
                    <div className="text-xs text-amber-700">{d.daysSinceLast}d since last · usually every {d.medianGapDays}d</div>
                  </div>
                  <button
                    data-testid="due-add"
                    className="bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold"
                    onClick={async () => { await rpc('addDueToList', { itemId: d.itemId }); refresh(); }}
                  >
                    Add
                  </button>
                  <button
                    data-testid="due-snooze"
                    className="bg-amber-100 text-amber-800 rounded-lg px-3 py-2 text-sm font-semibold"
                    onClick={async () => { await rpc('snoozeItem', { itemId: d.itemId }); refresh(); }}
                  >
                    Snooze
                  </button>
                </div>
              ))}
            </section>
          )}

          {data.staples.length > 0 && (
            <section className={`mx-3 mt-2 rounded-xl border overflow-hidden ${lowStaples.length ? 'bg-violet-50 border-violet-200' : 'bg-white border-slate-200'}`} data-testid="staples-panel">
              <button className="w-full flex justify-between items-center px-4 py-2 font-semibold text-slate-700" onClick={() => setStaplesOpen(!staplesOpen)}>
                <span>Staples{lowStaples.length ? ` · ${lowStaples.length} low` : ''}</span>
                <span>{staplesOpen ? '▾' : '▸'}</span>
              </button>
              {staplesOpen && data.staples.map((s) => (
                <div key={s.id} className="flex items-center gap-2 px-4 py-2 border-t border-slate-100" data-testid="staple-row" data-item-name={s.name}>
                  <div className="flex-1">
                    <span className="font-medium">{s.name}</span>
                    <span className={`ml-2 text-sm ${s.min_stock != null && (s.stock ?? 0) < s.min_stock ? 'text-red-600 font-semibold' : 'text-slate-500'}`} data-testid="staple-stock">
                      {s.stock ?? 0}{s.default_unit ? ` ${s.default_unit}` : ''} / min {s.min_stock ?? '–'}
                    </span>
                  </div>
                  <button
                    data-testid="staple-minus"
                    aria-label={`use one ${s.name}`}
                    className="w-11 h-11 rounded-xl bg-slate-100 text-2xl font-bold text-slate-700 active:bg-slate-200"
                    onClick={async () => { await rpc('adjustStock', { itemId: s.id, delta: -1 }); refresh(); }}
                  >
                    −
                  </button>
                  <button
                    data-testid="staple-plus"
                    aria-label={`correct up ${s.name}`}
                    className="w-11 h-11 rounded-xl bg-slate-100 text-xl font-bold text-slate-500 active:bg-slate-200"
                    onClick={async () => { await rpc('adjustStock', { itemId: s.id, delta: 1 }); refresh(); }}
                  >
                    +
                  </button>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      <main className="mt-2" data-testid="list-groups">
        {data.entries.length === 0 && (
          <p className="text-center text-slate-400 py-10" data-testid="empty-list">List is empty. Add something above.</p>
        )}
        {[...groups.entries()].map(([cat, entries]) => (
          <section key={cat}>
            <h2 className="px-4 pt-3 pb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{cat}</h2>
            <div className="border-t border-slate-100">
              {entries.map((e) =>
                tripMode
                  ? <TripRow key={e.entry_id} entry={e} checked={false} onCheck={checkEntry} />
                  : <EntryRow key={e.entry_id} entry={e} onChanged={refresh} />
              )}
            </div>
          </section>
        ))}
        {tripMode && data.checkedThisTrip.length > 0 && (
          <section>
            <h2 className="px-4 pt-4 pb-1 text-xs font-bold uppercase tracking-wide text-slate-400">In the cart</h2>
            {data.checkedThisTrip.map((e) => (
              <TripRow key={e.entry_id} entry={e} checked onCheck={() => {}} />
            ))}
          </section>
        )}
      </main>

      <footer className="px-4 py-6 text-center">
        {!tripMode && (
          <div className="flex gap-2 justify-center mb-4">
            <button
              data-testid="start-trip"
              className="bg-emerald-600 text-white rounded-xl px-6 py-3 text-lg font-bold active:bg-emerald-700"
              onClick={() => setStorePicker(true)}
            >
              Start trip
            </button>
            <button
              data-testid="share-sync"
              className="bg-white border border-slate-300 text-slate-700 rounded-xl px-4 py-3 font-semibold active:bg-slate-100"
              onClick={async () => {
                const res = await rpc('buildSyncBundle');
                setShare({ text: res.bundleText, title: 'Share sync' });
              }}
            >
              Share sync
            </button>
          </div>
        )}
        <div data-testid="drift-indicator">
          {data.peers.map((p) => {
            const days = daysAgo(p.last_exchange_at, data.now);
            return (
              <div key={p.device_id} className="text-xs text-slate-400">
                Last exchange with {p.name || p.device_id}: {days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}
              </div>
            );
          })}
          {data.peers.length === 0 && <div className="text-xs text-slate-300">No sync partner yet — finish a trip and share the bundle.</div>}
        </div>
      </footer>

      {storePicker && (
        <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 p-3" data-testid="store-picker" role="dialog" aria-modal="true" aria-label="Choose store">
          <div className="bg-white rounded-2xl p-4 w-full max-w-sm shadow-xl">
            <h2 className="font-bold text-lg mb-3">Where are you shopping?</h2>
            <select
              className="w-full border border-slate-300 rounded-xl px-3 py-3 text-lg mb-3 bg-white"
              value={storeId}
              data-testid="store-select"
              onChange={(e) => setStoreId(e.target.value)}
            >
              <option value="">No store</option>
              {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="flex gap-2">
              <button
                data-testid="confirm-start-trip"
                className="flex-1 bg-emerald-600 text-white rounded-xl py-3 text-lg font-bold active:bg-emerald-700"
                onClick={async () => {
                  await rpc('startTrip', { storeId: storeId ? parseInt(storeId, 10) : null });
                  setStorePicker(false);
                  refresh();
                }}
              >
                Start
              </button>
              <button className="px-4 bg-slate-100 rounded-xl font-semibold" onClick={() => setStorePicker(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {pending && (
        <PurchaseEditor
          pending={pending}
          onDone={async (edit) => {
            if (edit && pending.eventId) {
              await rpc('amendPurchase', { eventId: pending.eventId, qty: edit.qty, price: edit.price });
              refresh();
            }
            setPending(null);
          }}
          onUndo={async () => {
            await rpc('undoCheck', { entryId: pending.entryId, eventId: pending.eventId });
            setPending(null);
            refresh();
          }}
        />
      )}

      {share && <ShareModal text={share.text} title={share.title} onClose={() => setShare(null)} />}
    </div>
  );
}
