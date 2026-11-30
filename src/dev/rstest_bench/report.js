/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: Markdown comparison of Jest and Rstest from run_config.sh results, per config
// (shards summed). Reads every times.txt under the results directory, so CI's per-job artifact
// folders work as they are. Also writes report.json next to them.
// Usage: node report.js <results dir>
const Fs = require('fs');
const Path = require('path');

const DIR = process.argv[2];
if (!DIR) throw new Error('Usage: node report.js <results dir>');

const MODES = ['jest-cold', 'jest-warm', 'rstest'];
const sum = (values) => values.reduce((a, b) => a + b, 0);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};
// Test durations measured with a faked `Date` can be negative or absurd; ignore those.
const validDuration = (ms) => (ms >= 0 && ms < 600_000 ? ms : 0);
const readJson = (path) => (Fs.existsSync(path) ? JSON.parse(Fs.readFileSync(path, 'utf8')) : null);

const timesFiles = (dir) =>
  Fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = Path.join(dir, entry.name);
    if (entry.isDirectory()) return timesFiles(path);
    return entry.name === 'times.txt' ? [path] : [];
  });

// Jest: totals from its --json report; per file, perfStats only carry start/end/runtime, so
// "outside tests" is environment creation, setup files, module loading/transform and hooks together.
const jestResult = (base, mode, run) => {
  const report = readJson(Path.join(base, `${mode}_${run}.json`));
  const perfPath = Path.join(base, `${mode}_${run}.perf.jsonl`);
  const files = Fs.existsSync(perfPath)
    ? Fs.readFileSync(perfPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
  const total = files.map((file) => file.perf.runtime ?? 0);
  const inTests = files.map((file) => sum(file.tests.map((test) => validDuration(test.duration))));
  return {
    tests: report?.numTotalTests,
    passed: report?.numPassedTests,
    failedFiles: report ? report.numFailedTestSuites : undefined,
    outsideS: (sum(total) - sum(inTests)) / 1000,
    inTestsS: sum(inTests) / 1000,
  };
};

// Rstest: build once, then per file `loadDuration` (environment, setup files, importing the test
// file's module graph) and `duration` (running it). Its JSON report follows any build output.
const rstestResult = (base, run) => {
  const path = Path.join(base, `rstest_${run}.out`);
  if (!Fs.existsSync(path)) return {};
  const text = Fs.readFileSync(path, 'utf8');
  const start = text.search(/^\{\s*"tool": "rstest"/m);
  if (start < 0) return {};
  const report = JSON.parse(text.slice(start));
  return {
    tests: report.summary.tests,
    passed: report.summary.passedTests,
    failedFiles: report.summary.failedFiles,
    buildS: (report.durationMs.build ?? 0) / 1000,
    loadS: sum(report.files.map((file) => file.loadDuration ?? 0)) / 1000,
    inTestsS: sum(report.tests.map((test) => validDuration(test.duration ?? 0))) / 1000,
    medianLoadMs: median(report.files.map((file) => file.loadDuration ?? 0)),
  };
};

// runs[run][mode]: one run is a config or one shard of it. A retried job appends again; last wins.
const runs = {};
for (const file of timesFiles(DIR)) {
  const base = Path.dirname(file);
  for (const line of Fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const match = line.match(
      /^(\S+) (\S+) exit=(\d+) real\/user\/sys=([\d.]+) ([\d.]+) ([\d.]+) peakRssMB=(\d+)/
    );
    if (!match) continue;
    const [, mode, run, exit, real, user, sys, rss] = match;
    const result = mode === 'rstest' ? rstestResult(base, run) : jestResult(base, mode, run);
    (runs[run] ??= {})[mode] = {
      exit: Number(exit),
      real: Number(real),
      cpu: Number(user) + Number(sys),
      rss: Number(rss),
      ...result,
    };
  }
}

// Per config: sums over shards, the largest shard's memory.
const configs = {};
for (const [run, modes] of Object.entries(runs)) {
  const config = (configs[run.replace(/\.\d+of\d+$/, '')] ??= { shards: 0, modes: {} });
  config.shards++;
  for (const [mode, result] of Object.entries(modes)) {
    const total = (config.modes[mode] ??= { runs: 0 });
    total.runs++;
    for (const [key, value] of Object.entries(result)) {
      if (typeof value !== 'number') continue;
      total[key] = key === 'rss' ? Math.max(total[key] ?? 0, value) : (total[key] ?? 0) + value;
    }
  }
}
// A config is complete for a mode when every shard produced a report for it.
const complete = (config, mode) =>
  config.modes[mode]?.runs === config.shards && config.modes[mode].tests !== undefined;

Fs.writeFileSync(Path.join(DIR, 'report.json'), JSON.stringify({ runs, configs }, null, 2));

const n = (value, digits = 0) =>
  value === undefined
    ? '-'
    : Number(value).toLocaleString('en-US', {
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      });
const ratio = (a, b) => (a && b ? `${n(a / b, 2)}×` : '-');
const row = (cells) => `| ${cells.join(' | ')} |`;
const names = Object.keys(configs).sort();

const lines = [
  '## Rstest benchmark',
  '',
  "Each job runs one CI shard of a config under Jest (`--runInBand`, cold then warm cache) and then Rstest (one worker), on the same agent. Times are summed over shards; memory is the peak RSS of the largest shard's process tree. File snapshots are written fresh for Rstest, so only inline snapshots are compared.",
  '',
  row([
    'Config',
    'Shards',
    'Jest cold s',
    'Jest warm s',
    'Rstest s',
    'Speedup vs cold',
    'Speedup vs warm',
    'CPU s Jest warm / Rstest',
    'Peak RSS MB Jest / Rstest',
    'Tests passed Jest / Rstest',
  ]),
  row(Array(10).fill('---')),
];
const totals = { cold: 0, warm: 0, rstest: 0, configs: 0 };
for (const name of names) {
  const config = configs[name];
  const cold = config.modes['jest-cold'];
  const warm = config.modes['jest-warm'];
  const rs = config.modes.rstest;
  const ok = (mode) => complete(config, mode);
  if (ok('jest-cold') && ok('jest-warm') && ok('rstest')) {
    totals.cold += cold.real;
    totals.warm += warm.real;
    totals.rstest += rs.real;
    totals.configs++;
  }
  lines.push(
    row([
      name,
      config.shards,
      ok('jest-cold') ? n(cold.real) : '-',
      ok('jest-warm') ? n(warm.real) : '-',
      ok('rstest') ? n(rs.real) : '-',
      ok('jest-cold') && ok('rstest') ? ratio(cold.real, rs.real) : '-',
      ok('jest-warm') && ok('rstest') ? ratio(warm.real, rs.real) : '-',
      `${ok('jest-warm') ? n(warm.cpu) : '-'} / ${ok('rstest') ? n(rs.cpu) : '-'}`,
      `${n((warm ?? cold)?.rss)} / ${n(rs?.rss)}`,
      `${n((warm ?? cold)?.passed)}/${n((warm ?? cold)?.tests)} / ${n(rs?.passed)}/${n(rs?.tests)}`,
    ])
  );
}
lines.push(
  row([
    `**Total**, configs with all three runs: ${totals.configs}`,
    '',
    n(totals.cold),
    n(totals.warm),
    n(totals.rstest),
    ratio(totals.cold, totals.rstest),
    ratio(totals.warm, totals.rstest),
    '',
    '',
    '',
  ])
);

lines.push(
  '',
  '### Where the time goes (seconds, summed over files and shards)',
  '',
  row([
    'Config',
    'Jest outside tests',
    'Jest in tests',
    'Rstest build',
    'Rstest load',
    'Rstest in tests',
    'Rstest file load ms (median, shard average)',
  ]),
  row(Array(7).fill('---'))
);
for (const name of names) {
  const jest = configs[name].modes['jest-warm'] ?? configs[name].modes['jest-cold'];
  const rs = configs[name].modes.rstest;
  lines.push(
    row([
      name,
      n(jest?.outsideS),
      n(jest?.inTestsS),
      n(rs?.buildS),
      n(rs?.loadS),
      n(rs?.inTestsS),
      n(rs && rs.medianLoadMs / rs.runs),
    ])
  );
}

const missing = Object.entries(runs).flatMap(([run, modes]) =>
  MODES.filter((mode) => !modes[mode] || modes[mode].tests === undefined).map(
    (mode) => `${mode} ${run}${modes[mode] ? ` (exit ${modes[mode].exit}, no report)` : ''}`
  )
);
if (missing.length) {
  lines.push('', '### Runs without a report', '', ...missing.map((entry) => `- ${entry}`));
}

process.stdout.write(`${lines.join('\n')}\n`);
