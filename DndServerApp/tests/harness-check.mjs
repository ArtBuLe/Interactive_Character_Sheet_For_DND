// Self-check of the QA harness itself: launches installed Chrome via playwright-core,
// renders a tiny page, takes a screenshot, verifies diagnostics capture.
// Does NOT need the app server:  node harness-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import {
  ARTIFACTS_DIR,
  BASE_URL,
  CHROME_PATH,
  assert,
  assertChromeAvailable,
  attachDiagnostics,
  createRunDir,
  launchBrowser,
  newAppContext,
} from './lib/harness.mjs';

const { runDir, runId } = createRunDir('harness-check');
let browser;
let failed = false;

try {
  const chrome = assertChromeAvailable();
  console.log(`[harness] chrome: ${chrome}`);
  console.log(`[harness] base url (for later runs): ${BASE_URL}`);
  console.log(`[harness] artifacts: ${runDir}`);

  browser = await launchBrowser();
  console.log(`[harness] browser version: ${await browser.version()}`);
  assert((await browser.version()).startsWith('159.'), 'installed Chrome 159 expected');
  assert(typeof chrome === 'string' && fs.existsSync(chrome), 'Chrome path exists');

  const context = await newAppContext(browser);
  const page = await context.newPage();
  const diag = attachDiagnostics(page, { name: 'selfcheck', runDir });

  await page.setContent(
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>QA harness self-check</title></head>' +
      '<body style="font-family:Segoe UI,sans-serif;padding:40px"><h1 id="title">QA harness works</h1>' +
      '<p id="sum">2 + 2 = 4</p></body></html>',
  );
  assert((await page.title()) === 'QA harness self-check', 'page title renders');
  assert((await page.textContent('#title')) === 'QA harness works', 'page content renders');
  assert((await page.evaluate(() => 2 + 2)) === 4, 'page JS executes');
  // Diagnostics must capture console errors and page errors.
  await page.evaluate(() => console.error('qa-selfcheck-probe'));
  await page.waitForFunction(() => true);
  await page.waitForTimeout(150);
  assert(diag.consoleErrors.length === 1, `console.error captured, got ${JSON.stringify(diag.consoleErrors)}`);
  assert(diag.consoleErrors[0].text.includes('qa-selfcheck-probe'), 'console error text captured');

  const shot = path.join(runDir, 'screenshots', 'harness-check.png');
  await page.screenshot({ path: shot });
  assert(fs.existsSync(shot) && fs.statSync(shot).size > 1000, 'screenshot written');
  const saved = diag.save();
  assert(saved && fs.existsSync(saved), 'diagnostics log written');

  await context.close();

  const summary = {
    ok: true,
    runId,
    runDir,
    chrome,
    browserVersion: await browser.version(),
    screenshot: shot,
    screenshotBytes: fs.statSync(shot).size,
    consoleErrorsCaptured: diag.consoleErrors.length,
    savedDiagnostics: saved,
  };
  fs.writeFileSync(path.join(ARTIFACTS_DIR, 'latest-harness-check.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`[harness] OK: page rendered, JS executed, screenshot ${shot} (${summary.screenshotBytes} bytes), console errors captured (${diag.consoleErrors.length})`);
} catch (err) {
  failed = true;
  console.error(`[harness] FAILED: ${err.message}`);
  if (err.stack) console.error(err.stack);
} finally {
  if (browser) await browser.close().catch(() => {});
}

process.exit(failed ? 1 : 0);
