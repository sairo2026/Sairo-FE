
const { chromium, devices } = require('node:module').createRequire(process.cwd() + '/package.json')('playwright');
const { writeFile } = require('node:fs/promises');
const origin = 'http://127.0.0.1:3211';
const config = [
  { label: 'PC 크롬 기본', device: devices['Desktop Chrome'] },
  { label: '모바일 크롬 에뮬레이션', device: devices['Pixel 7'], constrained: true },
];
async function measure(browser, config, url, trial) {
  const context = await browser.newContext({ ...config.device, locale: 'ko-KR' });
  try {
    await context.addInitScript(() => {
      window.__measure = { lcp: null, cls: 0, longTasks: 0 };
      let session = 0, first = 0, last = 0;
      for (const type of ['largest-contentful-paint', 'layout-shift', 'longtask']) {
        if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (type === 'largest-contentful-paint') window.__measure.lcp = entry.startTime;
            if (type === 'longtask') window.__measure.longTasks++;
            if (type === 'layout-shift' && !entry.hadRecentInput) {
              if (entry.startTime - last > 1000 || entry.startTime - first > 5000) {
                first = entry.startTime; session = 0;
              }
              last = entry.startTime; session += entry.value;
              window.__measure.cls = Math.max(window.__measure.cls, session);
            }
          }
        }).observe({ type, buffered: true });
      }
    });
    const page = await context.newPage();
    if (config.constrained) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 94000,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }
    const results = [];
    for (const cache of ['cold', 'warm']) {
      const response = cache === 'cold' ?
        await page.goto(origin + url, { waitUntil: 'load', timeout: 25000 }) :
        await page.reload({ waitUntil: 'load', timeout: 25000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      });
      const sample = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource');
        const nav = performance.getEntriesByType('navigation')[0];
        const sum = (list) => list.reduce((total, entry) => total + entry.transferSize, 0);
        const width = document.documentElement.clientWidth;
        return {
          ...window.__measure, ttfbMs: nav.responseStart, loadMs: nav.loadEventEnd,
          resourceCount: entries.length, transferBytes: sum(entries) + nav.transferSize,
          scriptTransferBytes: sum(entries.filter(entry => entry.initiatorType === 'script')),
          horizontalOverflowPx: document.documentElement.scrollWidth - width,
          prices: [39000, 59000, 79000, 19500, 29500, 39500, 39900]
            .filter(value => document.body.innerText.includes(value.toLocaleString('ko-KR') + '원')),
        };
      });
      results.push({ trial, device: config.label, url, cache, httpStatus: response.status(), ...sample });
    }
    return results;
  } finally { await context.close(); }
}
(async () => {
  const browser = await chromium.launch();
  const samples = [];
  try {
    for (const configItem of config) {
      for (const url of ['/pricing', '/login']) {
        for (let trial = 1; trial <= 5; trial++) {
          try { samples.push(...await measure(browser, configItem, url, trial)); }
          catch(e) { samples.push({ trial, device: configItem.label, url, error: e.message }); }
        }
      }
    }
    await writeFile(process.argv[2], JSON.stringify({ at: new Date().toISOString(),
      origin, sha: process.argv[3], browser: browser.version(), node: process.version, samples }, null, 2), 'utf8');
    console.log(JSON.stringify({ browser: browser.version(), samples: samples.length,
      errors: samples.filter(s => s.error).length }));
    if (samples.length !== 40 || samples.some(s => s.error || s.httpStatus !== 200 || s.lcp === null || (s.url === '/pricing' && !s.prices.includes(39000)))) {
      process.exitCode = 1;
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
