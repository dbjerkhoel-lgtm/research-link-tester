# research-link-tester

A small web app for checking one business research link at a time. Paste an address, choose **Test link**, and review what a visitor sees on desktop and phone.

- Live app: [research link tester](https://3fqv6qd388mj.ample.run)
- Private repository: [dbjerkhoel-lgtm/research-link-tester](https://github.com/dbjerkhoel-lgtm/research-link-tester)

## What it does

The server opens the address in real Playwright Chromium with JavaScript enabled. Desktop and phone use fresh, separate browser contexts at **1440 × 1000** and **390 × 844** CSS pixels. Each visit waits for network idle, performs bounded scrolling to activate lazy content, and waits again before capturing the page. If loading or settling fails, the result says the check was incomplete. There is no raw HTML or text-only fetch fallback.

Results include the address reached, page title, check time, desktop and phone screenshots, and text that the visibility checks determine was actually displayed. HTTP responses and browser diagnostics remain available in **Details for a developer**. The copyable report includes the plain-language findings and a developer appendix; screenshot pixels are shown in the app rather than embedded in the text copy.

The checks look for cross-domain destinations, explicit parked or for-sale messages, unfinished sample wording, visible errors, missing content, and past dates presented as current or upcoming. Recognizable labels describing the page as an example, preview, sample, demo, placeholder, or template—and requests not to send payment—produce **Needs a human look**, quoting the visible wording. Hidden source text is not used as page evidence.

The two verdicts are **Looks clean** and **Needs a human look**, each with a reason. These come from browser observations and rules, with no AI model calls or AI judgment about the business. There are no accounts, saved reports, report history, or database. The app keeps results in memory for the current request and page; it does not log submitted addresses, reports, or screenshots. A small in-memory rate counter is separate from report data.

## Run locally

Use Node.js **22 or newer** and npm. The current Ample service uses Node.js 24. Run these commands from the repository root.

PowerShell:

```powershell
npm ci
npx playwright install --with-deps --no-shell chromium
$env:PUBLIC_ORIGIN = 'http://localhost:3000'
npm start
```

Open [the local app](http://localhost:3000). In another terminal, run the tests from the same directory:

```powershell
npm test
```

Linux:

```sh
npm ci
npx playwright install --with-deps --no-shell chromium
PUBLIC_ORIGIN=http://localhost:3000 npm start
```

Installing Chromium's Linux system dependencies may require elevated package-install permissions. Install the browser before running `npm test`; the tests include real Chromium visits to local fixture pages.

`PORT` defaults to `3000`. Set `PUBLIC_ORIGIN` to the address used to open the app. `PLAYWRIGHT_BROWSERS_PATH` is optional; if set, use the same value when installing Chromium, starting the app, and running tests. The service user must be able to read that browser installation. No API key is required.

## Project structure

| Path | Purpose |
| --- | --- |
| `server.mjs` | Node HTTP server, static files, single-test lock, request checks, and rate counter. |
| `lib/renderer.mjs` | Chromium visits, settling, screenshots, and render health checks. |
| `lib/proxy.mjs` | URL validation and a browser proxy that checks DNS answers and pins public destination IPs. |
| `lib/visible.js` | Bounded extraction of text from visible page elements and embedded frames. |
| `lib/analyze.mjs` | Evidence-based issue rules, domain comparison, and the copyable report. |
| `lib/presentation.mjs` | Plain-language explanations and the developer appendix. |
| `public/` | Vanilla JavaScript, HTML, and the charcoal/smoke/ember stylesheet. |
| `test/` | Browser, network policy, analysis, presentation, and frontend contract tests. |
| `package-lock.json` | Exact npm dependency versions for `npm ci`. |

The server uses ES modules and Node's built-in HTTP APIs. Runtime packages are `playwright`, `ipaddr.js`, and `tldts`. There is no frontend framework or separate production build step: `npm start` runs the source directly.

## Limits and interpretation

- Only public HTTP and HTTPS pages on standard ports 80 and 443 are accepted. Addresses with embedded credentials and private or reserved destinations are blocked. Browser connections, including page resources, pass through the checked proxy.
- One test runs at a time per server process. The current code bounds each screen-size visit at 55 seconds and the browser's proxy traffic budget at 64 MiB for a test.
- Screenshots and lazy-load scrolling stop at the first 12,000 vertical pixels. Text extraction is bounded at 80,000 characters and 50,000 nodes per frame traversal, with at most 25 embedded frames inspected. Limits and incomplete results are reported.
- Visibility extraction is heuristic. Clipping, overlapping layers, unusual layouts, inaccessible frames, or content that appears later can make the text inventory incomplete. Use the screenshots as the visual reference.
- Words inside images, video, canvas drawings, or closed shadow roots are not read automatically. There is no OCR.
- The app does not sign in, dismiss consent banners by clicking, submit forms, make payments, or try important business actions. It blocks popups and downloads. A page opening successfully does not establish that its checkout or other actions work.
- Business identity and ambiguous date context need a person. A URL alone cannot establish that the page belongs to the intended business. An old copyright year by itself is not treated as a stale page.

## Current Ample deployment

The live app runs as a supervised Node service on an Ample Linux server. The managed deployment attempt did not complete the required platform setup, so the working deployment was prepared manually: app files and npm dependencies were installed on the server, Chromium and its OS libraries were installed there, and the service was started with the app directory and `npm start`.

The live service depends on that server's browser installation and system libraries as well as the repository files. A source upload alone is not a complete replacement for that setup. Keep the browser path consistent with the service environment, reinstall the matching Chromium version when Playwright changes, and restart the supervised service after updating its files. Set `PUBLIC_ORIGIN` to the deployed app address. No automatic GitHub deployment is configured by this repository.

## Working on the app

Make changes locally and run `npm test` before finishing. Keep `package.json` and `package-lock.json` together when dependencies change. When work is finished, review the changes, commit them, and push them to the private repository. Deploying is a separate step and requires explicit approval; verify the live browser flow after an approved deployment.

Keep environment files, credentials, `node_modules`, downloaded browsers, captured reports, screenshots, and other local capture artifacts out of Git. The repository is for the application source, tests, documentation, and dependency lockfile.
