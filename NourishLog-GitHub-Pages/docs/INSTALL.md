# Installation and first run (Samsung Galaxy A35 / Android)

NourishLog is an installable **PWA**, not a native APK. It costs nothing to install. The app needs a secure HTTPS address for service workers, camera barcode scanning, Web Crypto backups, and Chrome's install experience. A `file://` copy will not work as an installable app.

## 1. Put the static files on a free HTTPS site

A straightforward no-cost option is GitHub Pages from a **public** repository:

1. Create a GitHub account if needed, then create a new **public** repository (for example, `NourishLog`). GitHub Pages on the Free plan requires a public repository.
2. Upload the **contents** of the NourishLog project folder to the repository root. Do not upload this source ZIP as the only file, and do not put personal diary exports, backups, API keys, or health data in the repository.
3. In the repository, open **Settings → Pages**. Choose deployment from the `main` branch and the repository root (`/`), then save.
4. Wait for GitHub Pages to publish the site. Open the Pages URL shown there. It should begin with `https://` and load `index.html`.
5. Leave the PWA files together at the same relative paths: `manifest.webmanifest`, `service-worker.js`, `app.js`, `db.js`, `nutrition.js`, `food-api.js`, `activity-import.js`, `styles.css`, and the `assets/` folder. This project uses relative URLs and supports a repository subpath.

**Important:** a GitHub Pages site is public. This makes the app's code and URL public, but NourishLog does not put your diary or weight data on that site. All personal records stay in the browser's local IndexedDB. Never add a personal backup or secret to the published repository. A USDA FoodData Central API key is optional and can be entered later in Settings; it is stored locally in this browser.

You can use another free static HTTPS host instead, provided it does not require a paid plan, trial, or payment card. No server or database is needed.

## 2. Install it in Chrome on Android

1. On the Galaxy A35, open **Chrome** and visit the HTTPS Pages URL.
2. Let the page finish loading once while online. This downloads the application shell and registers offline caching.
3. Tap Chrome's **⋮** menu, then choose **Install app** (or **Add to home screen → Install**, depending on Chrome's wording/version). Confirm the prompt.
4. Open **NourishLog** from the app drawer or home screen. Set your age and current weight in Settings; height is optional. Choose a reasonable display unit and goal.
5. Try Foods → **Custom food / barcode** to transcribe a package label or scan/enter a product barcode. Review the source and serving grams before logging.

Use Chrome for the most predictable PWA install and barcode-camera support. If the install option is absent, check that the page is HTTPS, the files are at the expected paths, and the browser has loaded the page at least once. Manual barcode entry is always available if camera detection is missing or unsupported.

## 3. Offline use and updates

After the first successful online load, NourishLog caches the UI and scripts. Saved records, foods, recipes, manual calculations, and diary entries can then be used offline. New USDA and Open Food Facts searches require internet; no database results are faked while offline. The barcode camera may be available offline, but looking up the scanned code still needs internet.

When the published source is updated, open the site online once to receive the update. If an old version remains after publishing, close and reopen the app or clear the site's cached files in Chrome. Do not clear **site data** unless you have a backup; site data also contains the local journal.

## 4. Back up privately to Google Drive

Backups are deliberately **manual**; NourishLog has no Drive sign-in and does not upload anything automatically.

1. In NourishLog, open **Settings → Private data & backups → Create encrypted backup**.
2. Choose a passphrase of at least eight characters, confirm it, and download the `.nlog` file.
3. In the Android **Files** app or Google Drive app, locate the downloaded file and upload it to a private Drive folder. Store the passphrase separately; a lost passphrase cannot be recovered.
4. To move records to another browser/device, first install the app at the same HTTPS origin, then open **Restore a NourishLog backup** and select the `.nlog` file and passphrase. Restore replaces all NourishLog records in that browser, so export a backup of the destination first if it already has records.

Encrypted backups contain profile/settings and personal food, diary, weight, and activity records. Do not upload the readable `.json` or `.csv` exports unless you are comfortable with their contents being readable by anyone who can access that file. The source archive uploaded to Drive contains app code only, not your health records.

## 5. Import activity summaries

NourishLog can import CSV or JSON **daily summary** files locally. For a predictable test, use Activity → **Import file** → **Download CSV template**, fill in the real date and only values you know, then import and review the preview before saving. Use `distance_km` for kilometres; `distance_miles` is converted to kilometres; ambiguous `distance` fields are interpreted as kilometres. Do not import minute-by-minute cumulative samples as daily summaries.

Google Health / Fitbit exports vary by account and format. Extract a ZIP before selecting supported CSV/JSON files. Health Connect scheduled exports are ZIP backup/restore files; this PWA does not parse that ZIP or read Health Connect directly. A native Android permission bridge would be needed for live Health Connect reads. The retired Fitbit Web API is not used.

## Privacy/storage reminder

Local records are stored in IndexedDB and normally remain after closing/reopening the browser, but they belong to this browser profile and exact site origin. Chrome and Samsung Internet have separate storage; a different hostname or GitHub repository URL also has separate storage. In Settings, you can ask the browser for persistent-storage protection; the browser may decline, and this cannot prevent a user from clearing site data. If Chrome is removed, site data is cleared, or the site origin changes, records may no longer be available there. IndexedDB is not encrypted by NourishLog itself, so protect access to your phone/computer. Use encrypted backups to move or preserve data.
