import React, { useEffect, useState, useCallback } from 'react';
import { rpc } from '../rpc.js';
import { humanQty } from '../../shared/meals/units.js';

const ROLE_STYLES = {
  veg: 'bg-emerald-100 text-emerald-700',
  protein: 'bg-rose-100 text-rose-700',
  grain: 'bg-amber-100 text-amber-700',
  flavour: 'bg-violet-100 text-violet-700',
  other: 'bg-slate-100 text-slate-600',
};

function RoleChip({ role }) {
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${ROLE_STYLES[role] || ROLE_STYLES.other}`}>
      {role}
    </span>
  );
}

// A meal that breaks the four-to-seven rule or is missing a required role is
// still saved and still usable — the spec constrains generation, not what you
// are allowed to type in. Say so plainly and let the cook decide.
function MealWarnings({ meal }) {
  const problems = [];
  if (!meal.itemCountOk) {
    problems.push(`${meal.items.length} ingredient${meal.items.length === 1 ? '' : 's'} — the rule is 4 to 7`);
  }
  if (meal.missingRoles.length) {
    problems.push(`no ${meal.missingRoles.join(', ')}`);
  }
  if (meal.unknowns.length) {
    problems.push(`macros unknown: ${meal.unknowns.map((u) => `${u.name} (${u.reason})`).join('; ')}`);
  }
  if (!problems.length) return null;
  return (
    <ul className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-0.5">
      {problems.map((p) => <li key={p}>{p}</li>)}
    </ul>
  );
}

function AddItemForm({ meal, data, onDone }) {
  const [ingredientId, setIngredientId] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('g');
  const [role, setRole] = useState('veg');
  const [error, setError] = useState(null);

  return (
    <form
      className="mt-2 border-t border-slate-100 pt-2 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await rpc('addMealItem', {
            mealId: meal.id, ingredientId: Number(ingredientId), qty: Number(qty), unit, role,
          });
          setQty(''); setIngredientId('');
          onDone();
        } catch (err) {
          setError(err.message);
        }
      }}
    >
      <select
        className="w-full border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
        value={ingredientId}
        onChange={(e) => {
          setIngredientId(e.target.value);
          const found = data.ingredients.find((i) => String(i.id) === e.target.value);
          if (found && found.defaultUnit) setUnit(found.defaultUnit);
        }}
        data-testid="meal-item-ingredient"
        required
      >
        <option value="">Ingredient…</option>
        {data.ingredients.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}{i.hasNutrition ? '' : ' (no nutrition)'}
          </option>
        ))}
      </select>
      <div className="flex gap-2">
        <input
          className="w-20 border border-slate-300 rounded-lg px-2 py-2 text-sm"
          placeholder="Qty" inputMode="decimal" value={qty}
          onChange={(e) => setQty(e.target.value)} data-testid="meal-item-qty" required
        />
        <select
          className="border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
          value={unit} onChange={(e) => setUnit(e.target.value)} data-testid="meal-item-unit"
        >
          {data.units.map((u) => <option key={u}>{u}</option>)}
        </select>
        <select
          className="flex-1 border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
          value={role} onChange={(e) => setRole(e.target.value)} data-testid="meal-item-role"
        >
          {data.roles.map((r) => <option key={r}>{r}</option>)}
        </select>
        <button
          type="submit"
          className="bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold active:bg-emerald-700"
          data-testid="meal-item-add"
        >
          Add
        </button>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </form>
  );
}

function MealCard({ meal, data, refresh }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3" data-testid="meal-card">
      <button className="w-full flex items-center gap-2 text-left" onClick={() => setOpen(!open)}>
        <span className="flex-1">
          <span className="font-semibold">{meal.name}</span>
          {meal.cuisine_tag && <span className="ml-2 text-xs text-slate-400">{meal.cuisine_tag}</span>}
        </span>
        <span className="text-xs text-slate-400">
          {meal.items.length} items · serves {meal.base_servings}
        </span>
        <span className="text-slate-300">{open ? '▾' : '▸'}</span>
      </button>

      {meal.perServing && (
        <p className="text-xs text-slate-500 mt-1">
          Per serving: {Math.round(meal.perServing.kcal)} kcal ·
          {' '}{meal.perServing.protein.toFixed(1)} g protein ·
          {' '}{meal.perServing.fibre.toFixed(1)} g fibre
          {meal.unknowns.length > 0 && <span className="text-amber-600"> (incomplete)</span>}
        </p>
      )}

      {open && (
        <div className="mt-2">
          <ul className="divide-y divide-slate-100">
            {meal.items.map((it) => (
              <li key={it.id} className="flex items-center gap-2 py-2" data-testid="meal-item-row">
                <RoleChip role={it.role} />
                <span className="flex-1 text-sm">{it.name}</span>
                <span className="text-sm text-slate-500">{humanQty(it.qty, it.unit)}</span>
                <button
                  className="text-slate-400 px-2 active:text-rose-600"
                  aria-label={`Remove ${it.name}`}
                  onClick={async () => { await rpc('removeMealItem', { itemId: it.id }); refresh(); }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <MealWarnings meal={meal} />
          <AddItemForm meal={meal} data={data} onDone={refresh} />
          <button
            className="mt-3 text-xs text-slate-500 underline"
            onClick={async () => { await rpc('setMealArchived', { mealId: meal.id, archived: true }); refresh(); }}
            data-testid="meal-archive"
          >
            Archive this meal
          </button>
        </div>
      )}
    </div>
  );
}

export default function MealsLibraryScreen() {
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [slot, setSlot] = useState('dinner');
  const [servings, setServings] = useState('4');
  const [cuisine, setCuisine] = useState('');
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => setData(await rpc('mealsLibrary')), []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  const bySlot = data.slots.map((s) => [s, data.meals.filter((m) => m.slot === s)]);

  return (
    <div className="max-w-md mx-auto p-3" data-testid="meals-library-screen">
      <div className="flex items-center gap-2 mb-2">
        <h1 className="text-xl font-bold text-slate-800 flex-1">Meals</h1>
        <button
          className="bg-emerald-600 text-white rounded-xl px-4 py-2 font-semibold active:bg-emerald-700"
          onClick={() => setAdding(!adding)}
          data-testid="meal-new"
        >
          + New
        </button>
      </div>

      {adding && (
        <form
          className="bg-white border border-slate-200 rounded-xl p-3 mb-2 space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await rpc('createMeal', {
                name, slot, baseServings: Number(servings), cuisineTag: cuisine || null,
              });
              setName(''); setCuisine(''); setAdding(false);
              refresh();
            } catch (err) {
              setError(err.message);
            }
          }}
        >
          <input
            className="w-full border border-slate-300 rounded-lg px-3 py-2" placeholder="Meal name"
            value={name} onChange={(e) => setName(e.target.value)} data-testid="meal-name" required
          />
          <div className="flex gap-2">
            <select
              className="flex-1 border border-slate-300 rounded-lg px-2 py-2 bg-white"
              value={slot} onChange={(e) => setSlot(e.target.value)} data-testid="meal-slot"
            >
              {data.slots.map((s) => <option key={s}>{s}</option>)}
            </select>
            <input
              className="w-24 border border-slate-300 rounded-lg px-2 py-2" placeholder="Serves"
              inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)}
              data-testid="meal-servings"
            />
          </div>
          <input
            className="w-full border border-slate-300 rounded-lg px-3 py-2" placeholder="Cuisine tag (optional)"
            value={cuisine} onChange={(e) => setCuisine(e.target.value)}
          />
          <button
            type="submit"
            className="w-full bg-emerald-600 text-white rounded-lg px-3 py-2 font-semibold active:bg-emerald-700"
            data-testid="meal-save"
          >
            Create
          </button>
          {error && <p className="text-xs text-rose-600">{error}</p>}
        </form>
      )}

      {!data.meals.length && (
        <p className="text-slate-500 text-sm px-1 py-6">
          No meals yet. A meal is 4 to 7 ingredients with a vegetable, a protein, a grain and a
          flavour base — no method, no steps.
        </p>
      )}

      {bySlot.map(([s, meals]) => meals.length > 0 && (
        <section key={s}>
          <h2 className="px-1 pt-3 pb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{s}</h2>
          <div className="space-y-2">
            {meals.map((m) => <MealCard key={m.id} meal={m} data={data} refresh={refresh} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
