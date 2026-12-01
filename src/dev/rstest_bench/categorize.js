/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: classify Rstest failures per config (shards merged) into migration-cost
// categories. Reads every rstest_*.out under the results directory and writes categories.json there.
// Usage: node categorize.js <results dir>
const Fs = require('fs');
const Path = require('path');

const DIR = process.argv[2];
if (!DIR) throw new Error('Usage: node categorize.js <results dir>');

const strip = (text) => String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');

const CATEGORIES = [
  // [name, effort, predicate(message, diff)]
  [
    'error snapshot format ("msg" -> [Error: msg])',
    'regenerate',
    (m, d) => /Snapshot .* mismatched/.test(m) && /^\+\s*\[?\w*Error[:\]]/m.test(d),
  ],
  ['snapshot (key/format, not inspected)', 'regenerate', (m) => /Snapshot .* mismatched/.test(m)],
  [
    'mock factory reads a later const (TDZ)',
    'test edit',
    (m) => /Cannot access '.+' before initialization/.test(m),
  ],
  ['done() callback', 'test edit', (m) => /done\(\) callback is deprecated/.test(m)],
  ['empty describe', 'test edit', (m) => /No test found in suite/.test(m)],
  [
    'assign to read-only module export (namespace/automock)',
    'test edit',
    (m) => /which has only a getter/.test(m),
  ],
  [
    'automock cannot load original module',
    'test edit',
    (m) => /\{ mock: true \}\) failed: cannot load original module/.test(m),
  ],
  [
    'rs.mock with non-literal path',
    'test edit',
    (m) => /expects a string literal as the first argument/.test(m),
  ],
  ['timeout', 'investigate', (m) => /timed out in \d+ms/.test(m)],
  [
    'module not found / parse',
    'investigate',
    (m) => /Cannot find module|Module parse failed|Module not found/.test(m),
  ],
];

const reports = (dir) =>
  Fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = Path.join(dir, entry.name);
    if (entry.isDirectory()) return reports(path);
    return /^rstest_.*\.out$/.test(entry.name) ? [path] : [];
  });

const classify = (message, diff) =>
  CATEGORIES.find(([, , predicate]) => predicate(message, diff)) ?? [];

// Per config: summed summary counts and failure buckets over its shards.
const configs = {};
for (const path of reports(DIR)) {
  const config = Path.basename(path)
    .replace(/^rstest_|\.out$/g, '')
    .replace(/\.\d+of\d+$/, '');
  const text = Fs.readFileSync(path, 'utf8');
  const start = text.search(/^\{\s*"tool": "rstest"/m);
  if (start < 0) continue;
  const report = JSON.parse(text.slice(start));
  const entry = (configs[config] ??= { summary: {}, files: new Set(), buckets: {} });
  for (const [key, value] of Object.entries(report.summary)) {
    if (typeof value === 'number') entry.summary[key] = (entry.summary[key] ?? 0) + value;
  }
  const add = (category, effort, testPath, tests) => {
    const bucket = (entry.buckets[category] ??= { effort, tests: 0, files: new Set() });
    bucket.tests += tests;
    bucket.files.add(testPath);
    entry.files.add(testPath);
  };
  for (const test of report.tests.filter((t) => /fail/.test(t.status))) {
    const error = test.errors?.[0] ?? {};
    const message = strip(error.message);
    const [category, effort] = classify(message, strip(error.diff));
    add(
      category ?? `other: ${message.replace(/\d+/g, 'N').slice(0, 90)}`,
      effort ?? 'investigate',
      test.testPath,
      1
    );
  }
  for (const file of report.files) {
    if (!/fail/.test(file.status) || !file.errors?.length) continue;
    if (report.tests.some((t) => t.testPath === file.testPath && /fail/.test(t.status))) continue;
    const message = strip(file.errors[0].message);
    const [category, effort] = classify(message, '');
    add(
      `${category ?? `file fails to load: ${message.replace(/\d+/g, 'N').slice(0, 90)}`} [file]`,
      effort ?? 'investigate',
      file.testPath,
      0
    );
  }
}

const summary = Object.fromEntries(
  Object.entries(configs)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([config, { summary: counts, files, buckets }]) => [
      config,
      {
        ...counts,
        filesWithIssues: files.size,
        buckets: Object.fromEntries(
          Object.entries(buckets)
            .sort((a, b) => b[1].tests + b[1].files.size - (a[1].tests + a[1].files.size))
            .map(([key, bucket]) => [
              key,
              { effort: bucket.effort, tests: bucket.tests, files: bucket.files.size },
            ])
        ),
      },
    ])
);

Fs.writeFileSync(Path.join(DIR, 'categories.json'), JSON.stringify(summary, null, 2));
for (const [config, s] of Object.entries(summary)) {
  console.log(
    `\n## ${config}: ${s.passedTests}/${s.tests} passed, ${s.failedTests} failed, ${
      s.skippedTests + s.todoTests
    } skipped, ${s.filesWithIssues} files with issues (of ${s.testFiles})`
  );
  for (const [key, bucket] of Object.entries(s.buckets)) {
    console.log(
      `  ${String(bucket.tests).padStart(4)} tests ${String(bucket.files).padStart(3)} files  [${
        bucket.effort
      }] ${key}`
    );
  }
}
