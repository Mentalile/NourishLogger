import { NUTRIENTS, cleanPer100g, numOrNull } from './nutrition.js';

const FDC_BASE = 'https://api.nal.usda.gov/fdc/v1';
const OFF_BASE = 'https://world.openfoodfacts.org';
const OFF_SEARCH_BASE = 'https://search.openfoodfacts.org';
export const FDC_DEMO_KEY = 'DEMO_KEY';

const FDC_NUTRIENT_IDS = {
  '1008': 'calories', '1003': 'protein', '1004': 'fat', '1005': 'carbs', '1079': 'fiber',
  '2000': 'sugar', '1258': 'saturatedFat', '1093': 'sodiumMg', '1253': 'cholesterolMg',
  '1092': 'potassiumMg', '1087': 'calciumMg', '1089': 'ironMg', '1090': 'magnesiumMg',
  '1095': 'zincMg', '1162': 'vitaminCMg', '1114': 'vitaminDMcg', '1106': 'vitaminAMcg',
  '1178': 'vitaminB12Mcg',
};

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeBarcode(value) {
  return String(value || '').replace(/\D/g, '').replace(/^0+/, '') || '0';
}

function safeBrand(value) {
  const values = Array.isArray(value) ? value : String(value || '').split(',');
  return values.map(item => String(item || '').replace(/^[a-z]{2,3}:/i, '').trim()).filter(Boolean).join(', ');
}

function sourceDetails(dataType = '') {
  const kind = String(dataType || '').toLowerCase();
  if (kind.includes('foundation') || kind.includes('sr legacy')) return { source: 'USDA FoodData Central', sourceQuality: 'analytical', sourceLabel: 'USDA reference data' };
  if (kind.includes('branded')) return { source: 'USDA FoodData Central', sourceQuality: 'label', sourceLabel: 'USDA branded record' };
  if (kind.includes('survey') || kind.includes('fndds')) return { source: 'USDA FoodData Central', sourceQuality: 'survey', sourceLabel: 'USDA survey food' };
  return { source: 'USDA FoodData Central', sourceQuality: 'usda', sourceLabel: 'USDA food record' };
}

function amountToTarget(key, value, unitName = '') {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const unit = String(unitName || '').toLowerCase().replace('μ', 'µ');
  if (key === 'calories') {
    if (unit === 'kj') return n / 4.184;
    return n;
  }
  if (['protein', 'carbs', 'fat', 'fiber', 'sugar', 'saturatedFat'].includes(key)) {
    if (unit === 'mg') return n / 1000;
    if (unit === 'µg' || unit === 'mcg') return n / 1000000;
    return n;
  }
  if (['sodiumMg', 'cholesterolMg', 'potassiumMg', 'calciumMg', 'ironMg', 'magnesiumMg', 'zincMg', 'vitaminCMg'].includes(key)) {
    if (unit === 'g') return n * 1000;
    if (unit === 'µg' || unit === 'mcg') return n / 1000;
    return n;
  }
  if (['vitaminDMcg', 'vitaminAMcg', 'vitaminB12Mcg'].includes(key)) {
    if (unit === 'mg') return n * 1000;
    if (unit === 'g') return n * 1000000;
    return n;
  }
  return n;
}

