export const NUTRIENTS = [
  { key: 'calories', label: 'Calories', unit: 'kcal', short: 'Cal' },
  { key: 'protein', label: 'Protein', unit: 'g', short: 'P' },
  { key: 'carbs', label: 'Carbohydrates', unit: 'g', short: 'C' },
  { key: 'fat', label: 'Fat', unit: 'g', short: 'F' },
  { key: 'fiber', label: 'Fiber', unit: 'g' },
  { key: 'sugar', label: 'Total sugars', unit: 'g' },
  { key: 'saturatedFat', label: 'Saturated fat', unit: 'g' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
  { key: 'cholesterolMg', label: 'Cholesterol', unit: 'mg' },
  { key: 'potassiumMg', label: 'Potassium', unit: 'mg' },
  { key: 'calciumMg', label: 'Calcium', unit: 'mg' },
  { key: 'ironMg', label: 'Iron', unit: 'mg' },
  { key: 'magnesiumMg', label: 'Magnesium', unit: 'mg' },
  { key: 'zincMg', label: 'Zinc', unit: 'mg' },
  { key: 'vitaminCMg', label: 'Vitamin C', unit: 'mg' },
  { key: 'vitaminDMcg', label: 'Vitamin D', unit: 'µg' },
  { key: 'vitaminAMcg', label: 'Vitamin A', unit: 'µg RAE' },
  { key: 'vitaminB12Mcg', label: 'Vitamin B12', unit: 'µg' },
];

export const MACROS = ['protein', 'carbs', 'fat'];
export const MICROS = NUTRIENTS.filter(n => !['calories', ...MACROS].includes(n.key));
export const MEALS = [
  { key: 'Breakfast', icon: '☀' },
  { key: 'Lunch', icon: '◒' },
  { key: 'Dinner', icon: '☾' },
  { key: 'Snacks', icon: '✦' },
];

export const ACTIVITY_TYPES = [
  { key: 'walking', label: 'Walking', mets: { light: 2.8, moderate: 3.5, hard: 4.8 } },
  { key: 'running', label: 'Running', mets: { light: 6.5, moderate: 9.8, hard: 11.5 } },
  { key: 'treadmill', label: 'Treadmill', mets: { light: 3.0, moderate: 5.0, hard: 8.0 } },
  { key: 'weightlifting', label: 'Weightlifting', mets: { light: 3.0, moderate: 5.0, hard: 6.0 } },
  { key: 'soccer', label: 'Soccer', mets: { light: 5.0, moderate: 7.0, hard: 10.0 } },
  { key: 'cycling', label: 'Cycling', mets: { light: 4.0, moderate: 6.8, hard: 10.0 } },
  { key: 'sports', label: 'Sports', mets: { light: 3.5, moderate: 6.0, hard: 8.0 } },
  { key: 'conditioning', label: 'Conditioning', mets: { light: 4.0, moderate: 7.0, hard: 10.0 } },
  { key: 'other', label: 'Other activity', mets: { light: 3.0, moderate: 5.0, hard: 8.0 } },
];

export const DEFAULT_GOAL = { mode: 'maintenance', calorieTargetOverride: null, proteinOverride: null, carbsOverride: null, fatOverride: null };

export function numOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function cleanPer100g(values = {}) {
  const result = {};
  for (const item of NUTRIENTS) result[item.key] = numOrNull(values[item.key]);
  return result;
}

export function scaleNutrients(per100g, grams) {
  const result = {};
  const factor = Number(grams) / 100;
  for (const item of NUTRIENTS) {
    const v = numOrNull(per100g?.[item.key]);
    result[item.key] = v === null || !Number.isFinite(factor) ? null : v * factor;
  }
  return result;
}

export function sumNutrition(entries = []) {
  const result = {};
  for (const item of NUTRIENTS) {
    let total = 0;
    let known = 0;
    let unknown = false;
    for (const entry of entries) {
      let value = null;
      if (entry?.nutrition && Object.hasOwn(entry.nutrition, item.key)) {
        value = numOrNull(entry.nutrition[item.key]);
      } else {
        const per100 = numOrNull(entry?.per100g?.[item.key]);
        const grams = Number(entry?.grams);
        value = per100 === null || !Number.isFinite(grams) ? null : per100 * grams / 100;
      }
      if (value !== null) { total += value; known += 1; }
      else unknown = true;
    }
    // Do not present a partial subtotal as if it were the complete nutrient total.
    result[item.key] = known && !unknown ? total : null;
  }
  return result;
}

export function portionToGrams(amount, unit, food = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (unit === 'g') return n;
  if (unit === 'oz') return n * 28.349523125;
  if (unit === 'ml') return n * (Number(food.densityGPerMl) > 0 ? Number(food.densityGPerMl) : 1);
  if (unit === 'serving') return n * (Number(food.servingGrams) > 0 ? Number(food.servingGrams) : 100);
  return null;
}

export function formatNumber(value, digits = 0) {
  const n = numOrNull(value);
  if (n === null) return '—';
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

export function displayNutrition(nutrients, { compact = false } = {}) {
  return NUTRIENTS.map(item => ({ ...item, value: numOrNull(nutrients?.[item.key]), compact })).filter(item => item.value !== null);
}

function equationValue(a, weightKg, b) { return a * weightKg + b; }

export function estimateRestingEnergy(profile = {}) {
  const age = Number(profile.age);
  const weightKg = Number(profile.weightKg);
  const heightCm = Number(profile.heightCm);
  const sex = profile.sex || 'unspecified';
  if (!Number.isFinite(age) || !Number.isFinite(weightKg) || age < 10 || weightKg <= 0) return null;

  const sexMean = (male, female) => sex === 'male' ? male : sex === 'female' ? female : (male + female) / 2;
  if (age >= 18 && Number.isFinite(heightCm) && heightCm > 0) {
    const male = 10 * weightKg + 6.25 * heightCm - 5 * age + 5;
    const female = 10 * weightKg + 6.25 * heightCm - 5 * age - 161;
    return { kcal: Math.max(0, sexMean(male, female)), formula: 'Mifflin–St Jeor', note: 'Adult equation using weight, height, age and sex. This is a resting-energy estimate, not a measured value.' };
  }

  let male; let female; let formula;
  if (age < 3) return null;
  if (age < 10) {
    male = equationValue(22.706, weightKg, 504.3);
    female = equationValue(20.315, weightKg, 485.9);
    formula = 'Schofield weight-only (3–10 y)';
  } else if (age < 18) {
    male = equationValue(17.686, weightKg, 658.2);
    female = equationValue(13.384, weightKg, 692.6);
    formula = 'Schofield weight-only (10–18 y)';
  } else if (age < 30) {
    male = equationValue(15.057, weightKg, 692.2);
    female = equationValue(14.818, weightKg, 486.6);
    formula = 'Schofield weight-only (18–30 y)';
  } else if (age < 60) {
    male = equationValue(11.472, weightKg, 873.1);
    female = equationValue(8.126, weightKg, 845.6);
    formula = 'Schofield weight-only (30–60 y)';
  } else {
    male = equationValue(11.711, weightKg, 587.7);
    female = equationValue(9.082, weightKg, 658.5);
    formula = 'Schofield weight-only (60+ y)';
  }
  return { kcal: Math.max(0, sexMean(male, female)), formula, note: 'Weight-only population equation. Height was not used; individual needs vary.' };
}

function activeCaloriesFromManual(activity, weightKg) {
  const type = ACTIVITY_TYPES.find(t => t.key === activity.type) || ACTIVITY_TYPES.find(t => t.key === 'other');
  const intensity = ['light', 'moderate', 'hard'].includes(activity.intensity) ? activity.intensity : 'moderate';
  const duration = Number(activity.durationMin);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(weightKg) || weightKg <= 0) return 0;
  return Math.max(0, (type.mets[intensity] - 1) * weightKg * duration / 60);
}

export function estimateManualActivity(activity, weightKg) {
  const type = ACTIVITY_TYPES.find(t => t.key === activity.type) || ACTIVITY_TYPES.find(t => t.key === 'other');
  const intensity = ['light', 'moderate', 'hard'].includes(activity.intensity) ? activity.intensity : 'moderate';
  const duration = Number(activity.durationMin);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(Number(weightKg)) || Number(weightKg) <= 0) return null;
  return {
    kcal: activeCaloriesFromManual(activity, Number(weightKg)),
    method: `Active kcal estimate: (MET ${type.mets[intensity]} − 1) × body mass × hours`,
  };
}

