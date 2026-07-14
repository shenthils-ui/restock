import React, { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { rpc } from '../rpc.js';
import { fmtDay } from '../helpers.js';

function Field({ label, children }) {
  return (
    <label className="block mb-3">
      <span className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{label}</span>
      {children}
    </label>
  );
}

export default function ItemDetailScreen() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [alias, setAlias] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => setData(await rpc('getItem', { itemId: parseInt(id, 10) })), [id]);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;
  const { item, aliases, purchases, cadence, categories } = data;

  const save = async (patch) => {
    setError(null);
    try {
      await rpc('updateItem', { itemId: item.id, ...patch });
      setSaved(true);
      setTimeout(() => setSaved(false), 1200);
    } catch (err) {
      setError(err.message);
    }
    refresh();
  };

  const snoozed = item.snoozed_until && Date.parse(item.snoozed_until) > Date.parse(data.now);

  return (
    <div className="max-w-md mx-auto p-3" data-testid="item-detail">
      <button className="text-emerald-700 mb-2" onClick={() => navigate(-1)}>← Back</button>
      <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3">
        <Field label="Name">
          <input
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-lg font-semibold"
            defaultValue={item.canonical_name}
            data-testid="item-name"
            onBlur={(e) => { if (e.target.value.trim() && e.target.value !== item.canonical_name) save({ canonicalName: e.target.value }); }}
          />
        </Field>
        <div className="flex gap-2">
          <Field label="Category">
            <select className="border border-slate-300 rounded-lg px-2 py-2 bg-white" value={item.category}
                    data-testid="item-category"
                    onChange={(e) => save({ category: e.target.value })}>
              {[...new Set([...categories, item.category])].map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Default unit">
            <input className="w-24 border border-slate-300 rounded-lg px-2 py-2" defaultValue={item.default_unit || ''}
                   data-testid="item-unit"
                   onBlur={(e) => save({ defaultUnit: e.target.value.trim() || null })} />
          </Field>
        </div>
        {saved && <div className="text-emerald-700 text-sm">Saved ✓</div>}
        {error && <div className="text-red-700 text-sm bg-red-50 rounded-lg p-2 mt-1" data-testid="item-error">{error}</div>}
        {snoozed && (
          <div className="mt-1 text-sm text-amber-700 bg-amber-50 rounded-lg p-2 flex items-center justify-between" data-testid="snooze-state">
            <span>Snoozed until {fmtDay(item.snoozed_until)}</span>
            <button className="underline" onClick={() => save({ snoozedUntil: null })}>Unsnooze</button>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3" data-testid="staple-settings">
        <div className="flex items-center justify-between mb-2">
          <span className="font-semibold">Staple</span>
          <input
            type="checkbox" className="w-6 h-6 accent-emerald-600"
            checked={!!item.is_staple}
            data-testid="staple-toggle"
            onChange={(e) => save({ isStaple: e.target.checked })}
          />
        </div>
        <p className="text-xs text-slate-500 mb-2">Staples are meant for a handful of essentials you track exactly (rice, oil, eggs). Restock adds them to the list automatically when stock drops below the minimum.</p>
        {!!item.is_staple && (
          <div className="flex gap-2">
            <Field label="Min stock">
              <input type="number" step="any" className="w-20 border border-slate-300 rounded-lg px-2 py-2"
                     defaultValue={item.min_stock ?? ''} data-testid="staple-min"
                     onBlur={(e) => save({ minStock: e.target.value === '' ? null : parseFloat(e.target.value) })} />
            </Field>
            <Field label="Current stock">
              <input type="number" step="any" className="w-20 border border-slate-300 rounded-lg px-2 py-2"
                     defaultValue={item.stock ?? ''} data-testid="staple-stock-input"
                     onBlur={(e) => save({ stock: e.target.value === '' ? null : parseFloat(e.target.value) })} />
            </Field>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3" data-testid="alias-list">
        <span className="font-semibold block mb-2">Aliases</span>
        <p className="text-xs text-slate-500 mb-2">Other spellings or languages for this item; pasted lists match them automatically.</p>
        {aliases.map((a) => (
          <div key={a.id} className="flex items-center justify-between py-1 border-b border-slate-100">
            <span>{a.alias}</span>
            <button className="text-red-600 text-sm px-2" data-testid="alias-remove"
                    onClick={async () => { await rpc('removeItemAlias', { aliasId: a.id }); refresh(); }}>
              remove
            </button>
          </div>
        ))}
        <div className="flex gap-2 mt-2">
          <input className="flex-1 border border-slate-300 rounded-lg px-2 py-2" placeholder="new alias"
                 value={alias} onChange={(e) => setAlias(e.target.value)} data-testid="alias-input" />
          <button className="bg-emerald-600 text-white rounded-lg px-3 py-2 font-semibold" data-testid="alias-add"
                  onClick={async () => {
                    if (!alias.trim()) return;
                    await rpc('addItemAlias', { itemId: item.id, alias: alias.trim() });
                    setAlias(''); refresh();
                  }}>
            Add
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3" data-testid="item-stats">
        <span className="font-semibold block mb-2">Buying rhythm</span>
        <div className="text-sm text-slate-600 space-y-1">
          <div>Times bought: <b data-testid="stat-times">{cadence.purchaseCount}</b></div>
          <div>Median interval: <b data-testid="stat-median">{cadence.medianGapDays != null ? `${cadence.medianGapDays} days` : 'not enough data yet'}</b></div>
          <div>Last bought: <b data-testid="stat-last">{cadence.lastPurchase || 'never'}</b></div>
        </div>
      </div>

      {purchases.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3" data-testid="item-history">
          <span className="font-semibold block mb-2">History & prices</span>
          {purchases.map((p, i) => (
            <div key={p.event_id} className="flex items-center text-sm py-1 border-b border-slate-100">
              <span className="flex-1">{fmtDay(p.date)}
                {i < purchases.length - 1 && <span className="text-slate-400"> · gap {data.gaps[i]}d</span>}
              </span>
              <span className="text-slate-500 mr-3">{p.qty}{p.unit ? ` ${p.unit}` : '×'}</span>
              <span className="w-16 text-right">{p.price != null ? `€${p.price}` : '—'}</span>
              <span className="w-20 text-right text-slate-400 text-xs truncate">{p.store_name || ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
