// QA harness for DndServerApp.
// playwright-core + installed Google Chrome (no bundled browsers), headless by default.
// Everything is written inside tests/artifacts/<run>/.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TESTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ARTIFACTS_DIR = path.join(TESTS_DIR, 'artifacts');
export const BASE_URL = (process.env.QA_BASE_URL || 'http://localhost:5080').replace(/\/+$/, '');
export const CHROME_PATH =
  process.env.QA_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
export const WAIT_TIMEOUT_MS = Number(process.env.QA_WAIT_MS || 180000);
export const CHECK_TIMEOUT_MS = Number(process.env.QA_CHECK_TIMEOUT_MS || 90000);
export const HEADLESS = process.env.QA_HEADED !== '1';

// External URLs that are irrelevant for the app and should not pollute diagnostics.
const IGNORED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'fonts.googleapis.com'];
const IGNORED_URL_RE = /(fonts\.googleapis\.com|fonts\.gstatic\.com|\/favicon\.ico$)/i;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sanitizeName(s) {
  return String(s).replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]+/g, '_').replace(/_+/g, '_').slice(0, 120);
}

export function createRunDir(name) {
  ensureDir(ARTIFACTS_DIR);
  const runId = process.env.QA_RUN_ID || `${name}-${nowStamp()}`;
  const runDir = path.join(ARTIFACTS_DIR, runId);
  for (const sub of ['screenshots', 'logs', 'failures']) ensureDir(path.join(runDir, sub));
  const latest = path.join(ARTIFACTS_DIR, `latest-${name}.json`);
  fs.writeFileSync(
    latest,
    JSON.stringify({ runId, runDir, startedAt: new Date().toISOString(), baseUrl: BASE_URL }, null, 2),
    'utf8',
  );
  return { runDir, runId };
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------
export class AssertionError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'AssertionError';
    this.details = details;
  }
}

export function assert(condition, message, details) {
  if (!condition) throw new AssertionError(message, details);
}

export function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new AssertionError(`${message || 'values differ'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export function assertNotEqual(actual, expected, message) {
  if (actual === expected) {
    throw new AssertionError(`${message || 'values should differ'}: both are ${JSON.stringify(actual)}`);
  }
}

export function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new AssertionError(`${message || 'objects differ'}: expected ${b}, got ${a}`);
}

export function assertIncludes(haystack, needle, message) {
  const text = typeof haystack === 'string' ? haystack : JSON.stringify(haystack ?? '');
  if (!text.includes(needle)) {
    throw new AssertionError(`${message || 'value not found'}: expected to include ${JSON.stringify(needle)}, got ${text.slice(0, 600)}`);
  }
}

export function assertNotIncludes(haystack, needle, message) {
  const text = typeof haystack === 'string' ? haystack : JSON.stringify(haystack ?? '');
  if (text.includes(needle)) {
    const idx = text.indexOf(needle);
    throw new AssertionError(
      `${message || 'value unexpectedly present'}: found ${JSON.stringify(needle)} in ${text.slice(Math.max(0, idx - 120), idx + 180)}`,
    );
  }
}

export function assertTruthy(value, message) {
  if (!value) throw new AssertionError(message || `expected truthy value, got ${JSON.stringify(value)}`);
}

// ---------------------------------------------------------------------------
// Server readiness
// ---------------------------------------------------------------------------
export async function waitForServer({
  baseUrl = BASE_URL,
  timeoutMs = WAIT_TIMEOUT_MS,
  intervalMs = 1000,
  log = console.log,
} = {}) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  let lastError = 'not probed yet';
  let attempt = 0;
  let lastNote = 0;
  while (Date.now() < deadline) {
    attempt++;
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(4000) });
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        /* not JSON yet */
      }
      if (res.ok && data && data.ok === true) {
        log(`[wait] ${baseUrl}/api/health ready in ${((Date.now() - started) / 1000).toFixed(1)}s (attempt ${attempt})`);
        return data;
      }
      lastError = `HTTP ${res.status}: ${text.slice(0, 160)}`;
    } catch (err) {
      lastError = err?.cause?.code || err?.message || String(err);
    }
    if (Date.now() - lastNote > 10000) {
      lastNote = Date.now();
      log(`[wait] server not ready yet (${((Date.now() - started) / 1000).toFixed(0)}s): ${lastError}`);
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Server at ${baseUrl} is not ready after ${(timeoutMs / 1000).toFixed(0)}s. Last error: ${lastError}. ` +
      `Start it with StartServer.bat (or dotnet run) and retry.`,
  );
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------
export function assertChromeAvailable(chromePath = CHROME_PATH) {
  if (!fs.existsSync(chromePath)) {
    throw new Error(
      `Chrome not found at ${chromePath}. Set QA_CHROME_PATH to chrome.exe. ` +
        `This harness intentionally uses installed Chrome + playwright-core (no downloaded browsers).`,
    );
  }
  return chromePath;
}

