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

// Quantities and roles are edited in place rather than behind a mode: the
// common correction is "that should have been 300 g, not 200", and deleting
// the row to retype it loses the role and the position.
function ItemRow({ it, data, refresh }) {
  const [error, setError] = useState(null);
  async function save(patch) {
    setError(null);
    try {
      await rpc('updateMealItem', { itemId: it.id, ...patch });
      refresh();
    } catch (err) {
      setError(err.message);
    }
  }
  return (
    <li className="py-2" data-testid="meal-item-row">
      <div className="flex items-center gap-2">
        <RoleChip role={it.role} />
        <span className="flex-1 text-sm">{it.name}</span>
        <span className="text-xs text-slate-400">{humanQty(it.qty, it.unit)}</span>
        <button
          className="text-slate-400 px-2 active:text-rose-600"
          aria-label={`Remove ${it.name}`}
          onClick={async () => { await rpc('removeMealItem', { itemId: it.id }); refresh(); }}
        >
          ×
        </button>
      </div>
      <div className="flex gap-1 mt-1">
        <input
          className="w-16 border border-slate-300 rounded-lg px-2 py-1 text-sm"
          inputMode="decimal" defaultValue={it.qty} key={`qty-${it.id}-${it.qty}`}
          aria-label={`Quantity of ${it.name}`}
          data-testid="meal-item-edit-qty"
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v > 0 && v !== it.qty) save({ qty: v });
          }}
        />
        <select
          className="border border-slate-300 rounded-lg px-1 py-1 bg-white text-sm"
          value={it.unit} aria-label={`Unit of ${it.name}`}
          data-testid="meal-item-edit-unit"
          onChange={(e) => save({ unit: e.target.value })}
        >
          {data.units.map((u) => <option key={u}>{u}</option>)}
        </select>
        <select
          className="flex-1 border border-slate-300 rounded-lg px-1 py-1 bg-white text-sm"
          value={it.role} aria-label={`Role of ${it.name}`}
          data-testid="meal-item-edit-role"
          onChange={(e) => save({ role: e.target.value })}
        >
          {data.roles.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-rose-600 mt-0.5">{error}</p>}
    </li>
  );
}

function MealHeaderForm({ meal, data, refresh, onDone }) {
  const [name, setName] = useState(meal.name);
  const [slot, setSlot] = useState(meal.slot);
  const [servings, setServings] = useState(String(meal.base_servings));
  const [cuisine, setCuisine] = useState(meal.cuisine_tag || '');
  const [error, setError] = useState(null);

  return (
    <form
      className="mt-2 border-t border-slate-100 pt-2 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await rpc('updateMeal', {
            mealId: meal.id, name, slot, baseServings: Number(servings), cuisineTag: cuisine || null,
          });
          onDone();
          refresh();
        } catch (err) { setError(err.message); }
      }}
    >
      <input
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
        value={name} onChange={(e) => setName(e.target.value)}
        aria-label="Meal name" data-testid="meal-edit-name" required
      />
      <div className="flex gap-2">
        <select
          className="flex-1 border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
          value={slot} onChange={(e) => setSlot(e.target.value)}
          aria-label="Slot" data-testid="meal-edit-slot"
        >
          {data.slots.map((s) => <option key={s}>{s}</option>)}
        </select>
        <input
          className="w-20 border border-slate-300 rounded-lg px-2 py-2 text-sm"
          inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)}
          aria-label="Base servings" data-testid="meal-edit-servings"
        />
      </div>
      <input
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
        placeholder="Cuisine tag" value={cuisine} onChange={(e) => setCuisine(e.target.value)}
        aria-label="Cuisine tag" data-testid="meal-edit-cuisine"
      />
      <div className="flex gap-2">
        <button
          type="submit"
          className="flex-1 bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold active:bg-emerald-700"
          data-testid="meal-edit-save"
        >
          Save
        </button>
        <button
          type="button"
          className="px-3 py-2 text-sm text-slate-500"
          onClick={onDone}
        >
          Cancel
        </button>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </form>
  );
}

