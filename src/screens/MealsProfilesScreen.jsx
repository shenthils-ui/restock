import React, { useEffect, useState, useCallback } from 'react';
import { rpc } from '../rpc.js';

const TARGET_FIELDS = [
  { key: 'kcal_target', arg: 'kcalTarget', label: 'Calories', unit: 'kcal' },
  { key: 'protein_g', arg: 'proteinG', label: 'Protein', unit: 'g' },
  { key: 'carb_g', arg: 'carbG', label: 'Carbs', unit: 'g' },
  { key: 'fat_g', arg: 'fatG', label: 'Fat', unit: 'g' },
  { key: 'fibre_g', arg: 'fibreG', label: 'Fibre', unit: 'g' },
];

const MODE_STYLES = {
  exclude: 'bg-rose-100 text-rose-700',
  avoid: 'bg-amber-100 text-amber-700',
  prefer: 'bg-emerald-100 text-emerald-700',
};

function PersonCard({ person, ingredients, refresh }) {
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(TARGET_FIELDS.map((f) => [f.key, person[f.key] ?? ''])));
  const [dirty, setDirty] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [ruleIngredient, setRuleIngredient] = useState('');
  const [ruleMode, setRuleMode] = useState('exclude');
  const [error, setError] = useState(null);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 mb-2" data-testid="person-card">
      <div className="flex items-center gap-2 mb-2">
        <span className="font-semibold flex-1">{person.name}</span>
        <button
          className="text-xs text-slate-400 underline"
          onClick={async () => { await rpc('deletePerson', { personId: person.id }); refresh(); }}
        >
          Remove
        </button>
      </div>

      <p className="text-xs text-slate-400 mb-2">Per person, per day. Leave blank for no target.</p>
      <div className="grid grid-cols-5 gap-1">
        {TARGET_FIELDS.map((f) => (
          <label key={f.key} className="text-center">
            <span className="block text-[10px] text-slate-500">{f.label}</span>
            <input
              className="w-full border border-slate-300 rounded-lg px-1 py-2 text-center text-sm"
              inputMode="decimal"
              value={draft[f.key]}
              data-testid={`target-${f.arg}`}
              onChange={(e) => { setDraft({ ...draft, [f.key]: e.target.value }); setDirty(true); }}
            />
            <span className="block text-[10px] text-slate-400">{f.unit}</span>
          </label>
        ))}
      </div>

      {dirty && (
        <button
          className="mt-2 w-full bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold active:bg-emerald-700"
          data-testid="person-save"
          onClick={async () => {
            const args = { personId: person.id };
            for (const f of TARGET_FIELDS) args[f.arg] = draft[f.key] === '' ? null : draft[f.key];
            await rpc('updatePerson', args);
            setDirty(false);
            refresh();
          }}
        >
          Save targets
        </button>
      )}

      <div className="mt-3 border-t border-slate-100 pt-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-500 flex-1">Rules</span>
          <button className="text-xs text-emerald-700 underline" onClick={() => setRuleOpen(!ruleOpen)}>
            + Add
          </button>
        </div>
        {!person.rules.length && (
          <p className="text-xs text-slate-400 py-1">
            Nothing excluded. Exclude never appears; avoid only when there is no alternative.
          </p>
        )}
        <ul className="divide-y divide-slate-100">
          {person.rules.map((r) => (
            <li key={r.id} className="flex items-center gap-2 py-2" data-testid="rule-row">
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${MODE_STYLES[r.mode]}`}>{r.mode}</span>
              <span className="flex-1 text-sm">{r.ingredient_name || r.tag}</span>
              <button
                className="text-slate-400 px-2 active:text-rose-600"
                aria-label="Remove rule"
                onClick={async () => { await rpc('removeRule', { ruleId: r.id }); refresh(); }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>

        {ruleOpen && (
          <form
            className="flex gap-2 mt-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await rpc('addRule', {
                  personId: person.id, ingredientId: Number(ruleIngredient), mode: ruleMode,
                });
                setRuleIngredient(''); setRuleOpen(false);
                refresh();
              } catch (err) { setError(err.message); }
            }}
          >
            <select
              className="flex-1 border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
              value={ruleIngredient} onChange={(e) => setRuleIngredient(e.target.value)}
              data-testid="rule-ingredient" required
            >
              <option value="">Ingredient…</option>
              {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <select
              className="border border-slate-300 rounded-lg px-2 py-2 bg-white text-sm"
              value={ruleMode} onChange={(e) => setRuleMode(e.target.value)} data-testid="rule-mode"
            >
              <option value="exclude">exclude</option>
              <option value="avoid">avoid</option>
              <option value="prefer">prefer</option>
            </select>
            <button
              type="submit"
              className="bg-emerald-600 text-white rounded-lg px-3 py-2 text-sm font-semibold"
              data-testid="rule-add"
            >
              Add
            </button>
          </form>
        )}
        {error && <p className="text-xs text-rose-600 mt-1">{error}</p>}
      </div>
    </div>
  );
}

export default function MealsProfilesScreen() {
  const [data, setData] = useState(null);
  const [ingredients, setIngredients] = useState([]);
  const [name, setName] = useState('');

  const refresh = useCallback(async () => {
    const [profiles, library] = await Promise.all([rpc('profiles'), rpc('mealsLibrary')]);
    setData(profiles);
    setIngredients(library.ingredients);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="max-w-md mx-auto p-3" data-testid="meals-profiles-screen">
      <h1 className="text-xl font-bold text-slate-800 mb-2">Profiles</h1>

      {data.people.map((p) => (
        <PersonCard key={p.id} person={p} ingredients={ingredients} refresh={refresh} />
      ))}

      <form
        className="flex gap-2 mt-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          await rpc('createPerson', { name });
          setName('');
          refresh();
        }}
      >
        <input
          className="flex-1 border border-slate-300 rounded-xl px-3 py-2 bg-white"
          placeholder="Add a person" value={name} onChange={(e) => setName(e.target.value)}
          data-testid="person-name"
        />
        <button
          type="submit"
          className="bg-emerald-600 text-white rounded-xl px-4 py-2 font-semibold active:bg-emerald-700"
          data-testid="person-add"
        >
          Add
        </button>
      </form>

      <div className="mt-6 bg-white rounded-xl border border-slate-200 p-3">
        <label className="flex items-center gap-2">
          <span className="text-sm flex-1">Meals per day</span>
          <input
            className="w-16 border border-slate-300 rounded-lg px-2 py-2 text-center"
            inputMode="numeric" defaultValue={data.mealsPerDay}
            data-testid="meals-per-day"
            onBlur={async (e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0 && v !== data.mealsPerDay) {
                await rpc('setMealsPerDay', { mealsPerDay: v });
                refresh();
              }
            }}
          />
        </label>
        <p className="text-xs text-slate-400 mt-1">
          How a daily target is split when judging a single serving. Only affects the macro panel.
        </p>
      </div>
    </div>
  );
}
