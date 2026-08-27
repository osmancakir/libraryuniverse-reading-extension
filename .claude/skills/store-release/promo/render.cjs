#!/usr/bin/env node
/**
 * Renders the two Chrome Web Store promo tiles from the HTML beside this file.
 *
 *   node .claude/skills/store-release/promo/render.cjs           # both tiles
 *   node .claude/skills/store-release/promo/render.cjs marquee   # just one
 *
 * Each tile is shot at 3x and resampled down, which is what keeps the serif
 * type clean at 440px wide. The store rejects PNGs with an alpha channel, so
 * ImageMagick flattens onto Library Black and writes PNG24.
 */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../../..');
const WEBAPP = path.resolve(REPO, '../libraryuniverse_webapp');
const OUT = path.join(REPO, 'assets', 'store', 'promo');

// Playwright lives in the webapp, not here — same as capture.cjs.
let chromium;
try {
	({ chromium } = require('playwright'));
} catch {
	({ chromium } = require(path.join(WEBAPP, 'node_modules', 'playwright')));
}

const TILES = [
	{ name: 'small', file: 'small.html', out: 'small-promo-440x280.png', width: 440, height: 280 },
	{ name: 'marquee', file: 'marquee.html', out: 'marquee-1400x560.png', width: 1400, height: 560 },
];

(async () => {
	const only = process.argv.slice(2);
	const wanted = TILES.filter((t) => !only.length || only.includes(t.name));
	if (!wanted.length) {
		console.error(`unknown tile; known: ${TILES.map((t) => t.name).join(', ')}`);
		process.exit(1);
	}

	fs.mkdirSync(OUT, { recursive: true });
	const browser = await chromium.launch();
	for (const tile of wanted) {
		const page = await browser.newPage({
			viewport: { width: tile.width, height: tile.height },
			deviceScaleFactor: 3,
		});
		await page.goto('file://' + path.join(__dirname, tile.file));
		await page.waitForTimeout(300);
		const raw = path.join(OUT, `.${tile.out}.3x.png`);
		await page.screenshot({ path: raw });
		await page.close();

		execFileSync('magick', [
			raw,
			'-filter', 'Lanczos',
			'-resize', `${tile.width}x${tile.height}`,
			'-background', '#111111',
			'-alpha', 'remove',
			'-alpha', 'off',
			'-strip',
			`PNG24:${path.join(OUT, tile.out)}`,
		]);
		fs.unlinkSync(raw);
		console.log(`${tile.out}  ${tile.width}x${tile.height}`);
	}
	await browser.close();
})();