export async function launchBrowser({ headless = HEADLESS, chromePath = CHROME_PATH } = {}) {
  assertChromeAvailable(chromePath);
  return chromium.launch({
    executablePath: chromePath,
    headless,
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-features=Translate,MediaRouter,OptimizationHints',
      '--metrics-recording-only',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
    ],
  });
}

export async function newAppContext(browser, { baseUrl = BASE_URL, viewport, locale = 'ru-RU', extraHTTPHeaders } = {}) {
  return browser.newContext({
    baseURL: baseUrl,
    viewport: viewport || { width: 1440, height: 900 },
    locale,
    timezoneId: 'Europe/Moscow',
    ignoreHTTPSErrors: true,
    extraHTTPHeaders,
    deviceScaleFactor: 1,
  });
}

// ---------------------------------------------------------------------------
// Page diagnostics: console, page errors, failed requests
// ---------------------------------------------------------------------------
export function attachDiagnostics(page, { name, runDir }) {
  const diag = {
    name,
    startedAt: new Date().toISOString(),
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    failedRequests: [],
    badResponses: [],
    externalBlocked: [],
    consoleAll: [],
    _page: page,
  };

  page.on('console', (msg) => {
    const loc = msg.location?.() || {};
    const entry = {
      type: msg.type(),
      text: msg.text(),
      url: loc.url || '',
      line: loc.lineNumber,
      at: new Date().toISOString(),
    };
    diag.consoleAll.push(entry);
    if (msg.type() === 'error') diag.consoleErrors.push(entry);
    if (msg.type() === 'warning') diag.consoleWarnings.push(entry);
  });

  page.on('pageerror', (err) => {
    diag.pageErrors.push({
      message: err?.message || String(err),
      stack: err?.stack || '',
      at: new Date().toISOString(),
    });
  });

  page.on('requestfailed', (req) => {
    const url = req.url();
    if (IGNORED_URL_RE.test(url)) return;
    diag.failedRequests.push({
      url,
      method: req.method(),
      resourceType: req.resourceType(),
      failure: req.failure()?.errorText || 'unknown',
      at: new Date().toISOString(),
    });
  });

  page.on('response', (res) => {
    const url = res.url();
    if (IGNORED_URL_RE.test(url)) return;
    if (res.status() >= 400) {
      diag.badResponses.push({ url, status: res.status(), at: new Date().toISOString() });
    }
  });

  diag.save = () => {
    if (!runDir) return null;
    const dir = ensureDir(path.join(runDir, 'logs'));
    const base = sanitizeName(name || 'page');
    const clean = { ...diag };
    delete clean._page;
    delete clean.save;
    const jsonPath = path.join(dir, `${base}.json`);
    fs.writeFileSync(jsonPath, JSON.stringify(clean, null, 2), 'utf8');
    const lines = [
      `# ${name}`,
      `console errors: ${diag.consoleErrors.length}`,
      ...diag.consoleErrors.map((e) => `  [console.error] ${e.text} (${e.url}:${e.line})`),
      ...diag.pageErrors.map((e) => `  [pageerror] ${e.message}`),
      `failed requests: ${diag.failedRequests.length}`,
      ...diag.failedRequests.map((e) => `  [${e.method}] ${e.url} — ${e.failure}`),
      `bad responses: ${diag.badResponses.length}`,
      ...diag.badResponses.map((e) => `  [${e.status}] ${e.url}`),
      `warnings: ${diag.consoleWarnings.length}`,
      ...diag.consoleWarnings.map((e) => `  [warn] ${e.text}`),
      `console messages total: ${diag.consoleAll.length}`,
    ];
    fs.writeFileSync(path.join(dir, `${base}.log`), lines.join('\n') + '\n', 'utf8');
    return jsonPath;
  };

  diag.errors = () => [...diag.consoleErrors.map((e) => `console.error: ${e.text}`), ...diag.pageErrors.map((e) => `pageerror: ${e.message}`)];

  diag.summary = () => ({
    consoleErrors: diag.consoleErrors.length,
    pageErrors: diag.pageErrors.length,
    failedRequests: diag.failedRequests.length,
    badResponses: diag.badResponses.length,
  });

  return diag;
}

// ---------------------------------------------------------------------------
// Check runner
// ---------------------------------------------------------------------------
export class CheckContext {
  constructor({ runDir, browser, baseUrl, checkId, timeoutMs }) {
    this.runDir = runDir;
    this.browser = browser;
    this.baseUrl = baseUrl;
    this.checkId = checkId;
    this.timeoutMs = timeoutMs;
    this.pages = [];
    this._shotCounter = 0;
    // Optional cleanup/rollback callback, invoked by the runner even when the check throws.
    this.rollback = null;
  }

