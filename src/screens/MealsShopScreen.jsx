import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { rpc } from '../rpc.js';
import { humanQty } from '../../shared/meals/units.js';
import { shareText } from '../helpers.js';

// The in-store screen. Design brief from the spec: one line per item, section
// headers pinned, item name at full size, quantity and pack count secondary,
// meal names as small chips underneath, tap anywhere on the row to check.
// Nothing else on screen — no bottom nav, no sub-nav, no macro panel.
//
// Everything here reads the frozen list, so it works with no network and
// cannot change under someone standing in an aisle.

function qtyText(line) {
  return line.buyPacks > 0 && line.packSize
    ? `${line.buyPacks} × ${humanQty(line.packSize, line.packUnit)}`
    : humanQty(line.buyQty, line.buyUnit);
}

function NoteEditor({ line, onSaved }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(line.note || '');

  if (!open) {
    return (
      <button
        className="text-xs text-slate-400 underline px-1 py-2"
        data-testid="shop-note-open"
        // The row itself checks off, so the note control must not bubble.
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
      >
        {line.note ? 'Edit note' : 'Note'}
      </button>
    );
  }
  return (
    <div className="mt-1 flex gap-2" onClick={(e) => e.stopPropagation()}>
      <input
        autoFocus
        className="flex-1 border border-slate-300 rounded-lg px-2 py-2 text-sm"
        placeholder="Substituted with…"
        value={text}
        data-testid="shop-note-input"
        onChange={(e) => setText(e.target.value)}
      />
      <button
        className="bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold"
        data-testid="shop-note-save"
        onClick={async () => {
          await rpc('setSubstitutionNote', { listItemId: line.id, note: text });
          setOpen(false);
          onSaved();
        }}
      >
        Save
      </button>
    </div>
  );
}

function Row({ line, refresh }) {
  return (
    <li
      className={`px-4 py-4 cursor-pointer select-none active:bg-emerald-50 ${
        line.checked ? 'bg-slate-50' : 'bg-white'}`}
      data-testid="shop-row"
      data-checked={line.checked ? 'true' : 'false'}
      onClick={async () => {
        await rpc('checkListItem', { listItemId: line.id, checked: !line.checked });
        refresh();
      }}
    >
      <div className="flex items-start gap-3">
        {/* Big, obviously tappable, but the whole row is the target. */}
        <span
          className={`mt-0.5 w-7 h-7 rounded-full border-2 shrink-0 flex items-center justify-center text-base ${
            line.checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'}`}
          aria-hidden="true"
        >
          {line.checked ? '✓' : ''}
        </span>
        <span className="flex-1 min-w-0">
          <span
            className={`block text-lg leading-tight ${
              line.checked ? 'line-through text-slate-400' : 'text-slate-900 font-medium'}`}
            data-testid="shop-name"
          >
            {line.name}
          </span>
          <span className="block text-sm text-slate-500 mt-0.5">{qtyText(line)}</span>
          <span className="flex flex-wrap gap-1 mt-1">
            {line.sources.map((s) => (
              <span
                key={`${s.mealId}-${s.unit}`}
                className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600"
                data-testid="shop-chip"
              >
                {s.mealName} {humanQty(s.qty, s.unit)}
              </span>
            ))}
          </span>
          {line.note && (
            <span className="block text-xs text-amber-700 mt-1">↳ {line.note}</span>
          )}
          <NoteEditor line={line} onSaved={refresh} />
        </span>
      </div>
    </li>
  );
}

export default function MealsShopScreen() {
  const planId = Number(useParams().planId);
  const [data, setData] = useState(null);
  const [shared, setShared] = useState(null);
  const navigate = useNavigate();

  const refresh = useCallback(async () => {
    setData(await rpc('shopScreen', { planId }));
  }, [planId]);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="min-h-screen bg-slate-100" data-testid="shop-screen">
      <header className="sticky top-0 z-20 bg-emerald-700 text-white px-4 py-3 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="font-semibold leading-tight">
            {data.remaining} left of {data.total}
          </p>
          <p className="text-[11px] text-emerald-100 truncate" data-testid="shop-attribution">
            {data.lastTouchedBy
              ? `last change by ${data.lastTouchedBy}`
              : `on ${data.deviceName}`}
            {data.lastTouchedAt ? ` · ${String(data.lastTouchedAt).slice(11, 16)}` : ''}
          </p>
        </div>
        <button
          className="text-xs underline"
          data-testid="shop-export"
          data-text={data.text}
          onClick={async () => setShared(await shareText(data.text))}
        >
          {shared === 'copied' ? 'Copied' : shared === 'shared' ? 'Shared' : 'Share'}
        </button>
        <button
          className="bg-white text-emerald-700 rounded-lg px-3 py-2 text-sm font-semibold"
          data-testid="shop-finish"
          onClick={async () => {
            await rpc('finishShopping', { planId });
            navigate('/meals');
          }}
        >
          Done
        </button>
      </header>

      {!data.lines.length && (
        <p className="p-6 text-slate-500">
          Nothing to buy. Either the plan is empty or the pantry already covers it.
        </p>
      )}

      {data.sections.map((section) => (
        <section key={section.sectionName}>
          <h2
            className="sticky top-[60px] z-10 bg-slate-200 px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-slate-600"
            data-testid="shop-section"
          >
            {section.sectionName}
          </h2>
          <ul className="divide-y divide-slate-200">
            {section.lines.map((line) => (
              <Row key={line.id} line={line} refresh={refresh} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
