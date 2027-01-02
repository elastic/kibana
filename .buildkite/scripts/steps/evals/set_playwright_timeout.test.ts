/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawnSync } from 'child_process';
import Path from 'path';

const script = Path.join(__dirname, 'set_playwright_timeout.sh');

const run = (jobMinutes: string | undefined, elapsedSeconds: number, override?: string) =>
  spawnSync(
    'bash',
    [
      '-euc',
      'source "$1"; set_playwright_timeout "$2"; printenv PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS || true',
      'bash',
      script,
      String(elapsedSeconds),
    ],
    {
      env: {
        PATH: process.env.PATH,
        BUILDKITE_TIMEOUT: jobMinutes,
        PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS: override,
      },
      encoding: 'utf8',
    }
  );

describe('set_playwright_timeout', () => {
  it('leaves 286 minutes for a 300-minute job after four minutes of setup', () => {
    expect(run('300', 4 * 60)).toMatchObject({ status: 0, stdout: `${286 * 60}\n` });
  });

  it('uses the job budget when the fanout supplies an empty override', () => {
    expect(run('120', 4 * 60, '')).toMatchObject({ status: 0, stdout: `${106 * 60}\n` });
  });

  it('caps the reserve at half the job budget for short runs', () => {
    expect(run('1', 10)).toMatchObject({ status: 0, stdout: '20\n' });
  });

  it.each([600, 601])(
    'fails before launch when setup uses %i seconds of a 20-minute job',
    (elapsed) => {
      expect(run('20', elapsed)).toMatchObject({
        status: 1,
        stderr: expect.stringContaining('No time left to start Playwright'),
        stdout: '',
      });
    }
  );

  it.each(['0', '4711'])('honors an explicit override of %s even after slow setup', (override) => {
    expect(run('20', 601, override)).toMatchObject({ status: 0, stdout: `${override}\n` });
  });

  it.each([undefined, 'false', '0'])('keeps the Scout default for a job budget of %s', (budget) => {
    expect(run(budget, 240)).toMatchObject({ status: 0, stdout: '' });
  });
});