  // Opens a new browser context + page. Shares cookies through context.request.
  async openPage(label = 'page', { goto = '/', waitUntil = 'domcontentloaded', waitMs = 400, contextOptions = {} } = {}) {
    const context = await newAppContext(this.browser, { baseUrl: this.baseUrl, ...contextOptions });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const diag = attachDiagnostics(page, {
      name: `${this.checkId}-${label}`,
      runDir: this.runDir,
    });
    this.pages.push({ page, context, diag, label });
    if (goto) {
      await page.goto(goto, { waitUntil, timeout: 30000 });
      if (waitMs) await page.waitForTimeout(waitMs);
    }
    return page;
  }

  diagOf(page) {
    const info = this.pages.find((p) => p.page === page);
    if (!info) throw new Error('Unknown page passed to diagOf()');
    return info.diag;
  }

  async shot(page, label, { fullPage = false, timeout = 15000 } = {}) {
    const safe = sanitizeName(`${this.checkId}-${label || ++this._shotCounter}`);
    const file = path.join(this.runDir, 'screenshots', `${safe}.png`);
    await page.screenshot({ path: file, fullPage, animations: 'disabled', caret: 'hide', timeout });
    return file;
  }

  async close() {
    for (const info of this.pages) {
      try {
        info.diag.save();
      } catch (err) {
        console.warn(`[warn] diag save failed: ${err.message}`);
      }
      try {
        await info.context.close();
      } catch {
        /* ignore */
      }
    }
    this.pages = [];
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Runs a set of checks with a shared browser.
 * checks: [{ id, name, fn(ctx), timeoutMs?, skip? }]
 */
export async function runChecks({
  title,
  name,
  checks,
  waitForApp = true,
  baseUrl = BASE_URL,
  allowFailure = false,
  onFinish,
}) {
  // Late import to avoid a circular dependency (api.mjs imports BASE_URL from here).
  const { ApiClient } = await import('./api.mjs');

  const { runDir, runId } = createRunDir(name);
  const startedAt = new Date();
  console.log(`\n=== ${title} ===`);
  console.log(`run: ${runId}  |  ${baseUrl}`);
  console.log(`artifacts: ${runDir}\n`);

  let browser = null;
  const results = [];
  let fatal = null;

  try {
    if (waitForApp) {
      await waitForServer({ baseUrl, timeoutMs: WAIT_TIMEOUT_MS, log: console.log });
    }
    browser = await launchBrowser();
  } catch (err) {
    fatal = err;
    console.error(`[fatal] ${err.message}`);
  }

  if (browser) {
    for (const check of checks) {
      if (check.skip) {
        results.push({ id: check.id, name: check.name, status: 'skipped', reason: check.skip, durationMs: 0 });
        console.log(`SKIP  ${check.id}  ${check.name} — ${check.skip}`);
        continue;
      }
      const ctx = new CheckContext({
        runDir,
        browser,
        baseUrl,
        checkId: check.id,
        timeoutMs: check.timeoutMs || CHECK_TIMEOUT_MS,
      });
      const t0 = Date.now();
      const record = {
        id: check.id,
        name: check.name,
        status: 'passed',
        durationMs: 0,
        error: null,
        screenshots: [],
        diagnostics: [],
      };
      try {
        await withTimeout(
          Promise.resolve().then(() => check.fn(ctx)),
          check.timeoutMs || CHECK_TIMEOUT_MS,
          `check timed out after ${(check.timeoutMs || CHECK_TIMEOUT_MS) / 1000}s`,
        );
        console.log(`PASS  ${check.id}  ${check.name} (${Date.now() - t0}ms)`);
      } catch (err) {
        record.status = 'failed';
        record.error = {
          message: err?.message || String(err),
          stack: (err?.stack || '').split('\n').slice(0, 14).join('\n'),
          details: err?.details ?? null,
        };
        console.log(`FAIL  ${check.id}  ${check.name} (${Date.now() - t0}ms)\n      ${record.error.message}`);
        // Save failure evidence: screenshot + HTML for every open page.
        for (const info of ctx.pages) {
          try {
            const file = path.join(runDir, 'screenshots', `${sanitizeName(`${check.id}-FAIL-${info.label}`)}.png`);
            await info.page.screenshot({ path: file, fullPage: false, animations: 'disabled', timeout: 10000 });
            record.screenshots.push(file);
          } catch {
            /* page may be closed/crashed */
          }
          try {
            const html = await info.page.content();
            fs.writeFileSync(path.join(runDir, 'failures', `${sanitizeName(`${check.id}-${info.label}`)}.html`), html, 'utf8');
          } catch {
            /* ignore */
          }
        }
      } finally {
        // Roll back test mutations even if the check failed (so a failed run does not dirty the demo state).
        if (typeof ctx.rollback === 'function') {
          try {
            await withTimeout(Promise.resolve().then(() => ctx.rollback()), 30000, 'rollback timed out after 30s');
          } catch (e) {
            console.warn(`[rollback warn] ${check.id}: ${e.message}`);
          }
        }
        record.durationMs = Date.now() - t0;
        record.diagnostics = ctx.pages.map((p) => ({
          label: p.label,
          ...p.diag.summary(),
          consoleErrorTexts: p.diag.consoleErrors.map((e) => e.text),
          pageErrorTexts: p.diag.pageErrors.map((e) => e.message),
        }));
        try {
          await ctx.close();
        } catch {
          /* ignore */
        }
        results.push(record);
      }
    }
    try {
      await browser.close();
    } catch {
      /* ignore */
    }
  }

  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const total = results.length;
  const report = {
    title,
    runId,
    runDir,
    baseUrl,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    totals: { total, passed, failed, skipped },
    fatal: fatal ? { message: fatal.message, stack: fatal.stack } : null,
    checks: results,
  };
  fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(runDir, 'report.md'), renderMarkdownReport(report), 'utf8');
  console.log(`\n${failed === 0 && !fatal ? 'RESULT: PASS' : 'RESULT: FAIL'} — ${passed}/${total} passed, ${failed} failed, ${skipped} skipped, ${(report.durationMs / 1000).toFixed(1)}s`);
  console.log(`report: ${path.join(runDir, 'report.md')}`);

  if (onFinish) onFinish(report);

  if ((failed > 0 || fatal) && !allowFailure) process.exitCode = 1;
  return report;
}

export function renderMarkdownReport(report) {
  const { totals } = report;
  const out = [];
  out.push(`# QA-отчёт: ${report.title}`);
  out.push('');
  out.push(`- **Run ID:** \`${report.runId}\``);
  out.push(`- **Начало:** ${report.startedAt}`);
  out.push(`- **Длительность:** ${(report.durationMs / 1000).toFixed(1)} с`);
  out.push(`- **Стенд:** ${report.baseUrl}`);
  out.push(`- **Итог:** ${report.fatal ? '❌ FATAL' : totals.failed === 0 ? '✅ PASS' : '❌ FAIL'} — ${totals.passed}/${totals.total} passed, ${totals.failed} failed, ${totals.skipped} skipped`);
  out.push(`- **Артефакты:** \`${report.runDir}\` (screenshots/, logs/, failures/, report.json)`);
  out.push('');
  if (report.fatal) {
    out.push('## Fatal');
    out.push('```');
    out.push(report.fatal.message);
    out.push(report.fatal.stack || '');
    out.push('```');
    out.push('');
  }
  out.push('| ID | Проверка | Статус | Время, мс | Консольные ошибки | Скриншоты |');
  out.push('|---|---|---|---:|---:|---|');
  for (const c of report.checks) {
    const icon = c.status === 'passed' ? '✅ PASS' : c.status === 'failed' ? '❌ FAIL' : '⏭ SKIP';
    const errs = (c.diagnostics || []).reduce((n, d) => n + d.consoleErrors + d.pageErrors, 0);
    const shots = (c.screenshots || []).map((s) => path.basename(s)).join(', ');
    out.push(`| ${c.id} | ${c.name.replace(/\|/g, '\\|')} | ${icon} | ${c.durationMs} | ${errs} | ${shots} |`);
  }
  out.push('');
  const failedChecks = report.checks.filter((c) => c.status === 'failed');
  if (failedChecks.length) {
    out.push('## Дефекты / падения');
    out.push('');
    for (const c of failedChecks) {
      out.push(`### ${c.id} — ${c.name}`);
      out.push('');
      out.push('```');
      out.push(c.error?.message || 'unknown error');
      out.push('```');
      if (c.screenshots?.length) {
        out.push('');
        out.push('Скриншоты: ' + c.screenshots.map((s) => `\`${path.basename(s)}\``).join(', '));
      }
      if (c.diagnostics?.length) {
        out.push('');
        out.push('Диагностика страниц:');
        for (const d of c.diagnostics) {
          out.push(`- **${d.label}**: console errors=${d.consoleErrors}, page errors=${d.pageErrors}, failed requests=${d.failedRequests}, bad responses=${d.badResponses}`);
          for (const t of d.consoleErrorTexts || []) out.push(`  - console.error: ${t}`);
          for (const t of d.pageErrorTexts || []) out.push(`  - pageerror: ${t}`);
        }
      }
      out.push('');
    }
  }
  return out.join('\n') + '\n';
}
