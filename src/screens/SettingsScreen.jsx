import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../rpc.js';
import { downloadJson, daysAgo } from '../helpers.js';
import { ShareModal } from './ListScreen.jsx';

function Card({ title, children, testid }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 mb-3" data-testid={testid}>
      <h2 className="font-semibold mb-2">{title}</h2>
      {children}
    </div>
  );
}

export default function SettingsScreen({ onDeviceNameChange }) {
  const [s, setS] = useState(null);
  const [share, setShare] = useState(null);
  const [msg, setMsg] = useState(null);
  const [catText, setCatText] = useState('');
  const [unitText, setUnitText] = useState('');
  const [newStore, setNewStore] = useState('');
  const [aliasFor, setAliasFor] = useState(null);
  const [aliasText, setAliasText] = useState('');
  const [exportRange, setExportRange] = useState({
    from: new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
    to: new Date().toISOString().slice(0, 10),
  });
  const fileRef = useRef();

  const refresh = useCallback(async () => {
    const data = await rpc('getSettings');
    setS(data);
    setCatText(data.categories.join('\n'));
    setUnitText(data.unitWords.join(', '));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(null), 1800); };

  if (!s) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="max-w-md mx-auto p-3" data-testid="settings-screen">
      <h1 className="text-xl font-bold text-slate-800 mb-2">Settings</h1>
      {msg && <div className="fixed top-3 inset-x-3 z-50 bg-emerald-600 text-white rounded-xl p-3 text-center shadow-lg" data-testid="settings-msg">{msg}</div>}

      <Card title="This device" testid="settings-device">
        <div className="flex gap-2 items-center">
          <input className="flex-1 border border-slate-300 rounded-lg px-3 py-2" defaultValue={s.deviceName || ''}
                 data-testid="settings-device-name"
                 onBlur={async (e) => {
                   if (e.target.value.trim() && e.target.value !== s.deviceName) {
                     await rpc('setDeviceName', { deviceName: e.target.value });
                     flash('Device name saved');
                     onDeviceNameChange && onDeviceNameChange();
                   }
                 }} />
        </div>
        <div className="text-xs text-slate-400 mt-1">Device id: {s.deviceId}</div>
        {s.peers.length > 0 && (
          <div className="text-xs text-slate-500 mt-1">
            {s.peers.map((p) => {
              const d = daysAgo(p.last_exchange_at);
              return <div key={p.device_id}>Sync partner: {p.name || p.device_id} — last exchange {d === 0 ? 'today' : `${d}d ago`}</div>;
            })}
          </div>
        )}
      </Card>

      <Card title="Sync" testid="settings-sync">
        <p className="text-xs text-slate-500 mb-2">Sends all open list items plus recent purchases. Normally this happens automatically when you finish a trip.</p>
        <button
          data-testid="settings-share-sync"
          className="w-full bg-emerald-600 text-white rounded-xl py-3 font-semibold"
          onClick={async () => {
            const res = await rpc('buildSyncBundle');
            setShare(res.bundleText);
          }}
        >
          Share sync now
        </button>
      </Card>

      <Card title="Categories" testid="settings-categories">
        <p className="text-xs text-slate-500 mb-1">One per line, in display order.</p>
        <textarea className="w-full h-32 border border-slate-300 rounded-lg p-2 text-sm" value={catText}
                  data-testid="settings-categories-text" onChange={(e) => setCatText(e.target.value)} />
        <button className="mt-1 bg-slate-800 text-white rounded-lg px-4 py-2 text-sm font-semibold"
                data-testid="settings-categories-save"
                onClick={async () => {
                  await rpc('setCategories', { categories: catText.split('\n') });
                  flash('Categories saved'); refresh();
                }}>
          Save categories
        </button>
      </Card>

      <Card title="Stores" testid="settings-stores">
        {s.stores.map((st) => (
          <div key={st.id} className="py-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="flex-1 font-medium">{st.name}</span>
              <button className="text-sm text-emerald-700" onClick={() => { setAliasFor(aliasFor === st.id ? null : st.id); setAliasText(''); }}>
                + alias
              </button>
              <button className="text-sm text-red-600" onClick={async () => {
                try { await rpc('deleteStore', { storeId: st.id }); refresh(); }
                catch (err) { flash(err.message); }
              }}>
                delete
              </button>
            </div>
            {st.aliases.length > 0 && (
              <div className="text-xs text-slate-500 mt-1">
                {st.aliases.map((a) => (
                  <span key={a.id} className="inline-flex items-center bg-slate-100 rounded-full px-2 py-0.5 mr-1">
                    {a.alias}
                    <button className="ml-1 text-red-500" onClick={async () => { await rpc('removeStoreAlias', { aliasId: a.id }); refresh(); }}>×</button>
                  </span>
                ))}
              </div>
            )}
            {aliasFor === st.id && (
              <div className="flex gap-2 mt-1">
                <input className="flex-1 border border-slate-300 rounded-lg px-2 py-1 text-sm" value={aliasText}
                       placeholder="e.g. Bioplanet" onChange={(e) => setAliasText(e.target.value)} />
                <button className="bg-emerald-600 text-white rounded-lg px-3 py-1 text-sm font-semibold"
                        onClick={async () => {
                          if (!aliasText.trim()) return;
                          await rpc('addStoreAlias', { storeId: st.id, alias: aliasText.trim() });
                          setAliasFor(null); refresh();
                        }}>
                  Add
                </button>
              </div>
            )}
          </div>
        ))}
        <div className="flex gap-2 mt-2">
          <input className="flex-1 border border-slate-300 rounded-lg px-2 py-2" placeholder="New store name"
                 value={newStore} data-testid="settings-new-store" onChange={(e) => setNewStore(e.target.value)} />
          <button className="bg-emerald-600 text-white rounded-lg px-3 py-2 font-semibold"
                  data-testid="settings-add-store"
                  onClick={async () => {
                    if (!newStore.trim()) return;
                    await rpc('createStore', { name: newStore.trim() });
                    setNewStore(''); refresh();
                  }}>
            Add
          </button>
        </div>
      </Card>

      <Card title="Unit words" testid="settings-units">
        <p className="text-xs text-slate-500 mb-1">Words the paste parser treats as units, comma-separated.</p>
        <input className="w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" value={unitText}
               data-testid="settings-units-text" onChange={(e) => setUnitText(e.target.value)} />
        <button className="mt-1 bg-slate-800 text-white rounded-lg px-4 py-2 text-sm font-semibold"
                data-testid="settings-units-save"
                onClick={async () => {
                  await rpc('setUnitWords', { words: unitText.split(',') });
                  flash('Unit words saved'); refresh();
                }}>
          Save unit words
        </button>
        {s.ignoreList.length > 0 && (
          <div className="mt-2 text-xs text-slate-500">
            Parser ignore list: {s.ignoreList.join(', ')}{' '}
            <button className="underline" onClick={async () => { await rpc('clearIgnoreList'); flash('Ignore list cleared'); refresh(); }}>clear</button>
          </div>
        )}
      </Card>

      <Card title="Staples" testid="settings-staples">
        {s.staples.length === 0 && <p className="text-sm text-slate-400">No staples yet. Open an item in the Catalog to flag it.</p>}
        {s.staples.map((st) => (
          <Link key={st.id} to={`/catalog/${st.id}`} className="flex items-center py-2 border-b border-slate-100">
            <span className="flex-1 font-medium">{st.name}</span>
            <span className="text-sm text-slate-500">{st.stock ?? 0}{st.default_unit ? ` ${st.default_unit}` : ''} / min {st.min_stock ?? '–'}</span>
          </Link>
        ))}
      </Card>

      <Card title="Backup" testid="settings-backup">
        <p className="text-xs text-slate-500 mb-2">A full backup moves everything (including this device's identity) to another device or build. Importing replaces ALL current data.</p>
        <div className="flex gap-2">
          <button className="flex-1 bg-slate-800 text-white rounded-xl py-3 font-semibold"
                  data-testid="backup-export"
                  onClick={async () => {
                    const backup = await rpc('exportBackup');
                    downloadJson(backup, `restock-backup-${new Date().toISOString().slice(0, 10)}.json`);
                  }}>
            Export backup
          </button>
          <button className="flex-1 bg-white border border-slate-300 rounded-xl py-3 font-semibold"
                  data-testid="backup-import"
                  onClick={() => fileRef.current.click()}>
            Import backup
          </button>
          <input type="file" accept="application/json,.json" ref={fileRef} className="hidden"
                 data-testid="backup-file"
                 onChange={async (e) => {
                   const file = e.target.files[0];
                   if (!file) return;
                   e.target.value = '';
                   try {
                     const backup = JSON.parse(await file.text());
                     if (!window.confirm('Importing this backup REPLACES all data on this device. Continue?')) return;
                     await rpc('importBackup', { backup });
                     flash('Backup imported');
                     onDeviceNameChange && onDeviceNameChange();
                     refresh();
                   } catch (err) {
                     flash(`Import failed: ${err.message}`);
                   }
                 }} />
        </div>
      </Card>

      <Card title="Export purchases" testid="settings-export-purchases">
        <p className="text-xs text-slate-500 mb-2">Bridge file for sibling apps (Budget, Health…): purchases in a date range.</p>
        <div className="flex gap-2 items-center mb-2">
          <input type="date" className="flex-1 border border-slate-300 rounded-lg px-2 py-2 text-sm" value={exportRange.from}
                 data-testid="export-from" onChange={(e) => setExportRange({ ...exportRange, from: e.target.value })} />
          <span className="text-slate-400">→</span>
          <input type="date" className="flex-1 border border-slate-300 rounded-lg px-2 py-2 text-sm" value={exportRange.to}
                 data-testid="export-to" onChange={(e) => setExportRange({ ...exportRange, to: e.target.value })} />
        </div>
        <button className="w-full bg-slate-800 text-white rounded-xl py-3 font-semibold"
                data-testid="export-purchases"
                onClick={async () => {
                  const data = await rpc('exportPurchases', exportRange);
                  downloadJson(data, `restock-purchases-${exportRange.from}-to-${exportRange.to}.json`);
                }}>
          Export purchases
        </button>
      </Card>

      <Card title="Danger zone" testid="settings-danger">
        <button className="w-full bg-red-600 text-white rounded-xl py-3 font-semibold"
                data-testid="reset-all"
                onClick={async () => {
                  if (!window.confirm('Delete ALL data on this device and start fresh? This cannot be undone.')) return;
                  if (!window.confirm('Really sure? Your list, catalog and purchase history will be gone.')) return;
                  await rpc('resetAll');
                  flash('Everything was reset');
                  refresh();
                }}>
          Reset all data
        </button>
      </Card>

      <div className="text-center text-xs text-slate-300 pb-4">Restock · schema v{s.schemaVersion} · local-first, no cloud</div>

      {share && <ShareModal text={share} title="Share sync" onClose={() => setShare(null)} />}
    </div>
  );
}
