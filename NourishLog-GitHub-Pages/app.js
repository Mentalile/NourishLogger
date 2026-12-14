import * as DB from './db.js';
import {
  NUTRIENTS, MACROS, MICROS, MEALS, ACTIVITY_TYPES, DEFAULT_GOAL,
  cleanPer100g, scaleNutrients, sumNutrition, portionToGrams, formatNumber,
  estimateRestingEnergy, estimateMaintenance, calculateTargets, estimateManualActivity,
  latestWeightKg, rollingWeightAverage, kgFrom, weightFromKg, activityLabel, numOrNull,
} from './nutrition.js';
import {
  FDC_DEMO_KEY, searchUsda, searchOpenFoodFacts, getUsdaFood, getOpenFoodFactsProduct, lookupBarcode, mapOffProduct,
} from './food-api.js';
import { parseActivityFiles, activityCsvTemplate } from './activity-import.js';

const APP_VERSION = '1.0.0';
const DEFAULT_SETTINGS = {
  id: 'main',
  theme: 'light',
  weightUnit: 'lb',
  distanceUnit: 'mi',
  activityAdjustmentPct: 0,
  maintenanceOverride: null,
  usdaApiKey: '',
  offContact: '',
  lastBackup: null,
  profile: { age: null, sex: 'unspecified', weightKg: null, heightCm: null },
  goal: { ...DEFAULT_GOAL },
};
const NAV = [
  { id: 'today', label: 'Today', icon: 'home' },
  { id: 'foods', label: 'Foods', icon: 'food' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'trends', label: 'Trends', icon: 'chart' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];
const state = {
  page: 'today',
  date: localDateISO(),
  foodView: 'search',
  searchMode: 'reference',
  searchText: '',
  searchLoading: false,
  searchResults: [],
  searchError: '',
  foodCache: new Map(),
  pendingFood: null,
  pendingMeal: null,
  editingFood: null,
  editingEntry: null,
  editingWeight: null,
  editingActivity: null,
  editingRecipe: null,
  recipeDraftCount: 1,
  pendingActivityRecords: [],
  importWarnings: [],
  scannerStream: null,
  scannerTimer: null,
  scannerBusy: false,
  deferredInstallPrompt: null,
  storageStatus: null,
  data: { foods: [], recipes: [], entries: [], weights: [], activityDays: [], activities: [], savedMeals: [] },
  settings: structuredCloneSafe(DEFAULT_SETTINGS),
};

function structuredCloneSafe(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function localDateISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function uid(prefix = 'id') {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function attr(value) { return esc(value).replace(/`/g, '&#96;'); }
function toNum(value) { return numOrNull(value); }
function fmt(value, digits = 0) { return formatNumber(value, digits); }
function mealByName(name) { return MEALS.find(m => m.key === name) || MEALS[3]; }
function friendlyDate(date) {
  if (!date) return '';
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function shortDate(date) {
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function defaultMeal() {
  const h = new Date().getHours();
  if (h < 11) return 'Breakfast';
  if (h < 15) return 'Lunch';
  if (h < 20) return 'Dinner';
  return 'Snacks';
}
function fmtNutrient(value, unit, digits = 0) {
  const n = toNum(value);
  if (n === null) return '—';
  return `${fmt(n, digits)}${unit ? ` ${unit}` : ''}`;
}
function percent(value, target) {
  const v = Number(value); const t = Number(target);
  if (!Number.isFinite(v) || !Number.isFinite(t) || t <= 0) return 0;
  return Math.max(0, Math.min(100, v / t * 100));
}
function icon(name) {
  const paths = {
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/><path d="M9 21v-6h6v6"/>',
    food: '<path d="M4 3v7M7 3v7M10 3v7M7 10v11M17 3v18M17 3c3 2 4 5 4 8h-4"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/><circle cx="12" cy="12" r="9"/>',
    chart: '<path d="M4 19V5M4 19h17"/><path d="m7 15 4-4 3 2 6-7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.7 2.9-.2-.1a1.7 1.7 0 0 0-1.8-.2 1.7 1.7 0 0 0-1 1.5v.2h-3.4v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.2l-.2.1L7 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H5.7v-3.4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L7 7.6l1.7-2.9.2.1a1.7 1.7 0 0 0 1.8.2 1.7 1.7 0 0 0 1-1.5v-.2h3.4v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.2l.2-.1 1.7 2.9-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2v3.4h-.2a1.7 1.7 0 0 0-1.5 1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    barcode: '<path d="M4 5v14M7 5v14M10 5v14M14 5v14M16 5v14M20 5v14"/>',
    moon: '<path d="M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6m4 4v7m6-7v7"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>',
    upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 20h16"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    heart: '<path d="M20.8 8.6c0 5.4-8.8 10.4-8.8 10.4S3.2 14 3.2 8.6A4.6 4.6 0 0 1 12 6.1a4.6 4.6 0 0 1 8.8 2.5Z"/>',
    flash: '<path d="m13 2-3 8H5l6 12 3-9h5z"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
}
function iconButton(action, iconName, label, extra = '') {
  return `<button class="icon-button ${extra}" type="button" data-action="${attr(action)}" aria-label="${attr(label)}" title="${attr(label)}">${icon(iconName)}</button>`;
}
function getProfile() {
  const p = state.settings.profile || {};
  const recent = latestWeightKg(state.data.weights);
  return { ...p, weightKg: toNum(p.weightKg) || recent || null };
}
function getFdcKey() { return String(state.settings.usdaApiKey || '').trim() || FDC_DEMO_KEY; }
function dateEntries(date = state.date) { return state.data.entries.filter(item => item.date === date).sort((a, b) => String(a.loggedAt || '').localeCompare(String(b.loggedAt || ''))); }
function dateActivities(date = state.date) { return state.data.activities.filter(item => item.date === date).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))); }
function activityDay(date = state.date) { return state.data.activityDays.find(day => (day.date || day.id) === date) || null; }
function useMaintenance(date = state.date) {
  return estimateMaintenance(getProfile(), date, state.data.activityDays, state.data.activities, state.settings.activityAdjustmentPct, state.settings.maintenanceOverride);
}
function useTargets(date = state.date) { return calculateTargets(getProfile(), state.settings.goal || DEFAULT_GOAL, useMaintenance(date)); }
function dayTotals(date = state.date) { return sumNutrition(dateEntries(date)); }
function displayWeight(kg) {
  if (kg === null || kg === undefined) return '—';
  const unit = state.settings.weightUnit || 'lb';
  return `${fmt(weightFromKg(kg, unit), 1)} ${unit}`;
}
function displayDistance(km) {
  const n = Number(km);
  if (!Number.isFinite(n)) return '—';
  const unit = state.settings.distanceUnit || 'mi';
  const value = unit === 'mi' ? n * 0.621371192 : n;
  return `${fmt(value, 1)} ${unit}`;
}
function sourcePill(food) {
  const cls = food.sourceQuality === 'analytical' || food.sourceQuality === 'label' ? 'verified' : food.sourceQuality === 'community' ? 'community' : '';
  return `<span class="source-pill ${cls}">${esc(food.sourceLabel || food.source || 'User food')}</span>`;
}

async function refreshData() {
  const names = ['foods', 'recipes', 'entries', 'weights', 'activityDays', 'activities', 'savedMeals'];
  const values = await Promise.all(names.map(name => DB.getAll(name)));
  state.data = Object.fromEntries(names.map((name, i) => [name, values[i]]));
  const saved = await DB.loadSettings();
  state.settings = { ...structuredCloneSafe(DEFAULT_SETTINGS), ...(saved || {}) };
  state.settings.profile = { ...DEFAULT_SETTINGS.profile, ...(saved?.profile || {}) };
  state.settings.goal = { ...DEFAULT_GOAL, ...(saved?.goal || {}) };
  if (!state.settings.id) state.settings.id = 'main';
  state.storageStatus = await DB.storagePersistenceStatus();
  render();
}

function pageTitle() {
  return ({ today: ['Your day', 'A calm, clear view of the things you logged.'], foods: ['Food journal', 'Find, correct, save, and log foods without calorie padding.'], activity: ['Movement', 'Imported activity and your own sessions, shown separately.'], trends: ['Your trends', 'Weight history and simple nutrition patterns.'], settings: ['Settings', 'Simple targets, private storage, and portable backups.'] })[state.page] || ['NourishLog', ''];
}

function renderDateSwitcher() {
  const title = shortDate(state.date);
  return `<div class="date-switcher" aria-label="Choose journal date"><button type="button" data-action="previous-day" aria-label="Previous day">‹</button><input id="date-picker" class="date-label date-picker" type="date" aria-label="Journal date" value="${attr(state.date)}"/><button type="button" data-action="next-day" aria-label="Next day">›</button></div>`;
}

function renderShell() {
  const [title, subtitle] = pageTitle();
  const currentTitle = state.page === 'today' ? 'Today' : title;
  const install = state.deferredInstallPrompt ? iconButton('install-pwa', 'download', 'Install app') : '';
  const date = ['today', 'activity', 'trends'].includes(state.page) ? renderDateSwitcher() : '';
  let screen = '';
  if (state.page === 'today') screen = renderToday();
  else if (state.page === 'foods') screen = renderFoods();
  else if (state.page === 'activity') screen = renderActivity();
  else if (state.page === 'trends') screen = renderTrends();
  else screen = renderSettings();
  return `
    <header class="topbar"><div class="app-container topbar-inner">
      <div class="brand"><div class="brand-mark"><img src="assets/leaf-mark.svg" alt=""/></div><div class="brand-text"><div class="brand-name">NourishLog</div><div class="brand-caption">private by design · offline first</div></div></div>
      <div class="top-actions">${install}${iconButton('toggle-theme', state.settings.theme === 'dark' ? 'sun' : 'moon', state.settings.theme === 'dark' ? 'Use light theme' : 'Use dark theme')}</div>
    </div></header>
    <nav class="bottom-nav" aria-label="Main navigation"><div class="bottom-nav-inner">${NAV.map(n => `<button class="nav-button ${state.page === n.id ? 'active' : ''}" type="button" data-action="navigate" data-page="${n.id}" ${state.page === n.id ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${n.label}</span></button>`).join('')}</div></nav>
    <main class="app-container screen" id="main-content">
      <div class="page-head ${date ? 'with-date' : ''}"><div><p class="page-eyebrow">${esc(currentTitle)}</p><h1 class="page-title">${esc(title)}</h1><p class="page-subtitle">${esc(subtitle)}</p></div>${date}</div>
      ${screen}
    </main>`;
}

function renderMacroCard(key, label, current, goal, color) {
  const currentValue = toNum(current);
  const targetValue = toNum(goal);
  return `<div class="macro-card"><div class="macro-head"><span class="macro-name">${label}</span><span class="macro-name">${targetValue === null ? 'no target' : `${fmt(percent(currentValue || 0, targetValue), 0)}%`}</span></div><div class="macro-numbers">${currentValue === null ? '—' : fmt(currentValue, 1)} <span>/ ${targetValue === null ? '—' : `${fmt(targetValue, 0)} g`}</span></div><div class="progress-track"><div class="progress-fill" style="--fill:${targetValue === null ? 0 : percent(currentValue || 0, targetValue)}%;--bar:${color}"></div></div></div>`;
}

function renderMealCard(meal, entries, targets) {
  const list = entries.filter(entry => entry.meal === meal.key);
  const sum = sumNutrition(list);
  return `<article class="meal-card">
    <div class="meal-header"><div class="meal-title-wrap"><div class="meal-emoji" aria-hidden="true">${meal.icon}</div><div><h3 class="meal-name">${meal.key}</h3><div class="meal-total">${list.length ? `${fmt(sum.calories, 0)} kcal · ${fmt(sum.protein, 1)} g protein` : 'Nothing logged yet'}</div></div></div>
      <div class="meal-actions"><button class="icon-button small" type="button" data-action="save-meal" data-meal="${meal.key}" aria-label="Save ${meal.key} as a meal">${icon('heart')}</button><button class="btn btn-soft btn-small" type="button" data-action="add-to-meal" data-meal="${meal.key}">${icon('plus')} Add</button></div>
    </div>
    <div class="meal-items">${list.length ? list.map(entry => `<div class="meal-item"><div class="meal-item-main"><div class="meal-item-name">${esc(entry.name)}</div><div class="meal-item-detail">${fmt(entry.grams, 0)} g${entry.brand ? ` · ${esc(entry.brand)}` : ''}${entry.corrected ? ' · corrected' : ''}</div></div><div class="meal-item-cal">${fmt(entry.nutrition?.calories, 0)}<small>kcal</small></div><div class="meal-actions"><button class="icon-button small" type="button" data-action="edit-entry" data-id="${attr(entry.id)}" aria-label="Edit food log">${icon('edit')}</button><button class="icon-button small" type="button" data-action="delete-entry" data-id="${attr(entry.id)}" aria-label="Delete food log">${icon('trash')}</button></div></div>`).join('') : `<div class="empty-meal">No foods in this meal yet. Add only what you ate.</div>`}</div>
    <div class="meal-footer"><button class="text-link" type="button" data-action="add-to-meal" data-meal="${meal.key}">+ Add food</button>${list.length ? `<button class="text-link" type="button" data-action="save-meal" data-meal="${meal.key}">Save meal</button>` : ''}</div>
  </article>`;
}

function renderMicronutrients(totals) {
  const shown = MICROS.filter(item => ['fiber', 'sugar', 'sodiumMg', 'cholesterolMg', 'potassiumMg', 'calciumMg', 'ironMg', 'magnesiumMg', 'zincMg', 'vitaminCMg', 'vitaminDMcg', 'vitaminAMcg', 'vitaminB12Mcg'].includes(item.key));
  return `<details class="card compact" style="margin-top:16px"><summary class="card-title" style="cursor:pointer">Micronutrients & other details <span class="inline-note"> · tap to expand</span></summary><div class="nutrient-lines" style="margin-top:12px">${shown.map(item => `<div class="nutrient-line"><span>${item.label}</span><b>${fmtNutrient(totals[item.key], item.unit, item.unit === 'g' ? 1 : 0)}</b></div>`).join('')}<p class="inline-note" style="margin:11px 0 0">Values are the sum of available database fields. Blank source fields stay blank; missing nutrients are not silently treated as verified zeroes.</p></div></details>`;
}

function renderToday() {
  const profile = getProfile();
  const totals = dayTotals();
  const entries = dateEntries();
  const maintenance = useMaintenance();
  const targets = calculateTargets(profile, state.settings.goal, maintenance);
  const missingCalories = entries.filter(e => toNum(e.nutrition?.calories) === null).length;
  const knownCalories = entries.reduce((sum, entry) => sum + (toNum(entry.nutrition?.calories) ?? 0), 0);
  const caloriesComplete = missingCalories === 0;
  const calories = caloriesComplete ? knownCalories : null;
  const goal = toNum(targets.calories);
  const remaining = goal === null || calories === null ? null : goal - calories;
  const pct = goal === null || calories === null ? 0 : Math.min(100, calories / Math.max(goal, 1) * 100);
  const userSetup = (toNum(profile.age) ?? 0) <= 0 || (toNum(profile.weightKg) ?? 0) <= 0;
  const weightNote = profile.weightKg ? ` · ${displayWeight(profile.weightKg)}` : '';
  const act = activityDay();
  const steps = toNum(act?.steps);
  const distKm = toNum(act?.distanceKm);
  const origTotal = toNum(act?.totalCalories);
  const activeImported = toNum(act?.activeCalories);
  const lastSync = act?.importedAt ? new Date(act.importedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No activity import yet';
  const profileCard = userSetup ? `<div class="callout warning" style="margin-top:16px"><div class="callout-icon">◉</div><div><strong>Set your basics for an estimate</strong><div style="margin-top:3px">Add age and current weight. Height is optional; the calculator explains which formula it uses. <button class="text-link" type="button" data-action="open-profile">Set up now →</button></div></div></div>` : '';
  return `
    <section class="hero-card" aria-label="Calorie progress">
      <div><div class="hero-label">Calories logged · ${esc(shortDate(state.date))}${esc(weightNote)}</div><div class="hero-consumed">${fmt(totals.calories, 0)}</div><div class="hero-sub">of <strong>${goal === null ? '—' : `${fmt(goal, 0)} kcal`}</strong> daily target</div>
        <div class="hero-goal-row"><span>${remaining === null ? goal === null ? 'Set your profile to estimate maintenance' : missingCalories ? 'Calories incomplete' : 'No calorie target' : remaining >= 0 ? 'Remaining' : 'Over target'}</span><b>${remaining === null ? '' : `${fmt(Math.abs(remaining), 0)} kcal`}</b></div>
        <div class="hero-status"><i class="status-dot"></i>${esc(targets.mode === 'maintenance' ? 'Maintenance' : targets.mode === 'cut' ? 'Cut target' : targets.mode === 'bulk' ? 'Bulking target' : 'Recomposition target')} · estimates, not measurements</div>
      </div>
      <div class="calorie-ring-wrap"><div class="calorie-ring" style="--progress:${pct}%"><div class="ring-content"><span class="ring-value">${goal === null || calories === null ? '—' : `${Math.round(pct)}%`}</span><span class="ring-caption">of daily target</span></div></div></div>
    </section>
    ${profileCard}
    <div class="metric-grid" aria-label="Activity summary">
      <div class="metric-card"><div class="metric-top"><span class="metric-icon">⌁</span>Steps</div><div class="metric-value">${steps === null ? '—' : fmt(steps)}<span class="metric-unit">steps</span></div><div class="metric-note">${esc(act?.source || 'Import activity to see steps')}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-icon">↗</span>Distance</div><div class="metric-value">${distKm === null ? '—' : fmt(state.settings.distanceUnit === 'mi' ? distKm * .621371192 : distKm, 1)}<span class="metric-unit">${state.settings.distanceUnit}</span></div><div class="metric-note">${esc(lastSync)}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-icon">⚡</span>Active burn</div><div class="metric-value">${activeImported === null ? fmt(maintenance.active, 0) : fmt(activeImported, 0)}<span class="metric-unit">kcal</span></div><div class="metric-note">${activeImported === null ? 'Estimated / imported activity' : 'Original imported estimate'}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-icon">◌</span>Maintenance</div><div class="metric-value">${fmt(maintenance.kcal, 0)}<span class="metric-unit">kcal</span></div><div class="metric-note">${esc(maintenance.source)}</div></div>
    </div>
    <div class="section-heading"><div><h2>Macro progress</h2><p>Adjust targets in Settings · no activity calories are added to food.</p></div><button class="text-link" type="button" data-action="go-targets">Targets →</button></div>
    <div class="macro-grid">${renderMacroCard('protein', 'Protein', totals.protein, targets.protein, '#55bd86')}${renderMacroCard('carbs', 'Carbs', totals.carbs, targets.carbs, '#75a8dd')}${renderMacroCard('fat', 'Fat', totals.fat, targets.fat, '#e5aa60')}</div>
    ${missingCalories ? `<div class="callout warning" style="margin-top:14px"><span class="callout-icon">!</span><div><strong>${missingCalories} logged item${missingCalories === 1 ? '' : 's'} missing calories</strong><div style="margin-top:3px">Known subtotal: ${fmt(knownCalories, 0)} kcal. The daily total, remaining calories and progress are withheld because the complete total is unknown. No calorie value was invented; correct the food from its package label or database entry.</div></div></div>` : ''}
    ${targets.warning ? `<div class="callout warning" style="margin-top:14px"><span class="callout-icon">!</span><div>${esc(targets.warning)}</div></div>` : ''}
    <div class="section-heading"><div><h2>Food diary</h2><p>${entries.length ? `${entries.length} item${entries.length === 1 ? '' : 's'} logged` : 'Use the exact foods and amounts you consumed.'}</p></div><div class="btn-row"><button class="btn btn-secondary btn-small" type="button" data-action="copy-previous">${icon('copy')} Copy yesterday</button><button class="btn btn-small" type="button" data-action="add-to-meal" data-meal="${defaultMeal()}">${icon('plus')} Add food</button></div></div>
    <div class="meal-list">${MEALS.map(meal => renderMealCard(meal, entries, targets)).join('')}</div>
    ${renderMicronutrients(totals)}
    <p class="footer-note">NourishLog is a personal record, not medical advice. Food database entries can be incomplete or wrong; compare packaged items with the label and save corrections locally.</p>`;
}

function renderFoodResult(food) {
  const macros = ['protein', 'carbs', 'fat'].map(key => `${key[0].toUpperCase()} ${fmt(food.per100g?.[key], 1)}g`).join(' · ');
  return `<div class="food-result"><div class="food-thumb" aria-hidden="true">${food.sourceQuality === 'community' ? '▤' : food.sourceQuality === 'analytical' ? '◈' : '◉'}</div><div class="food-result-main"><div class="food-result-name">${esc(food.name)}</div><div class="food-result-meta">${food.brand ? `<span>${esc(food.brand)}</span>` : ''}${sourcePill(food)}<span>${macros} per 100 g</span></div></div><div class="food-result-cal">${fmt(food.per100g?.calories, 0)}<small>kcal / 100 g</small></div><button class="icon-button small" type="button" data-action="open-food" data-id="${attr(food.id)}" aria-label="Review and log ${attr(food.name)}">${icon('chevron')}</button></div>`;
}

function renderLocalFoodCard(food) {
  const calories = food.per100g?.calories;
  return `<div class="library-item"><div class="food-thumb" aria-hidden="true">${food.sourceQuality === 'community' ? '▤' : food.sourceQuality === 'analytical' ? '◈' : '◉'}</div><div class="library-item-main"><div class="library-item-name">${esc(food.name)}</div><div class="library-item-meta">${food.brand ? `<span>${esc(food.brand)}</span>` : ''}${sourcePill(food)}<span>${fmt(calories, 0)} kcal / 100 g</span></div></div><div class="meal-actions"><button class="icon-button small" type="button" data-action="edit-food" data-id="${attr(food.id)}" aria-label="Edit ${attr(food.name)}">${icon('edit')}</button><button class="icon-button small" type="button" data-action="quick-log-food" data-id="${attr(food.id)}" aria-label="Log ${attr(food.name)}">${icon('plus')}</button></div></div>`;
}

function renderRecentFoods() {
  const seen = new Set();
  const recent = [...state.data.entries].sort((a, b) => String(b.loggedAt || '').localeCompare(String(a.loggedAt || ''))).filter(item => {
    const key = item.foodId || `${item.name}-${item.source}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, 25).map(item => ({ id: item.foodId || uid('recent'), name: item.name, brand: item.brand, per100g: item.per100g, servingGrams: item.servingGrams, densityGPerMl: item.densityGPerMl || 1, source: item.source, sourceQuality: item.sourceQuality, sourceLabel: item.sourceLabel, sourceOriginal: item.sourceOriginal, sourceOriginalLabel: item.sourceOriginalLabel, barcode: item.barcode, externalId: item.externalId, dataType: item.dataType, corrected: item.corrected }));
  recent.forEach(food => state.foodCache.set(food.id, food));
  return recent.length ? `<div class="library-list">${recent.map(renderLocalFoodCard).join('')}</div>` : emptyState('No food history yet', 'Foods you log will show here for quick repeat logging.');
}

function emptyState(title, detail) { return `<div class="empty-state"><div><strong>${esc(title)}</strong>${esc(detail)}</div></div>`; }

function renderSavedMeals() {
  return state.data.savedMeals.length ? `<div class="library-list">${state.data.savedMeals.map(meal => `<div class="library-item"><div class="food-thumb" aria-hidden="true">✦</div><div class="library-item-main"><div class="library-item-name">${esc(meal.name)}</div><div class="library-item-meta"><span>${meal.items?.length || 0} foods</span><span>${fmt(meal.totalCalories, 0)} kcal</span><span>Saved ${esc(shortDate((meal.createdAt || '').slice(0, 10)))}</span></div></div><div class="meal-actions"><button class="btn btn-soft btn-small" type="button" data-action="load-saved-meal" data-id="${attr(meal.id)}">Add</button><button class="icon-button small" type="button" data-action="delete-saved-meal" data-id="${attr(meal.id)}" aria-label="Delete saved meal">${icon('trash')}</button></div></div>`).join('')}</div>` : emptyState('No saved meals yet', 'Use “Save meal” on any diary section to save a reusable combination.');
}

function renderRecipeCard(recipe) {
  const food = recipeFood(recipe);
  const calories = food.per100g?.calories;
  return `<div class="library-item"><div class="food-thumb" aria-hidden="true">⌂</div><div class="library-item-main"><div class="library-item-name">${esc(recipe.name)}</div><div class="library-item-meta"><span>${recipe.ingredients?.length || 0} ingredients</span>${sourcePill({ sourceLabel: 'Calculated from ingredients', sourceQuality: 'analytical' })}<span>${fmt(calories, 0)} kcal / 100 g · ${fmt(food.servingGrams, 0)} g serving</span></div></div><div class="meal-actions"><button class="icon-button small" type="button" data-action="edit-recipe" data-id="${attr(recipe.id)}" aria-label="Edit recipe">${icon('edit')}</button><button class="icon-button small" type="button" data-action="add-recipe" data-id="${attr(recipe.id)}" aria-label="Log recipe">${icon('plus')}</button></div></div>`;
}

function renderFoods() {
  const modes = [
    ['reference', 'USDA reference'], ['packaged', 'Packaged / barcode'], ['all', 'Search both'],
  ];
  const views = [ ['search', 'Search'], ['library', 'My foods'], ['recent', 'History'], ['recipes', 'Recipes'], ['saved', 'Saved meals'] ];
  let viewContent = '';
  if (state.foodView === 'search') {
    if (state.searchLoading) viewContent = `<div class="empty-state"><div><strong>Searching food databases…</strong>Only your food search and barcode are sent to the selected free database; diary and weight records stay on this device.</div></div>`;
    else if (state.searchResults.length) viewContent = `${state.searchError ? `<div class="callout warning" style="margin-bottom:10px"><span class="callout-icon">!</span><div>${esc(state.searchError)}</div></div>` : ''}<div class="result-list">${state.searchResults.map(renderFoodResult).join('')}</div>`;
    else if (state.searchError) viewContent = `<div class="callout warning"><span class="callout-icon">!</span><div>${esc(state.searchError)}</div></div>`;
    else viewContent = emptyState('Search a food or scan a barcode', 'USDA reference foods are the default. Choose packaged foods for Open Food Facts and branded products. New searches need an internet connection; saved foods work offline.');
  } else if (state.foodView === 'library') {
    viewContent = state.data.foods.length ? `<div class="library-list">${[...state.data.foods].sort((a, b) => String(a.name).localeCompare(String(b.name))).map(renderLocalFoodCard).join('')}</div>` : emptyState('Your food library is empty', 'Log a database result with “Save locally”, or create your own food from its package label.');
  } else if (state.foodView === 'recent') viewContent = renderRecentFoods();
  else if (state.foodView === 'recipes') viewContent = state.data.recipes.length ? `<div class="library-list">${state.data.recipes.map(renderRecipeCard).join('')}</div>` : emptyState('No recipes yet', 'Save foods to My foods first, then build a recipe from its measured ingredients.');
  else viewContent = renderSavedMeals();

  const search = state.foodView === 'search' ? `<form id="food-search-form" class="search-panel"><span style="color:var(--muted);padding-left:7px">${icon('search')}</span><input class="search-input" name="query" type="search" enterkeyhint="search" placeholder="Search foods, brands, or ingredients" value="${attr(state.searchText)}" autocomplete="off" aria-label="Search foods"><button class="icon-button" type="submit" aria-label="Search">${icon('search')}</button><button class="icon-button" type="button" data-action="open-barcode" aria-label="Scan or enter barcode">${icon('barcode')}</button></form>` : '';
  const modeBar = state.foodView === 'search' ? `<div class="search-sources">${modes.map(([id, label]) => `<button class="chip ${state.searchMode === id ? 'active' : ''}" type="button" data-action="search-mode" data-mode="${id}">${label}</button>`).join('')}<span class="inline-note" style="align-self:center">Database results can be incomplete; verify package labels.</span></div>` : '';
  return `
    <div class="btn-row" style="margin-bottom:15px"><button class="btn btn-secondary" type="button" data-action="new-food">${icon('plus')} Custom food / barcode</button><button class="btn btn-soft" type="button" data-action="new-recipe">${icon('plus')} Create recipe</button></div>
    ${search}${modeBar}
    <div class="tabs" role="tablist" aria-label="Food views">${views.map(([id, label]) => `<button class="tab-button ${state.foodView === id ? 'active' : ''}" type="button" data-action="food-view" data-view="${id}" role="tab" aria-selected="${state.foodView === id}">${label}</button>`).join('')}</div>
    <div style="margin-top:14px">${viewContent}</div>
    ${state.foodView === 'search' ? `<p class="footer-note">USDA FoodData Central is free and public-domain; its shared demo key is limited, and you can add your own free key in Settings. Open Food Facts is a volunteer database, so a community entry is not automatically verified. API searches are submitted on demand rather than on every keystroke.</p>` : ''}`;
}

function renderActivityTiles(day, maintenance) {
  const entries = [
    ['Steps', day?.steps === undefined ? null : day.steps, 'steps', '⌁'],
    ['Distance', day?.distanceKm === undefined ? null : displayDistance(day.distanceKm), '', '↗'],
    ['Active calories', day?.activeCalories ?? maintenance.active, 'kcal', '⚡'],
    ['Resting calories', day?.restingCalories ?? maintenance.resting, 'kcal', '◌'],
    ['Original total burn', day?.totalCalories ?? maintenance.originalKcal, 'kcal', '◈'],
    ['Adjusted maintenance', maintenance.kcal, 'kcal', '◉'],
  ];
  return `<div class="activity-summary">${entries.map(([label, value, unit, ico]) => `<div class="activity-tile"><div class="activity-tile-label"><span style="color:var(--green);margin-right:5px">${ico}</span>${label}</div><div class="activity-tile-value">${value === null || value === undefined ? '—' : typeof value === 'string' ? esc(value) : fmt(value, 0)}${unit ? `<span class="metric-unit">${unit}</span>` : ''}</div></div>`).join('')}</div>`;
}

function renderManualActivityItem(activity) {
  const estimate = activity.source === 'import' ? null : estimateManualActivity(activity, getProfile().weightKg);
  const tag = activity.source === 'import' ? 'Imported workout' : 'Manual';
  const calories = activity.source === 'import' ? toNum(activity.calories) : estimate?.kcal;
  return `<div class="activity-item"><div class="food-thumb" aria-hidden="true">${activity.source === 'import' ? '↗' : '◉'}</div><div class="activity-item-main"><div class="library-item-name">${esc(activity.name || activityLabel(activity.type))}</div><div class="library-item-meta"><span>${fmt(activity.durationMin, 0)} min</span>${activity.distanceKm ? `<span>${displayDistance(activity.distanceKm)}</span>` : ''}<span>${esc(activity.intensity || 'recorded')}</span><span>${tag}</span>${activity.heartRate ? `<span>${fmt(activity.heartRate)} bpm</span>` : ''}</div></div><div class="food-result-cal">${calories === null || calories === undefined ? '—' : fmt(calories, 0)}<small>${activity.source === 'import' ? 'imported kcal' : 'active kcal est.'}</small></div>${activity.source !== 'import' ? `<div class="meal-actions"><button class="icon-button small" type="button" data-action="edit-activity" data-id="${attr(activity.id)}" aria-label="Edit activity">${icon('edit')}</button><button class="icon-button small" type="button" data-action="delete-activity" data-id="${attr(activity.id)}" aria-label="Delete activity">${icon('trash')}</button></div>` : ''}</div>`;
}

function renderActivity() {
  const day = activityDay();
  const maintenance = useMaintenance();
  const profile = getProfile();
  const hasImported = day && (toNum(day.steps) !== null || toNum(day.distanceKm) !== null || toNum(day.totalCalories) !== null || toNum(day.activeCalories) !== null || toNum(day.restingCalories) !== null || (day.workouts || []).some(workout => workout.source === 'import'));
  const workouts = [ ...(day?.workouts || []).map((w, i) => ({ ...w, id: `import-${i}`, source: 'import', name: w.name || w.type || 'Imported workout' })), ...dateActivities() ];
  const adjustment = Number(state.settings.activityAdjustmentPct || 0);
  const fitbitStatus = hasImported ? `Last imported ${day.importedAt ? new Date(day.importedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : shortDate(state.date)} · ${esc(day.source || 'Health Connect / Google Health')}` : 'No Fitbit or Health Connect summary imported for this date.';
  const formula = maintenance.formula ? `${maintenance.formula} · resting estimate ${fmt(maintenance.resting, 0)} kcal` : 'Add age and weight in Settings to calculate resting energy.';
  return `
    <div class="grid two">
      <section class="card"><div class="card-title-row"><div><p class="card-kicker">${esc(friendlyDate(state.date))}</p><h2 class="card-title">Daily movement</h2></div><div class="btn-row">${hasImported ? `<button class="btn btn-ghost btn-small" type="button" data-action="remove-imported-day">Remove import</button>` : ''}<button class="btn btn-secondary btn-small" type="button" data-action="edit-daily-burn">Override burn</button></div></div>
        ${renderActivityTiles(day, maintenance)}
        <div class="separator"></div>
        <div class="estimate-compare"><div class="estimate-box"><span>Imported original total</span><b>${fmt(day?.totalCalories ?? maintenance.originalKcal, 0)} kcal</b></div><div class="estimate-box"><span>Adjusted maintenance estimate</span><b>${fmt(maintenance.kcal, 0)} kcal</b></div></div>
        <p class="inline-note" style="margin:11px 0 0">${esc(formula)}${maintenance.usedDays >= 3 ? ` · averaged across ${maintenance.usedDays} imported days` : ''}</p>
        <p class="inline-note" style="margin:6px 0 0">${fitbitStatus}</p>
      </section>
      <section class="card"><div class="card-title-row"><div><p class="card-kicker">Personal correction</p><h2 class="card-title">Fitbit calorie adjustment</h2></div><span class="metric-icon">⚖</span></div>
        <form id="activity-adjustment-form"><div class="field"><label for="activity-adjustment">Adjustment to imported active calories</label><div class="input-suffix"><input id="activity-adjustment" name="adjustment" type="number" min="-50" max="50" step="1" value="${attr(adjustment)}"><span>%</span></div><small>Positive subtracts; negative adds. Example: +10% reduces the active portion by 10%. Resting calories are not reduced.</small></div><div class="btn-row" style="margin-top:12px"><button class="btn btn-small" type="submit">Save adjustment</button><button class="btn btn-ghost btn-small" type="button" data-action="edit-daily-burn">Set daily override</button></div></form>
        <div class="callout" style="margin-top:14px"><span class="callout-icon">ℹ</span><div>When an imported total includes resting energy, NourishLog splits it into resting + active, adjusts only the active portion, then recombines it. It never adds Fitbit's total on top of resting calories.</div></div>
      </section>
    </div>
    <div class="section-heading"><div><h2>Activity sessions</h2><p>Manual estimates are clearly marked and excluded if a synced daily total is available.</p></div><div class="btn-row"><button class="btn btn-secondary btn-small" type="button" data-action="import-activity">${icon('upload')} Import file</button><button class="btn btn-small" type="button" data-action="new-activity">${icon('plus')} Add session</button></div></div>
    ${workouts.length ? `<div class="library-list">${workouts.map(renderManualActivityItem).join('')}</div>` : emptyState('No workouts recorded for this day', 'Add a session manually, or import a Fitbit / Google Health daily summary export.')}
    <div class="section-heading"><div><h2>Fitbit connection: honest status</h2><p>Closest free route for a PWA, without a paid API or a backend.</p></div></div>
    <div class="grid two">
      <div class="card"><div class="card-title-row"><h3 class="card-title">Health Connect import</h3><span class="source-pill">Android-only store</span></div>
        <p class="inline-note">On Android, the Google Health app (formerly Fitbit) can share supported activity metrics into Health Connect. A PWA cannot read Health Connect directly; that requires a native Android app with Health Connect permissions. This build imports exported daily summaries instead.</p>
        <ol class="inline-note" style="padding-left:19px;line-height:1.75"><li>In the Google Health app, open <b>Connections → Partner apps</b>, then set up Health Connect and allow the metrics you want.</li><li>For a file backup on Android 14+, open phone Settings and search <b>Health Connect → Manage data → Backup and restore → Scheduled export</b>. This makes a ZIP for restoring Health Connect; NourishLog does not read that ZIP.</li><li>For NourishLog, import Fitbit/Google Health CSV or JSON daily summaries below. On Android, unzip an account export first if it contains CSV/JSON activity files.</li></ol>
        <button class="btn btn-soft btn-small" type="button" data-action="import-activity">Import activity summary</button>
      </div>
      <div class="card"><div class="card-title-row"><h3 class="card-title">Why no direct Fitbit OAuth?</h3><span class="source-pill community">No cost risk</span></div>
        <p class="inline-note">The old Fitbit Web API was shut off on November 2, 2026. Google Health API scopes are restricted and can require OAuth verification plus a third-party CASA security assessment (Google lists $500–$4,500 for that assessment). A single-user client may be testable in some configurations, but it is not a dependable, cost-guaranteed integration. We do not ask you to create one or risk a bill.</p>
        <p class="inline-note">The Health Connect SDK is free, but only native Android code can request Health Connect permissions and read its local database. The installable PWA intentionally stays serverless and can’t access that native API. No Google Health API token, personal activity record, or Fitbit login is stored here.</p>
      </div>
    </div>
    <div class="callout success" style="margin-top:15px"><span class="callout-icon">✓</span><div><strong>Your data stays local.</strong> Imported activity, steps, weight and nutrition are saved in this browser's IndexedDB. Upload an encrypted NourishLog backup to Drive yourself if you want an off-device copy.</div></div>
    <p class="footer-note">Manual activity calories use an approximate MET-based active-energy estimate: (MET − 1) × body mass × hours. It is for journaling only, not an exact measurement. If the Fitbit/Health Connect daily total exists, the manual session is displayed but not added again.</p>`;
}

function renderWeightChart(weights) {
  const points = [...weights].filter(w => Number.isFinite(Number(w.kg)) && Number(w.kg) > 0).sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
  if (points.length < 2) return `<div class="chart-empty">Add at least two weight entries to draw a trend line.</div>`;
  const W = 700, H = 205, pad = { l: 42, r: 14, t: 14, b: 30 };
  const vals = points.map(p => weightFromKg(Number(p.kg), state.settings.weightUnit || 'lb'));
  const min = Math.min(...vals); const max = Math.max(...vals);
  const spread = Math.max(max - min, Math.max(1, max * .02));
  const lo = min - spread * .17; const hi = max + spread * .17;
  const x = i => pad.l + i * (W - pad.l - pad.r) / Math.max(1, points.length - 1);
  const y = value => pad.t + (hi - value) * (H - pad.t - pad.b) / (hi - lo);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(vals[i]).toFixed(1)}`).join(' ');
  const area = `${path} L${x(points.length - 1).toFixed(1)},${H - pad.b} L${x(0).toFixed(1)},${H - pad.b} Z`;
  const yTicks = [0, 1, 2].map(i => lo + (hi - lo) * i / 2);
  return `<div class="chart-wrap"><svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend over ${points.length} recorded dates">
    ${yTicks.map(t => `<line class="chart-gridline" x1="${pad.l}" y1="${y(t)}" x2="${W - pad.r}" y2="${y(t)}"/><text class="chart-label" x="${pad.l - 7}" y="${y(t) + 3}" text-anchor="end">${fmt(t, 1)}</text>`).join('')}
    <path class="chart-area" d="${area}"/><path class="chart-line" d="${path}"/>
    ${points.map((p, i) => `<circle class="chart-point" cx="${x(i)}" cy="${y(vals[i])}" r="4"><title>${esc(shortDate(p.date))}: ${fmt(vals[i], 1)} ${esc(state.settings.weightUnit)}</title></circle>`).join('')}
    <text class="chart-label" x="${pad.l}" y="${H - 7}">${esc(shortDate(points[0].date))}</text><text class="chart-label" x="${W - pad.r}" y="${H - 7}" text-anchor="end">${esc(shortDate(points.at(-1).date))}</text>
  </svg></div>`;
}

function renderCaloriesChart() {
  const current = new Date(`${state.date}T12:00:00`);
  const days = [];
  const allEntriesByDate = new Map();
  for (const e of state.data.entries) {
    if (!allEntriesByDate.has(e.date)) allEntriesByDate.set(e.date, []);
    allEntriesByDate.get(e.date).push(e);
  }
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(current); d.setDate(d.getDate() - i);
    const date = localDateISO(d);
    const totals = sumNutrition(allEntriesByDate.get(date) || []);
    const target = calculateTargets(getProfile(), state.settings.goal, useMaintenance(date)).calories;
    days.push({ date, consumed: toNum(totals.calories) ?? 0, target: toNum(target) });
  }
  const max = Math.max(1000, ...days.map(d => Math.max(d.consumed, d.target || 0))) * 1.12;
  return `<div class="bar-chart" aria-label="Calories consumed and target over seven days">${days.map(day => `<div class="bar-column"><div class="bar-stack"><div class="bar target" title="Target ${fmt(day.target, 0)} kcal" style="height:${Math.max(day.target ? 2 : 0, day.target ? day.target / max * 100 : 0)}%"></div><div class="bar" title="Consumed ${fmt(day.consumed, 0)} kcal" style="height:${Math.max(day.consumed ? 2 : 0, day.consumed / max * 100)}%"></div></div><div class="bar-label">${esc(new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' }))}</div></div>`).join('')}</div><div class="inline-note" style="margin-top:9px">Green = logged calories · muted = estimated daily target · missing food energy values are not counted.</div>`;
}

function renderTrends() {
  const weights = [...state.data.weights].sort((a, b) => b.date.localeCompare(a.date));
  const avg7 = rollingWeightAverage(weights, 7, state.date);
  const avg30 = rollingWeightAverage(weights, 30, state.date);
  const unit = state.settings.weightUnit || 'lb';
  return `
    <div class="grid two">
      <section class="card"><div class="card-title-row"><div><p class="card-kicker">Daily check-ins</p><h2 class="card-title">Weight</h2></div><button class="btn btn-small" type="button" data-action="new-weight">${icon('plus')} Log weight</button></div>
        <div class="average-pills"><div class="average-pill"><span>Latest</span><b>${displayWeight(latestWeightKg(weights))}</b></div><div class="average-pill"><span>7-day average${avg7 ? ` · ${avg7.count} logs` : ''}</span><b>${avg7 ? `${fmt(weightFromKg(avg7.kg, unit), 1)} ${unit}` : '—'}</b></div><div class="average-pill"><span>30-day average${avg30 ? ` · ${avg30.count} logs` : ''}</span><b>${avg30 ? `${fmt(weightFromKg(avg30.kg, unit), 1)} ${unit}` : '—'}</b></div></div>
        <div style="margin-top:14px">${renderWeightChart(weights)}</div>
      </section>
      <section class="card"><div class="card-title-row"><div><p class="card-kicker">Last 7 days</p><h2 class="card-title">Calories</h2></div><button class="text-link" type="button" data-action="export-csv">Export CSV →</button></div>${renderCaloriesChart()}</section>
    </div>
    <div class="section-heading"><div><h2>Weight history</h2><p>Each point is a logged measurement. Averages use only days with entries.</p></div></div>
    ${weights.length ? `<div class="library-list">${weights.map(weight => `<div class="weight-row"><div class="food-thumb" aria-hidden="true">↕</div><div class="library-item-main"><div class="library-item-name">${esc(friendlyDate(weight.date))}</div><div class="library-item-meta"><span>${fmt(weightFromKg(weight.kg, unit), 1)} ${unit}</span>${weight.note ? `<span>${esc(weight.note)}</span>` : ''}</div></div><div class="meal-actions"><button class="icon-button small" type="button" data-action="edit-weight" data-id="${attr(weight.id)}" aria-label="Edit weight entry">${icon('edit')}</button><button class="icon-button small" type="button" data-action="delete-weight" data-id="${attr(weight.id)}" aria-label="Delete weight entry">${icon('trash')}</button></div></div>`).join('')}</div>` : emptyState('No weight entries yet', 'Log occasionally if useful. A trend needs at least two points; daily weighing is optional.')}
    <p class="footer-note">Charts are drawn locally from your saved entries. Weight is stored in kilograms internally and shown in your chosen unit.</p>`;
}

function maintenanceFormulaText(maintenance) {
  if (!maintenance.formula) return 'Add age and weight to choose a resting-energy equation.';
  const adjustment = Number(state.settings.activityAdjustmentPct || 0);
  const adjustmentText = adjustment === 0 ? 'no activity adjustment' : `${adjustment > 0 ? '−' : '+'}${Math.abs(adjustment)}% on active calories`;
  if (maintenance.isOverride) return `Manual maintenance override is active. The estimate still shows resting energy separately (${fmt(maintenance.resting, 0)} kcal); the rest is the override's active component.`;
  if (maintenance.isBaseline) return `${maintenance.formula} gives about ${fmt(maintenance.resting, 0)} kcal/day at rest. With no imported activity, the app displays a temporary 1.2× resting baseline (${fmt(maintenance.kcal, 0)} kcal); replace it with a Fitbit/Health Connect import or your own override.`;
  return `${maintenance.formula} estimates resting energy. ${maintenance.usedDays >= 3 ? `The daily total is a simple average of ${maintenance.usedDays} imported days in the last week.` : 'The imported day is used as-is.'} ${adjustmentText}. If a synced total already includes resting calories, active is calculated as total minus resting—never added twice.`;
}

function renderSettings() {
  const profile = getProfile();
  const bmr = estimateRestingEnergy(profile);
  const maintenance = useMaintenance();
  const targets = useTargets();
  const weightUnit = state.settings.weightUnit || 'lb';
  const profileWeight = profile.weightKg ? weightFromKg(profile.weightKg, weightUnit) : '';
  const ageNumber = Number(profile.age);
  const isMinor = Number.isFinite(ageNumber) && ageNumber > 0 && ageNumber < 18;
  return `
    <div class="grid two">
      <section class="card setting-section"><h2>Your basics</h2><p>The calorie estimator needs age, current weight and sex for the equation. Height is optional.</p>
        <form id="profile-form"><div class="form-grid">
          <div class="field"><label for="profile-age">Age</label><input id="profile-age" name="age" type="number" inputmode="numeric" min="3" max="120" step="1" value="${attr(profile.age ?? '')}" placeholder="Years" required></div>
          <div class="field"><label for="profile-sex">Sex used for equation</label><select id="profile-sex" name="sex"><option value="unspecified" ${profile.sex === 'unspecified' ? 'selected' : ''}>Prefer not to say / use midpoint</option><option value="female" ${profile.sex === 'female' ? 'selected' : ''}>Female equation</option><option value="male" ${profile.sex === 'male' ? 'selected' : ''}>Male equation</option><option value="other" ${profile.sex === 'other' ? 'selected' : ''}>Other / midpoint</option></select><small>This only selects a population equation; it does not define identity.</small></div>
          <div class="field"><label for="profile-weight">Current weight</label><div class="input-suffix"><input id="profile-weight" name="weight" type="number" inputmode="decimal" step="0.1" min="1" value="${attr(profileWeight)}" placeholder="Required"><span>${weightUnit}</span></div></div>
          <div class="field"><label for="profile-height">Height (optional)</label><div class="input-suffix"><input id="profile-height" name="heightCm" type="number" inputmode="decimal" step="0.1" min="50" max="260" value="${attr(profile.heightCm ?? '')}" placeholder="Optional"><span>cm</span></div><small>Adults with height use Mifflin–St Jeor; otherwise Schofield weight-only.</small></div>
        </div><div class="btn-row" style="margin-top:14px"><button class="btn" type="submit">Save basics</button></div></form>
      </section>
      <section class="card setting-section"><h2>Maintenance estimate</h2><p>Transparent resting estimate + adjusted activity. Not a measured metabolic rate.</p>
        <div class="activity-summary"><div class="activity-tile"><div class="activity-tile-label">Resting estimate</div><div class="activity-tile-value">${fmt(maintenance.resting, 0)}<span class="metric-unit">kcal</span></div></div><div class="activity-tile"><div class="activity-tile-label">Adjusted active</div><div class="activity-tile-value">${fmt(maintenance.active, 0)}<span class="metric-unit">kcal</span></div></div><div class="activity-tile"><div class="activity-tile-label">Maintenance</div><div class="activity-tile-value">${fmt(maintenance.kcal, 0)}<span class="metric-unit">kcal</span></div></div></div>
        <p class="inline-note" style="margin-top:12px">${esc(maintenanceFormulaText(maintenance))}</p>
        ${maintenance.originalKcal !== null ? `<p class="inline-note" style="margin-top:7px">Original imported total: ${fmt(maintenance.originalKcal, 0)} kcal · adjusted estimate: ${fmt(maintenance.kcal, 0)} kcal.</p>` : ''}
        <div class="separator"></div>
        <form id="maintenance-override-form"><div class="field"><label for="maintenance-override">Manual maintenance override (optional)</label><div class="input-suffix"><input id="maintenance-override" name="value" type="number" inputmode="numeric" min="500" max="10000" step="10" value="${attr(state.settings.maintenanceOverride ?? '')}" placeholder="Leave blank to use estimate"><span>kcal</span></div><small>Overrides the calculated maintenance estimate only. Leave blank to restore the estimate.</small></div><div class="btn-row" style="margin-top:12px"><button class="btn btn-secondary btn-small" type="submit">Save override</button></div></form>
      </section>
    </div>
    <section class="card setting-section" style="margin-top:16px"><div class="card-title-row"><div><h2>Calorie & macro targets</h2><p>Choose a direction; leave override fields blank to use the recommendation.</p></div><span class="source-pill">${isMinor ? 'Adolescent safeguards on' : 'Editable'}</span></div>
      ${isMinor ? `<div class="callout warning" style="margin-bottom:14px"><span class="callout-icon">!</span><div>Because the age entered is under 18, cutting and bulking presets are disabled. The app will keep the target at estimated maintenance and will not prescribe a deficit or surplus. Growth, recovery and athletic performance come first.</div></div>` : ''}
      <form id="goal-form"><div class="form-grid three">
        <div class="field"><label for="goal-mode">Goal</label><select id="goal-mode" name="mode"><option value="maintenance" ${targets.mode === 'maintenance' ? 'selected' : ''}>Maintenance</option><option value="cut" ${targets.mode === 'cut' ? 'selected' : ''} ${isMinor ? 'disabled' : ''}>Cut · modest 10% (max 500 kcal)</option><option value="bulk" ${targets.mode === 'bulk' ? 'selected' : ''} ${isMinor ? 'disabled' : ''}>Bulk · modest 5% (max 250 kcal)</option><option value="recomp" ${targets.mode === 'recomp' ? 'selected' : ''}>Maintain weight · support muscle</option></select></div>
        <div class="field"><label for="goal-calories">Calorie override</label><div class="input-suffix"><input id="goal-calories" name="calories" type="number" inputmode="numeric" min="500" max="10000" step="10" value="${attr(state.settings.goal.calorieTargetOverride ?? '')}" placeholder="Auto: ${targets.calories === null ? 'set profile' : fmt(targets.calories, 0)}"><span>kcal</span></div><small>Current target: ${fmt(targets.calories, 0)} kcal</small></div>
        <div class="field"><label>Recommended macros</label><small>Protein ${fmt(targets.protein, 0)} g · Carbs ${fmt(targets.carbs, 0)} g · Fat ${fmt(targets.fat, 0)} g</small><small>Macros are optional starting points, not a medical prescription.</small></div>
        <div class="field"><label for="goal-protein">Protein override</label><div class="input-suffix"><input id="goal-protein" name="protein" type="number" inputmode="numeric" min="0" max="600" step="1" value="${attr(state.settings.goal.proteinOverride ?? '')}" placeholder="Auto: ${targets.protein === null ? '—' : fmt(targets.protein, 0)}"><span>g</span></div></div>
        <div class="field"><label for="goal-carbs">Carbohydrate override</label><div class="input-suffix"><input id="goal-carbs" name="carbs" type="number" inputmode="numeric" min="0" max="1000" step="1" value="${attr(state.settings.goal.carbsOverride ?? '')}" placeholder="Auto: ${targets.carbs === null ? '—' : fmt(targets.carbs, 0)}"><span>g</span></div></div>
        <div class="field"><label for="goal-fat">Fat override</label><div class="input-suffix"><input id="goal-fat" name="fat" type="number" inputmode="numeric" min="0" max="500" step="1" value="${attr(state.settings.goal.fatOverride ?? '')}" placeholder="Auto: ${targets.fat === null ? '—' : fmt(targets.fat, 0)}"><span>g</span></div></div>
      </div><div class="btn-row" style="margin-top:14px"><button class="btn" type="submit">Save targets</button><button class="btn btn-ghost" type="button" data-action="reset-goal">Use recommendations</button></div></form>
      ${targets.warning ? `<div class="callout warning" style="margin-top:13px"><span class="callout-icon">!</span><div>${esc(targets.warning)}</div></div>` : ''}
      <p class="inline-note" style="margin-top:13px">Default adult adjustments are modest: cut = 10% below maintenance, capped at 500 kcal; bulk = 5% above, capped at 250 kcal. Recomposition uses maintenance. You can override calories and each macro independently.</p>
    </section>
    <div class="grid two" style="margin-top:16px">
      <section class="card setting-section"><h2>Display & units</h2><p>All weight data stays internally in kilograms; distance imports are stored in kilometres.</p>
        <form id="preferences-form"><div class="form-grid"><div class="field"><label for="weight-unit">Weight display</label><select id="weight-unit" name="weightUnit"><option value="lb" ${weightUnit === 'lb' ? 'selected' : ''}>Pounds (lb)</option><option value="kg" ${weightUnit === 'kg' ? 'selected' : ''}>Kilograms (kg)</option></select></div><div class="field"><label for="distance-unit">Distance display</label><select id="distance-unit" name="distanceUnit"><option value="mi" ${state.settings.distanceUnit === 'mi' ? 'selected' : ''}>Miles (mi)</option><option value="km" ${state.settings.distanceUnit === 'km' ? 'selected' : ''}>Kilometres (km)</option></select></div></div><div class="btn-row" style="margin-top:12px"><button class="btn btn-secondary btn-small" type="submit">Save units</button></div></form>
        <div class="switch-row" style="margin-top:10px"><div class="switch-info"><div class="switch-title">Dark mode</div><div class="switch-desc">Comfortable low-light palette.</div></div><label class="toggle"><input type="checkbox" data-action="theme-switch" ${state.settings.theme === 'dark' ? 'checked' : ''} aria-label="Dark mode"><span class="toggle-slider"></span></label></div>
      </section>
      <section class="card setting-section"><h2>Free food databases</h2><p>Optional settings. Blank key uses USDA's shared demo key (strictly limited).</p>
        <form id="api-settings-form"><div class="field"><label for="usda-key">USDA FoodData Central key</label><input id="usda-key" name="usdaApiKey" type="password" autocomplete="off" value="${attr(state.settings.usdaApiKey || '')}" placeholder="Optional free key"><small>USDA API key signup is free and does not require a payment card. Saved only in this browser.</small></div><div class="field" style="margin-top:11px"><label for="off-contact">Open Food Facts contact (optional)</label><input id="off-contact" name="offContact" type="email" autocomplete="off" value="${attr(state.settings.offContact || '')}" placeholder="Leave blank to keep contact private"><small>If entered, this email is sent in the API's app-identification header on product lookups. It is never used for tracking.</small></div><div class="btn-row" style="margin-top:12px"><button class="btn btn-secondary btn-small" type="submit">Save database settings</button></div></form>
        <p class="inline-note" style="margin-top:12px"><a href="https://fdc.nal.usda.gov/api-key-signup/" target="_blank" rel="noopener">Free USDA key</a> · <a href="https://openfoodfacts.github.io/openfoodfacts-server/api/" target="_blank" rel="noopener">Open Food Facts API rules</a></p>
      </section>
    </div>
    <section class="card setting-section" style="margin-top:16px"><h2>Private data & backups</h2><p>There is no account, analytics, ad SDK or server-side storage. A browser/device reset can erase local records, so keep your own backup.</p>
      <div class="callout" style="margin:12px 0"><span class="callout-icon">▣</span><div><strong>Your journal is stored in this browser's IndexedDB.</strong> It persists across browser restarts for this exact site address and browser profile; it is not a cookie and does not sync to other devices or browsers.<div style="margin-top:4px">${state.storageStatus?.persisted === true ? 'This browser granted persistent-storage protection.' : state.storageStatus?.supported ? 'Persistent-storage protection is not granted yet; the browser may still clear site data under storage pressure.' : 'This browser does not expose a persistent-storage request; ordinary IndexedDB storage still survives sessions until cleared.'}</div>${state.storageStatus?.supported && state.storageStatus.persisted !== true ? `<button class="btn btn-ghost btn-small" type="button" style="margin-top:9px" data-action="request-storage-persistence">Ask browser to protect local storage</button>` : ''}</div></div>
      <div class="setting-actions"><button class="setting-action" type="button" data-action="backup-export"><span><span class="setting-action-main">Create encrypted backup</span><span class="setting-action-desc">Download a password-protected file; save it to your private Drive folder if you choose.</span></span><span class="setting-action-arrow">›</span></button><button class="setting-action" type="button" data-action="backup-import"><span><span class="setting-action-main">Restore a NourishLog backup</span><span class="setting-action-desc">Select a backup file from this device.</span></span><span class="setting-action-arrow">›</span></button><button class="setting-action" type="button" data-action="export-csv"><span><span class="setting-action-main">Export readable CSV</span><span class="setting-action-desc">Diary, weight and daily activity tables; CSV is not encrypted.</span></span><span class="setting-action-arrow">›</span></button></div>
      <p class="inline-note" style="margin-top:11px">${state.settings.lastBackup ? `Last downloaded backup: ${esc(new Date(state.settings.lastBackup).toLocaleString())}.` : 'No backup has been downloaded from this browser yet.'} Browser data remains local; cloud backup is not automatic.</p>
      <div class="separator"></div><div class="btn-row"><button class="btn btn-danger btn-small" type="button" data-action="clear-data">Delete all local data</button></div>
      <p class="inline-note" style="margin-top:10px">Food searches and barcodes go to USDA and/or Open Food Facts. Your diary, weight, profile and activities are not sent. Online database searches need a network; saved records, calculations and logging work offline.</p>
    </section>
    <section class="card setting-section" style="margin-top:16px"><h2>Calculator notes</h2><p>Intentionally simple and transparent—no hidden activity multipliers you must maintain.</p>
      <ul class="inline-note" style="padding-left:18px;line-height:1.75"><li>Adult with height: Mifflin–St Jeor estimates resting energy; without height: Schofield weight-only equation.</li><li>Maintenance uses imported daily total if available; it subtracts resting energy to derive active energy and does not double count. The adjustment is applied only to active calories.</li><li>With three or more imported days in the last week, it displays their simple average. Without activity data, the temporary 1.2× resting baseline is clearly labeled and can be replaced with a manual estimate.</li><li>These estimates are uncertain. They are not diagnosis, treatment, or a substitute for professional guidance.</li></ul>
    </section>`;
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;
  document.documentElement.dataset.theme = state.settings.theme || 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.settings.theme === 'dark' ? '#0e1512' : '#0c1512');
  app.innerHTML = renderShell();
  app.setAttribute('aria-busy', 'false');
}

function openModal(title, subtitle, body, { wide = false } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><section class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${attr(title)}"><header class="modal-header"><div><h2 class="modal-title">${esc(title)}</h2>${subtitle ? `<p class="modal-subtitle">${esc(subtitle)}</p>` : ''}</div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close">×</button></header><div class="modal-body">${body}</div></section></div>`;
  root.querySelector('.modal-close')?.focus();
}
function closeModal() {
  stopScanner();
  document.getElementById('modal-root').innerHTML = '';
}
function toast(message, type = '') {
  const stack = document.getElementById('toast-stack');
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  stack.append(item);
  setTimeout(() => item.remove(), 3200);
}
function saveSettings() { return DB.saveSettings(state.settings); }

function nutrientLine(label, value, unit, digits = 1) {
  return `<div class="nutrient-line"><span>${esc(label)}</span><b>${fmtNutrient(value, unit, digits)}</b></div>`;
}
function foodPreview(food) {
  const n = food.per100g || {};
  return `<div class="callout ${food.sourceQuality === 'community' ? 'warning' : 'success'}"><span class="callout-icon">${food.sourceQuality === 'community' ? '◌' : '✓'}</span><div><strong>${esc(food.sourceLabel || food.source || 'Food data')}</strong><div style="margin-top:3px">Nutrient values are shown per 100 g. ${food.sourceQuality === 'community' ? 'Community data can be incomplete or inaccurate; compare against the package.' : food.sourceQuality === 'analytical' ? 'USDA analytical/reference record; real foods still vary.' : food.sourceQuality === 'label' ? 'Branded database record; verify the current package label.' : 'User-entered or corrected data; accuracy depends on the source you entered.'}</div></div></div>
    ${food.estimatedFields?.length ? `<div class="callout warning" style="margin-top:9px"><span class="callout-icon">~</span><div>Derived fields: ${food.estimatedFields.map(esc).join(', ')}. Review before using.</div></div>` : ''}
    <div class="nutrient-lines" style="margin-top:10px">${nutrientLine('Energy', n.calories, 'kcal', 1)}${nutrientLine('Protein', n.protein, 'g')}${nutrientLine('Carbohydrates', n.carbs, 'g')}${nutrientLine('Fat', n.fat, 'g')}${nutrientLine('Fiber', n.fiber, 'g')}${nutrientLine('Sugars', n.sugar, 'g')}${nutrientLine('Sodium', n.sodiumMg, 'mg', 0)}${nutrientLine('Cholesterol', n.cholesterolMg, 'mg', 0)}${nutrientLine('Potassium', n.potassiumMg, 'mg', 0)}${nutrientLine('Calcium', n.calciumMg, 'mg', 0)}${nutrientLine('Iron', n.ironMg, 'mg', 1)}${nutrientLine('Vitamin C', n.vitaminCMg, 'mg', 1)}${nutrientLine('Vitamin D', n.vitaminDMcg, 'µg', 1)}</div>
    ${toNum(n.calories) === null ? `<div class="callout warning" style="margin-top:11px"><span class="callout-icon">!</span><div>This source has no calorie value. Logging it will keep calories blank rather than inventing an estimate. Correct it from a label if available.</div></div>` : ''}`;
}

function renderLogFoodModal(food, meal = null) {
  const servingUnit = food.servingGrams ? 'serving' : 'g';
  const amount = servingUnit === 'serving' ? '1' : '100';
  return `<form id="log-food-form"><input type="hidden" name="foodId" value="${attr(food.id)}">
    <div class="field"><label>Food</label><div style="font-size:15px;font-weight:800">${esc(food.name)}${food.brand ? ` <span style="color:var(--muted);font-weight:550">· ${esc(food.brand)}</span>` : ''}</div><div style="margin-top:6px">${sourcePill(food)}</div></div>
    <div class="form-grid three" style="margin-top:15px"><div class="field"><label for="log-amount">Amount</label><input id="log-amount" name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" value="${amount}" required></div><div class="field"><label for="log-unit">Unit</label><select id="log-unit" name="unit"><option value="g" ${servingUnit === 'g' ? 'selected' : ''}>grams (g)</option><option value="oz">ounces (oz)</option><option value="ml">milliliters (mL)</option><option value="serving" ${servingUnit === 'serving' ? 'selected' : ''}>serving</option></select></div><div class="field"><label for="log-meal">Meal</label><select id="log-meal" name="meal">${MEALS.map(m => `<option value="${m.key}" ${(meal || state.pendingMeal || defaultMeal()) === m.key ? 'selected' : ''}>${m.key}</option>`).join('')}</select></div></div>
    <p class="field-help" style="margin:8px 0 0">1 serving = ${fmt(food.servingGrams || 100, 1)} g. mL uses the saved density (${fmt(food.densityGPerMl || 1, 2)} g/mL); imported items default to an approximate 1.00 g/mL. For dense foods or oils, use grams or correct density under My foods.</p>
    <div style="margin-top:14px">${foodPreview(food)}</div>
    <label class="checkbox-line" style="margin-top:13px"><input type="checkbox" name="saveToLibrary" checked> Save this food locally for history and future corrections</label>
    <div class="modal-actions"><button class="btn btn-ghost" type="button" data-action="edit-pending-food">Correct nutrition</button><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Log food</button></div>
  </form>`;
}

function renderNutrientFields(food, basis) {
  const macros = NUTRIENTS.filter(n => ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'saturatedFat'].includes(n.key));
  const micros = NUTRIENTS.filter(n => !macros.includes(n));
  const field = item => {
    const value = food?.per100g?.[item.key];
    const display = value === null || value === undefined ? '' : Number(value).toFixed(item.unit === 'g' || item.unit === 'kcal' ? 2 : 1).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
    return `<div class="field"><label for="nutrient-${item.key}">${esc(item.label)} <span class="inline-note">(${esc(item.unit)})</span></label><input id="nutrient-${item.key}" name="nutrient_${item.key}" type="number" inputmode="decimal" min="0" step="any" value="${attr(display)}" placeholder="Not provided"></div>`;
  };
  return `<div class="form-divider">Calories & macros</div><div class="nutrient-form-grid">${macros.map(field).join('')}</div><div class="form-divider">Micronutrients (enter available values only)</div><div class="nutrient-form-grid">${micros.map(field).join('')}</div>`;
}

function renderCustomFoodForm(food = null, { barcode = '', recipe = false } = {}) {
  const isEdit = Boolean(food?.id);
  const base = food || { name: '', brand: '', barcode, servingGrams: 100, densityGPerMl: 1, per100g: cleanPer100g({}) };
  const basisDefault = isEdit ? 'per100g' : 'perServing';
  const lockedSource = base.source || '';
  return `<form id="custom-food-form" data-edit-id="${attr(base.id || '')}">
    ${isEdit ? `<input type="hidden" name="editId" value="${attr(base.id)}">` : ''}
    <div class="form-grid"><div class="field"><label for="custom-name">Food name</label><input id="custom-name" name="name" required maxlength="120" value="${attr(base.name)}" placeholder="e.g., plain Greek yogurt"></div><div class="field"><label for="custom-brand">Brand (optional)</label><input id="custom-brand" name="brand" maxlength="80" value="${attr(base.brand || '')}" placeholder="Brand"></div>
    <div class="field"><label for="custom-barcode">UPC / EAN barcode (optional)</label><input id="custom-barcode" name="barcode" inputmode="numeric" maxlength="14" value="${attr(base.barcode || barcode || '')}" placeholder="Digits only"></div><div class="field"><label for="custom-serving">Serving size (grams)</label><input id="custom-serving" name="servingGrams" type="number" inputmode="decimal" min="0.1" step="0.1" value="${attr(base.servingGrams || 100)}" required><small>Used for “serving” and mL conversion.</small></div></div>
    <div class="form-grid" style="margin-top:12px"><div class="field"><label for="custom-basis">Values below are</label><select id="custom-basis" name="basis"><option value="perServing" ${basisDefault === 'perServing' ? 'selected' : ''}>Per serving (from label)</option><option value="per100g" ${basisDefault === 'per100g' ? 'selected' : ''}>Per 100 g</option></select></div><div class="field"><label for="custom-density">Density (g per mL)</label><input id="custom-density" name="density" type="number" min="0.1" step="0.05" value="${attr(base.densityGPerMl || 1)}"><small>Only change if you know it; mL volume can differ from grams.</small></div></div>
    ${renderNutrientFields(base, basisDefault)}
    <label class="checkbox-line" style="margin-top:12px"><input type="checkbox" name="fromLabel" ${base.sourceQuality === 'label' || (!isEdit && !base.sourceQuality) ? 'checked' : ''}> I transcribed the values from a product nutrition label</label>
    ${isEdit && lockedSource ? `<p class="inline-note" style="margin-top:8px">Original source: ${esc(base.sourceOriginalLabel || base.sourceLabel || lockedSource)}. Saving a correction creates a locally stored override for future logs; past diary entries keep their original snapshot.</p>` : ''}
    <div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">${isEdit ? 'Save correction' : 'Save food'}</button></div>
  </form>`;
}

function foodRecordForModal(id) {
  return state.data.foods.find(f => f.id === id) || state.foodCache.get(id) || null;
}

function recipeFood(recipe) {
  const items = (recipe.ingredients || []).map(item => {
    const food = state.data.foods.find(f => f.id === item.foodId) || item.snapshot || {};
    return { nutrition: scaleNutrients(food.per100g || {}, Number(item.grams)), grams: Number(item.grams) };
  });
  const total = sumNutrition(items);
  const totalGrams = items.reduce((sum, item) => sum + (Number(item.grams) || 0), 0);
  const per100g = {};
  for (const nutrient of NUTRIENTS) {
    per100g[nutrient.key] = totalGrams > 0 && total[nutrient.key] !== null ? total[nutrient.key] * 100 / totalGrams : null;
  }
  const servings = Math.max(1, Number(recipe.servings) || 1);
  return { id: recipe.id, name: recipe.name, brand: 'Recipe', barcode: '', per100g: cleanPer100g(per100g), servingGrams: totalGrams / servings || null, densityGPerMl: 1, source: 'NourishLog recipe', sourceQuality: 'analytical', sourceLabel: 'Calculated from listed ingredients', recipeId: recipe.id, estimatedFields: [] };
}

function renderRecipeForm(recipe = null) {
  const isEdit = Boolean(recipe?.id);
  const ingredients = recipe?.ingredients || [{ foodId: '', grams: '' }];
  state.recipeDraftCount = Math.max(1, ingredients.length);
  const foodOptions = state.data.foods.map(food => `<option value="${attr(food.id)}">${esc(food.name)}${food.brand ? ` · ${esc(food.brand)}` : ''}</option>`).join('');
  return `<form id="recipe-form"><input type="hidden" name="recipeId" value="${attr(recipe?.id || '')}">
    <div class="form-grid"><div class="field"><label for="recipe-name">Recipe name</label><input id="recipe-name" name="name" required maxlength="100" value="${attr(recipe?.name || '')}" placeholder="e.g., overnight oats"></div><div class="field"><label for="recipe-servings">Number of servings</label><input id="recipe-servings" name="servings" type="number" min="1" step="1" value="${attr(recipe?.servings || 1)}" required></div></div>
    <div class="form-divider">Ingredients · enter the amount actually used</div>
    ${state.data.foods.length ? `<div id="recipe-ingredients">${ingredients.map((ing, i) => recipeIngredientRow(i, ing.foodId, ing.grams, foodOptions)).join('')}</div><button class="btn btn-soft btn-small" type="button" data-action="add-recipe-ingredient">${icon('plus')} Add ingredient</button>` : `<div class="callout warning"><span class="callout-icon">!</span><div>Save foods to My foods first. Search a food, log it with “Save this food locally”, or create a custom food.</div></div>`}
    <p class="inline-note" style="margin-top:10px">Recipe totals are calculated only from the ingredients and weights you add. Nothing is automatically added for oil, sauces, or cooking loss.</p>
    <div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit" ${state.data.foods.length ? '' : 'disabled'}>${isEdit ? 'Save recipe' : 'Create recipe'}</button></div>
  </form>`;
}
function recipeIngredientRow(index, foodId = '', grams = '', options = '') {
  return `<div class="recipe-ingredient"><select name="ingredientFood" aria-label="Ingredient ${index + 1}"><option value="">Choose saved food</option>${options.replace(`value="${attr(foodId)}"`, `value="${attr(foodId)}" selected`)}</select><input name="ingredientGrams" type="number" min="0.1" step="0.1" inputmode="decimal" value="${attr(grams)}" placeholder="grams" aria-label="Ingredient amount in grams"><button type="button" data-action="remove-recipe-ingredient" aria-label="Remove ingredient">×</button></div>`;
}

function renderWeightForm(weight = null) {
  const unit = state.settings.weightUnit || 'lb';
  const current = weight ? weightFromKg(weight.kg, unit) : '';
  return `<form id="weight-form"><input type="hidden" name="id" value="${attr(weight?.id || '')}"><div class="form-grid"><div class="field"><label for="weight-date">Date</label><input id="weight-date" name="date" type="date" value="${attr(weight?.date || state.date)}" required></div><div class="field"><label for="weight-value">Weight (${unit})</label><input id="weight-value" name="value" type="number" inputmode="decimal" min="1" step="0.1" value="${attr(current)}" required></div></div><div class="field" style="margin-top:12px"><label for="weight-note">Note (optional)</label><input id="weight-note" name="note" maxlength="100" value="${attr(weight?.note || '')}" placeholder="e.g., morning, before breakfast"></div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Save weight</button></div></form>`;
}

function renderActivityForm(activity = null) {
  return `<form id="manual-activity-form"><input type="hidden" name="id" value="${attr(activity?.id || '')}"><div class="form-grid"><div class="field"><label for="activity-type">Activity</label><select id="activity-type" name="type">${ACTIVITY_TYPES.map(type => `<option value="${type.key}" ${activity?.type === type.key ? 'selected' : ''}>${type.label}</option>`).join('')}</select></div><div class="field"><label for="activity-date">Date</label><input id="activity-date" name="date" type="date" value="${attr(activity?.date || state.date)}" required></div><div class="field"><label for="activity-duration">Duration</label><div class="input-suffix"><input id="activity-duration" name="durationMin" type="number" min="1" max="1440" step="1" value="${attr(activity?.durationMin || '')}" required><span>min</span></div></div><div class="field"><label for="activity-intensity">Intensity</label><select id="activity-intensity" name="intensity"><option value="light" ${activity?.intensity === 'light' ? 'selected' : ''}>Light</option><option value="moderate" ${!activity || activity.intensity === 'moderate' ? 'selected' : ''}>Moderate</option><option value="hard" ${activity?.intensity === 'hard' ? 'selected' : ''}>Hard</option></select></div><div class="field"><label for="activity-distance">Distance (optional)</label><div class="input-suffix"><input id="activity-distance" name="distance" type="number" min="0" step="0.1" value="${attr(activity?.distanceKm ? state.settings.distanceUnit === 'mi' ? activity.distanceKm * .621371192 : activity.distanceKm : '')}"><span>${state.settings.distanceUnit}</span></div></div><div class="field"><label for="activity-note">Notes / sport</label><input id="activity-note" name="name" maxlength="80" value="${attr(activity?.name || '')}" placeholder="Optional details"></div></div>
    <div class="callout warning" style="margin-top:12px"><span class="callout-icon">~</span><div>Calorie estimate is approximate and uses activity MET × your current weight. If an imported daily total exists for this date, the manual estimate is not added to maintenance again.</div></div>
    <div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Save session</button></div></form>`;
}

function renderDailyBurnForm() {
  const day = activityDay() || {};
  const total = day.manualTotalKcal ?? '';
  return `<form id="daily-burn-form"><p class="inline-note">A daily override replaces the imported/estimated total for this date. It is shown separately from the original imported value and is not adjusted again.</p><div class="field" style="margin-top:13px"><label for="daily-burn-value">Total daily expenditure</label><div class="input-suffix"><input id="daily-burn-value" name="value" type="number" min="500" max="10000" step="10" value="${attr(total)}" placeholder="Blank removes the override"><span>kcal</span></div></div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Save daily override</button></div></form>`;
}

function renderSaveMealForm(mealName) {
  const defaultName = `${mealName} · ${shortDate(state.date)}`;
  return `<form id="save-meal-form"><input type="hidden" name="meal" value="${attr(mealName)}"><div class="field"><label for="saved-meal-name">Saved meal name</label><input id="saved-meal-name" name="name" maxlength="80" required value="${attr(defaultName)}"></div><p class="inline-note" style="margin-top:8px">This saves the current ${esc(mealName)} entries and grams as a local reusable meal.</p><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Save meal</button></div></form>`;
}

function renderAddSavedMealForm(savedMeal) {
  return `<form id="load-saved-meal-form"><input type="hidden" name="id" value="${attr(savedMeal.id)}"><div class="field"><label for="saved-meal-target">Add to meal</label><select id="saved-meal-target" name="meal">${MEALS.map(m => `<option value="${m.key}" ${m.key === (state.pendingMeal || defaultMeal()) ? 'selected' : ''}>${m.key}</option>`).join('')}</select></div><div class="nutrient-lines" style="margin-top:12px">${(savedMeal.items || []).map(item => `<div class="nutrient-line"><span>${esc(item.name)} · ${fmt(item.grams, 0)} g</span><b>${fmt(item.nutrition?.calories, 0)} kcal</b></div>`).join('')}</div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Add all foods</button></div></form>`;
}

function renderEditEntryForm(entry) {
  return `<form id="edit-entry-form"><input type="hidden" name="id" value="${attr(entry.id)}"><div class="field"><label>Food</label><strong>${esc(entry.name)}</strong></div><div class="form-grid" style="margin-top:12px"><div class="field"><label for="edit-entry-grams">Amount</label><div class="input-suffix"><input id="edit-entry-grams" name="grams" type="number" min="0.1" step="0.1" value="${attr(entry.grams)}" required><span>g</span></div></div><div class="field"><label for="edit-entry-meal">Meal</label><select id="edit-entry-meal" name="meal">${MEALS.map(m => `<option value="${m.key}" ${entry.meal === m.key ? 'selected' : ''}>${m.key}</option>`).join('')}</select></div></div><div class="nutrient-lines" style="margin-top:12px">${nutrientLine('Calories', entry.nutrition?.calories, 'kcal', 0)}${nutrientLine('Protein', entry.nutrition?.protein, 'g')}${nutrientLine('Carbs', entry.nutrition?.carbs, 'g')}${nutrientLine('Fat', entry.nutrition?.fat, 'g')}</div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Update log</button></div></form>`;
}

function renderBarcodeModal() {
  return `<div class="callout success"><span class="callout-icon">✓</span><div>Barcode detection runs on your device. The camera frame is never uploaded. Camera permission works on HTTPS or localhost, usually in Chrome on Android.</div></div>
    <div class="btn-row" style="margin-top:13px"><button class="btn" type="button" data-action="start-scanner">${icon('barcode')} Open camera scanner</button><button class="btn btn-secondary" type="button" data-action="manual-barcode">Enter barcode</button></div>
    <div class="scanner-frame hidden" id="scanner-frame" style="margin-top:14px"><video id="scanner-video" playsinline muted></video><div class="scanner-overlay"><div><div class="scanner-target"></div><div class="scanner-message" style="margin-top:12px">Place a UPC / EAN barcode inside the frame</div></div></div></div>
    <div id="scanner-status" class="inline-note" style="margin-top:10px"></div>
    <p class="inline-note" style="margin-top:13px">If camera scanning is unavailable in this browser, type the digits. Products missing from both databases can be saved locally with label values.</p>`;
}

function renderManualBarcodeForm(value = '') {
  return `<form id="barcode-form"><div class="field"><label for="barcode-value">UPC / EAN barcode</label><input id="barcode-value" name="barcode" inputmode="numeric" autocomplete="off" minlength="8" maxlength="14" pattern="[0-9]{8,14}" value="${attr(value)}" placeholder="8–14 digits" required autofocus></div><p class="inline-note" style="margin-top:8px">The lookup checks Open Food Facts first, then USDA branded records with an exact barcode match. It never accepts a fuzzy mismatch.</p><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Look up barcode</button></div></form>`;
}

function renderImportModal() {
  return `<p class="inline-note">Choose daily summary CSV or JSON files from Fitbit/Google Health. ZIP archives are not parsed here—extract the archive first. The importer keeps the largest daily aggregate it sees per metric, so do not feed it minute-by-minute cumulative rows.</p>
    <div class="callout warning" style="margin-top:10px"><span class="callout-icon">!</span><div>Check units before confirming. Use the template's <code>distance_km</code> column for kilometres; ambiguous “distance” fields are interpreted as kilometres. Imported calorie values are treated as estimates, not verified measurements.</div></div>
    <div class="btn-row" style="margin:13px 0"><button class="btn btn-secondary btn-small" type="button" data-action="activity-template">${icon('download')} Download CSV template</button><label class="btn btn-soft btn-small" for="activity-files">${icon('upload')} Choose files</label><input class="hidden" id="activity-files" type="file" accept=".csv,.json,text/csv,application/json" multiple></div>
    <div id="activity-import-preview">${state.pendingActivityRecords.length ? renderActivityImportPreview() : emptyState('No files selected', 'CSV or JSON daily summaries stay on this device and are not uploaded.')}</div>
    <div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Close</button><button class="btn" type="button" data-action="confirm-activity-import" ${state.pendingActivityRecords.length ? '' : 'disabled'}>Import ${state.pendingActivityRecords.length || ''} days</button></div>`;
}
function renderActivityImportPreview() {
  if (!state.pendingActivityRecords.length) return emptyState('No supported records found', 'Use a daily summary export or the template.');
  return `<div class="callout success"><span class="callout-icon">✓</span><div>Found ${state.pendingActivityRecords.length} day${state.pendingActivityRecords.length === 1 ? '' : 's'} with recognized activity. Preview before saving:</div></div><div class="library-list" style="margin-top:10px">${state.pendingActivityRecords.slice(0, 8).map(day => `<div class="activity-item"><div class="food-thumb" aria-hidden="true">↗</div><div class="activity-item-main"><div class="library-item-name">${esc(friendlyDate(day.date))}</div><div class="library-item-meta">${day.steps != null ? `${fmt(day.steps)} steps` : ''}${day.distanceKm != null ? ` · ${displayDistance(day.distanceKm)}` : ''}${day.totalCalories != null ? ` · ${fmt(day.totalCalories)} total kcal` : ''}${day.activeCalories != null ? ` · ${fmt(day.activeCalories)} active kcal` : ''}</div></div></div>`).join('')}</div>${state.pendingActivityRecords.length > 8 ? `<p class="inline-note">Plus ${state.pendingActivityRecords.length - 8} more days.</p>` : ''}${state.importWarnings.length ? `<p class="inline-note" style="margin-top:8px">${state.importWarnings.map(esc).join('<br>')}</p>` : ''}`;
}

function renderBackupExportModal() {
  return `<div class="callout warning"><span class="callout-icon">🔒</span><div><strong>Encrypted locally before download.</strong> Your backup contains profile, diary, food library, activities and weight history. It is never uploaded by this app.</div></div>
    <form id="backup-export-form" style="margin-top:14px"><div class="field"><label for="backup-password">Backup passphrase (minimum 8 characters)</label><input id="backup-password" name="password" type="password" minlength="8" autocomplete="new-password" required></div><div class="field" style="margin-top:11px"><label for="backup-confirm">Confirm passphrase</label><input id="backup-confirm" name="confirm" type="password" minlength="8" autocomplete="new-password" required></div><p class="inline-note" style="margin-top:9px">Use a passphrase you can keep safe. NourishLog cannot recover it. Encryption uses the browser's Web Crypto API (PBKDF2 + AES-GCM).</p><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Create encrypted backup</button></div></form>
    <div class="separator"></div><button class="btn btn-ghost btn-small" type="button" data-action="backup-export-plain">Download unencrypted JSON instead</button><p class="inline-note" style="margin-top:7px">Plain exports are readable by anyone who can open the file; do not upload one to cloud storage unless you are comfortable with that.</p>`;
}

function renderBackupImportModal() {
  return `<form id="backup-import-form"><div class="field"><label for="backup-file">Select backup file</label><input id="backup-file" name="file" type="file" accept=".nlog,.json,application/json" required></div><div class="field" style="margin-top:12px"><label for="restore-password">Backup passphrase</label><input id="restore-password" name="password" type="password" autocomplete="current-password" placeholder="Required for encrypted backups"></div><div class="callout warning" style="margin-top:12px"><span class="callout-icon">!</span><div>Restore replaces all NourishLog data in this browser with the backup. Download a backup first if you want to keep the current records.</div></div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Verify & restore</button></div></form>`;
}

function renderClearDataModal() {
  return `<div class="callout danger"><span class="callout-icon">!</span><div><strong>This permanently deletes all local NourishLog records in this browser</strong>, including foods, diary, weight, activity and settings. This cannot be undone unless you have a backup.</div></div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn btn-danger" type="button" data-action="confirm-clear-data">Delete everything</button></div>`;
}

async function openFoodForLog(id, meal = null) {
  let food = foodRecordForModal(id);
  if (!food) { toast('That food is no longer available.', 'error'); return; }
  state.pendingMeal = meal || state.pendingMeal;
  if (food.externalId && String(food.id).startsWith('usda-') && !food.fullDetails) {
    toast('Loading full USDA nutrient panel…');
    try { food = { ...await getUsdaFood(food.externalId, { apiKey: getFdcKey() }), fullDetails: true }; }
    catch (error) { toast(error.message || 'Could not load USDA details.', 'error'); }
  } else if (food.barcode && String(food.id).startsWith('off-') && !food.fullDetails) {
    try { food = { ...await getOpenFoodFactsProduct(food.barcode, { contact: state.settings.offContact }), fullDetails: true } || food; }
    catch (_) { /* use the search result if detailed product lookup is temporarily unavailable */ }
  }
  state.pendingFood = food;
  state.foodCache.set(food.id, food);
  openModal('Review & log', 'Choose the amount and meal. Original source values are retained.', renderLogFoodModal(food, meal));
}

async function saveFoodToLibrary(food, { silent = false } = {}) {
  if (!food?.id) throw new Error('This food cannot be saved.');
  const existing = state.data.foods.find(item => item.id === food.id);
  const record = { ...food, per100g: cleanPer100g(food.per100g || {}), favorite: Boolean(existing?.favorite || food.favorite), savedAt: existing?.savedAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
  await DB.put('foods', record);
  state.foodCache.set(record.id, record);
  if (!silent) toast('Saved to My foods on this device.');
  await refreshData();
  return record;
}

function openCustomFood(food = null, barcode = '') {
  state.editingFood = food;
  openModal(food ? 'Correct / edit food' : 'Create custom food', food ? 'Saved corrections apply to future logs; past diary entries keep their original snapshot.' : 'Enter label values or create a personal food. Blank nutrients remain unknown.', renderCustomFoodForm(food, { barcode }), { wide: true });
}
function openRecipe(recipe = null) {
  state.editingRecipe = recipe;
  openModal(recipe ? 'Edit recipe' : 'Create recipe', 'Only ingredients and grams you list contribute to the totals.', renderRecipeForm(recipe), { wide: true });
}

function normalizeFoodSnapshot(food) {
  return {
    id: food.id, name: food.name, brand: food.brand || '', barcode: food.barcode || '', externalId: food.externalId || null,
    per100g: cleanPer100g(food.per100g || {}), servingGrams: toNum(food.servingGrams), densityGPerMl: toNum(food.densityGPerMl) || 1,
    source: food.source || 'Custom', sourceQuality: food.sourceQuality || 'manual', sourceLabel: food.sourceLabel || 'User-entered',
    sourceOriginal: food.sourceOriginal || null, sourceOriginalLabel: food.sourceOriginalLabel || null,
    sourceUrl: food.sourceUrl || '', dataType: food.dataType || '', corrected: Boolean(food.corrected),
  };
}

function makeEntry(food, grams, meal, date = state.date) {
  const snapshot = normalizeFoodSnapshot(food);
  const nutrition = scaleNutrients(snapshot.per100g, grams);
  return {
    id: uid('entry'), date, meal: meal || defaultMeal(), foodId: snapshot.id,
    name: snapshot.name, brand: snapshot.brand, barcode: snapshot.barcode, externalId: snapshot.externalId,
    grams: Number(grams), per100g: snapshot.per100g, nutrition,
    source: snapshot.source, sourceQuality: snapshot.sourceQuality, sourceLabel: snapshot.sourceLabel,
    sourceOriginal: snapshot.sourceOriginal, sourceOriginalLabel: snapshot.sourceOriginalLabel,
    sourceUrl: snapshot.sourceUrl, dataType: snapshot.dataType, corrected: snapshot.corrected,
    servingGrams: snapshot.servingGrams, densityGPerMl: snapshot.densityGPerMl, loggedAt: new Date().toISOString(),
  };
}

function openWeightModal(weight = null) {
  state.editingWeight = weight;
  openModal(weight ? 'Edit weight' : 'Log weight', 'Keep this straightforward—only entries you choose are stored.', renderWeightForm(weight));
}
function openActivityModal(activity = null) {
  state.editingActivity = activity;
  openModal(activity ? 'Edit session' : 'Add manual activity', 'Manual energy is an estimate; synced daily totals take precedence.', renderActivityForm(activity));
}

async function handleFoodSearch(form) {
  const formData = new FormData(form);
  const query = String(formData.get('query') || '').trim();
  if (!query) { toast('Enter a food or product name.'); return; }
  state.searchText = query;
  state.searchLoading = true;
  state.searchError = '';
  state.searchResults = [];
  state.foodView = 'search';
  state.page = 'foods';
  render();
  const fdcKey = getFdcKey();
  const contact = state.settings.offContact || '';
  try {
    const results = [];
    if (state.searchMode === 'reference' || state.searchMode === 'all') {
      try { results.push(...await searchUsda(query, { apiKey: fdcKey, dataType: ['Foundation', 'SR Legacy', 'Survey (FNDDS)'], pageSize: 20 })); }
      catch (error) { if (state.searchMode === 'reference') throw error; state.searchError = error.message; }
    }
    if (state.searchMode === 'packaged' || state.searchMode === 'all') {
      const tasks = [searchOpenFoodFacts(query, { contact, limit: 16 })];
      if (state.searchMode === 'packaged') tasks.push(searchUsda(query, { apiKey: fdcKey, dataType: ['Branded'], pageSize: 12 }));
      const responses = await Promise.allSettled(tasks);
      for (const response of responses) {
        if (response.status === 'fulfilled') results.push(...response.value);
        else if (!state.searchError) state.searchError = response.reason?.message || 'Packaged-food search failed.';
      }
    }
    const deduped = [];
    const seen = new Set();
    for (const food of results) {
      const key = `${food.source}-${food.barcode || food.externalId || food.name.toLowerCase()}`;
      if (!seen.has(key)) { seen.add(key); deduped.push(food); state.foodCache.set(food.id, food); }
    }
    state.searchResults = deduped.slice(0, 45);
    if (!state.searchResults.length && !state.searchError) state.searchError = 'No matches found. Try a shorter name, a different source, a barcode, or create a custom food.';
  } catch (error) {
    state.searchError = error.message || 'Food search failed. Check your connection and try again.';
  } finally {
    state.searchLoading = false;
    render();
  }
}

async function handleBarcodeLookup(barcode) {
  const digits = String(barcode || '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(digits)) { toast('Enter an 8–14 digit UPC/EAN code.', 'error'); return; }
  closeModal();
  toast('Looking up barcode…');
  try {
    const food = await lookupBarcode(digits, { apiKey: getFdcKey(), contact: state.settings.offContact });
    if (!food) {
      openCustomFood(null, digits);
      toast('No exact match. Add this product from its nutrition label.');
      return;
    }
    food.fullDetails = true;
    state.foodCache.set(food.id, food);
    await openFoodForLog(food.id, state.pendingMeal);
  } catch (error) {
    openCustomFood(null, digits);
    toast(`${error.message} You can add the product manually.`, 'error');
  }
}

function stopScanner() {
  if (state.scannerTimer) clearTimeout(state.scannerTimer);
  state.scannerTimer = null;
  state.scannerBusy = false;
  if (state.scannerStream) {
    for (const track of state.scannerStream.getTracks()) track.stop();
    state.scannerStream = null;
  }
  const video = document.getElementById('scanner-video');
  if (video) video.srcObject = null;
}

async function startScanner() {
  const status = document.getElementById('scanner-status');
  const frame = document.getElementById('scanner-frame');
  const video = document.getElementById('scanner-video');
  if (!navigator.mediaDevices?.getUserMedia) { if (status) status.textContent = 'Camera access is unavailable in this browser. Use manual barcode entry.'; return; }
  if (!('BarcodeDetector' in window)) { if (status) status.textContent = 'This browser does not expose BarcodeDetector. Use Chrome on Android or enter the barcode manually.'; return; }
  try {
    const supported = await window.BarcodeDetector.getSupportedFormats?.() || ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
    const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'].filter(format => supported.includes(format));
    if (!formats.length) throw new Error('This browser does not support UPC/EAN detection.');
    const detector = new window.BarcodeDetector({ formats });
    state.scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = state.scannerStream;
    frame.classList.remove('hidden');
    await video.play();
    if (status) status.textContent = 'Camera is active. Point it at the product barcode.';
    const scan = async () => {
      if (!state.scannerStream || state.scannerBusy) return;
      state.scannerBusy = true;
      try {
        const codes = await detector.detect(video);
        const code = codes?.find(item => /^\d{8,14}$/.test(String(item.rawValue || '').replace(/\D/g, '')));
        if (code) {
          const digits = String(code.rawValue).replace(/\D/g, '');
          stopScanner();
          await handleBarcodeLookup(digits);
          return;
        }
      } catch (_) { /* wait for the next camera frame */ }
      state.scannerBusy = false;
      state.scannerTimer = setTimeout(scan, 250);
    };
    scan();
  } catch (error) {
    stopScanner();
    if (status) status.textContent = error.message || 'Camera could not start. Check permission and use HTTPS or localhost.';
  }
}

async function processActivityFiles(files) {
  const items = [];
  for (const file of files) items.push({ name: file.name, text: await file.text() });
  const parsed = parseActivityFiles(items);
  state.pendingActivityRecords = parsed.records;
  state.importWarnings = parsed.warnings;
  const preview = document.getElementById('activity-import-preview');
  if (preview) preview.innerHTML = parsed.records.length ? renderActivityImportPreview() : `${renderActivityImportPreview()}${parsed.warnings.length ? `<p class="inline-note" style="margin-top:10px">${parsed.warnings.map(esc).join('<br>')}</p>` : ''}`;
  const confirm = document.querySelector('[data-action="confirm-activity-import"]');
  if (confirm) { confirm.disabled = !parsed.records.length; confirm.textContent = `Import ${parsed.records.length || ''} days`; }
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function downloadFile(filename, content, type = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function exportCsv() {
  const rows = [['date', 'meal', 'food', 'brand', 'grams', ...NUTRIENTS.map(n => n.key)]];
  for (const entry of [...state.data.entries].sort((a, b) => a.date.localeCompare(b.date) || String(a.loggedAt).localeCompare(String(b.loggedAt)))) {
    rows.push([entry.date, entry.meal, entry.name, entry.brand || '', entry.grams, ...NUTRIENTS.map(n => entry.nutrition?.[n.key] ?? '')]);
  }
  const weightRows = [['date', 'weight_kg', 'note'], ...[...state.data.weights].sort((a, b) => a.date.localeCompare(b.date)).map(w => [w.date, w.kg, w.note || ''])];
  const activityRows = [['date', 'steps', 'distance_km', 'total_calories', 'active_calories', 'resting_calories', 'manual_override_kcal', 'source'], ...[...state.data.activityDays].sort((a, b) => a.date.localeCompare(b.date)).map(d => [d.date, d.steps ?? '', d.distanceKm ?? '', d.totalCalories ?? '', d.activeCalories ?? '', d.restingCalories ?? '', d.manualTotalKcal ?? '', d.source || ''])];
  const combined = `FOOD DIARY\n${rows.map(row => row.map(csvEscape).join(',')).join('\n')}\n\nWEIGHT HISTORY\n${weightRows.map(row => row.map(csvEscape).join(',')).join('\n')}\n\nACTIVITY SUMMARIES\n${activityRows.map(row => row.map(csvEscape).join(',')).join('\n')}`;
  downloadFile(`nourishlog-export-${localDateISO()}.csv`, combined, 'text/csv;charset=utf-8');
  toast('CSV exported. It is readable, not encrypted.');
}

function toBase64(bytes) {
  let binary = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
function fromBase64(text) {
  const binary = atob(text); const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) result[i] = binary.charCodeAt(i);
  return result;
}
async function deriveBackupKey(passphrase, salt) {
  if (!crypto.subtle) throw new Error('Web Crypto is unavailable. Open NourishLog through HTTPS or localhost to create encrypted backups.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
function makeBackupPayload(data) {
  return { format: 'nourishlog-backup', version: 1, exportedAt: new Date().toISOString(), appVersion: APP_VERSION, data };
}
async function createEncryptedBackup(passphrase) {
  const data = await DB.exportAll();
  const plain = new TextEncoder().encode(JSON.stringify(makeBackupPayload(data)));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const container = { format: 'nourishlog-encrypted-v1', kdf: 'PBKDF2-SHA-256', iterations: 310000, cipher: 'AES-GCM-256', salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(cipher)) };
  downloadFile(`nourishlog-backup-${localDateISO()}.nlog`, JSON.stringify(container), 'application/json');
  state.settings.lastBackup = new Date().toISOString(); await saveSettings();
  closeModal(); await refreshData(); toast('Encrypted backup downloaded. Keep the passphrase somewhere safe.');
}
async function createPlainBackup() {
  const data = await DB.exportAll();
  downloadFile(`nourishlog-backup-${localDateISO()}.json`, JSON.stringify(makeBackupPayload(data), null, 2), 'application/json');
  state.settings.lastBackup = new Date().toISOString(); await saveSettings();
  closeModal(); await refreshData(); toast('Plain JSON backup downloaded. Store it privately.');
}
async function parseBackupFile(file, passphrase) {
  const parsed = JSON.parse(await file.text());
  if (parsed?.format === 'nourishlog-encrypted-v1') {
    if (!passphrase) throw new Error('Enter the backup passphrase.');
    const key = await deriveBackupKey(passphrase, fromBase64(parsed.salt));
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(parsed.iv) }, key, fromBase64(parsed.ciphertext));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch (_) { throw new Error('Could not decrypt this file. Check the passphrase or use the matching backup.'); }
  }
  return parsed;
}

async function saveCustomFood(form) {
  const fd = new FormData(form);
  const editId = String(fd.get('editId') || '');
  const previous = editId ? (state.data.foods.find(f => f.id === editId) || state.foodCache.get(editId) || null) : null;
  const name = String(fd.get('name') || '').trim();
  const grams = Number(fd.get('servingGrams'));
  if (!name || !Number.isFinite(grams) || grams <= 0) throw new Error('Enter a food name and a positive serving size in grams.');
  const basis = String(fd.get('basis') || 'perServing');
  const per100g = {};
  for (const nutrient of NUTRIENTS) {
    const input = toNum(fd.get(`nutrient_${nutrient.key}`));
    per100g[nutrient.key] = input === null ? null : basis === 'perServing' ? input * 100 / grams : input;
  }
  const fromLabel = fd.get('fromLabel') === 'on';
  const record = {
    ...(previous || {}), id: editId || uid('custom'), name, brand: String(fd.get('brand') || '').trim(), barcode: String(fd.get('barcode') || '').replace(/\D/g, ''),
    per100g: cleanPer100g(per100g), servingGrams: grams, densityGPerMl: Number(fd.get('density')) || 1,
    source: previous?.source || 'Manual entry', sourceQuality: fromLabel ? 'label' : 'manual',
    sourceLabel: previous ? (fromLabel ? 'Local correction from package label' : 'Local manual correction') : (fromLabel ? 'Manual transcription from label' : 'User-entered'),
    sourceOriginal: previous?.sourceOriginal || (previous?.source ? previous.source : null),
    sourceOriginalLabel: previous?.sourceOriginalLabel || (previous?.source ? previous.sourceLabel : null),
    corrected: Boolean(previous && (previous.corrected || previous.source || previous.externalId || previous.barcode)), 
    savedAt: previous?.savedAt || new Date().toISOString(), updatedAt: new Date().toISOString(), favorite: previous?.favorite || false,
  };
  await DB.put('foods', record);
  state.foodCache.set(record.id, record);
  state.editingFood = null;
  closeModal(); await refreshData(); toast(previous ? 'Food correction saved locally for future logs.' : 'Custom food saved on this device.');
}

async function saveRecipe(form) {
  const fd = new FormData(form);
  const id = String(fd.get('recipeId') || '');
  const name = String(fd.get('name') || '').trim();
  const servings = Math.max(1, Number(fd.get('servings')) || 1);
  const foodIds = fd.getAll('ingredientFood').map(String);
  const amounts = fd.getAll('ingredientGrams').map(Number);
  const ingredients = [];
  for (let i = 0; i < foodIds.length; i += 1) {
    if (!foodIds[i] || !Number.isFinite(amounts[i]) || amounts[i] <= 0) continue;
    const food = state.data.foods.find(f => f.id === foodIds[i]);
    if (!food) continue;
    ingredients.push({ foodId: food.id, grams: amounts[i], snapshot: normalizeFoodSnapshot(food) });
  }
  if (!name) throw new Error('Enter a recipe name.');
  if (!ingredients.length) throw new Error('Add at least one saved food with a positive gram amount.');
  const recipe = { id: id || uid('recipe'), name, servings, ingredients, createdAt: state.editingRecipe?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
  await DB.put('recipes', recipe);
  const asFood = recipeFood(recipe);
  await DB.put('foods', { ...asFood, favorite: false, savedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  state.editingRecipe = null; closeModal(); await refreshData(); toast('Recipe nutrition calculated from the listed ingredients.');
}

async function confirmActivityImport() {
  if (!state.pendingActivityRecords.length) return;
  for (const incoming of state.pendingActivityRecords) {
    const existing = state.data.activityDays.find(d => (d.date || d.id) === incoming.date);
    const merged = { ...(existing || {}), ...incoming, id: incoming.date, date: incoming.date, source: incoming.source || existing?.source || 'Health Connect / Google Health import', importedAt: new Date().toISOString() };
    for (const key of ['steps', 'distanceKm', 'totalCalories', 'activeCalories', 'restingCalories', 'avgHeartRate']) {
      const newValue = toNum(incoming[key]); const oldValue = toNum(existing?.[key]);
      if (newValue === null && oldValue !== null) merged[key] = oldValue;
      else if (newValue !== null && oldValue !== null && ['steps', 'distanceKm', 'totalCalories'].includes(key)) merged[key] = Math.max(newValue, oldValue);
    }
    merged.workouts = [...(existing?.workouts || []), ...(incoming.workouts || [])].filter((w, i, arr) => arr.findIndex(other => String(other.type).toLowerCase() === String(w.type).toLowerCase() && Number(other.durationMin) === Number(w.durationMin)) === i);
    await DB.put('activityDays', merged);
  }
  const count = state.pendingActivityRecords.length;
  state.pendingActivityRecords = []; state.importWarnings = [];
  closeModal(); await refreshData(); toast(`Imported ${count} daily activity summaries. Review them before relying on the estimates.`);
}

function makeActivityTemplate() {
  downloadFile('nourishlog-activity-template.csv', activityCsvTemplate(), 'text/csv;charset=utf-8');
}

function openBackupImport() {
  openModal('Restore backup', 'Encrypted .nlog or plain .json NourishLog backup.', renderBackupImportModal());
}

async function handleSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const id = form.id;
  if (!['food-search-form', 'log-food-form', 'custom-food-form', 'recipe-form', 'profile-form', 'maintenance-override-form', 'goal-form', 'preferences-form', 'api-settings-form', 'activity-adjustment-form', 'weight-form', 'manual-activity-form', 'daily-burn-form', 'save-meal-form', 'load-saved-meal-form', 'edit-entry-form', 'barcode-form', 'backup-export-form', 'backup-import-form'].includes(id)) return;
  event.preventDefault();
  try {
    if (id === 'food-search-form') { await handleFoodSearch(form); return; }
    if (id === 'log-food-form') {
      const fd = new FormData(form);
      const food = state.pendingFood;
      const grams = portionToGrams(fd.get('amount'), String(fd.get('unit')), food || {});
      if (!food || !grams || grams <= 0) throw new Error('Enter a valid amount.');
      if (fd.get('saveToLibrary') === 'on' && !state.data.foods.some(f => f.id === food.id)) await saveFoodToLibrary(food, { silent: true });
      else if (fd.get('saveToLibrary') === 'on' && food.corrected) await DB.put('foods', food);
      const entry = makeEntry(food, grams, String(fd.get('meal') || defaultMeal()));
      await DB.put('entries', entry);
      state.pendingFood = null; state.pendingMeal = null;
      closeModal(); await refreshData(); toast(`${food.name} logged (${fmt(grams, 0)} g).`); return;
    }
    if (id === 'custom-food-form') { await saveCustomFood(form); return; }
    if (id === 'recipe-form') { await saveRecipe(form); return; }
    if (id === 'profile-form') {
      const fd = new FormData(form); const age = Number(fd.get('age')); const w = Number(fd.get('weight')); const unit = state.settings.weightUnit || 'lb';
      const kg = kgFrom(w, unit); const height = toNum(fd.get('heightCm'));
      if (!Number.isFinite(age) || age < 3 || age > 120 || !kg) throw new Error('Enter a valid age and current weight.');
      state.settings.profile = { ...state.settings.profile, age, sex: String(fd.get('sex') || 'unspecified'), weightKg: kg, heightCm: height };
      await saveSettings(); await refreshData(); toast('Basics saved.'); return;
    }
    if (id === 'maintenance-override-form') {
      const value = toNum(new FormData(form).get('value'));
      state.settings.maintenanceOverride = value && value > 0 ? value : null;
      await saveSettings(); await refreshData(); toast(value ? 'Manual maintenance override saved.' : 'Maintenance override cleared.'); return;
    }
    if (id === 'goal-form') {
      const fd = new FormData(form); const age = Number(getProfile().age);
      let mode = String(fd.get('mode') || 'maintenance');
      if (Number.isFinite(age) && age > 0 && age < 18 && ['cut', 'bulk'].includes(mode)) { mode = 'maintenance'; toast('Cut/bulk presets are disabled for ages under 18.', 'error'); }
      state.settings.goal = { mode, calorieTargetOverride: toNum(fd.get('calories')), proteinOverride: toNum(fd.get('protein')), carbsOverride: toNum(fd.get('carbs')), fatOverride: toNum(fd.get('fat')) };
      await saveSettings(); await refreshData(); toast('Targets saved.'); return;
    }
    if (id === 'preferences-form') {
      const fd = new FormData(form); state.settings.weightUnit = fd.get('weightUnit') === 'kg' ? 'kg' : 'lb'; state.settings.distanceUnit = fd.get('distanceUnit') === 'km' ? 'km' : 'mi';
      await saveSettings(); await refreshData(); toast('Display units saved.'); return;
    }
    if (id === 'api-settings-form') {
      const fd = new FormData(form); state.settings.usdaApiKey = String(fd.get('usdaApiKey') || '').trim(); state.settings.offContact = String(fd.get('offContact') || '').trim();
      await saveSettings(); await refreshData(); toast('Database settings saved on this device.'); return;
    }
    if (id === 'activity-adjustment-form') {
      const value = Number(new FormData(form).get('adjustment'));
      state.settings.activityAdjustmentPct = Number.isFinite(value) ? Math.max(-50, Math.min(50, value)) : 0;
      await saveSettings(); await refreshData(); toast('Activity adjustment saved.'); return;
    }
    if (id === 'weight-form') {
      const fd = new FormData(form); const value = Number(fd.get('value')); const kg = kgFrom(value, state.settings.weightUnit || 'lb'); const date = String(fd.get('date') || state.date); const idValue = String(fd.get('id') || '');
      if (!kg) throw new Error('Enter a valid weight.');
      const record = { id: idValue || uid('weight'), date, kg, note: String(fd.get('note') || '').trim(), createdAt: new Date().toISOString() };
      await DB.put('weights', record);
      const currentLatest = latestWeightKg(state.data.weights);
      if (!currentLatest || date >= (state.data.weights.sort((a, b) => b.date.localeCompare(a.date))[0]?.date || '')) state.settings.profile.weightKg = kg;
      state.date = date; await saveSettings(); closeModal(); await refreshData(); toast('Weight saved.'); return;
    }
    if (id === 'manual-activity-form') {
      const fd = new FormData(form); const type = String(fd.get('type') || 'other'); const duration = Number(fd.get('durationMin')); const date = String(fd.get('date') || state.date);
      if (!duration || duration <= 0) throw new Error('Enter a positive duration.');
      const distanceInput = toNum(fd.get('distance'));
      const distanceKm = distanceInput === null ? null : state.settings.distanceUnit === 'mi' ? distanceInput / .621371192 : distanceInput;
      const record = { id: String(fd.get('id') || uid('activity')), date, type, name: String(fd.get('name') || '').trim() || activityLabel(type), durationMin: duration, distanceKm, intensity: String(fd.get('intensity') || 'moderate'), source: 'manual', createdAt: new Date().toISOString() };
      await DB.put('activities', record); state.date = date; closeModal(); await refreshData(); toast('Activity session saved.'); return;
    }
    if (id === 'daily-burn-form') {
      const value = toNum(new FormData(form).get('value')); const existing = activityDay() || { id: state.date, date: state.date };
      if (value !== null && value > 0) existing.manualTotalKcal = value; else delete existing.manualTotalKcal;
      existing.source = existing.source || 'Manual daily override'; existing.updatedAt = new Date().toISOString();
      await DB.put('activityDays', existing); closeModal(); await refreshData(); toast(value ? 'Daily expenditure override saved.' : 'Daily override cleared.'); return;
    }
    if (id === 'save-meal-form') {
      const fd = new FormData(form); const meal = String(fd.get('meal')); const items = dateEntries().filter(e => e.meal === meal);
      if (!items.length) throw new Error('There are no foods in this meal to save.');
      const totals = sumNutrition(items);
      await DB.put('savedMeals', { id: uid('saved-meal'), name: String(fd.get('name') || '').trim(), meal, items: items.map(entry => ({ name: entry.name, brand: entry.brand || '', grams: entry.grams, per100g: entry.per100g, nutrition: entry.nutrition, source: entry.source, sourceQuality: entry.sourceQuality, sourceLabel: entry.sourceLabel, foodId: entry.foodId })), totalCalories: totals.calories, createdAt: new Date().toISOString() });
      closeModal(); await refreshData(); toast('Meal saved locally.'); return;
    }
    if (id === 'load-saved-meal-form') {
      const fd = new FormData(form); const saved = state.data.savedMeals.find(item => item.id === fd.get('id'));
      if (!saved) throw new Error('Saved meal not found.');
      const meal = String(fd.get('meal') || defaultMeal());
      for (const item of saved.items || []) {
        const food = { id: item.foodId || uid('saved'), name: item.name, brand: item.brand, per100g: item.per100g, source: item.source, sourceQuality: item.sourceQuality, sourceLabel: item.sourceLabel };
        await DB.put('entries', makeEntry(food, item.grams, meal));
      }
      closeModal(); await refreshData(); toast(`Added ${saved.name} to ${meal}.`); return;
    }
    if (id === 'edit-entry-form') {
      const fd = new FormData(form); const entry = state.data.entries.find(item => item.id === fd.get('id'));
      if (!entry) throw new Error('Diary entry not found.');
      const grams = Number(fd.get('grams')); if (!grams || grams <= 0) throw new Error('Enter a positive amount in grams.');
      entry.grams = grams; entry.meal = String(fd.get('meal') || entry.meal); entry.nutrition = scaleNutrients(entry.per100g, grams); entry.updatedAt = new Date().toISOString();
      await DB.put('entries', entry); closeModal(); await refreshData(); toast('Diary entry updated.'); return;
    }
    if (id === 'barcode-form') { const barcode = String(new FormData(form).get('barcode') || '').replace(/\D/g, ''); await handleBarcodeLookup(barcode); return; }
    if (id === 'backup-export-form') {
      const fd = new FormData(form); const password = String(fd.get('password') || '');
      if (password.length < 8) throw new Error('Use at least 8 characters for the passphrase.');
      if (password !== String(fd.get('confirm') || '')) throw new Error('Passphrases do not match.');
      await createEncryptedBackup(password); return;
    }
    if (id === 'backup-import-form') {
      const fd = new FormData(form); const file = fd.get('file');
      if (!(file instanceof File)) throw new Error('Choose a backup file.');
      const payload = await parseBackupFile(file, String(fd.get('password') || ''));
      if (payload?.format !== 'nourishlog-backup' || !payload.data) throw new Error('This is not a valid NourishLog backup.');
      await DB.replaceAll(payload.data); closeModal(); await refreshData(); toast('Backup restored.'); return;
    }
  } catch (error) {
    toast(error.message || 'Could not save that change.', 'error');
  }
}

async function handleClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  try {
    if (action === 'modal-backdrop' && event.target === target) { closeModal(); return; }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'navigate') { state.page = target.dataset.page || 'today'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (action === 'toggle-theme') { state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark'; await saveSettings(); render(); return; }
    if (action === 'theme-switch') { state.settings.theme = target.checked ? 'dark' : 'light'; await saveSettings(); render(); return; }
    if (action === 'previous-day' || action === 'next-day') {
      const d = new Date(`${state.date}T12:00:00`); d.setDate(d.getDate() + (action === 'next-day' ? 1 : -1)); state.date = localDateISO(d); render(); return;
    }
    if (action === 'open-profile') { state.page = 'settings'; render(); document.getElementById('profile-age')?.focus(); return; }
    if (action === 'go-targets') { state.page = 'settings'; render(); document.getElementById('goal-mode')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (action === 'reset-goal') { state.settings.goal = { mode: state.settings.goal.mode || 'maintenance', calorieTargetOverride: null, proteinOverride: null, carbsOverride: null, fatOverride: null }; await saveSettings(); await refreshData(); toast('Using calculated recommendations.'); return; }
    if (action === 'add-to-meal') { state.pendingMeal = target.dataset.meal || defaultMeal(); state.page = 'foods'; state.foodView = 'search'; state.searchError = ''; state.searchResults = []; render(); document.querySelector('[name="query"]')?.focus(); return; }
    if (action === 'food-view') { state.foodView = target.dataset.view || 'search'; render(); return; }
    if (action === 'search-mode') { state.searchMode = target.dataset.mode || 'reference'; render(); return; }
    if (action === 'open-food') { await openFoodForLog(target.dataset.id); return; }
    if (action === 'quick-log-food') { await openFoodForLog(target.dataset.id); return; }
    if (action === 'edit-food') { const food = state.data.foods.find(item => item.id === target.dataset.id) || state.foodCache.get(target.dataset.id); if (food) openCustomFood(food); return; }
    if (action === 'new-food') { openCustomFood(); return; }
    if (action === 'edit-pending-food') { if (state.pendingFood) openCustomFood(state.pendingFood); return; }
    if (action === 'new-recipe') { state.page = 'foods'; state.foodView = 'recipes'; render(); openRecipe(); return; }
    if (action === 'edit-recipe') { const recipe = state.data.recipes.find(item => item.id === target.dataset.id); if (recipe) openRecipe(recipe); return; }
    if (action === 'add-recipe') { const recipe = state.data.recipes.find(item => item.id === target.dataset.id); if (recipe) { const food = recipeFood(recipe); state.foodCache.set(food.id, food); await openFoodForLog(food.id); } return; }
    if (action === 'delete-recipe-ingredient') { target.closest('.recipe-ingredient')?.remove(); return; }
    if (action === 'add-recipe-ingredient') {
      const container = document.getElementById('recipe-ingredients'); if (!container) return;
      const options = state.data.foods.map(food => `<option value="${attr(food.id)}">${esc(food.name)}${food.brand ? ` · ${esc(food.brand)}` : ''}</option>`).join('');
      container.insertAdjacentHTML('beforeend', recipeIngredientRow(container.children.length, '', '', options)); return;
    }
    if (action === 'save-meal') { const meal = target.dataset.meal || 'Breakfast'; openModal('Save a meal', 'Reusable local group of the foods in this meal.', renderSaveMealForm(meal)); return; }
    if (action === 'load-saved-meal') { const saved = state.data.savedMeals.find(item => item.id === target.dataset.id); if (saved) openModal('Add saved meal', 'Every listed item is added with its saved grams.', renderAddSavedMealForm(saved)); return; }
    if (action === 'delete-saved-meal') { const saved = state.data.savedMeals.find(item => item.id === target.dataset.id); if (saved && confirm(`Delete saved meal “${saved.name}”?`)) { await DB.remove('savedMeals', saved.id); await refreshData(); toast('Saved meal deleted.'); } return; }
    if (action === 'copy-previous') {
      const d = new Date(`${state.date}T12:00:00`); d.setDate(d.getDate() - 1); const previousDate = localDateISO(d); const items = state.data.entries.filter(e => e.date === previousDate);
      if (!items.length) { toast(`No diary items on ${shortDate(previousDate)}.`); return; }
      if (!confirm(`Copy ${items.length} food entries from ${shortDate(previousDate)} into ${shortDate(state.date)}?`)) return;
      for (const entry of items) await DB.put('entries', { ...entry, id: uid('entry'), date: state.date, loggedAt: new Date().toISOString(), copiedFrom: entry.id });
      await refreshData(); toast(`${items.length} food entries copied.`); return;
    }
    if (action === 'edit-entry') { const entry = state.data.entries.find(item => item.id === target.dataset.id); if (entry) openModal('Edit diary entry', 'Change amount or meal; nutrients are recalculated from the saved snapshot.', renderEditEntryForm(entry)); return; }
    if (action === 'delete-entry') { const entry = state.data.entries.find(item => item.id === target.dataset.id); if (entry && confirm(`Remove “${entry.name}” from the diary?`)) { await DB.remove('entries', entry.id); await refreshData(); toast('Food entry removed.'); } return; }
    if (action === 'open-barcode') { openModal('Scan a barcode', 'Camera stays on your phone; manual entry is always available.', renderBarcodeModal()); return; }
    if (action === 'start-scanner') { await startScanner(); return; }
    if (action === 'manual-barcode') { openModal('Enter barcode', 'UPC-A, UPC-E or EAN-8 / EAN-13.', renderManualBarcodeForm()); return; }
    if (action === 'import-activity') { state.pendingActivityRecords = []; state.importWarnings = []; openModal('Import activity', 'CSV / JSON daily summaries · stored locally.', renderImportModal(), { wide: true }); return; }
    if (action === 'activity-template') { makeActivityTemplate(); return; }
    if (action === 'confirm-activity-import') { await confirmActivityImport(); return; }
    if (action === 'new-activity') { openActivityModal(); return; }
    if (action === 'edit-activity') { const a = state.data.activities.find(item => item.id === target.dataset.id); if (a) openActivityModal(a); return; }
    if (action === 'delete-activity') { const a = state.data.activities.find(item => item.id === target.dataset.id); if (a && confirm(`Delete “${a.name}”?`)) { await DB.remove('activities', a.id); await refreshData(); toast('Activity removed.'); } return; }
    if (action === 'edit-daily-burn') { openModal('Daily expenditure override', `For ${friendlyDate(state.date)} · replaces the imported or estimated total for this day.`, renderDailyBurnForm()); return; }
    if (action === 'remove-imported-day') {
      const day = activityDay();
      if (day && confirm(`Remove the imported activity summary and imported workouts for ${friendlyDate(state.date)}? Any manual daily burn override stored on that date will also be cleared. Manual sessions remain.`)) {
        await DB.remove('activityDays', day.id || day.date || state.date);
        await refreshData(); toast('Imported activity summary removed. You can import the corrected file now.');
      }
      return;
    }
    if (action === 'new-weight') { openWeightModal(); return; }
    if (action === 'edit-weight') { const w = state.data.weights.find(item => item.id === target.dataset.id); if (w) openWeightModal(w); return; }
    if (action === 'delete-weight') { const w = state.data.weights.find(item => item.id === target.dataset.id); if (w && confirm(`Delete weight entry from ${shortDate(w.date)}?`)) { await DB.remove('weights', w.id); await refreshData(); toast('Weight entry deleted.'); } return; }
    if (action === 'request-storage-persistence') {
      const granted = await DB.requestPersistentStorage();
      state.storageStatus = await DB.storagePersistenceStatus();
      render();
      toast(granted ? 'Browser granted persistent-storage protection.' : 'Browser did not grant extra protection. Keep encrypted backups; ordinary IndexedDB still saves across sessions.');
      return;
    }
    if (action === 'backup-export') { openModal('Create encrypted backup', 'A private, portable copy of this browser’s NourishLog records.', renderBackupExportModal()); return; }
    if (action === 'backup-export-plain') { if (confirm('Download a readable, unencrypted JSON copy of your health and nutrition data? Keep it private.')) await createPlainBackup(); return; }
    if (action === 'backup-import') { openBackupImport(); return; }
    if (action === 'export-csv') { exportCsv(); return; }
    if (action === 'clear-data') { openModal('Delete local data?', 'This affects only NourishLog in this browser.', renderClearDataModal()); return; }
    if (action === 'confirm-clear-data') { await DB.clearAll(); state.settings = structuredCloneSafe(DEFAULT_SETTINGS); closeModal(); await refreshData(); toast('All local NourishLog data deleted.'); return; }
    if (action === 'install-pwa') {
      if (state.deferredInstallPrompt) { state.deferredInstallPrompt.prompt(); const result = await state.deferredInstallPrompt.userChoice; state.deferredInstallPrompt = null; toast(result?.outcome === 'accepted' ? 'Installation started.' : 'Install prompt dismissed.'); render(); }
      else toast('In Chrome on Android, open the browser menu and choose “Install app” or “Add to Home screen”.');
      return;
    }
  } catch (error) { toast(error.message || 'Something went wrong.', 'error'); }
}

function handleChange(event) {
  const target = event.target;
  if (target.id === 'date-picker') { state.date = target.value || localDateISO(); render(); return; }
  if (target.id === 'activity-files') {
    processActivityFiles([...target.files]).catch(error => toast(error.message || 'Could not read the activity files.', 'error'));
    return;
  }
}

function handleInput(event) {
  const target = event.target;
  if (target.matches('[data-action="theme-switch"]')) {
    state.settings.theme = target.checked ? 'dark' : 'light'; saveSettings().then(render); return;
  }
}

function registerPwa() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    navigator.serviceWorker.register('./service-worker.js', { scope: './' }).catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); state.deferredInstallPrompt = event; render(); });
  window.addEventListener('appinstalled', () => { state.deferredInstallPrompt = null; toast('NourishLog installed.'); render(); });
}

document.addEventListener('submit', event => { handleSubmit(event); });
document.addEventListener('click', event => { handleClick(event); });
document.addEventListener('change', handleChange);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeModal(); });

registerPwa();
refreshData().catch(error => {
  const app = document.getElementById('app');
  app.innerHTML = `<main class="app-container" style="padding-top:50px"><div class="callout danger"><span class="callout-icon">!</span><div><strong>NourishLog could not open its local database.</strong><div style="margin-top:5px">${esc(error.message || 'Use a modern browser with IndexedDB enabled.')} If you are viewing the source as a file, serve it over HTTPS or localhost.</div></div></div></main>`;
});
