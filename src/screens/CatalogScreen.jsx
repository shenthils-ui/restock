import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../rpc.js';
import { normalize } from '../../shared/normalize.js';

export default function CatalogScreen() {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState('Other');

  const refresh = useCallback(async () => setData(await rpc('catalog')), []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  const nq = normalize(q);
  const items = nq ? data.items.filter((i) => normalize(i.canonical_name).includes(nq)) : data.items;
  const groups = new Map();
  for (const i of items) {
    if (!groups.has(i.category)) groups.set(i.category, []);
    groups.get(i.category).push(i);
  }

  return (
    <div className="max-w-md mx-auto p-3" data-testid="catalog-screen">
      <div className="flex items-center gap-2 mb-2">
        <h1 className="text-xl font-bold text-slate-800 flex-1">Catalog</h1>
        <button
          data-testid="catalog-new-item"
          className="bg-emerald-600 text-white rounded-xl px-4 py-2 font-semibold"
          onClick={() => setAdding(!adding)}
        >
          + New
        </button>
      </div>
      {adding && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 mb-2 flex gap-2">
          <input className="flex-1 border border-slate-300 rounded-lg px-2 py-2" placeholder="Item name"
                 value={newName} onChange={(e) => setNewName(e.target.value)} data-testid="new-item-name" />
          <select className="border border-slate-300 rounded-lg px-2 py-2 bg-white" value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}>
            {data.categories.map((c) => <option key={c}>{c}</option>)}
          </select>
          <button
            className="bg-emerald-600 text-white rounded-lg px-3 py-2 font-semibold"
            data-testid="new-item-save"
            onClick={async () => {
              if (!newName.trim()) return;
              await rpc('createItem', { name: newName.trim(), category: newCat });
              setNewName(''); setAdding(false); refresh();
            }}
          >
            Save
          </button>
        </div>
      )}
      <input
        data-testid="catalog-search"
        className="w-full border border-slate-300 rounded-xl px-4 py-3 bg-white mb-2"
        placeholder="Search items…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {[...groups.entries()].map(([cat, list]) => (
        <section key={cat}>
          <h2 className="px-1 pt-3 pb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{cat}</h2>
          <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {list.map((i) => (
              <Link key={i.id} to={`/catalog/${i.id}`} className="flex items-center px-4 py-3 active:bg-emerald-50" data-testid="catalog-item">
                <span className="flex-1 font-medium">{i.canonical_name}</span>
                {!!i.is_staple && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 mr-2">staple</span>}
                <span className="text-xs text-slate-400">{i.times_bought}×</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
