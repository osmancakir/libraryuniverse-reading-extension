#!/usr/bin/env node
/**
 * Captures Chrome Web Store screenshots of "Word in Context" by driving the
 * real dev build against a local Library Universe server.
 *
 * Nothing here is mocked: Playwright launches Chromium with `dist/dev` loaded,
 * a human pairs it once, and every shot is the actual extension answering a
 * real lookup.
 *
 *   node .claude/skills/store-release/capture.cjs            # all shots
 *   node .claude/skills/store-release/capture.cjs 2          # only shot 2
 *   node .claude/skills/store-release/capture.cjs 1 4        # shots 1 and 4
 *
 * See SKILL.md for the prerequisites and the gotchas encoded below.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../..');
const WEBAPP = path.resolve(REPO, '../libraryuniverse_webapp');
const EXT = path.join(REPO, 'dist', 'dev');
const OUT = path.join(REPO, 'assets', 'store', 'new');
const API = process.env.LU_API_ORIGIN || 'http://localhost:3000';
const VIEW = { width: 1280, height: 800 };
// The options page is ~1000px tall and cannot be made to fit 800 by scrolling
// without cutting either the heading or the footer rows. Shooting it at 1.25x
// and scaling back down keeps the whole page in a 1280x800 store frame.
const OPTIONS_VIEW = { width: 1600, height: 1000 }; // same 1.6 aspect as VIEW

// Kept between runs so the pairing survives; delete it to force re-pairing.
const PROFILE = path.join(os.tmpdir(), 'wic-store-capture-profile');

// Playwright lives in the webapp, not here.
let chromium;
try {
	({ chromium } = require('playwright'));
} catch {
	({ chromium } = require(path.join(WEBAPP, 'node_modules', 'playwright')));
}

// What `config.js` stores a pairing under. Removing these is what the
// extension's own disconnect does locally, minus the server-side revoke.
const CONNECTION_KEYS = ['sessionToken', 'account', 'explanationLanguage'];

const log = (...a) => console.log('[capture]', ...a);

/* ------------------------------------------------------------------ *
 * In-page helpers. These run in the page, so they must be self-contained.
 * ------------------------------------------------------------------ */

/**
 * Wikipedia's fundraising banner and the 2022 skin's side panels are page
 * furniture, not the product. They have to go BEFORE the word is selected:
 * the extension hides the card on any scroll, and removing a banner scrolls.
 */
const CLEAN_WIKI = () => {
	const sels = [
		'#siteNotice', '#centralNotice', '.mw-dismissable-notice',
		'[class*="frb"]', '[id*="frbanner"]', '[id*="WMDE"]', '[class*="banner"]',
		'#vector-appearance', '.vector-appearance-landmark',
		'#vector-page-tools-landmark', '.vector-page-tools-landmark',
		'#mw-panel-toc', '.vector-sticky-pinned-container',
	];
	for (const s of sels) document.querySelectorAll(s).forEach((el) => el.remove());
	document.querySelectorAll('body *').forEach((el) => {
		const st = getComputedStyle(el);
		if (st.position === 'fixed' && el.getBoundingClientRect().height > 200) {
			el.style.display = 'none';
		}
	});
};

/** Tailwind's breakpoint badge and router devtools must not reach the store. */
const HIDE_DEV_OVERLAYS = () => {
	for (const el of document.querySelectorAll('body *')) {
		const s = getComputedStyle(el);
		if (s.position !== 'fixed') continue;
		const r = el.getBoundingClientRect();
		if (r.width > 120 || r.height > 120) continue;
		if (r.bottom > window.innerHeight - 120) el.style.display = 'none';
	}
};

/** Store listings are public; the connected account's address is not. */
const REDACT_ACCOUNT = () => {
	const re = /[\w.+-]+@[\w-]+\.[\w.]+/;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	let n;
	while ((n = walker.nextNode())) {
		if (re.test(n.textContent)) {
			n.textContent = n.textContent.replace(re, 'you@example.com');
		}
	}
	// The paired account's own name, which "Connected as …" prints in full.
	const title = document.querySelector('.connection-title');
	if (title && /^Connected as /.test(title.textContent)) {
		title.textContent = 'Connected as reader';
	}
};

