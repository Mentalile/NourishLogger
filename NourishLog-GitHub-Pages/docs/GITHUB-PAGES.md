# Upload NourishLog to GitHub and publish with free GitHub Pages

NourishLog is a plain static site: no build step, server, paid API, database account, or secret is required. GitHub Pages hosting on GitHub Free uses a **public** repository. That means the source files and site URL are public; the app does not publish your journal records. Keep all personal backups and exports out of the repository.

## Upload the files (not the ZIP as a website)

The GitHub-ready archive has the project files at its top level. GitHub does not unpack an uploaded `.zip` into a Pages site, so extract it on your PC first.

### Easiest reliable way: GitHub Desktop

1. On GitHub, create an **empty public repository** named `NourishLog`. Do not add a README, license, or `.gitignore` there; this package already has them.
2. Install GitHub Desktop if it is not already on your PC, sign in, and clone the new repository to your computer.
3. Extract `NourishLog-GitHub-Pages.zip`.
4. Copy **everything inside the extracted folder** into the cloned repository's root. `index.html`, `app.js`, `manifest.webmanifest`, `service-worker.js`, and `assets/` should sit directly at the root (not inside another `NourishLog/` subfolder).
5. GitHub Desktop will list the added files. Commit to `main`, then choose **Push origin**.
6. On GitHub, open the repository's **Settings → Pages**. Under **Build and deployment**, select **Deploy from a branch**, choose branch `main` and folder `/ (root)`, then save.
7. Wait for the Pages deployment to finish. Open the URL shown on the Pages settings screen (usually `https://YOUR-USERNAME.github.io/NourishLog/`). The page title should be NourishLog.

### GitHub website upload

You can use **Add file → Upload files** instead if your browser preserves folders when dropping them. Upload the *contents* of the extracted archive so `index.html` is at the repository root, then commit to `main`. Hidden dotfiles such as `.gitignore` and `.nojekyll` may be hidden by file pickers; GitHub Desktop is the more reliable upload path.

## Test on PC and Android

- **PC:** open the published HTTPS URL in Chrome or Edge. Search, diary, settings, charts, import/export, and local persistence can all be tested from the desktop browser.
- **Galaxy A35:** open the *same published URL* in Chrome. Load it once online; then use Chrome's menu → **Install app** (or **Add to home screen → Install**). Camera barcode detection depends on browser support; manual barcode entry remains available.
- All JavaScript, CSS, icons, manifest, and the service worker use relative URLs. They are designed to work from the repository subpath (for example `/NourishLog/`) used by project Pages sites.
- Once hosted, the service worker caches the application shell for offline use. Food-data searches still need internet. Visit the site online after a code update to receive the new version.

## Important data/origin behavior

IndexedDB persists across browser restarts **in the same browser profile and exact site origin**. It does not sync between your PC and A35, between Chrome and Samsung Internet, or between the temporary Arena preview and the final GitHub Pages address. Use the app's encrypted `.nlog` backup and restore if you want to move your test journal to another device or origin. Restore replaces that browser's current NourishLog data, so make a backup first.

Do not commit a USDA API key, health records, CSV exports, or `.nlog` backups. `.gitignore` excludes the normal backup/export filenames, but it is still your responsibility to check what you upload. The app itself saves its optional USDA key in local browser storage, not in these project files.
