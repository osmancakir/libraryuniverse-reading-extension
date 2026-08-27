---
name: store-release
description: Publish a new version of the "Word in Context" extension to the Chrome Web Store — capture live 1280x800 store screenshots by driving the real dev build against a local Library Universe server, refresh the listing copy, and run the release checklist. Use when preparing a Web Store submission, regenerating store assets or screenshots, or updating the store description.
---

# Word in Context — Chrome Web Store release

Two jobs: **capture the screenshots** (automated, but needs you to pair once)
and **run the release checklist** (partly manual, in the dashboard).

Store item id: `efofahfbkmepmbelmlakmbpjdpokieco` — always upload to the existing
item. Installations follow that id and Chrome updates them automatically.

---

## Part 1 — Screenshots

### What you do first

The automation launches its **own** Chromium with the dev build loaded. You do
not need to touch your everyday Chrome, and nothing here reads your keychain or
types your password — you log in by hand in the window it opens.

1. **Start the webapp** on port 3000:
   ```sh
   cd ../libraryuniverse_webapp && npm run dev
   ```
   The explanations come from this server, so it must be reachable and its
   `OPENAI_API_KEY` must work. Nothing is captured without it.

2. **Build the dev extension** (the release build has no dev origin form, so it
   cannot be pointed at localhost):
   ```sh
   npm run build:dev
   ```

3. **Know which account you will use.** It should have real reader data —
   several readings with words saved against them. An account with an empty
   `/reader` makes shot 3 worthless. `librarian` is the usual one; the seeded
   `kody` / `kodylovesyou` exists but has no extension data.

### Run it

```sh
node .claude/skills/store-release/capture.cjs          # all five shots
node .claude/skills/store-release/capture.cjs 2        # re-do just shot 2
node .claude/skills/store-release/capture.cjs 1 4      # shots 1 and 4
```

A window opens. **On the first run only**, it stops and asks you to:

1. Click **Connect Library Universe** on the settings page
2. Log in and **approve the pairing**

It waits 20 minutes, then captures on its own. The browser profile is kept in
`$TMPDIR/wic-store-capture-profile`, so later runs skip the pairing entirely —
which is what makes iterating on one shot cheap. Delete that directory to force
re-pairing.

Output: `assets/store/new/*.png`, all 1280x800.

### The five shots

| # | Page | Shows |
|---|---|---|
| 1 | German Wikipedia, *wirkte* | A foreign page explained in the reader's language |
| 2 | Marginalia, *margin* | The sense that fits THIS sentence first, others after |
| 3 | `/reader` | Words filed under the page they were read on |
| 4 | Settings | The account, the quota, and the language setting |
| 5 | Settings | The same page as a fresh install sees it, before pairing |

Shot 2 is the one that argues for the product. Pick words with **two or three**
senses — the card caps its sense list at `340px` with an inner scrollbar
(`content.js`), so a four-sense word is clipped wherever it sits.

### Gotchas already handled — do not "fix" these

- **`#wic-extension-root` is a 0x0 shadow-DOM anchor.** The card floats inside
  a closed shadow root. Playwright's default `waitForSelector` waits for
  *visible* and will always time out. Use `state: 'attached'`.
- **Scrolling hides the card.** `content.js` binds `hideCard` to `scroll`. All
  scrolling and all DOM cleanup must happen *before* the selection is made.
- **`lift` is positive to move the word up the frame.** Positive scrolls the
  page down. Backwards clips the card off the bottom.
- **Select whole words in prose.** A plain `indexOf` matches `margin` inside
  `marginalia`, and captions make poor context. The script requires a word
  boundary, a `<p>` ancestor, and 80+ characters of surrounding text.
- **Wikipedia's fundraising banner** can eat half the frame, and the 2022 skin's
  Appearance panel clutters the right. Both are removed before selecting.
- **Dev overlays** (Tailwind breakpoint badge, router devtools) are hidden on
  the reader shot.
- **The connected email and account name are redacted** to `you@example.com`
  and "Connected as reader". Store listings are public, and the paired
  account's own name is printed in full on the settings page.
- **`details.advanced`** — the dev-only server-address block — is hidden before
  the settings shot, since the release build strips it anyway.
- **Shot 5 does not really disconnect.** Clicking Disconnect revokes the token
  server-side, which would cost every later run its pairing. The stored
  connection is lifted out of `chrome.storage.local`, the page is shot, and it
  is put back — local storage is all the page consults, so what it renders
  meanwhile is what a fresh install renders.
- **The settings page is shot at 1600x1000, then scaled to 1280x800.** Its
  content is ~1000px tall at store width, so no scroll position shows all of it:
  scrolling far enough to reach the footer rows cuts "STEP 01" off the top.
  1600x1000 is the same 1.6 aspect, fits the page with no scrollbar, and `shot()`
  resamples it down with `sips`. Do not "simplify" this back to a scroll offset.

