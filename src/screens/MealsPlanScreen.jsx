import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpc } from '../rpc.js';
import { humanQty } from '../../shared/meals/units.js';
import { shareText } from '../helpers.js';

function mondayOf(date) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
}

function fmt(n, key) {
  return key === 'kcal' ? Math.round(n) : Math.round(n * 10) / 10;
}

// One target, one verdict. The tolerance that produced it is shown next to it
// — a bare red dot invites arguing with the number instead of the plan.
function TargetRow({ t, labels, units }) {
  const pending = t.pass === null;
  return (
    <li className="flex items-center gap-2 py-1 text-sm" data-testid="target-row">
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${
          pending ? 'bg-slate-300' : t.pass ? 'bg-emerald-500' : 'bg-rose-500'}`}
        aria-hidden="true"
      />
      <span className="flex-1">{labels[t.key]}</span>
      <span className={pending ? 'text-slate-400' : t.pass ? 'text-emerald-700' : 'text-rose-700'}>
        {fmt(t.actual, t.key)}{units[t.key]}
      </span>
      <span className="text-slate-400 text-xs w-28 text-right">
        {pending
          ? 'no target'
          : t.tolerance.kind === 'min'
            ? `≥ ${fmt(t.target, t.key)}`
            : `${fmt(t.tolerance.low, t.key)}–${fmt(t.tolerance.high, t.key)}`}
      </span>
      <span className="sr-only">{pending ? 'no target set' : t.pass ? 'pass' : 'fail'}</span>
    </li>
  );
}

function MacroPanel({ macros, labels, units }) {
  const [view, setView] = useState('perServing');
  if (!macros.byPerson.length) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-3 text-sm text-slate-500">
        Add a profile to check this plan against targets.
      </div>
    );
  }
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3" data-testid="macro-panel">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="font-semibold flex-1">Macros</h2>
        <div className="flex rounded-lg overflow-hidden border border-slate-200 text-xs">
          {[['perServing', 'Per serving'], ['perWeek', 'Per week']].map(([k, label]) => (
            <button
              key={k}
              className={`px-2 py-1 ${view === k ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600'}`}
              onClick={() => setView(k)}
              data-testid={`macro-view-${k}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Underplanning is deliberate, so coverage is stated rather than
          rendered as five failed targets. */}
      <p className="text-xs text-slate-500 mb-2" data-testid="macro-coverage">
        {macros.totalServings} servings · {macros.servingsPerPerson.toFixed(1)} each for{' '}
        {macros.peopleCount} {macros.peopleCount === 1 ? 'person' : 'people'} ·
        covers {macros.daysCovered.toFixed(1)} days at {macros.mealsPerDay} meals a day
      </p>

      {!macros.complete && (
        <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2"
             data-testid="macro-incomplete">
          <p className="font-semibold">These totals are incomplete.</p>
          <ul className="mt-1 space-y-0.5">
            {macros.unknowns.map((u, i) => (
              <li key={i}>{u.mealName}: {u.name} — {u.reason}</li>
            ))}
          </ul>
        </div>
      )}

      {macros.byPerson.map((p) => (
        <div key={p.personId} className="mb-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400 mt-2">{p.name}</h3>
          <ul>
            {p[view].map((t) => <TargetRow key={t.key} t={t} labels={labels} units={units} />)}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ShoppingList({ list, listText, planId, onShop }) {
  const [shared, setShared] = useState(null);
  const toBuy = list.lines.filter((l) => !l.covered);
  const covered = list.lines.filter((l) => l.covered);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3" data-testid="shopping-list">
      <div className="flex items-center gap-2 mb-1">
        <h2 className="font-semibold flex-1">Shopping list</h2>
        <button
          className="text-xs text-emerald-700 underline"
          data-testid="list-share"
          onClick={async () => setShared(await shareText(listText))}
        >
          {shared === 'copied' ? 'Copied' : shared === 'shared' ? 'Shared' : 'Share'}
        </button>
      </div>

      {toBuy.length > 0 && (
        <button
          className="w-full bg-emerald-600 text-white rounded-xl px-4 py-3 font-semibold active:bg-emerald-700 mb-2"
          data-testid="start-shopping"
          onClick={async () => {
            // Freezes the list before handing over to the in-store view, so
            // nothing recomputes once shopping has started.
            await rpc('startShopping', { planId });
            onShop();
          }}
        >
          Start shopping ({toBuy.length} {toBuy.length === 1 ? 'item' : 'items'})
        </button>
      )}

      {!toBuy.length && <p className="text-sm text-slate-500 py-2">Nothing to buy yet.</p>}

      {list.sections.map((section) => {
        const lines = section.lines.filter((l) => !l.covered);
        if (!lines.length) return null;
        return (
          <section key={section.sectionName}>
            <h3 className="px-1 pt-3 pb-1 text-xs font-bold uppercase tracking-wide text-slate-400">
              {section.sectionName}
            </h3>
            <ul className="divide-y divide-slate-100">
              {lines.map((line) => (
                <li key={line.ingredientId} className="py-2" data-testid="list-line">
                  <div className="flex items-baseline gap-2">
                    <span className="flex-1 font-medium">{line.name}</span>
                    <span className="text-sm text-slate-600">
                      {line.buyPacks > 0
                        ? `${line.buyPacks} × ${humanQty(line.packSize, line.packUnit)}`
                        : humanQty(line.buyQty, line.buyUnit)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {/* Which meals want this, so a line can be cut or swapped
                        in the shop without guessing what it breaks (F6). */}
                    {line.sources.map((s) => (
                      <span key={`${s.mealId}-${s.unit}`}
                            className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                        {s.mealName} {humanQty(s.qty, s.unit)}
                      </span>
                    ))}
                  </div>
                  {line.pantryQty > 0 && (
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      needs {humanQty(line.neededQty, line.neededUnit)}, {humanQty(line.pantryQty, line.neededUnit)} in the pantry
                    </p>
                  )}
                  {line.issues.map((issue) => (
                    <p key={issue} className="text-[11px] text-amber-700 mt-0.5">{issue}</p>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {covered.length > 0 && (
        <details className="mt-3">
          <summary className="text-xs text-slate-400">
            {covered.length} already covered by the pantry
          </summary>
          <ul className="mt-1">
            {covered.map((l) => (
              <li key={l.ingredientId} className="text-xs text-slate-500 py-0.5">
                {l.name} — needs {humanQty(l.neededQty, l.neededUnit)}, have {humanQty(l.pantryQty, l.neededUnit)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export default function MealsPlanScreen() {
  const [data, setData] = useState(null);
  const [planId, setPlanId] = useState(null);
  const [addingMeal, setAddingMeal] = useState('');
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  const refresh = useCallback(async (id) => {
    const next = await rpc('planScreen', { planId: id ?? planId });
    setData(next);
    if (next.plan) setPlanId(next.plan.id);
  }, [planId]);

  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  if (!data.plan) {
    return (
      <div className="max-w-md mx-auto p-3" data-testid="meals-plan-screen">
        <h1 className="text-xl font-bold text-slate-800 mb-2">Plan</h1>
        <p className="text-slate-500 text-sm mb-3">
          No plan yet. A week is a pool of meals, cooked in any order — there are no days to fill.
        </p>
        <button
          className="w-full bg-emerald-600 text-white rounded-xl px-4 py-3 font-semibold active:bg-emerald-700"
          data-testid="plan-create"
          onClick={async () => {
            const plan = await rpc('createPlan', { weekOf: mondayOf(new Date()) });
            refresh(plan.id);
          }}
        >
          Start this week
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto p-3 space-y-3" data-testid="meals-plan-screen">
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-bold text-slate-800 flex-1">Plan</h1>
        <select
          className="border border-slate-300 rounded-lg px-2 py-1 bg-white text-sm"
          value={data.plan.id}
          data-testid="plan-picker"
          onChange={(e) => refresh(Number(e.target.value))}
        >
          {data.plans.map((p) => (
            <option key={p.id} value={p.id}>week of {p.week_of}</option>
          ))}
        </select>
        <button
          className="text-xs text-emerald-700 underline"
          data-testid="plan-new"
          onClick={async () => {
            const next = new Date();
            next.setDate(next.getDate() + 7);
            try {
              const plan = await rpc('createPlan', { weekOf: mondayOf(next) });
              refresh(plan.id);
            } catch (err) { setError(err.message); }
          }}
        >
          + Week
        </button>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <h2 className="font-semibold mb-1">Meals this week</h2>
        {!data.slots.length && (
          <p className="text-sm text-slate-500 py-1">Nothing planned. Add a meal from the library.</p>
        )}
        <ul className="divide-y divide-slate-100">
          {data.slots.map((s) => (
            <li key={s.id} className="flex items-center gap-2 py-2" data-testid="plan-slot">
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 w-16 text-center">
                {s.slot}
              </span>
              <span className="flex-1 text-sm font-medium">{s.mealName}</span>
              <label className="flex items-center gap-1">
                <input
                  className="w-14 border border-slate-300 rounded-lg px-2 py-1 text-center text-sm"
                  inputMode="numeric" defaultValue={s.servings}
                  aria-label={`Servings for ${s.mealName}`}
                  data-testid="slot-servings"
                  onBlur={async (e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0 && v !== s.servings) {
                      await rpc('updatePlanSlot', { planSlotId: s.id, servings: v });
                      refresh();
                    }
                  }}
                />
                <span className="text-xs text-slate-400">servings</span>
              </label>
              <button
                className="text-slate-400 px-2 active:text-rose-600"
                aria-label={`Remove ${s.mealName}`}
                data-testid="slot-remove"
                onClick={async () => { await rpc('removePlanSlot', { planSlotId: s.id }); refresh(); }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>

        <div className="flex gap-2 mt-2 border-t border-slate-100 pt-2">
          <select
            className="flex-1 border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
            value={addingMeal} onChange={(e) => setAddingMeal(e.target.value)}
            data-testid="plan-add-meal"
          >
            <option value="">Add a meal…</option>
            {data.library.map((m) => (
              <option key={m.id} value={m.id}>{m.slot} — {m.name}</option>
            ))}
          </select>
          <button
            className="bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold active:bg-emerald-700"
            data-testid="plan-add-confirm"
            onClick={async () => {
              if (!addingMeal) return;
              await rpc('addPlanSlot', { planId: data.plan.id, mealId: Number(addingMeal) });
              setAddingMeal('');
              refresh();
            }}
          >
            Add
          </button>
        </div>
      </div>

      <MacroPanel macros={data.macros} labels={data.macroLabels} units={data.macroUnits} />
      <ShoppingList
        list={data.list}
        listText={data.listText}
        planId={data.plan.id}
        onShop={() => navigate(`/shop/${data.plan.id}`)}
      />
    </div>
  );
}