export function mapFdcFood(raw = {}) {
  const dataType = raw.dataType || raw.data_type || '';
  const per100g = Object.fromEntries(NUTRIENTS.map(n => [n.key, null]));
  const seen = new Set();
  for (const item of raw.foodNutrients || raw.food_nutrients || []) {
    const nutrient = item.nutrient || {};
    const id = String(item.nutrientId ?? item.nutrientNumber ?? nutrient.id ?? nutrient.number ?? '');
    const key = FDC_NUTRIENT_IDS[id];
    if (!key) continue;
    const unitName = item.unitName || nutrient.unitName || item.unit_name || '';
    const value = item.amount ?? item.value;
    const converted = amountToTarget(key, value, unitName);
    if (converted === null) continue;
    // FDC has kcal and kJ energy rows. Prefer the explicitly-kcal value.
    if (key === 'calories' && String(unitName).toLowerCase() === 'kj') continue;
    if (!seen.has(key) || key !== 'calories') per100g[key] = converted;
    seen.add(key);
  }
  const brand = raw.brandOwner || raw.brandName || raw.brandOwnerName || raw.brand_owner || '';
  const gtin = raw.gtinUpc || raw.gtin_upc || '';
  const servingValue = number(raw.servingSize ?? raw.serving_size);
  const servingUnit = String(raw.servingSizeUnit || raw.serving_size_unit || '').toLowerCase();
  let servingGrams = null;
  if (servingValue !== null) {
    if (!servingUnit || servingUnit === 'g' || servingUnit === 'gram' || servingUnit === 'grams') servingGrams = servingValue;
    else if (servingUnit === 'oz' || servingUnit === 'ounce' || servingUnit === 'ounces') servingGrams = servingValue * 28.349523125;
    else if (['ml', 'mlt', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(servingUnit)) servingGrams = servingValue;
  }
  const name = raw.description || raw.foodName || raw.food_name || 'USDA food';
  const base = sourceDetails(dataType);
  const servingLabelUnit = ['ml', 'mlt', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(servingUnit) ? 'mL' : servingUnit || 'g';
  return {
    id: `usda-${raw.fdcId ?? raw.fdc_id ?? normalizeBarcode(gtin)}`,
    externalId: raw.fdcId ?? raw.fdc_id ?? null,
    barcode: String(gtin || ''),
    name: String(name).trim(),
    brand: String(brand).trim(),
    per100g: cleanPer100g(per100g),
    servingGrams: servingGrams && servingGrams > 0 ? servingGrams : null,
    servingDescription: servingValue ? `${servingValue} ${servingLabelUnit}` : '',
    densityGPerMl: 1,
    dataType,
    ...base,
    sourceUrl: raw.fdcId ? `https://fdc.nal.usda.gov/food-details/${raw.fdcId}/nutrients` : '',
    estimatedFields: [],
    verified: false,
  };
}

function getOffNutrient(nutrients, keys) {
  for (const key of keys) {
    const value = numOrNull(nutrients?.[`${key}_100g`]);
    if (value !== null) return { value, unit: nutrients?.[`${key}_unit`] || '' };
  }
  return null;
}

function offMassToMg(entry, fallbackUnit = 'g') {
  if (!entry) return null;
  const unit = String(entry.unit || fallbackUnit).toLowerCase().replace('μ', 'µ');
  if (unit === 'mg') return entry.value;
  if (unit === 'µg' || unit === 'mcg') return entry.value / 1000;
  if (unit === 'g') return entry.value * 1000;
  return entry.value < 10 ? entry.value * 1000 : entry.value;
}

function offMassToMcg(entry, fallbackUnit = 'µg') {
  if (!entry) return null;
  const unit = String(entry.unit || fallbackUnit).toLowerCase().replace('μ', 'µ');
  if (unit === 'g') return entry.value * 1000000;
  if (unit === 'mg') return entry.value * 1000;
  if (unit === 'µg' || unit === 'mcg') return entry.value;
  return entry.value;
}

function offServingGrams(product) {
  const text = String(product.serving_size || '');
  const match = text.match(/([0-9]+(?:[.,][0-9]+)?)\s*(kg|g|mg|oz|ounce|lb|ml)\b/i);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  const unit = match[2].toLowerCase();
  if (unit === 'kg') return value * 1000;
  if (unit === 'mg') return value / 1000;
  if (unit === 'oz' || unit === 'ounce') return value * 28.349523125;
  if (unit === 'lb') return value * 453.59237;
  return value;
}

export function mapOffProduct(product = {}) {
  const n = product.nutriments || {};
  const per = Object.fromEntries(NUTRIENTS.map(item => [item.key, null]));
  const estimatedFields = [];
  per.calories = getOffNutrient(n, ['energy-kcal', 'energy-kcal_value'])?.value ?? null;
  if (per.calories === null) {
    const energy = getOffNutrient(n, ['energy-kj', 'energy']);
    if (energy) { per.calories = energy.value / 4.184; estimatedFields.push('calories converted from kJ'); }
  }
  const pick = (target, keys) => { per[target] = getOffNutrient(n, keys)?.value ?? null; };
  pick('protein', ['proteins', 'protein']);
  pick('carbs', ['carbohydrates', 'carbohydrate']);
  pick('fat', ['fat', 'total-fat']);
  pick('fiber', ['fiber', 'fibre']);
  pick('sugar', ['sugars', 'sugar']);
  pick('saturatedFat', ['saturated-fat', 'saturated_fat']);

  const sodium = getOffNutrient(n, ['sodium']);
  if (sodium) per.sodiumMg = offMassToMg(sodium, 'g');
  else {
    const salt = getOffNutrient(n, ['salt']);
    if (salt) { per.sodiumMg = offMassToMg(salt, 'g') / 2.5; estimatedFields.push('sodium estimated from salt'); }
  }
  const cholesterol = getOffNutrient(n, ['cholesterol']);
  if (cholesterol) per.cholesterolMg = offMassToMg(cholesterol, cholesterol.unit || 'g');
  const potassium = getOffNutrient(n, ['potassium']); if (potassium) per.potassiumMg = offMassToMg(potassium, potassium.unit || 'g');
  const calcium = getOffNutrient(n, ['calcium']); if (calcium) per.calciumMg = offMassToMg(calcium, calcium.unit || 'g');
  const iron = getOffNutrient(n, ['iron']); if (iron) per.ironMg = offMassToMg(iron, iron.unit || 'g');
  const magnesium = getOffNutrient(n, ['magnesium']); if (magnesium) per.magnesiumMg = offMassToMg(magnesium, magnesium.unit || 'g');
  const zinc = getOffNutrient(n, ['zinc']); if (zinc) per.zincMg = offMassToMg(zinc, zinc.unit || 'g');
  const vitaminC = getOffNutrient(n, ['vitamin-c', 'vitamin_c']); if (vitaminC) per.vitaminCMg = offMassToMg(vitaminC, vitaminC.unit || 'g');
  const vitaminD = getOffNutrient(n, ['vitamin-d', 'vitamin_d']); if (vitaminD) per.vitaminDMcg = offMassToMcg(vitaminD, vitaminD.unit || 'µg');
  const vitaminA = getOffNutrient(n, ['vitamin-a', 'vitamin_a']); if (vitaminA) per.vitaminAMcg = offMassToMcg(vitaminA, vitaminA.unit || 'µg');
  const vitaminB12 = getOffNutrient(n, ['vitamin-b12', 'vitamin_b12']); if (vitaminB12) per.vitaminB12Mcg = offMassToMcg(vitaminB12, vitaminB12.unit || 'µg');

  const name = product.product_name || product.product_name_en || product.generic_name || 'Packaged food';
  return {
    id: `off-${String(product.code || product.id || '')}`,
    externalId: String(product.code || product.id || ''),
    barcode: String(product.code || ''),
    name: String(name).trim(),
    brand: safeBrand(product.brands),
    per100g: cleanPer100g(per),
    servingGrams: offServingGrams(product),
    servingDescription: String(product.serving_size || ''),
    densityGPerMl: 1,
    dataType: 'Open Food Facts product',
    source: 'Open Food Facts',
    sourceQuality: 'community',
    sourceLabel: 'Community product data',
    sourceUrl: product.code ? `https://world.openfoodfacts.org/product/${encodeURIComponent(product.code)}` : '',
    ingredients: product.ingredients_text || '',
    estimatedFields,
    verified: false,
  };
}

function requestOptions(contact = '') {
  const suffix = contact ? ` (${contact})` : ' (personal use)';
  return { headers: { 'X-User-Agent': `NourishLog/1.0${suffix}`, 'Accept': 'application/json' } };
}

export async function searchUsda(query, { apiKey = FDC_DEMO_KEY, dataType = ['Foundation', 'SR Legacy', 'Survey (FNDDS)'], pageSize = 20 } = {}) {
  const params = new URLSearchParams({ api_key: apiKey || FDC_DEMO_KEY, query: String(query).trim(), pageSize: String(pageSize) });
  if (dataType?.length) params.set('dataType', dataType.join(','));
  const response = await fetch(`${FDC_BASE}/foods/search?${params.toString()}`);
  if (!response.ok) {
    if (response.status === 429) throw new Error('USDA search is temporarily rate-limited. Add a free personal FoodData Central key in Settings or try again later.');
    if (response.status === 403) throw new Error('USDA rejected this API key. Check the free key in Settings.');
    throw new Error(`USDA search failed (${response.status}).`);
  }
  const json = await response.json();
  return (json.foods || []).map(mapFdcFood);
}

export async function getUsdaFood(fdcId, { apiKey = FDC_DEMO_KEY } = {}) {
  const response = await fetch(`${FDC_BASE}/food/${encodeURIComponent(fdcId)}?api_key=${encodeURIComponent(apiKey || FDC_DEMO_KEY)}`);
  if (!response.ok) {
    if (response.status === 429) throw new Error('USDA detail lookup is rate-limited. Try later or add a free key in Settings.');
    throw new Error(`Could not retrieve the full USDA nutrient panel (${response.status}).`);
  }
  return mapFdcFood(await response.json());
}

export async function searchOpenFoodFacts(query, { contact = '', limit = 16 } = {}) {
  const text = String(query || '').trim();
  if (!text) return [];
  const safeLimit = Math.max(1, Math.min(24, Math.floor(Number(limit) || 16)));
  const url = new URL(`${OFF_SEARCH_BASE}/search`);
  url.searchParams.set('q', text);
  url.searchParams.set('page', '1');
  url.searchParams.set('page_size', String(safeLimit));
  url.searchParams.set('langs', 'en');
  url.searchParams.set('fields', 'code,product_name,product_name_en,generic_name,brands,quantity,serving_size,nutriments,ingredients_text');
  const response = await fetch(url, requestOptions(contact));
  if (!response.ok) {
    if (response.status === 429) throw new Error('Open Food Facts search is temporarily rate-limited. Wait a minute before searching again.');
    throw new Error(`Open Food Facts search failed (${response.status}).`);
  }
  const json = await response.json();
  if (!Array.isArray(json.hits)) throw new Error('Open Food Facts returned an unexpected search response. Try USDA search or add the food manually.');
  return json.hits.filter(p => p.product_name || p.product_name_en || p.generic_name).map(mapOffProduct);
}

export async function getOpenFoodFactsProduct(barcode, { contact = '' } = {}) {
  const fields = 'code,product_name,product_name_en,generic_name,brands,quantity,serving_size,nutriments,ingredients_text';
  const url = `${OFF_BASE}/api/v3/product/${encodeURIComponent(barcode)}.json?fields=${encodeURIComponent(fields)}`;
  const response = await fetch(url, requestOptions(contact));
  if (!response.ok) {
    if (response.status === 429) throw new Error('Open Food Facts barcode lookup is temporarily rate-limited.');
    throw new Error(`Open Food Facts barcode lookup failed (${response.status}).`);
  }
  const json = await response.json();
  if (json.status === 0 || !json.product) return null;
  return mapOffProduct(json.product);
}

export async function lookupBarcode(barcode, options = {}) {
  const digits = String(barcode || '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(digits)) throw new Error('Enter a valid 8–14 digit UPC/EAN barcode.');
  const off = await getOpenFoodFactsProduct(digits, options).catch(error => {
    if (error.name === 'TypeError') throw new Error('Could not reach Open Food Facts. Check your connection or add the product manually.');
    throw error;
  });
  if (off) return off;

  const branded = await searchUsda(digits, { apiKey: options.apiKey || FDC_DEMO_KEY, dataType: ['Branded'], pageSize: 10 });
  const exact = branded.find(item => item.barcode && normalizeBarcode(item.barcode) === normalizeBarcode(digits));
  if (exact) return getUsdaFood(exact.externalId, { apiKey: options.apiKey || FDC_DEMO_KEY });
  return null;
}

export function barcodeMatches(a, b) { return normalizeBarcode(a) === normalizeBarcode(b); }
