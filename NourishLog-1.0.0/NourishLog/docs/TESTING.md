# Testing status

## Automated checks completed

Run from the project root:

```sh
npm test
npm run check
```

The current deterministic Node suite covers:

- portion scaling and unit conversions;
- unknown nutrients and suppression of partial totals;
- resting-energy, maintenance, activity adjustments, and adolescent cut/bulk safeguards;
- CSV quoting, activity distance units, workout calories versus daily calories, and empty template rows;
- USDA nutrient-ID mapping and millilitre serving sizes;
- Open Food Facts nutrient conversion and the Search-a-licious request/result shape.

The current suite passes **18 tests**; `npm run check` validates JavaScript syntax for the app modules and service worker. A headless Chrome mobile-viewport smoke test also completed: PWA shell and service worker loaded, no horizontal overflow/runtime errors, custom food creation and half-serving diary logging produced 75 kcal, Search-a-licious returned packaged-food results, and the cached app plus saved food reloaded offline. A second Chrome smoke test confirmed the new-profile prompt and that a mixed known/unknown calorie day withholds the total while showing a 75 kcal known subtotal.

Separate live API checks successfully queried USDA (including branded servings), Open Food Facts barcode/product endpoints, and Search-a-licious for `banana`. The USDA shared demo key was rate-limited during a later browser search; the UI showed the limit message and suggests a free personal FoodData Central key. The legacy Open Food Facts text-search endpoint returned HTTP 503 during an earlier check; the implementation was moved to Search-a-licious. External API availability can vary and is not covered by deterministic tests.

## Not yet verified on a physical device

- The app has not yet been installed or exercised on the user's Galaxy A35.
- Camera barcode detection depends on Android/browser support for `BarcodeDetector`; manual UPC/EAN entry is the fallback.
- Google Health/Health Connect and Fitbit CSV exports vary. No real personal export was used in tests; inspect every import preview and verify units before saving.
- Headless Chrome verified cached-shell offline reload and an encrypted backup/clear/restore round-trip, but not on a physical Android phone.
- There is no APK and no live Fitbit OAuth or direct Health Connect integration.

## Suggested A35 smoke checklist

1. Install the HTTPS PWA in Chrome and open it once while online.
2. Create a custom food from a known nutrition label; enter values for one serving, set serving grams, and confirm the per-100-g preview.
3. Log a fraction or multiple of that serving; compare the displayed nutrients with a hand calculation.
4. Add a food with an unknown calorie value alongside a known food; confirm the app does not claim a complete calorie total or remaining-calorie count.
5. Save a recipe with only the ingredients actually consumed. Confirm no oil or sauce is inserted.
6. Import the generated daily CSV template with one real date and known metrics; confirm miles/metres handling and that workout calories do not become daily total calories.
7. Record two weights; check the chart and unit toggle.
8. Create an encrypted backup, close the app, restore to a test browser/origin, and verify data. Keep a destination backup before testing restore because restore replaces local records.
9. With the shell cached, turn off networking and reopen the PWA; verify saved foods, diary, recipes, activity, and weight. Confirm search explains that a connection is needed.
