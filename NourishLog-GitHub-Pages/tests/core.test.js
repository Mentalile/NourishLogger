import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scaleNutrients, portionToGrams, sumNutrition, estimateRestingEnergy, estimateMaintenance,
  calculateTargets, estimateManualActivity, kgFrom, rollingWeightAverage,
} from '../nutrition.js';
import { parseCsv, parseActivityFiles } from '../activity-import.js';
import { mapFdcFood, mapOffProduct, barcodeMatches, searchOpenFoodFacts } from '../food-api.js';
import { storagePersistenceStatus, requestPersistentStorage } from '../db.js';

const profile = { age: 30, sex: 'male', weightKg: 70, heightCm: 175 };

test('nutrient scaling is proportional and preserves unknowns', () => {
  const scaled = scaleNutrients({ calories: 200, protein: 10, sodiumMg: null }, 150);
  assert.equal(scaled.calories, 300);
  assert.equal(scaled.protein, 15);
  assert.equal(scaled.sodiumMg, null);
});

test('food portion conversions support grams, ounces, millilitres and saved serving size', () => {
  assert.equal(portionToGrams(2, 'g'), 2);
  assert.ok(Math.abs(portionToGrams(1, 'oz') - 28.3495) < 0.001);
  assert.equal(portionToGrams(50, 'ml', { densityGPerMl: 1.2 }), 60);
  assert.equal(portionToGrams(2, 'serving', { servingGrams: 30 }), 60);
});

test('nutrition totals are marked unknown instead of presenting partial subtotals as complete', () => {
  const total = sumNutrition([
    { grams: 100, per100g: { calories: 100, protein: 10, sodiumMg: null } },
    { grams: 50, per100g: { calories: 200, protein: null, sodiumMg: null } },
  ]);
  assert.equal(total.calories, 200);
  assert.equal(total.protein, null);
  assert.equal(total.sodiumMg, null);
});

test('adult resting energy uses Mifflin–St Jeor when height is present', () => {
  const result = estimateRestingEnergy(profile);
  assert.equal(result.formula, 'Mifflin–St Jeor');
  assert.equal(result.kcal, 1648.75);
});

test('weight-only Schofield formula is selected without height', () => {
  const result = estimateRestingEnergy({ age: 29, sex: 'male', weightKg: 70, heightCm: null });
  assert.equal(result.formula, 'Schofield weight-only (18–30 y)');
  assert.equal(Math.round(result.kcal), 1746);
});

test('maintenance splits a total into resting and active and adjusts active only', () => {
  const bmr = estimateRestingEnergy(profile).kcal;
  const total = 2400;
  const result = estimateMaintenance(profile, '2026-12-13', [{ id: '2026-12-13', date: '2026-12-13', totalCalories: total, source: 'Fitbit import' }], [
    { date: '2026-12-13', type: 'running', durationMin: 60, intensity: 'hard' },
  ], 10, null);
  const expectedActive = (total - bmr) * 0.9;
  assert.equal(result.originalKcal, total);
  assert.equal(result.resting, Math.round(bmr));
  assert.equal(result.active, Math.round(expectedActive));
  assert.equal(result.kcal, Math.round(bmr + expectedActive));
  assert.notEqual(result.kcal, Math.round(total + 1000));
});

test('manual activity estimates are active energy above resting', () => {
  const result = estimateManualActivity({ type: 'walking', durationMin: 60, intensity: 'moderate' }, 70);
  assert.equal(result.kcal, (3.5 - 1) * 70);
  assert.match(result.method, /MET/);
});

test('no imported activity yields a clearly marked preliminary baseline', () => {
  const result = estimateMaintenance(profile, '2026-12-13', [], [], 0, null);
  assert.equal(result.isBaseline, true);
  assert.equal(result.kcal, Math.round(result.resting * 1.2));
});

test('adolescent cut/bulk presets are converted to maintenance', () => {
  const result = calculateTargets({ age: 16, sex: 'female', weightKg: 55 }, { mode: 'cut' }, { kcal: 2100 });
  assert.equal(result.mode, 'maintenance');
  assert.equal(result.calories, 2100);
  assert.match(result.warning, /under 18/);
});

test('weekly weight average uses logged values only', () => {
  const average = rollingWeightAverage([
    { date: '2026-12-11', kg: 70 }, { date: '2026-12-12', kg: 72 }, { date: '2026-11-01', kg: 90 },
  ], 7, '2026-12-13');
  assert.equal(average.count, 2);
  assert.equal(average.kg, 71);
  assert.ok(Math.abs(kgFrom(154.3236, 'lb') - 70) < 0.001);
});

test('CSV parser handles quoted commas and escaped quotes', () => {
  const rows = parseCsv('date,steps,workout_type\n2026-12-13,5000,"Soccer, indoor"\n2026-12-14,7000,"He said ""go"""');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].workout_type, 'Soccer, indoor');
  assert.equal(rows[1].workout_type, 'He said "go"');
});

