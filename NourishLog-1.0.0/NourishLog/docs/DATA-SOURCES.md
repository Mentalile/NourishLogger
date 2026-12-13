# Food data, confidence, and privacy

## FoodData Central (USDA)

- **Use:** generic/reference foods by text search and branded-food detail lookup when an exact UPC/EAN match is found.
- **Cost:** USDA's public API has a free key signup; NourishLog defaults to the shared `DEMO_KEY`, which can be rate-limited. A personal free key can be saved in Settings on this device. No key is embedded in this source tree.
- **Data:** USDA FoodData Central reference and branded records. The app labels Foundation/SR Legacy as reference/analytical records and branded entries as label-derived records. They can still be incomplete, stale, or different from the current package.
- **Barcode:** FoodData Central search is text-based. NourishLog searches branded records and accepts only an exact normalized UPC/EAN match; it does not guess a product from a fuzzy match.
- **Privacy:** the search phrase or barcode and API key are sent to the USDA API. Diary rows, weight, profile, and activity records are not part of those requests.

## Open Food Facts

- **Use:** packaged-product barcode lookup and product-name search.
- **Cost:** public read APIs, no paid API or account required.
- **Data quality:** community-contributed. Nutrients may be missing, stale, or incorrect. Compare against the current package label. Search results are marked as community data.
- **Search endpoint:** full-text product search uses Open Food Facts' Search-a-licious endpoint. Search-a-licious is documented as beta and may be unavailable or change; NourishLog shows an error and lets you use USDA or a custom food instead. Product barcode detail is requested separately from Open Food Facts.
- **Rate limits and reuse:** Open Food Facts documents rate limits and asks clients to identify themselves. Its database/API data is under the Open Database License (ODbL); attribution and share-alike conditions apply when redistributing reused data. NourishLog does not bundle or redistribute the Open Food Facts database. Provider requests include `NourishLog/1.0` as the app identifier.
- **Privacy:** the typed search term or barcode is sent to Open Food Facts only when you submit a search or lookup. The app does not send saved foods, diary history, or other personal records.

## Local overrides and servings

- Search result nutrients are normalized to a per-100-gram model and scaled by the amount you log.
- A recorded serving size is used when the data provider supplies one. If not, the food-review screen explicitly uses a 100 g fallback for the serving option; grams remain available.
- Imported millilitre servings and mL portions use a stored density. Because exact density is usually unavailable, imported entries default to **1.00 g/mL as an approximation**. Prefer grams from the package when available, or correct density locally for dense foods, oils, and syrups.
- Missing nutrient values remain blank. If any logged item lacks a nutrient, NourishLog withholds the total for that nutrient rather than showing a partial total as complete. No cooking oil, sauce, or other unconsumed ingredient is inferred.
- Custom foods and corrections are stored locally and reused for future logs. Existing diary entries keep their original nutrient snapshot; changing a food does not silently rewrite history.
