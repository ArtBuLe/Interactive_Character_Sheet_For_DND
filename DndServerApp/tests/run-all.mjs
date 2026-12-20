// Финальный прогон: preflight (чистота сида) → smoke → api → e2e.
// Запуск: npm run test:all  (или node run-all.mjs [--skip-preflight] [--force]).
// Артефакты каждого этапа — в tests/artifacts/<suite>-<timestamp>/; сводка — artifacts/final-<timestamp>.md.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.join(TESTS_DIR, 'artifacts');
const args = new Set(process.argv.slice(2));
const skipPreflight = args.has('--skip-preflight');
const force = args.has('--force');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const suites = ['smoke', 'api', 'e2e'];
const results = [];

function run(script) {
  console.log(`\n${'='.repeat(78)}\n▶ node ${script}\n${'='.repeat(78)}`);
  const r = spawnSync(process.execPath, [path.join(TESTS_DIR, script)], {
    cwd: TESTS_DIR,
    stdio: 'inherit',
    env: { ...process.env },
    timeout: 15 * 60 * 1000,
  });
  const code = r.status == null ? 1 : r.status;
  const signal = r.signal || (r.error ? String(r.error.message || r.error) : null);
  console.log(`◀ ${script}: exit ${code}${signal ? ` (${signal})` : ''}`);
  return { script, code, signal };
}

// 1) preflight
if (!skipPreflight) {
  const pf = run('preflight.mjs');
  results.push({ name: 'preflight', ...pf });
  if (pf.code !== 0 && !force) {
    console.error('\n⛔ Preflight не пройден: демо-состояние не чистое. Сбросьте БД к сиду и повторите (или запустите с --force).');
    process.exit(1);
  }
}

// 2) suites
for (const suite of suites) {
  const r = run(`${suite}.mjs`);
  results.push({ name: suite, ...r });
}

const latest = {};
for (const suite of suites) {
  try {
    const ptr = JSON.parse(fs.readFileSync(path.join(ARTIFACTS, `latest-${suite}.json`), 'utf8'));
    latest[suite] = ptr;
  } catch {
    latest[suite] = null;
  }
}

const failed = results.filter((r) => r.code !== 0);
const lines = [];
lines.push(`# Финальный QA-прогон DndServerApp — ${stamp}`);
lines.push('');
lines.push(`- **Время:** ${new Date().toISOString()}`);
lines.push(`- **Стенд:** http://localhost:5080`);
lines.push(`- **Итог:** ${failed.length === 0 ? '✅ PASS' : '❌ FAIL'} — ${results.length - failed.length}/${results.length} этапов успешно`);
lines.push('');
lines.push('| Этап | Exit | Отчёт |');
lines.push('|---|---:|---|');
for (const r of results) {
  let rep = '';
  if (r.name === 'preflight') {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(ARTIFACTS, 'latest-preflight.json'), 'utf8'));
      rep = p.runDir ? path.join(p.runDir, 'preflight.json') : '';
    } catch {}
  } else {
    const l = latest[r.name];
    rep = l?.runDir ? path.join(l.runDir, 'report.md') : '';
  }
  lines.push(`| ${r.name} | ${r.code} | ${rep ? '`' + path.relative(ARTIFACTS, rep) + '`' : '—'} |`);
}
const outFile = path.join(ARTIFACTS, `final-${stamp}.md`);
fs.writeFileSync(outFile, lines.join('\n') + '\n', 'utf8');
console.log(`\n${'='.repeat(78)}\nИТОГ ФИНАЛЬНОГО ПРОГОНА: ${failed.length === 0 ? 'PASS ✅' : 'FAIL ❌'} (${results.length - failed.length}/${results.length})`);
for (const r of results) console.log(`  ${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.name}`);
console.log(`сводка: ${outFile}`);
process.exitCode = failed.length === 0 ? 0 : 1;