test('activity CSV import converts miles to kilometres and aggregates daily summaries', () => {
  const parsed = parseActivityFiles([{ name: 'fitbit_activity.csv', text: 'date,steps,distance_miles,total_calories,active_calories,resting_calories,avg_heart_rate\n12/13/2026,8400,3.1,2260,580,1680,72' }]);
  assert.equal(parsed.records.length, 1);
  const day = parsed.records[0];
  assert.equal(day.date, '2026-12-13');
  assert.equal(day.steps, 8400);
  assert.ok(Math.abs(day.distanceKm - 3.1 * 1.609344) < 0.0001);
  assert.equal(day.totalCalories, 2260);
  assert.equal(day.activeCalories, 580);
});

test('activity template placeholder does not create a false day', () => {
  const parsed = parseActivityFiles([{ name: 'activity.csv', text: 'date,steps,distance_km,total_calories\nYYYY-MM-DD,,,\n' }]);
  assert.equal(parsed.records.length, 0);
});

test('workout imports keep session calories and distance out of daily totals', () => {
  const parsed = parseActivityFiles([{ name: 'workouts.csv', text: 'date,workout_type,workout_duration_min,workout_distance_miles,workout_calories\n2026-12-13,Running,30,3.1,280' }]);
  const day = parsed.records[0];
  assert.equal(day.totalCalories, undefined);
  assert.equal(day.activeCalories, undefined);
  assert.equal(day.workouts.length, 1);
  assert.equal(day.workouts[0].type, 'Running');
  assert.equal(day.workouts[0].durationMin, 30);
  assert.equal(day.workouts[0].calories, 280);
  assert.ok(Math.abs(day.workouts[0].distanceKm - 3.1 * 1.609344) < 0.0001);
});

test('USDA nutrient IDs are mapped without using fuzzy barcode hits', () => {
  const food = mapFdcFood({ fdcId: 123, dataType: 'Branded', description: 'Test bar', gtinUpc: '012345678901', servingSize: 40, servingSizeUnit: 'g', foodNutrients: [
    { nutrientId: 1008, value: 250, unitName: 'KCAL' },
    { nutrientId: 1003, value: 10, unitName: 'G' },
    { nutrientId: 1093, value: 500, unitName: 'MG' },
  ] });
  assert.equal(food.per100g.calories, 250);
  assert.equal(food.per100g.protein, 10);
  assert.equal(food.per100g.sodiumMg, 500);
  assert.equal(food.servingGrams, 40);
  assert.equal(food.sourceQuality, 'label');
  assert.equal(barcodeMatches('0012345678901', '012345678901'), true);
});

test('Open Food Facts salt is converted to sodium and branded values remain community data', () => {
  const food = mapOffProduct({ code: '12345678', product_name: 'Soup', brands: ['xx:Brand'], serving_size: '250 ml', nutriments: {
    'energy-kcal_100g': 50,
    'proteins_100g': 2,
    'carbohydrates_100g': 6,
    'fat_100g': 1,
    'salt_100g': 0.5,
    'salt_unit': 'g',
  } });
  assert.equal(food.per100g.calories, 50);
  assert.equal(food.per100g.protein, 2);
  assert.equal(food.per100g.sodiumMg, 200);
  assert.equal(food.servingGrams, 250);
  assert.equal(food.brand, 'Brand');
  assert.equal(food.sourceQuality, 'community');
});

test('USDA millilitre servings are not silently replaced with a 100 g default', () => {
  const food = mapFdcFood({ fdcId: 88, dataType: 'Branded', description: 'Drink', servingSize: 355, servingSizeUnit: 'mlt', foodNutrients: [
    { nutrientId: 1008, value: 39, unitName: 'KCAL' },
  ] });
  assert.equal(food.servingGrams, 355);
  assert.equal(food.servingDescription, '355 mL');
});

test('persistent-storage request is best-effort and does not block local storage', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: {
    persisted: async () => false,
    persist: async () => true,
  } } });
  try {
    const status = await storagePersistenceStatus();
    assert.equal(status.available, true);
    assert.equal(status.supported, true);
    assert.equal(status.persisted, false);
    assert.equal(await requestPersistentStorage(), true);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  }
});

test('Open Food Facts text search uses Search-a-licious and maps its hits', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url: new URL(String(url)), options };
    return new Response(JSON.stringify({ hits: [{
      code: '0085000321108', product_name: 'Greek Yogurt', brands: ['xx:Local Dairy'],
      serving_size: '170 g', nutriments: { 'energy-kcal_100g': 80, proteins_100g: 15, salt_100g: 0.1 },
    }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const foods = await searchOpenFoodFacts('Greek yogurt', { limit: 5 });
    assert.equal(request.url.hostname, 'search.openfoodfacts.org');
    assert.equal(request.url.pathname, '/search');
    assert.equal(request.url.searchParams.get('q'), 'Greek yogurt');
    assert.equal(request.url.searchParams.get('page_size'), '5');
    assert.equal(request.options.headers['X-User-Agent'].startsWith('NourishLog/1.0'), true);
    assert.equal(foods[0].brand, 'Local Dairy');
    assert.equal(foods[0].per100g.calories, 80);
    assert.equal(foods[0].servingGrams, 170);
  } finally { globalThis.fetch = originalFetch; }
});
