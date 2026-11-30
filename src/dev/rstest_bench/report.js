/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: Markdown comparison of Jest and Rstest from run_config.sh and run_group.sh
// results: per group of runs (run_group.sh), and per config with its shards summed. Reads every
// times.txt and groups.txt under the results directory, so CI's per-job artifact folders work as
// they are. Also writes report.json next to them.
// Usage: node report.js <results dir>
const Fs = require('fs');
const Path = require('path');

const DIR = process.argv[2];
if (!DIR) throw new Error('Usage: node report.js <results dir>');

const JEST_LABELS = { 'jest-cold': 'Jest cold', 'jest-warm': 'Jest warm', jest: 'Jest' };
const sum = (values) => values.reduce((a, b) => a + b, 0);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};
// Test durations measured with a faked `Date` can be negative or absurd; ignore those.
const validDuration = (ms) => (ms >= 0 && ms < 600_000 ? ms : 0);
const readJson = (path) => (Fs.existsSync(path) ? JSON.parse(Fs.readFileSync(path, 'utf8')) : null);

const filesNamed = (dir, name) =>
  Fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = Path.join(dir, entry.name);
    if (entry.isDirectory()) return filesNamed(path, name);
    return entry.name === name ? [path] : [];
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
const rstestResult = (base, mode, run) => {
  const path = Path.join(base, `${mode}_${run}.out`);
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

// runs[run][mode]: one run is a config or one shard of it; groups[group][mode] for the timed
// phases of run_group.sh (jest-group, rstest-group, rstest-group-<variant>). A retried job appends
// again; last wins.
const runs = {};
const groups = {};
for (const file of filesNamed(DIR, 'times.txt')) {
  const base = Path.dirname(file);
  for (const line of Fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const match = line.match(
      /^(\S+) (\S+) exit=(\d+) real\/user\/sys=([\d.]+) ([\d.]+) ([\d.]+) peakRssMB=(\d+)/
    );
    if (!match) continue;
    const [, mode, run, exit, real, user, sys, rss] = match;
    const timing = {
      exit: Number(exit),
      real: Number(real),
      cpu: Number(user) + Number(sys),
      rss: Number(rss),
    };
    if (/^(jest|rstest)-group/.test(mode)) {
      (groups[run] ??= {})[mode] = timing;
      continue;
    }
    const result = mode.startsWith('rstest')
      ? rstestResult(base, mode, run)
      : jestResult(base, mode, run);
    (runs[run] ??= {})[mode] = { ...timing, ...result };
  }
}
for (const file of filesNamed(DIR, 'groups.txt')) {
  for (const line of Fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const [, group, workers, pool, members] =
      line.match(/^(\S+) rstestWorkers=(\d+)(?: pool=(\S+))? runs=(.*)$/) ?? [];
    if (group) {
      Object.assign((groups[group] ??= {}), {
        workers: Number(workers),
        pool: pool ?? 'forks',
        runs: members.split(' '),
      });
    }
  }
}

const jestModes = Object.keys(JEST_LABELS).filter((mode) =>
  Object.values(runs).some((modes) => modes[mode])
);
// The Jest run compared for CPU, memory, tests and phases: the warm one when there is one.
const mainJest = jestModes.includes('jest-warm') ? 'jest-warm' : jestModes[0];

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

Fs.writeFileSync(Path.join(DIR, 'report.json'), JSON.stringify({ groups, runs, configs }, null, 2));

const n = (value, digits = 0) =>
  value === undefined
    ? '-'
    : Number(value).toLocaleString('en-US', {
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      });
const ratio = (a, b) => (a && b ? `${n(a / b, 2)}×` : '-');
const row = (cells) => `| ${cells.join(' | ')} |`;
const lines = ['## Rstest benchmark', ''];

const groupNames = Object.keys(groups)
  .filter((group) => groups[group]['jest-group'] || groups[group]['rstest-group'])
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (groupNames.length) {
  lines.push(
    "Each job runs the work of one CI Jest agent: a group of CI shards. Jest runs them as CI does, all at once from a cold cache, each `--runInBand`. Rstest runs the same shards one after another, each with several workers. Times are each phase's wall time on the same agent; memory is the peak RSS of the phase's process tree. File snapshots are written fresh for Rstest, so only inline snapshots are compared.",
    '',
    row([
      'Group',
      'Runs',
      'Rstest workers (pool)',
      'Jest s (all at once)',
      'Rstest s (one at a time)',
      'Speedup',
      'CPU s Jest / Rstest',
      'Peak RSS MB Jest / Rstest',
    ]),
    row(Array(8).fill('---'))
  );
  const totals = { jest: 0, rstest: 0, groups: 0 };
  for (const name of groupNames) {
    const group = groups[name];
    const jest = group['jest-group'];
    const rs = group['rstest-group'];
    if (jest && rs) {
      totals.jest += jest.real;
      totals.rstest += rs.real;
      totals.groups++;
    }
    lines.push(
      row([
        name,
        (group.runs ?? []).join(', '),
        `${n(group.workers)} (${group.pool ?? 'forks'})`,
        n(jest?.real),
        n(rs?.real),
        ratio(jest?.real, rs?.real),
        `${n(jest?.cpu)} / ${n(rs?.cpu)}`,
        `${n(jest?.rss)} / ${n(rs?.rss)}`,
      ])
    );
  }
  lines.push(
    row([
      `**Total**, groups with both phases: ${totals.groups}`,
      '',
      '',
      n(totals.jest),
      n(totals.rstest),
      ratio(totals.jest, totals.rstest),
      '',
      '',
    ]),
    '',
    '### Per config (shards summed; Jest times are with the rest of the group running alongside)',
    ''
  );
} else {
  lines.push(
    "Each job runs one CI shard of a config under Jest (`--runInBand`, cold then warm cache) and then Rstest (one worker), on the same agent. Times are summed over shards; memory is the peak RSS of the largest shard's process tree. File snapshots are written fresh for Rstest, so only inline snapshots are compared.",
    ''
  );
}

const names = Object.keys(configs).sort();
const label = (mode) => JEST_LABELS[mode];
lines.push(
  row([
    'Config',
    'Shards',
    ...jestModes.map((mode) => `${label(mode)} s`),
    'Rstest s',
    ...jestModes.map((mode) => `Speedup vs ${label(mode)}`),
    `CPU s ${label(mainJest)} / Rstest`,
    `Peak RSS MB ${label(mainJest)} / Rstest`,
    `Tests passed ${label(mainJest)} / Rstest`,
  ]),
  row(Array(jestModes.length * 2 + 6).fill('---'))
);
const totals = { rstest: 0, configs: 0, ...Object.fromEntries(jestModes.map((mode) => [mode, 0])) };
for (const name of names) {
  const config = configs[name];
  const ok = (mode) => complete(config, mode);
  const value = (mode, key) => (ok(mode) ? config.modes[mode][key] : undefined);
  if ([...jestModes, 'rstest'].every(ok)) {
    for (const mode of [...jestModes, 'rstest']) totals[mode] += config.modes[mode].real;
    totals.configs++;
  }
  const jest = config.modes[mainJest];
  const rs = config.modes.rstest;
  lines.push(
    row([
      name,
      config.shards,
      ...jestModes.map((mode) => n(value(mode, 'real'))),
      n(value('rstest', 'real')),
      ...jestModes.map((mode) => ratio(value(mode, 'real'), value('rstest', 'real'))),
      `${n(value(mainJest, 'cpu'))} / ${n(value('rstest', 'cpu'))}`,
      `${n(jest?.rss)} / ${n(rs?.rss)}`,
      `${n(jest?.passed)}/${n(jest?.tests)} / ${n(rs?.passed)}/${n(rs?.tests)}`,
    ])
  );
}
lines.push(
  row([
    `**Total**, configs with all runs: ${totals.configs}`,
    '',
    ...jestModes.map((mode) => n(totals[mode])),
    n(totals.rstest),
    ...jestModes.map((mode) => ratio(totals[mode], totals.rstest)),
    '',
    '',
    '',
  ])
);

// Rstest variants (run_group.sh RSTEST_VARIANTS); the baseline is mode rstest / rstest-group.
const VARIANT_LABELS = {
  '': 'baseline',
  nocycle: 'no export-getter patch',
  noisolate: '`isolate: false`',
  both: '`isolate: false`, no export-getter patch',
};
const groupMode = (variant) => (variant ? `rstest-group-${variant}` : 'rstest-group');
const runMode = (variant) => (variant ? `rstest-${variant}` : 'rstest');
const variants = Object.keys(VARIANT_LABELS).filter((variant) =>
  Object.values(groups).some((group) => group[groupMode(variant)])
);
if (variants.length > 1) {
  const complete = groupNames.filter(
    (group) =>
      groups[group]['jest-group'] && variants.every((variant) => groups[group][groupMode(variant)])
  );
  const phaseTotal = (mode, key) => sum(complete.map((group) => groups[group][mode][key]));
  const jestTotal = phaseTotal('jest-group', 'real');
  const baseTotal = variants.includes('') ? phaseTotal('rstest-group', 'real') : undefined;
  const allRuns = Object.values(runs);
  lines.push(
    '',
    '### Rstest variants (same shards and agent, one variant after another)',
    '',
    `Totals over the ${complete.length} groups that ran every variant; Jest took ${n(jestTotal)} s for them (all at once, \`--runInBand\`).`,
    '',
    row([
      'Variant',
      'Rstest s',
      'vs Jest',
      'vs baseline',
      'CPU s',
      'Peak RSS MB (largest group)',
      'Tests passed',
    ]),
    row(Array(7).fill('---'))
  );
  for (const variant of variants) {
    const mode = groupMode(variant);
    const total = phaseTotal(mode, 'real');
    const results = allRuns.map((modes) => modes[runMode(variant)]).filter(Boolean);
    lines.push(
      row([
        VARIANT_LABELS[variant],
        n(total),
        ratio(jestTotal, total),
        ratio(baseTotal, total),
        n(phaseTotal(mode, 'cpu')),
        n(Math.max(...complete.map((group) => groups[group][mode].rss))),
        `${n(sum(results.map((result) => result.passed ?? 0)))}/${n(sum(results.map((result) => result.tests ?? 0)))}`,
      ])
    );
  }
  lines.push(
    '',
    row(['Config', ...variants.map((variant) => `${VARIANT_LABELS[variant]}: s, passed`)]),
    row(Array(variants.length + 1).fill('---'))
  );
  for (const name of names) {
    const modes = configs[name].modes;
    lines.push(
      row([
        name,
        ...variants.map((variant) => {
          const result = modes[runMode(variant)];
          return result ? `${n(result.real)}, ${n(result.passed)}/${n(result.tests)}` : '-';
        }),
      ])
    );
  }
}

lines.push(
  '',
  '### Where the time goes (seconds, summed over files and shards)',
  '',
  row([
    'Config',
    `${label(mainJest)} outside tests`,
    `${label(mainJest)} in tests`,
    'Rstest build',
    'Rstest load',
    'Rstest in tests',
    'Rstest file load ms (median, shard average)',
  ]),
  row(Array(7).fill('---'))
);
for (const name of names) {
  const jest = configs[name].modes[mainJest];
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
  [...jestModes, 'rstest']
    .filter((mode) => !modes[mode] || modes[mode].tests === undefined)
    .map((mode) => `${mode} ${run}${modes[mode] ? ` (exit ${modes[mode].exit}, no report)` : ''}`)
);
if (missing.length) {
  lines.push('', '### Runs without a report', '', ...missing.map((entry) => `- ${entry}`));
}

process.stdout.write(`${lines.join('\n')}\n`);
