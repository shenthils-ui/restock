import React, { useEffect, useState, useCallback } from 'react';
import { rpc } from '../rpc.js';
import { fmtDay } from '../helpers.js';

export default function HistoryScreen() {
  const [data, setData] = useState(null);
  const [itemId, setItemId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [showBackfill, setShowBackfill] = useState(false);
  const [bf, setBf] = useState({ itemId: '', date: new Date().toISOString().slice(0, 10), qty: '1', price: '', storeId: '' });
  const [msg, setMsg] = useState(null);

  const refresh = useCallback(async () => {
    setData(await rpc('history', {
      itemId: itemId ? parseInt(itemId, 10) : null,
      storeId: storeId ? parseInt(storeId, 10) : null,
    }));
  }, [itemId, storeId]);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="max-w-md mx-auto p-3" data-testid="history-screen">
      <div className="flex items-center gap-2 mb-2">
        <h1 className="text-xl font-bold text-slate-800 flex-1">History</h1>
        <button
          data-testid="backfill-toggle"
          className="bg-emerald-600 text-white rounded-xl px-4 py-2 font-semibold"
          onClick={() => setShowBackfill(!showBackfill)}
        >
          + Past purchase
        </button>
      </div>

      {showBackfill && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 mb-3" data-testid="backfill-form">
          <p className="text-xs text-slate-500 mb-2">Old receipts or remembered trips. These count for buying-rhythm predictions and sync like normal purchases.</p>
          <div className="grid grid-cols-2 gap-2">
            <select className="border border-slate-300 rounded-lg px-2 py-2 bg-white col-span-2" value={bf.itemId}
                    data-testid="backfill-item" onChange={(e) => setBf({ ...bf, itemId: e.target.value })}>
              <option value="">Choose item…</option>
              {data.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <input type="date" className="border border-slate-300 rounded-lg px-2 py-2" value={bf.date}
                   data-testid="backfill-date" onChange={(e) => setBf({ ...bf, date: e.target.value })} />
            <input type="number" step="any" min="0" className="border border-slate-300 rounded-lg px-2 py-2" placeholder="qty"
                   value={bf.qty} data-testid="backfill-qty" onChange={(e) => setBf({ ...bf, qty: e.target.value })} />
            <input type="number" step="any" min="0" className="border border-slate-300 rounded-lg px-2 py-2" placeholder="price (optional)"
                   value={bf.price} data-testid="backfill-price" onChange={(e) => setBf({ ...bf, price: e.target.value })} />
            <select className="border border-slate-300 rounded-lg px-2 py-2 bg-white" value={bf.storeId}
                    data-testid="backfill-store" onChange={(e) => setBf({ ...bf, storeId: e.target.value })}>
              <option value="">No store</option>
              {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <button
            data-testid="backfill-save"
            className="w-full mt-2 bg-emerald-600 text-white rounded-xl py-3 font-semibold disabled:opacity-40"
            disabled={!bf.itemId || !bf.date}
            onClick={async () => {
              await rpc('addPastPurchase', {
                itemId: parseInt(bf.itemId, 10),
                date: bf.date,
                qty: parseFloat(bf.qty) || 1,
                price: bf.price === '' ? null : parseFloat(bf.price),
                storeId: bf.storeId ? parseInt(bf.storeId, 10) : null,
              });
              setMsg('Purchase added.');
              setTimeout(() => setMsg(null), 1500);
              refresh();
            }}
          >
            Add purchase
          </button>
          {msg && <div className="text-emerald-700 text-sm mt-1" data-testid="backfill-msg">{msg}</div>}
        </div>
      )}

      <div className="flex gap-2 mb-2">
        <select className="flex-1 border border-slate-300 rounded-xl px-2 py-2 bg-white" value={itemId}
                data-testid="history-filter-item" onChange={(e) => setItemId(e.target.value)}>
          <option value="">All items</option>
          {data.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <select className="flex-1 border border-slate-300 rounded-xl px-2 py-2 bg-white" value={storeId}
                data-testid="history-filter-store" onChange={(e) => setStoreId(e.target.value)}>
          <option value="">All stores</option>
          {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
        {data.purchases.length === 0 && <p className="text-center text-slate-400 py-8" data-testid="history-empty">No purchases yet.</p>}
        {data.purchases.map((p) => (
          <div key={p.event_id} className="flex items-center px-4 py-3" data-testid="history-row">
            <div className="flex-1 min-w-0">
              <span className="font-medium">{p.item_name}</span>
              <div className="text-xs text-slate-400">{fmtDay(p.date)}{p.store_name ? ` · ${p.store_name}` : ''}</div>
            </div>
            <span className="text-slate-600 mr-3">{p.qty}{p.unit ? ` ${p.unit}` : '×'}</span>
            <span className="text-slate-800 w-16 text-right">{p.price != null ? `€${p.price}` : ''}</span>
          </div>
        ))}
      </div>
      <div className="text-center text-xs text-slate-400 py-3">{data.total} purchases total</div>
    </div>
  );
}