### Check before shipping

- **Surrounding text.** A clean card on a grim paragraph is unusable. A Georges
  Perec article put "concentration camp" and "the Holocaust" in frame. Read the
  whole tile, not just the card.
- **Reader titles are real and public once uploaded.** Shot 3 shows actual
  reading titles. Confirm none are personal.
- **Pairing overwrites `explanationLanguage`.** `pair.tsx` writes the language
  from its form on every approval, and that setting also governs the Reader
  page. Check the account's language afterwards and restore it if it moved.

---

## Part 1b — Promo tiles

The listing also takes two promotional images, both **JPEG or 24-bit PNG with
no alpha channel** — the store rejects an RGBA PNG without saying why:

| Asset | Size | File |
|---|---|---|
| Small promo tile | 440x280 | `assets/store/promo/small-promo-440x280.png` |
| Marquee promo tile | 1400x560 | `assets/store/promo/marquee-1400x560.png` |

Unlike the screenshots these are drawn, not captured — the card in them is the
same markup and the same tokens as `content.js` renders, on Library Black:

```sh
node .claude/skills/store-release/promo/render.cjs           # both
node .claude/skills/store-release/promo/render.cjs marquee   # just one
```

Edit `promo/small.html`, `promo/marquee.html`, or the shared `promo/base.css`
and re-run. Notes on the two:

- **Shot at 3x and resampled down.** The serif breaks up at 440px wide if it is
  rendered at 1x. The script deletes the 3x intermediate afterwards.
- **The small tile is read at its real size**, in a grid of other tiles. It
  carries the name, one line, and a single sense — nothing that needs zooming.
- **The marquee's page is prose written for the tile**, not a real article, so
  no site's chrome or licence is in frame. The card overlaps it the way it
  really lands beside a selection, which is why the paragraph reads as
  fragments to the right of the card. That is the product, not a mistake.
- **Keep the marquee's title clear of the edges.** The store crops this one at
  several ratios.

---

## Part 2 — Release checklist

### Before the dashboard

1. **Bump the version in both `manifest.json` and `package.json`.** The build
   refuses to package mismatched versions. One to four integers, no prerelease
   suffix: `0.5.1`, never `0.5.1-beta`.

2. **Update the summary if the product changed.** The store's "Summary from
   package" is read from `manifest.json`'s `description` — **max 132
   characters**. Changing it means rebuilding the zip.

3. **Update the long description** in `assets/store/LISTING.md`, then paste it
   into the dashboard. Brand voice is in `docs/brand-design.md`: calm, precise,
   no "master German fast!".

4. **Test and build:**
   ```sh
   npm test
   npm run build:release
   ```
   The release build fails on a localhost host permission or dev-only code. It
   writes `dist/word-in-context-<version>.zip` — upload that, never the repo
   directory.

5. **Ship the server first.** Update `CHROME_EXTENSION_LATEST_VERSION` in
   `libraryuniverse_webapp/app/utils/extension.ts` and deploy. It deploys on
   push to `main`. New extension features that read from the server — the
   language list is served from `/resources/extension/session` — break if the
   extension ships first.

6. **Check the permissions diff.** New permissions in `manifest.json` trigger a
   slower review and need justification:
   ```sh
   diff <(unzip -p dist/word-in-context-<prev>.zip manifest.json) \
        <(unzip -p dist/word-in-context-<new>.zip manifest.json)
   ```

### In the dashboard

Left sidebar, **Package** — not Store listing. Submitting from Store listing
without uploading first re-submits the old package.

1. **Package** → Upload new package → the rebuilt zip
2. **Store listing** → paste the description, replace the screenshots (max 5)
   and the two promo tiles from `assets/store/promo/`
3. **Submit for review**

### After it is published

- Leave `CHROME_EXTENSION_MINIMUM_SUPPORTED_VERSION` on an older release until
  Web Store analytics show the rollout has reached users.
- `CHROME_EXTENSION_ALLOW_LEGACY_CLIENTS` can be turned off once pre-0.4.0
  installations have had a full automatic-update window. 0.4.0 was the first
  release that reports its version.
- Consider tagging the release in git — the repo has no tags, so older versions
  are identifiable only by their zips.

---

## Reference

- `scripts/build-extension.mjs` — dev and release packaging, and the guards
- `README.md` — "Publishing build" has the canonical version rules
- `app/utils/extension.ts` (webapp) — the version constants and the store URL
- `app/utils/extension.server.ts` (webapp) — the extension id allowlist. Unset
  means "any well-formed id", which is why local dev pairs without configuration
  and why production must always set `CHROME_EXTENSION_IDS`.