function sameWorkout(a, b) {
  if (!a || !b) return false;
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const aa = norm(a.type || a.label); const bb = norm(b.type || b.label);
  const sameType = aa && bb && (aa === bb || aa.includes(bb) || bb.includes(aa));
  const da = Number(a.durationMin); const db = Number(b.durationMin);
  return sameType && (!Number.isFinite(da) || !Number.isFinite(db) || Math.abs(da - db) <= 30);
}

function estimateDay(profile, date, activityDay, manualActivities, adjustmentPct) {
  const restingEstimate = estimateRestingEnergy(profile)?.kcal ?? 0;
  const storedResting = numOrNull(activityDay?.restingCalories);
  const resting = storedResting !== null && storedResting > 0 ? storedResting : restingEstimate;
  const total = numOrNull(activityDay?.totalCalories);
  const active = numOrNull(activityDay?.activeCalories);
  const manualTotal = numOrNull(activityDay?.manualTotalKcal);
  const adjustment = Math.max(-50, Math.min(50, Number(adjustmentPct) || 0));
  let originalTotal = null;
  let rawActive = 0;
  let source = activityDay?.source || 'Estimate';
  let hasSyncedCalories = false;

  if (manualTotal !== null && manualTotal > 0) {
    originalTotal = manualTotal;
    rawActive = Math.max(0, manualTotal - resting);
    source = 'Manual daily override';
    return { date, resting: Math.round(resting), activeOriginal: Math.round(rawActive), activeAdjusted: Math.round(rawActive), total: Math.round(manualTotal), originalTotal: Math.round(manualTotal), adjustment, source, hasSyncedCalories: true, manualOverride: true };
  }
  if (total !== null && total > 0) {
    originalTotal = total;
    // Total expenditure already includes resting energy; split it instead of adding basal calories a second time.
    rawActive = Math.max(0, total - resting);
    source = activityDay?.source || 'Health Connect / Fitbit import';
    hasSyncedCalories = true;
  } else if (active !== null && active >= 0) {
    rawActive = active;
    originalTotal = resting + active;
    source = activityDay?.source || 'Health Connect / Fitbit import';
    hasSyncedCalories = true;
  } else {
    const manual = (manualActivities || []).filter(a => a.date === date);
    const importedWorkouts = Array.isArray(activityDay?.workouts) ? activityDay.workouts : [];
    rawActive = manual.reduce((sum, activity) => {
      if (importedWorkouts.some(workout => sameWorkout(activity, workout))) return sum;
      return sum + activeCaloriesFromManual(activity, Number(profile.weightKg));
    }, 0);
    if (manual.length) {
      originalTotal = resting + rawActive;
      source = 'Resting estimate + manual activity';
    } else {
      // A transparent, conservative baseline is shown only until there is synced or manually-entered activity.
      const baselineTotal = resting * 1.2;
      return { date, resting: Math.round(resting), activeOriginal: Math.round(baselineTotal - resting), activeAdjusted: Math.round(baselineTotal - resting), total: Math.round(baselineTotal), originalTotal: null, adjustment, source: 'Preliminary baseline (no activity data yet)', hasSyncedCalories: false, baseline: true };
    }
  }
  const activeAdjusted = Math.max(0, rawActive * (1 - adjustment / 100));
  return { date, resting: Math.round(resting), activeOriginal: Math.round(rawActive), activeAdjusted: Math.round(activeAdjusted), total: Math.round(resting + activeAdjusted), originalTotal: originalTotal === null ? null : Math.round(originalTotal), adjustment, source, hasSyncedCalories };
}