/**
 * Selects `word` in running prose and parks it high enough that the card,
 * which opens downward, fits entirely in frame.
 *
 * `lift` is POSITIVE to scroll the page down, which moves the word UP the
 * viewport. Getting that sign backwards clips the card off the bottom.
 */
const SELECT_WORD = ({ word, lift }) => {
	// Whole word only: a plain indexOf matches "margin" inside "marginalia".
	const re = new RegExp('\\b' + word + '\\b');
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const hits = [];
	let n;
	while ((n = walker.nextNode())) {
		const m = re.exec(n.textContent);
		if (!m) continue;
		const el = n.parentElement;
		if (!el || !el.offsetParent) continue;
		// Prefer a real paragraph over a caption, nav label or infobox cell.
		if (!el.closest('p')) continue;
		if (n.textContent.trim().length < 80) continue;
		hits.push({ node: n, index: m.index, el });
	}
	if (!hits.length) return false;

	const { node, index, el } = hits[0];
	const r = document.createRange();
	r.setStart(node, index);
	r.setEnd(node, index + word.length);
	if (!r.getBoundingClientRect().width) return false;

	el.scrollIntoView({ block: 'center' });
	window.scrollBy(0, lift); // must happen BEFORE selecting
	const sel = window.getSelection();
	sel.removeAllRanges();
	sel.addRange(r);
	return true;
};

/* ------------------------------------------------------------------ *
 * The shots.
 *
 * Pick words with two or three senses. The card caps its sense list at
 * 340px with an inner scrollbar (content.js), so a four-sense word is
 * clipped no matter where it sits on the page.
 * ------------------------------------------------------------------ */
const SHOTS = {
	1: {
		out: '1-lookup-wikipedia.png',
		kind: 'lookup',
		url: 'https://de.wikipedia.org/wiki/Pierre_Bourdieu',
		word: 'wirkte',
		lift: 0,
		note: 'German page, explanation in the reader\'s language',
	},
	2: {
		out: '2-lookup-english.png',
		kind: 'lookup',
		url: 'https://en.wikipedia.org/wiki/Marginalia',
		word: 'margin',
		lift: 170,
		note: 'Contextual sense first, then the other common ones',
	},
	3: { out: '3-reader.png', kind: 'reader', note: 'Words filed under what you read' },
	4: { out: '4-options-connected.png', kind: 'options', note: 'The language setting' },
	5: {
		out: '5-options-connect.png',
		kind: 'options',
		connected: false,
		note: 'The page as a fresh install renders it, before pairing',
	},
};

async function shot(page, name) {
	const file = path.join(OUT, name);
	await page.screenshot({ path: file });
	// Anything shot at a larger viewport is resampled back to the store size.
	const { width, height } = page.viewportSize();
	if (width !== VIEW.width || height !== VIEW.height) {
		execFileSync('sips', ['-z', String(VIEW.height), String(VIEW.width), file], {
			stdio: 'ignore',
		});
	}
	log('saved', name);
}

async function lookup(page, spec) {
	await page.goto(spec.url, { waitUntil: 'domcontentloaded' });
	await page.waitForTimeout(2500);
	await page.evaluate(CLEAN_WIKI);
	await page.waitForTimeout(800);

	if (!(await page.evaluate(SELECT_WORD, { word: spec.word, lift: spec.lift }))) {
		log('WORD NOT FOUND in prose:', spec.word);
		return;
	}
	try {
		// The card's host is a 0x0 shadow-DOM anchor, so it is never "visible"
		// to Playwright. Waiting for the default visible state always times out.
		await page.waitForSelector('#wic-extension-root', { state: 'attached', timeout: 15000 });
	} catch {
		log('card never appeared for', spec.word);
		return;
	}
	await page.waitForTimeout(7000); // explanation, then the language row
	await shot(page, spec.out);
}

