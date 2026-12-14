# NourishLog

A private, offline-first food, activity, and weight journal built as a static Progressive Web App (PWA). It is designed for personal use on Android, including a Samsung Galaxy A35. There are no runtime packages, paid services, accounts, ads, analytics, or server-side health-data storage.

## Quick facts

- **Android delivery:** installable PWA; this project does not currently include a native APK.
- **Storage:** IndexedDB in the browser / installed PWA; it persists across browser restarts in the same browser profile and exact site origin. Settings offers a best-effort browser request for persistent storage. It does not sync across devices or browsers.
- **Offline:** the app shell, diary, saved foods, recipes, activity records, weight history, and calculations work offline after the first online load. New USDA/Open Food Facts queries need a connection.
- **Food data:** free USDA FoodData Central and Open Food Facts; see [data sources](docs/DATA-SOURCES.md).
- **Backups:** encrypted `.nlog` download (AES-GCM with a passphrase) or optional readable JSON/CSV exports. Upload backups to Drive manually; the app itself never uploads diary data.
- **Activity:** manual sessions and daily-summary CSV/JSON import. No live Fitbit OAuth or direct Health Connect bridge is included.
- **Adolescent safeguards:** automatic cut/bulk presets are disabled under 18; the calculator uses a maintenance target and shows a growth/recovery warning.

## Run locally for development

Requires Python 3 (or any static HTTP server). From this folder:

```sh
python3 -m http.server 8080 --bind 0.0.0.0
```

Open `http://localhost:8080` on that computer. Do not open `index.html` with `file://`: ES modules, IndexedDB, camera access, and service workers require a web origin. `localhost` is a secure context for local development. For installation on an Android phone, publish the static files to a free HTTPS origin as described in [installation](docs/INSTALL.md).

There are no build steps or npm runtime dependencies. To publish the static app on free GitHub Pages, see [GitHub Pages upload instructions](docs/GITHUB-PAGES.md). The GitHub-ready ZIP contains the files at the archive root; extract it before uploading. GitHub Pages requires a public repository on its free plan, so the source/site URL will be public; do not commit personal data.

## Tests

```sh
npm test
npm run check
```

The Node test suite covers food portion conversions, incomplete nutrient totals, energy and target calculations, adjustment/double-count handling, activity CSV parsing, workout-vs-daily calories, USDA/Open Food Facts nutrient mapping, and the Search-a-licious request shape. Live API availability varies and is not assumed by the deterministic tests.

## Privacy and accuracy

Food searches and barcode numbers are sent to the selected free food-data provider. Your diary, profile, weight, custom corrections, and activity logs are not sent by the app. IndexedDB is local browser storage, not app-level encryption; protect access to the device/browser. Browser storage is not a substitute for backups: uninstalling the PWA, clearing site data, changing browser, or changing the hosting origin can make prior records unavailable. Keep an encrypted backup somewhere you control.

Database entries can be incomplete or wrong. Missing nutrient values remain unknown; mixed complete/incomplete totals are withheld rather than shown as an exact subtotal. Compare packaged-food records with the current package label, and use **Correct nutrition** to save a local override. No oil, sauce, or other ingredient is inserted into a recipe automatically.

NourishLog is a personal journal, not medical advice or a substitute for a clinician or registered dietitian. Maintenance and activity numbers are estimates, not measured expenditure.

## Project files

- `index.html`, `styles.css`, `app.js` — UI and interactions
- `db.js` — IndexedDB, local settings, and backup storage
- `nutrition.js` — nutrient math, estimates, and activity calculations
- `food-api.js` — USDA / Open Food Facts lookups and nutrient mapping
- `activity-import.js` — daily summary CSV/JSON parser and CSV template
- `service-worker.js`, `manifest.webmanifest`, `assets/` — install/offline shell
- `tests/` — deterministic tests
- `docs/` — installation, privacy, sources, and testing notes