function MealCard({ meal, data, refresh }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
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
          {editing
            ? <MealHeaderForm meal={meal} data={data} refresh={refresh} onDone={() => setEditing(false)} />
            : (
              <ul className="divide-y divide-slate-100">
                {meal.items.map((it) => (
                  <ItemRow key={it.id} it={it} data={data} refresh={refresh} />
                ))}
              </ul>
            )}
          {!editing && (
            <>
              <MealWarnings meal={meal} />
              <AddItemForm meal={meal} data={data} onDone={refresh} />
              <div className="flex gap-4 mt-3">
                <button
                  className="text-xs text-emerald-700 underline"
                  onClick={() => setEditing(true)}
                  data-testid="meal-edit"
                >
                  Rename or change servings
                </button>
                <button
                  className="text-xs text-slate-500 underline"
                  onClick={async () => { await rpc('setMealArchived', { mealId: meal.id, archived: true }); refresh(); }}
                  data-testid="meal-archive"
                >
                  Archive this meal
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// The standalone build's database lives in the browser, where npm run
// seed:meals cannot reach it. Without this the phone has no way to get aisle
// order or nutrition in at all, so it ships in the module rather than in
// Restock's own Settings — same loader, same two files.
function SeedImport({ refresh }) {
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState(null);
  const [ingredients, setIngredients] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="mt-6 bg-white rounded-xl border border-slate-200 p-3" data-testid="seed-import">
      <button className="w-full flex items-center gap-2 text-left" onClick={() => setOpen(!open)}>
        <span className="flex-1 font-semibold text-sm">Ingredient data</span>
        <span className="text-slate-300">{open ? '▾' : '▸'}</span>
      </button>

      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-slate-500">
            Load <code>sections.csv</code> (your aisle order) and{' '}
            <code>ingredients.csv</code> (per-100 g nutrition and pack sizes).
            Re-importing updates what is already there rather than duplicating it.
          </p>

          <label className="block text-xs">
            <span className="text-slate-500">sections.csv</span>
            <input
              type="file" accept=".csv,text/csv" className="block w-full text-xs mt-0.5"
              data-testid="seed-sections-file"
              onChange={async (e) => {
                const file = e.target.files[0];
                setSections(file ? await file.text() : null);
              }}
            />
          </label>

          <label className="block text-xs">
            <span className="text-slate-500">ingredients.csv</span>
            <input
              type="file" accept=".csv,text/csv" className="block w-full text-xs mt-0.5"
              data-testid="seed-ingredients-file"
              onChange={async (e) => {
                const file = e.target.files[0];
                setIngredients(file ? await file.text() : null);
              }}
            />
          </label>

          <button
            className="w-full bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold active:bg-emerald-700 disabled:opacity-50"
            disabled={busy || (!sections && !ingredients)}
            data-testid="seed-import-run"
            onClick={async () => {
              setBusy(true); setError(null); setResult(null);
              try {
                setResult(await rpc('importSeedCsv', {
                  sectionsCsv: sections, ingredientsCsv: ingredients,
                }));
                refresh();
              } catch (err) {
                // A bad CSV names its line number; show it rather than a toast.
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Importing…' : 'Import'}
          </button>

          {error && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
               data-testid="seed-import-error">
              {error}
            </p>
          )}

          {result && (
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                 data-testid="seed-import-result">
              {result.sections && (
                <p>Sections: {result.sections.created} added, {result.sections.updated} updated</p>
              )}
              {result.ingredients && (
                <>
                  <p>
                    Ingredients: {result.ingredients.created} added,{' '}
                    {result.ingredients.updated} updated
                  </p>
                  <p>Pack mappings: {result.ingredients.products}</p>
                  {result.ingredients.warnings.length > 0 && (
                    <ul className="mt-1 text-amber-700 space-y-0.5">
                      {result.ingredients.warnings.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}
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

      <SeedImport refresh={refresh} />
    </div>
  );
}