(async () => {
	const wanted = process.argv.slice(2).filter((a) => SHOTS[a]);
	const todo = wanted.length ? wanted : Object.keys(SHOTS);

	if (!fs.existsSync(EXT)) {
		console.error(`No dev build at ${EXT}. Run: npm run build:dev`);
		process.exit(1);
	}
	fs.mkdirSync(OUT, { recursive: true });
	fs.mkdirSync(PROFILE, { recursive: true });

	const ctx = await chromium.launchPersistentContext(PROFILE, {
		headless: false, // extensions and the pairing window need a real browser
		viewport: VIEW,
		args: [
			`--disable-extensions-except=${EXT}`,
			`--load-extension=${EXT}`,
			'--hide-scrollbars',
			'--window-size=1280,900',
		],
	});

	const sw =
		ctx.serviceWorkers()[0] ||
		(await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
	const id = new URL(sw.url()).host;
	log('extension id', id);

	const opts = await ctx.newPage();
	await opts.goto(`chrome-extension://${id}/options.html`, { waitUntil: 'domcontentloaded' });

	const alreadyPaired = await sw.evaluate(async () => {
		const s = await chrome.storage.local.get('sessionToken');
		return Boolean(s && s.sessionToken);
	});

	if (!alreadyPaired) {
		// The dev origin field lives inside a collapsed <details>.
		await opts.evaluate(() => {
			const d = document.querySelector('details.advanced');
			if (d) d.open = true;
		});
		await opts.fill('#api-origin', API);
		await opts.click('#origin-form button[type=submit]');
		await opts.waitForTimeout(1500);

		console.log('\n' + '='.repeat(66));
		console.log('  ACTION NEEDED in the browser window that just opened:');
		console.log('    1. Click "Connect Library Universe"');
		console.log(`    2. Log in to ${API} and approve the pairing`);
		console.log('  Waiting up to 20 minutes...');
		console.log('='.repeat(66) + '\n');

		const paired = await sw.evaluate(async () => {
			const deadline = Date.now() + 1200000;
			while (Date.now() < deadline) {
				const s = await chrome.storage.local.get('sessionToken');
				if (s && s.sessionToken) return true;
				await new Promise((r) => setTimeout(r, 1000));
			}
			return false;
		});
		if (!paired) {
			log('NOT PAIRED - stopping.');
			await ctx.close();
			process.exit(2);
		}
	}
	log('paired.');

	const page = await ctx.newPage();
	await page.setViewportSize(VIEW);

	for (const key of todo) {
		const spec = SHOTS[key];

		if (spec.kind === 'lookup') {
			await lookup(page, spec);
		} else if (spec.kind === 'reader') {
			await page.goto(`${API}/reader`, { waitUntil: 'domcontentloaded' });
			await page.waitForTimeout(3000);
			await page.evaluate(HIDE_DEV_OVERLAYS);
			// The hero sells nothing; the grouped words do.
			await page.evaluate(() => {
				const grid = document.querySelector('section[class*="columns-1"]');
				if (grid) grid.scrollIntoView({ block: 'start' });
				window.scrollBy(0, -90);
			});
			await page.waitForTimeout(1200);
			await page.evaluate(REDACT_ACCOUNT);
			await shot(page, spec.out);
		} else if (spec.kind === 'options') {
			// Shot 5 wants the unpaired page. Clicking Disconnect would get it,
			// but that revokes the token server-side and costs every later run
			// its pairing — so the stored connection is lifted out for the
			// shot and put back afterwards. What the page renders meanwhile is
			// exactly what a fresh install renders: local storage is all the
			// page consults to know whether it is connected.
			const lifted =
				spec.connected === false
					? await sw.evaluate(async (keys) => {
							const kept = await chrome.storage.local.get(keys);
							await chrome.storage.local.remove(keys);
							return kept;
						}, CONNECTION_KEYS)
					: null;

			try {
				await opts.bringToFront();
				await opts.reload({ waitUntil: 'domcontentloaded' });
				await opts.waitForTimeout(2500);
				await opts.setViewportSize(OPTIONS_VIEW);
				// Stripped from the release build, so keep it out of the picture.
				await opts.evaluate(() => {
					const d = document.querySelector('details.advanced');
					if (d) d.style.display = 'none';
				});
				await opts.evaluate(REDACT_ACCOUNT);
				await opts.waitForTimeout(300);
				await shot(opts, spec.out);
			} finally {
				if (lifted && Object.keys(lifted).length) {
					await sw.evaluate(
						async (kept) => chrome.storage.local.set(kept),
						lifted
					);
				}
			}
		}
	}

	log('DONE. Files in', OUT);
	await ctx.close();
})().catch((e) => {
	console.error('FAILED:', e.stack);
	process.exit(1);
});