export function estimateMaintenance(profile = {}, date, activityDays = [], activities = [], adjustmentPct = 0, manualMaintenanceOverride = null) {
  const bmr = estimateRestingEnergy(profile);
  const override = numOrNull(manualMaintenanceOverride);
  if (override !== null && override > 0) {
    const resting = bmr?.kcal ?? Math.min(override, 1500);
    return { kcal: Math.round(override), resting: Math.round(resting), active: Math.round(Math.max(0, override - resting)), originalKcal: null, source: 'Manual maintenance override', formula: bmr?.formula || 'Manual override', usedDays: 0, isOverride: true, isBaseline: false };
  }
  if (!bmr) return { kcal: null, resting: null, active: null, originalKcal: null, source: 'Add age and weight to calculate', formula: null, usedDays: 0, isOverride: false, isBaseline: false };

  const byDate = new Map((activityDays || []).map(day => [day.date || day.id, day]));
  const today = date || new Date().toISOString().slice(0, 10);
  const days = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() - offset);
    const key = d.toISOString().slice(0, 10);
    const entry = byDate.get(key);
    const dayActivities = (activities || []).filter(a => a.date === key);
    const estimate = estimateDay(profile, key, entry, dayActivities, adjustmentPct);
    if (estimate.hasSyncedCalories || estimate.manualOverride || dayActivities.length) days.push(estimate);
  }
  const synced = days.filter(d => d.hasSyncedCalories || d.manualOverride);
  let chosen;
  let usedDays = 0;
  if (synced.length >= 3) {
    chosen = {
      total: synced.reduce((s, d) => s + d.total, 0) / synced.length,
      resting: synced.reduce((s, d) => s + d.resting, 0) / synced.length,
      activeAdjusted: synced.reduce((s, d) => s + d.activeAdjusted, 0) / synced.length,
      originalTotal: synced.every(d => d.originalTotal !== null) ? synced.reduce((s, d) => s + d.originalTotal, 0) / synced.length : null,
      source: '7-day average of synced days',
      baseline: false,
    };
    usedDays = synced.length;
  } else if (days.length) {
    const preferred = days.find(d => d.date === today) || days[0];
    chosen = { total: preferred.total, resting: preferred.resting, activeAdjusted: preferred.activeAdjusted, originalTotal: preferred.originalTotal, source: preferred.source, baseline: preferred.baseline || false };
    usedDays = preferred.hasSyncedCalories ? 1 : 0;
  } else {
    chosen = { total: bmr.kcal * 1.2, resting: bmr.kcal, activeAdjusted: bmr.kcal * .2, originalTotal: null, source: 'Preliminary baseline (no activity data yet)', baseline: true };
  }
  return {
    kcal: Math.round(chosen.total),
    resting: Math.round(chosen.resting),
    active: Math.round(chosen.activeAdjusted),
    originalKcal: chosen.originalTotal === null ? null : Math.round(chosen.originalTotal),
    source: chosen.source,
    formula: bmr.formula,
    usedDays,
    isOverride: false,
    isBaseline: chosen.baseline,
    adjustmentPct: Number(adjustmentPct) || 0,
  };
}

