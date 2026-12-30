/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DEFAULT_THRESHOLDS, evaluateRuntime } from './evaluate_runtime';
import type { RuntimeWindows, SubActionStats } from './runtime_report';

const USABLE: RuntimeWindows = { recentDays: 7, baselineDays: 28, baselineUsable: true };
const NO_BASELINE: RuntimeWindows = { recentDays: 7, baselineDays: 1, baselineUsable: false };

const stats = (overrides: Partial<SubActionStats> = {}): SubActionStats => ({
  connector: '.example',
  subAction: 'search',
  executions: 1000,
  baselineExecutions: 4000,
  handler: { failures: 0, deployments: 0 },
  vendor4xx: { failures: 0, deployments: 0, baselineFailures: 0 },
  ...overrides,
});

describe('evaluateRuntime', () => {
  it('calls a connector healthy when nothing fails often', () => {
    expect(evaluateRuntime([stats()], USABLE)).toEqual([
      {
        connector: '.example',
        outcome: 'healthy',
        findings: [],
        suppressed: [],
        checkedSubActions: 1,
        cleanSubActions: ['search'],
      },
    ]);
  });

  it('does not call a sub-action clean while a failure rate stays high without rising', () => {
    // The baseline has absorbed the break: 20% before and now, so there is no rise
    const steady = stats({
      vendor4xx: { failures: 200, deployments: 4, baselineFailures: 800 },
    });
    const [entry] = evaluateRuntime([steady], USABLE);

    expect(entry.outcome).toBe('healthy');
    expect(entry.cleanSubActions).toEqual([]);
  });

  it('does not call a sub-action clean while a failure is only held back', () => {
    const [entry] = evaluateRuntime([stats({ handler: { failures: 20, deployments: 1 } })], USABLE);

    expect(entry.cleanSubActions).toEqual([]);
  });

  it('lists only the sub-actions judged clean', () => {
    const [entry] = evaluateRuntime(
      [
        stats({ subAction: 'read' }),
        stats({ subAction: 'write', handler: { failures: 20, deployments: 4 } }),
      ],
      USABLE
    );

    expect(entry.cleanSubActions).toEqual(['read']);
  });

  it('leaves out a sub-action with too few executions to judge', () => {
    const quiet = stats({ executions: DEFAULT_THRESHOLDS.minExecutions - 1 });
    expect(evaluateRuntime([quiet], USABLE)).toEqual([]);
  });

  describe('handler failures', () => {
    it('is a finding above the rate in enough deployments', () => {
      const [entry] = evaluateRuntime(
        [stats({ handler: { failures: 20, deployments: 4 } })],
        USABLE
      );
      expect(entry.outcome).toBe('finding');
      expect(entry.findings).toEqual([
        { kind: 'handler', subAction: 'search', rate: 0.02, deployments: 4 },
      ]);
    });

    it('is held back, and listed as suppressed, below the minimum deployments', () => {
      const [entry] = evaluateRuntime(
        [stats({ handler: { failures: 20, deployments: 1 } })],
        USABLE
      );
      expect(entry.outcome).toBe('healthy');
      expect(entry.suppressed).toEqual([
        {
          kind: 'handler',
          subAction: 'search',
          reason: 'below_min_deployments',
          rate: 0.02,
          deployments: 1,
        },
      ]);
    });

    it('is not a finding below the rate', () => {
      const [entry] = evaluateRuntime(
        [stats({ handler: { failures: 5, deployments: 9 } })],
        USABLE
      );
      expect(entry.outcome).toBe('healthy');
      expect(entry.suppressed).toEqual([]);
    });
  });

  describe('vendor rejections', () => {
    const rising = stats({ vendor4xx: { failures: 100, deployments: 5, baselineFailures: 40 } });

    it('is a finding when it rose well above its own baseline', () => {
      // 10% now against 1% before
      const [entry] = evaluateRuntime([rising], USABLE);
      expect(entry.outcome).toBe('finding');
      expect(entry.findings).toEqual([
        { kind: 'vendor_4xx', subAction: 'search', rate: 0.1, baselineRate: 0.01, deployments: 5 },
      ]);
    });

    it('is not a finding when the rate was always there', () => {
      const standing = stats({
        vendor4xx: { failures: 100, deployments: 5, baselineFailures: 400 },
      });
      const [entry] = evaluateRuntime([standing], USABLE);
      expect(entry.outcome).toBe('healthy');
      expect(entry.suppressed).toEqual([]);
    });

    it('is not a finding below the rate floor, however much it rose', () => {
      const small = stats({ vendor4xx: { failures: 5, deployments: 5, baselineFailures: 0 } });
      expect(evaluateRuntime([small], USABLE)[0].outcome).toBe('healthy');
    });

    it('is held back when there are no days with classes to compare against', () => {
      const [entry] = evaluateRuntime([rising], NO_BASELINE);
      expect(entry.outcome).toBe('healthy');
      expect(entry.suppressed).toEqual([
        {
          kind: 'vendor_4xx',
          subAction: 'search',
          reason: 'no_baseline',
          rate: 0.1,
          deployments: 5,
        },
      ]);
    });

    it('is held back when the baseline ran too little to compare against', () => {
      const thin = stats({
        baselineExecutions: DEFAULT_THRESHOLDS.minBaselineExecutions - 1,
        vendor4xx: { failures: 100, deployments: 5, baselineFailures: 0 },
      });
      expect(evaluateRuntime([thin], USABLE)[0].suppressed[0].reason).toBe('no_baseline');
    });

    it('is held back below the minimum deployments', () => {
      const single = stats({ vendor4xx: { failures: 100, deployments: 1, baselineFailures: 0 } });
      const [entry] = evaluateRuntime([single], USABLE);
      expect(entry.outcome).toBe('healthy');
      expect(entry.suppressed[0].reason).toBe('below_min_deployments');
    });
  });

  it('calls a connector a finding when any of its sub-actions is, and sorts connectors', () => {
    const entries = evaluateRuntime(
      [
        stats({ connector: '.zeta' }),
        stats({ connector: '.alpha', subAction: 'read' }),
        stats({
          connector: '.alpha',
          subAction: 'write',
          handler: { failures: 30, deployments: 3 },
        }),
      ],
      USABLE
    );
    expect(
      entries.map(({ connector, outcome, checkedSubActions }) => [
        connector,
        outcome,
        checkedSubActions,
      ])
    ).toEqual([
      ['.alpha', 'finding', 2],
      ['.zeta', 'healthy', 1],
    ]);
  });

  it('orders findings and held-back findings by sub-action, whatever order the rows came in', () => {
    const failing = (subAction: string) =>
      stats({
        subAction,
        handler: { failures: 30, deployments: 3 },
        vendor4xx: { failures: 100, deployments: 1, baselineFailures: 0 },
      });
    const [forward] = evaluateRuntime([failing('read'), failing('write')], USABLE);
    const [backward] = evaluateRuntime([failing('write'), failing('read')], USABLE);

    expect(backward).toEqual(forward);
    expect(forward.findings.map(({ subAction }) => subAction)).toEqual(['read', 'write']);
    expect(forward.suppressed.map(({ subAction }) => subAction)).toEqual(['read', 'write']);
  });

  it('takes the thresholds it is given', () => {
    const lenient = { ...DEFAULT_THRESHOLDS, minDeployments: 1 };
    const [entry] = evaluateRuntime(
      [stats({ handler: { failures: 20, deployments: 1 } })],
      USABLE,
      lenient
    );
    expect(entry.outcome).toBe('finding');
  });
});
