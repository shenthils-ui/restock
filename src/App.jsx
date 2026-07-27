import React, { useEffect, useState, useCallback } from 'react';
import { Routes, Route, NavLink, Outlet, useLocation } from 'react-router-dom';
import { rpc } from './rpc.js';
import ListScreen from './screens/ListScreen.jsx';
import ImportScreen from './screens/ImportScreen.jsx';
import CatalogScreen from './screens/CatalogScreen.jsx';
import ItemDetailScreen from './screens/ItemDetailScreen.jsx';
import HistoryScreen from './screens/HistoryScreen.jsx';
import SettingsScreen from './screens/SettingsScreen.jsx';
import MealsLibraryScreen from './screens/MealsLibraryScreen.jsx';
import MealsProfilesScreen from './screens/MealsProfilesScreen.jsx';
import MealsPlanScreen from './screens/MealsPlanScreen.jsx';
import MealsShopScreen from './screens/MealsShopScreen.jsx';

function CenteredCard({ children }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="bg-white rounded-2xl shadow p-6 max-w-sm w-full text-center">{children}</div>
    </div>
  );
}

// A crash anywhere in a screen must never leave the user staring at a blank
// page — data is safe (persisted per write), so reloading always recovers.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <CenteredCard>
        <h1 className="text-xl font-bold mb-2">Something went wrong</h1>
        <p className="text-slate-600 mb-1">Your data is safe — it is saved after every change.</p>
        <p className="text-xs text-slate-400 mb-4 break-words">{String(this.state.error?.message || this.state.error)}</p>
        <button
          onClick={() => window.location.reload()}
          className="bg-emerald-600 text-white rounded-xl px-6 py-3 font-semibold active:bg-emerald-700"
        >
          Reload
        </button>
      </CenteredCard>
    );
  }
}

function SetupScreen({ onDone }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <CenteredCard>
      <h1 className="text-2xl font-bold text-emerald-700 mb-2">Restock</h1>
      <p className="text-slate-600 mb-4">What should this phone be called? The other phone sees this name when you sync.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await rpc('setup', { deviceName: name || 'My phone' });
          onDone();
        }}
      >
        <input
          autoFocus
          data-testid="device-name-input"
          className="w-full border border-slate-300 rounded-xl px-4 py-3 text-lg mb-3"
          placeholder="e.g. Anna's phone"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy}
          data-testid="device-name-save"
          className="w-full bg-emerald-600 text-white rounded-xl px-4 py-3 text-lg font-semibold active:bg-emerald-700 disabled:opacity-50"
        >
          Start
        </button>
      </form>
    </CenteredCard>
  );
}

const navTabs = [
  { to: '/', label: 'List', icon: '🛒' },
  { to: '/import', label: 'Import', icon: '📥' },
  { to: '/catalog', label: 'Catalog', icon: '📦' },
  { to: '/meals', label: 'Meals', icon: '🍲' },
  { to: '/history', label: 'History', icon: '🕘' },
  { to: '/settings', label: 'Settings', icon: '⚙️' },
];

const mealsTabs = [
  { to: '/meals', label: 'Plan', end: true },
  { to: '/meals/library', label: 'Library' },
  { to: '/meals/profiles', label: 'Profiles' },
];

// The Meals module is three screens behind one tab. Sub-navigation lives here
// rather than in each screen so they stay independently testable.
function MealsLayout() {
  return (
    <div>
      <nav className="max-w-md mx-auto px-3 pt-3 flex gap-1" data-testid="meals-subnav">
        {mealsTabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              `flex-1 text-center text-sm py-2 rounded-lg ${
                isActive ? 'bg-emerald-600 text-white font-semibold' : 'bg-white text-slate-600 border border-slate-200'
              }`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export default function App() {
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState(null);
  // Shop mode is a full-bleed screen with no navigation chrome: in a shop the
  // only thing on screen should be the list.
  const isShopMode = useLocation().pathname.startsWith('/shop');

  const doBoot = useCallback(async () => {
    setError(null);
    setBoot(null);
    try {
      setBoot(await rpc('boot'));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => { doBoot(); }, [doBoot]);

  if (error) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-bold mb-2">{error.isNetwork ? "Can't reach the server" : 'Something went wrong'}</h1>
        <p className="text-slate-600 mb-4">
          {error.isNetwork
            ? 'Restock could not reach its server. Make sure start.bat is running on the laptop and that this device is on the same Wi-Fi.'
            : `The app failed to start: ${error.message}`}
        </p>
        <button
          onClick={doBoot}
          className="bg-emerald-600 text-white rounded-xl px-6 py-3 font-semibold active:bg-emerald-700"
        >
          Retry
        </button>
      </CenteredCard>
    );
  }

  if (!boot) {
    return (
      <CenteredCard>
        <div className="text-slate-500" data-testid="boot-loading">Loading Restock…</div>
      </CenteredCard>
    );
  }

  if (boot.needsSetup) {
    return <SetupScreen onDone={doBoot} />;
  }

  return (
    <div className={`min-h-screen bg-slate-50 ${isShopMode ? '' : 'pb-20'}`}>
      <ErrorBoundary>
      <Routes>
        <Route path="/shop/:planId" element={<MealsShopScreen />} />
        <Route path="/" element={<ListScreen />} />
        <Route path="/import" element={<ImportScreen />} />
        <Route path="/catalog" element={<CatalogScreen />} />
        <Route path="/catalog/:id" element={<ItemDetailScreen />} />
        <Route path="/meals" element={<MealsLayout />}>
          <Route index element={<MealsPlanScreen />} />
          <Route path="library" element={<MealsLibraryScreen />} />
          <Route path="profiles" element={<MealsProfilesScreen />} />
        </Route>
        <Route path="/history" element={<HistoryScreen />} />
        <Route path="/settings" element={<SettingsScreen deviceName={boot.deviceName} onDeviceNameChange={doBoot} />} />
        <Route path="*" element={<ListScreen />} />
      </Routes>
      </ErrorBoundary>
      {!isShopMode && (
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 flex justify-around pb-[env(safe-area-inset-bottom)]" data-testid="bottom-nav">
        {navTabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              `flex flex-col items-center py-2 px-2 min-w-14 text-xs ${isActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'}`
            }
          >
            <span className="text-xl leading-6">{t.icon}</span>
            {t.label}
          </NavLink>
        ))}
      </nav>
      )}
    </div>
  );
}
