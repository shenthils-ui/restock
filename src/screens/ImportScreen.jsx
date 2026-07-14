import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { rpc } from '../rpc.js';

// One preview row the user can confirm or edit line by line.
function PasteRow({ row, categories, onChange }) {
  if (row.kind === 'store') {
    return (
      <div className="px-3 py-2 bg-slate-100 text-slate-600 text-sm rounded-lg" data-testid="preview-store-row">
        Store: <b>{row.storeName}</b>
      </div>
    );
  }
  if (row.kind === 'ignored') {
    return (
      <div className="px-3 py-2 text-slate-400 text-sm" data-testid="preview-ignored-row">
        {row.name} <span className="text-xs">(on ignore list)</span>
      </div>
    );
  }

  const set = (patch) => onChange({ ...row, ...patch });
  const qtyBits = (
    <span className="text-sm text-slate-600 shrink-0">
      ×{row.qty}{row.unit ? ` ${row.unit}` : ''}
    </span>
  );

  return (
    <div className={`px-3 py-2 rounded-lg border ${row.action === 'ignore' ? 'opacity-50 border-slate-100' : 'border-slate-200 bg-white'}`}
         data-testid="preview-item-row" data-row-name={row.name}>
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <span className="font-medium">{row.name}</span>
          {row.checkFirst && <span className="text-amber-600 font-bold ml-1" data-testid="preview-check-first">?</span>}
          {row.resolution === 'matched' && row.itemName && row.itemName.toLowerCase() !== row.name.toLowerCase() && (
            <span className="text-emerald-700 text-sm ml-1" data-testid="preview-mapped">→ {row.itemName}</span>
          )}
          {row.resolution === 'suggested' && (
            <span className="text-sky-700 text-sm ml-1" data-testid="preview-suggestion">→ {row.itemName}?</span>
          )}
          {row.onList && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 ml-1" data-testid="preview-on-list">
              already on list
            </span>
          )}
          {row.note && <div className="text-xs text-slate-500">{row.note}</div>}
        </div>
        {qtyBits}
      </div>

      <div className="flex flex-wrap gap-1 mt-1 text-xs">
        {row.resolution === 'suggested' && (
          <>
            <Choice active={row.action === 'confirm-suggestion'} onClick={() => set({ action: 'confirm-suggestion' })} testid="choice-confirm">
              Yes, {row.itemName}
            </Choice>
            <Choice active={row.action === 'create'} onClick={() => set({ action: 'create' })} testid="choice-create">New item</Choice>
          </>
        )}
        {row.resolution === 'unresolved' && (
          <>
            <Choice active={row.action === 'create'} onClick={() => set({ action: 'create' })} testid="choice-create">New item</Choice>
            <Choice active={row.action === 'free'} onClick={() => set({ action: 'free' })} testid="choice-free">As text</Choice>
          </>
        )}
        {row.resolution === 'matched' && (
          <Choice active={row.action === 'add'} onClick={() => set({ action: 'add' })} testid="choice-add">Add</Choice>
        )}
        <Choice active={row.action === 'ignore'} onClick={() => set({ action: 'ignore', rememberIgnore: false })} testid="choice-ignore">
          {row.resolution === 'matched' ? 'Skip' : 'Ignore'}
        </Choice>
        {row.action === 'ignore' && row.resolution !== 'matched' && (
          <label className="flex items-center gap-1 px-2 py-1 text-slate-500">
            <input type="checkbox" checked={!!row.rememberIgnore} data-testid="remember-ignore"
                   onChange={(e) => set({ rememberIgnore: e.target.checked })} />
            always
          </label>
        )}
        {row.action === 'create' && (
          <select
            className="border border-slate-300 rounded px-1 py-1 bg-white"
            value={row.category || 'Other'}
            data-testid="create-category"
            onChange={(e) => set({ category: e.target.value })}
          >
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

function Choice({ active, onClick, children, testid }) {
  return (
    <button
      data-testid={testid}
      onClick={onClick}
      className={`px-2 py-1 rounded-lg border ${active ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-300'}`}
    >
      {children}
    </button>
  );
}

export default function ImportScreen() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [rows, setRows] = useState([]);
  const [result, setResult] = useState(null);

  const runPreview = useCallback(async (t) => {
    setResult(null);
    if (!t.trim()) { setPreview(null); return; }
    const p = await rpc('previewImport', { text: t });
    setPreview(p);
    if (p.type === 'paste') {
      setRows(p.rows.map((r) => {
        if (r.kind !== 'item') return r;
        const action = r.resolution === 'matched' ? 'add'
          : r.resolution === 'suggested' ? 'confirm-suggestion'
          : 'create';
        return { ...r, action, category: 'Other' };
      }));
    }
  }, []);

  // Share-target landing: WhatsApp -> Share -> Restock arrives here with
  // ?text= (and sometimes title/url).
  useEffect(() => {
    const shared = [params.get('title'), params.get('text'), params.get('url')]
      .filter(Boolean).join('\n').trim();
    if (shared) {
      setText(shared);
      runPreview(shared);
    }
  }, [params, runPreview]);

  // After a share-target import is handled, drop the ?text=… from the URL so
  // revisiting the tab doesn't re-run a stale preview.
  const clearShareParams = () => {
    if (params.get('text') || params.get('title') || params.get('url')) {
      navigate('/import', { replace: true });
    }
  };

  const commit = async () => {
    const actionable = rows.filter((r) => r.kind === 'item');
    const res = await rpc('commitPaste', { rows: actionable });
    setResult({ kind: 'paste', added: res.added });
    setText('');
    setPreview(null);
    clearShareParams();
  };

  const applyBundle = async () => {
    const res = await rpc('applyBundle', { text });
    setResult({ kind: 'bundle', ...res });
    setText('');
    setPreview(null);
    clearShareParams();
  };

  return (
    <div className="max-w-md mx-auto p-3">
      <h1 className="text-xl font-bold text-slate-800 mb-2">Import</h1>
      <p className="text-sm text-slate-500 mb-2">Paste a WhatsApp list or a Restock sync bundle. Nothing is saved until you confirm the preview.</p>
      <textarea
        data-testid="paste-box"
        className="w-full h-36 border border-slate-300 rounded-xl p-3 bg-white"
        placeholder="Paste here…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button
        data-testid="preview-button"
        className="w-full mt-2 bg-emerald-600 text-white rounded-xl py-3 font-semibold active:bg-emerald-700 disabled:opacity-40"
        disabled={!text.trim()}
        onClick={() => runPreview(text)}
      >
        Preview
      </button>

      {result && (
        <div className="mt-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3" data-testid="import-result">
          {result.kind === 'paste' && <>Added {result.added} entries to the list. <button className="underline" onClick={() => navigate('/')}>Open list</button></>}
          {result.kind === 'bundle' && (result.alreadyImported
            ? 'Already imported — nothing changed.'
            : <>Applied: {result.listAdded} list items, {result.purchasesAdded} purchases, {result.listCleared} cleared. <button className="underline" onClick={() => navigate('/')}>Open list</button></>)}
        </div>
      )}

      {preview && preview.type === 'invalid-bundle' && (
        <div className="mt-3 bg-red-50 border border-red-200 text-red-700 rounded-xl p-3">
          That looks like a Restock bundle but it could not be read.
        </div>
      )}

      {preview && preview.type === 'bundle' && (
        <div className="mt-3 bg-white border border-slate-200 rounded-xl p-4" data-testid="bundle-preview">
          <div className="font-semibold mb-1">
            From {preview.from.name || preview.from.id}: {preview.listAdd} list items, {preview.purchases} purchases
          </div>
          <div className="text-sm text-slate-500 mb-3">{preview.listClear} check-offs · sent {String(preview.sentAt).slice(0, 16).replace('T', ' ')}</div>
          {preview.alreadyImported ? (
            <div className="text-amber-700 bg-amber-50 rounded-lg p-2 text-sm" data-testid="already-imported">
              Already imported — applying it again changes nothing.
            </div>
          ) : (
            <button data-testid="apply-bundle" className="w-full bg-emerald-600 text-white rounded-xl py-3 font-semibold active:bg-emerald-700" onClick={applyBundle}>
              Apply
            </button>
          )}
        </div>
      )}

      {preview && preview.type === 'paste' && (
        <div className="mt-3 space-y-1" data-testid="paste-preview">
          {rows.map((row, i) => (
            <PasteRow
              key={i}
              row={row}
              categories={preview.categories}
              onChange={(next) => setRows(rows.map((r, j) => (j === i ? next : r)))}
            />
          ))}
          <button
            data-testid="commit-paste"
            className="w-full mt-2 bg-emerald-600 text-white rounded-xl py-3 font-semibold active:bg-emerald-700"
            onClick={commit}
          >
            Add {rows.filter((r) => r.kind === 'item' && r.action !== 'ignore').length} entries to list
          </button>
        </div>
      )}
    </div>
  );
}