export function calculateTargets(profile = {}, goal = {}, maintenance = null) {
  const age = Number(profile.age);
  const weightKg = Number(profile.weightKg);
  const isMinor = Number.isFinite(age) && age > 0 && age < 18;
  const maintenanceKcal = numOrNull(maintenance?.kcal);
  const requestedMode = goal?.mode || 'maintenance';
  const mode = isMinor && ['cut', 'bulk'].includes(requestedMode) ? 'maintenance' : requestedMode;
  let calories = numOrNull(goal?.calorieTargetOverride);
  if (calories === null || calories <= 0) {
    if (maintenanceKcal === null) calories = null;
    else if (mode === 'cut' && !isMinor) calories = Math.round(maintenanceKcal - Math.min(500, maintenanceKcal * .10));
    else if (mode === 'bulk' && !isMinor) calories = Math.round(maintenanceKcal + Math.min(250, maintenanceKcal * .05));
    else calories = maintenanceKcal;
  }
  if (calories === null) return { mode, calories: null, protein: null, carbs: null, fat: null, isMinor, macroCalories: null, warning: null };

  const safeWeight = Number.isFinite(weightKg) && weightKg > 0 ? weightKg : null;
  const defaultProtein = safeWeight ? safeWeight * (isMinor ? 1.4 : mode === 'cut' ? 1.8 : mode === 'recomp' ? 1.8 : 1.6) : null;
  const defaultFat = safeWeight ? Math.max(safeWeight * .7, calories * .20 / 9) : calories * .25 / 9;
  const protein = Math.max(0, numOrNull(goal?.proteinOverride) ?? defaultProtein ?? 0);
  const fat = Math.max(0, numOrNull(goal?.fatOverride) ?? defaultFat);
  const carbs = Math.max(0, numOrNull(goal?.carbsOverride) ?? Math.max(0, (calories - protein * 4 - fat * 9) / 4));
  const macroCalories = Math.round(protein * 4 + carbs * 4 + fat * 9);
  let warning = null;
  if (isMinor) warning = 'For people under 18, this calculator does not prescribe a deficit or surplus. Keep targets at maintenance and prioritize growth, recovery and adequate nutrition with a qualified clinician.';
  else if ((profile.sex === 'female' && calories < 1400) || (profile.sex === 'male' && calories < 1700) || calories < 1200) warning = 'This target is unusually low for many adults. Recheck your data and discuss major changes with a qualified clinician; calorie needs vary widely.';
  return { mode, calories: Math.round(calories), protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat), isMinor, macroCalories, warning };
}

export function activityLabel(type) {
  return ACTIVITY_TYPES.find(t => t.key === type)?.label || 'Other activity';
}

export function latestWeightKg(weights = []) {
  if (!weights.length) return null;
  const latest = [...weights].sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.createdAt || 0) - Number(a.createdAt || 0))[0];
  return numOrNull(latest.kg);
}

export function rollingWeightAverage(weights = [], days = 7, asOf = new Date().toISOString().slice(0, 10)) {
  const cutoff = new Date(`${asOf}T12:00:00`);
  cutoff.setDate(cutoff.getDate() - (days - 1));
  const from = cutoff.toISOString().slice(0, 10);
  const values = weights.filter(w => w.date >= from && w.date <= asOf).map(w => Number(w.kg)).filter(n => Number.isFinite(n) && n > 0);
  return values.length ? { kg: values.reduce((s, v) => s + v, 0) / values.length, count: values.length } : null;
}

export function kgFrom(value, unit = 'kg') {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return unit === 'lb' ? n / 2.2046226218 : n;
}

export function weightFromKg(valueKg, unit = 'kg') {
  const n = Number(valueKg);
  if (!Number.isFinite(n)) return null;
  return unit === 'lb' ? n * 2.2046226218 : n;
}
