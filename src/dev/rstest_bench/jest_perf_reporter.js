/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: Jest reporter writing per-file timing (perfStats) and per-test durations as JSONL.
// Use: --reporters=default --reporters=<this file>, with JEST_PERF_OUT=<path>.
const Fs = require('fs');

class PerfReporter {
  constructor() {
    this.out = process.env.JEST_PERF_OUT;
    if (this.out) Fs.writeFileSync(this.out, '');
  }

  onTestResult(test, result) {
    if (!this.out) return;
    Fs.appendFileSync(
      this.out,
      JSON.stringify({
        file: result.testFilePath,
        perf: result.perfStats,
        failureMessage: result.testExecError
          ? String(result.testExecError.message).slice(0, 300)
          : null,
        tests: result.testResults.map((t) => ({
          name: [...t.ancestorTitles, t.title].join(' > '),
          status: t.status,
          duration: t.duration ?? 0,
        })),
      }) + '\n'
    );
  }
}

module.exports = PerfReporter;
