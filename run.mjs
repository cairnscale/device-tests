// Walks a public website's visitor journeys in real Mobile Safari on an iPhone Simulator.
// Driven by Appium (XCUITest) through WebdriverIO. Writes results.json and one screenshot per journey.
import { remote } from 'webdriverio';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./journeys.json', import.meta.url), 'utf8'));
const base = process.env.SITE_URL || config.url;
const out = 'out';
mkdirSync(out, { recursive: true });

const browser = await remote({
  hostname: '127.0.0.1', port: 4723, path: '/', logLevel: 'warn', connectionRetryTimeout: 600000, connectionRetryCount: 1,
  capabilities: {
    platformName: 'iOS', browserName: 'Safari',
    'appium:automationName': 'XCUITest',
    'appium:udid': process.env.SIM_UDID,
    'appium:wdaLaunchTimeout': 480000, 'appium:wdaConnectionTimeout': 480000,
    'appium:safariInitialUrl': 'about:blank', 'appium:newCommandTimeout': 240,
  },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (selector) => browser.execute((sel) => {
  const el = document.querySelector(sel);
  if (!el) return { found: false };
  const r = el.getBoundingClientRect();
  const visible = typeof el.checkVisibility === 'function' ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : getComputedStyle(el).visibility !== 'hidden';
  return { found: true, visible: visible && r.width > 0 && r.height > 0, inView: r.top < innerHeight && r.bottom > 0, top: Math.round(r.top) };
}, selector);

async function step(s) {
  if (s.goto !== undefined) { await browser.url(new URL(s.goto, base).toString()); await sleep(2500); return; }
  if (s.wait) { await sleep(s.wait); return; }
  if (s.click) {
    // The first visible match, tapped the way Safari would: scroll to it, then a real click.
    const ok = await browser.execute((sel) => {
      const el = [...document.querySelectorAll(sel)].find((e) => (typeof e.checkVisibility === 'function' ? e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true) && e.getBoundingClientRect().width > 0);
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    }, s.click.selector);
    if (!ok) throw new Error(`nothing visible to tap for ${s.click.selector}`);
    return;
  }
  if (s.select) {
    await browser.execute((sel, index) => { const el = document.querySelector(sel); el.selectedIndex = index; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, s.select.selector, s.select.index);
    return;
  }
  if (s.expect) {
    const e = s.expect; const deadline = Date.now() + (e.within || 6000); let last = '';
    for (;;) {
      if (e.text) { const body = await browser.execute(() => document.body.innerText); if (body.includes(e.text)) return; last = `page does not say "${e.text}"`; }
      else {
        const st = await state(e.selector);
        if (e.visible === false) { if (!st.found || !st.visible) return; last = `${e.selector} is visible but should not be`; }
        else if (!st.found) last = `${e.selector} is not on the page`;
        else if (!st.visible) last = `${e.selector} is on the page but not visible`;
        else if (e.inView && !st.inView) last = `${e.selector} is not in view (top ${st.top}px)`;
        else return;
      }
      if (Date.now() > deadline) throw new Error(last);
      await sleep(300);
    }
  }
}

const results = [];
for (const [n, journey] of config.journeys.entries()) {
  const started = Date.now(); let failed = null;
  for (const [i, s] of journey.steps.entries()) {
    try { await step(s); } catch (e) { failed = { step: i + 1, why: String(e.message || e).split('\n')[0].slice(0, 200) }; break; }
  }
  let over = 0;
  if (!failed) over = await browser.execute(() => Math.max(document.documentElement.scrollWidth, window.innerWidth) - document.documentElement.clientWidth).catch(() => 0);
  if (!failed && over > 2) failed = { step: 0, why: `the page scrolls sideways by ${over}px` };
  await browser.saveScreenshot(`${out}/${String(n + 1).padStart(2, '0')}-${journey.name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`).catch(() => {});
  results.push({ name: journey.name, ok: !failed, failed, ms: Date.now() - started });
  console.log(`${failed ? 'FAIL' : 'PASS'} iphone-safari  ${journey.name}${failed ? `  step ${failed.step}: ${failed.why}` : ''}`);
}
const info = await browser.execute(() => ({ ua: navigator.userAgent, w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
await browser.deleteSession();
writeFileSync(`${out}/results.json`, `${JSON.stringify({ url: base, ran: new Date().toISOString(), device: info, results }, null, 2)}\n`);
const bad = results.filter((r) => !r.ok).length;
console.log(`IPHONE_SAFARI_RESULT passed=${results.length - bad} failed=${bad} ${bad ? 'FAIL' : 'PASS'}  ${info.ua}`);
process.exit(bad ? 1 : 0);
