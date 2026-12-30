/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DRIFT_ISSUE_LABEL } from './issue_marker';
import { drifted, healthy } from '../__fixtures__/drift_fixtures';
import { renderDriftIssue } from './drift_issue';
import type { DriftIssue, IssueTracker } from './surface_drift';
import { surfaceDrift } from './surface_drift';
import { DEFAULT_THRESHOLDS } from '../runtime_signal/evaluate_runtime';
import {
  isRuntimeOnly,
  renderRuntimeIssue,
  withRuntimeSection,
  runtimeSection,
} from '../runtime_signal/runtime_issue';
import type { ConnectorRuntime, RuntimeReport } from '../runtime_signal/runtime_report';

const OWNERS = ['elastic/response-ops'];
const BUILD = 'https://buildkite.com/build/1';

const failing = (connector: string): ConnectorRuntime => ({
  connector,
  outcome: 'finding',
  findings: [{ kind: 'handler', subAction: 'search', rate: 0.03, deployments: 4 }],
  suppressed: [],
  checkedSubActions: 2,
  cleanSubActions: [],
});

const quiet = (connector: string): ConnectorRuntime => ({
  connector,
  outcome: 'healthy',
  findings: [],
  suppressed: [],
  checkedSubActions: 2,
  cleanSubActions: ['search'],
});

const reportOf = (
  connectors: ConnectorRuntime[],
  status: RuntimeReport['status'] = 'ok'
): RuntimeReport => ({
  generatedAt: '2026-12-18T10:00:00Z',
  status,
  windows: { recentDays: 7, baselineDays: 0, baselineUsable: false },
  thresholds: DEFAULT_THRESHOLDS,
  connectors,
});

const createTracker = (initial: DriftIssue[] = []) => {
  const issues = [...initial];
  const comments: Array<[number, string]> = [];
  const tracker: IssueTracker = {
    list: jest.fn(async () => issues),
    create: jest.fn(async ({ title, body, labels }) => {
      const issue: DriftIssue = {
        number: 100 + issues.length,
        state: 'open',
        title,
        body,
        url: 'url',
        labels,
      };
      issues.push(issue);
      return issue;
    }),
    update: jest.fn(async (number, changes) => {
      const index = issues.findIndex((issue) => issue.number === number);
      issues[index] = { ...issues[index], ...changes };
    }),
    comment: jest.fn(async (number, body) => {
      comments.push([number, body]);
    }),
    addLabels: jest.fn(async () => {}),
  };
  return { tracker, issues, comments };
};

const surface = (
  tracker: IssueTracker,
  report: Parameters<typeof surfaceDrift>[0]['report'],
  runtime?: RuntimeReport,
  known = ['.acme'],
  registered?: string[]
) =>
  surfaceDrift({
    report,
    runtime,
    tracker,
    repo: 'elastic/kibana',
    dryRun: false,
    ownersOf: () => OWNERS,
    knownConnectors: new Set(known),
    ...(registered ? { registeredConnectors: new Set(registered) } : {}),
    buildUrl: BUILD,
    log: { info: () => {}, warning: () => {} },
  });

const driftIssue = (number: number, state: 'open' | 'closed' = 'open'): DriftIssue => ({
  number,
  state,
  ...renderDriftIssue(drifted, { owners: OWNERS, buildUrl: BUILD }),
  url: `url/${number}`,
  labels: [DRIFT_ISSUE_LABEL],
});

const runtimeIssue = (number: number, state: 'open' | 'closed' = 'open'): DriftIssue => ({
  number,
  state,
  ...renderRuntimeIssue(failing('.acme'), reportOf([failing('.acme')]), {
    owners: OWNERS,
    buildUrl: BUILD,
  }),
  url: `url/${number}`,
  labels: [DRIFT_ISSUE_LABEL],
});

describe('surfaceDrift with the runtime report', () => {
  it('files a runtime-only issue for a connector whose specs are fine', async () => {
    const { tracker, issues } = createTracker();
    const { actions } = await surface(tracker, [healthy], reportOf([failing('.acme')]));

    expect(actions).toEqual([
      { connector: '.acme', action: 'created', issue: expect.objectContaining({ number: 100 }) },
    ]);
    expect(issues[0].title).toBe('[Connectors][Validation] `.acme`: 1 action fails at runtime');
    expect(issues[0].body).toContain('| `search` | Error in connector code | 1-5% |');
    expect(issues[0].body).toContain('cc @elastic/response-ops');
  });

  it('shows rate bands only, never counts or deployments', async () => {
    const { tracker, issues } = createTracker();
    await surface(tracker, [healthy], reportOf([failing('.acme')]));

    expect(issues[0].body).not.toMatch(/\d+ deployments?|deployments?: ?\d/i);
    expect(issues[0].body).not.toMatch(/\b4\b/);
    expect(issues[0].body).not.toContain('0.03');
  });

  it('shows the rise of a vendor rejection against its baseline band', () => {
    const rising: ConnectorRuntime = {
      ...failing('.acme'),
      findings: [
        { kind: 'vendor_4xx', subAction: 'get', rate: 0.12, baselineRate: 0.02, deployments: 5 },
      ],
    };
    expect(runtimeSection(rising, { recentDays: 7 }).join('\n')).toContain(
      '| `get` | Vendor rejects the request (4xx) | 10-25% (before: 1-5%) |'
    );
  });

  it('adds the runtime section to a drift issue, before the line mentioning the owners', async () => {
    const { tracker, issues } = createTracker();
    await surface(tracker, [{ ...drifted, connector: '.acme' }], reportOf([failing('.acme')]));

    const [{ body }] = issues;
    expect(body).toContain('### Runtime failures');
    expect(body.indexOf('### Runtime failures')).toBeLessThan(body.indexOf('cc @'));
    expect(body.trimEnd().split('\n').at(-1)).toBe('cc @elastic/response-ops');
  });

  it('names both checks when a drift issue gains runtime failures', async () => {
    const { tracker, issues, comments } = createTracker([driftIssue(7)]);
    const { actions } = await surface(tracker, [drifted], reportOf([failing('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'updated' });
    expect(comments[0][1]).toContain('The drift and runtime checks found new findings');
    expect(issues[0].body).toContain('### Runtime failures');
  });

  it('leaves a runtime-only issue unchanged while it keeps failing', async () => {
    const { tracker } = createTracker([runtimeIssue(7)]);
    const { actions } = await surface(tracker, [healthy], reportOf([failing('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'unchanged' });
    expect(tracker.comment).not.toHaveBeenCalled();
  });

  it('closes a runtime issue only when both checks are healthy, naming both', async () => {
    const { tracker, issues, comments } = createTracker([runtimeIssue(7)]);
    const { actions } = await surface(tracker, [healthy], reportOf([quiet('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'closed' });
    expect(issues[0].state).toBe('closed');
    expect(comments[0][1]).toBe(
      'The drift check found `.acme` healthy and the runtime check found `.acme` healthy in https://buildkite.com/build/1; closing.'
    );
  });

  it('keeps a runtime issue open while the runtime check is unavailable or says nothing', async () => {
    for (const runtime of [reportOf([], 'unavailable'), reportOf([]), undefined]) {
      const { tracker, issues } = createTracker([runtimeIssue(7)]);
      const { actions } = await surface(tracker, [healthy], runtime);

      expect(actions[0]).toMatchObject({ action: 'inconclusive' });
      expect(issues[0].state).toBe('open');
    }
  });

  it('closes a drift issue when the runtime check says nothing about a quiet connector', async () => {
    const { tracker, issues } = createTracker([driftIssue(7)]);
    const { actions } = await surface(tracker, [healthy], reportOf([]));

    expect(actions[0]).toMatchObject({ action: 'closed' });
    expect(issues[0].state).toBe('closed');
  });

  it('keeps a drift issue open on runtime failures once the drift is gone, as a runtime issue', async () => {
    const { tracker, issues } = createTracker([driftIssue(7)]);
    const { actions } = await surface(tracker, [healthy], reportOf([failing('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'updated' });
    expect(issues[0].state).toBe('open');
    expect(issues[0].title).toContain('fails at runtime');
  });

  it('reopens a closed issue for runtime failures, naming the check', async () => {
    const { tracker, issues, comments } = createTracker([runtimeIssue(7, 'closed')]);
    const { actions } = await surface(tracker, [healthy], reportOf([failing('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'reopened' });
    expect(issues[0].state).toBe('open');
    expect(comments[0][1]).toContain('The runtime check found `.acme` failing at runtime again');
  });

  it('surfaces a connector only the runtime report names, if it has artifacts', async () => {
    const { tracker, issues } = createTracker();
    await surface(tracker, [], reportOf([failing('.acme'), failing('.gone')]));

    expect(issues.map(({ title }) => title)).toEqual([
      '[Connectors][Validation] `.acme`: 1 action fails at runtime',
    ]);
  });

  it('closes the runtime issue of a connector missing from the drift report when it recovers', async () => {
    const { tracker, issues } = createTracker([runtimeIssue(7)]);
    const { actions } = await surface(tracker, [], reportOf([quiet('.acme')]));

    expect(actions[0]).toMatchObject({ action: 'closed' });
    expect(issues[0].state).toBe('closed');
  });

  it.each([
    ['fell below the executions needed to judge it', { ...quiet('.acme'), cleanSubActions: [] }],
    ['is still failing at a rate that stopped rising', { ...quiet('.acme'), cleanSubActions: [] }],
    ['is not one of the judged sub-actions', { ...quiet('.acme'), cleanSubActions: ['other'] }],
  ])('keeps a runtime issue open when the action it lists %s', async (_name, runtime) => {
    const { tracker, issues } = createTracker([runtimeIssue(7)]);
    const { actions } = await surface(tracker, [], reportOf([runtime]));

    expect(actions[0]).toMatchObject({ action: 'inconclusive' });
    expect(issues[0].state).toBe('open');
  });

  it('surfaces runtime failures of a registered connector that has no artifacts', async () => {
    const { tracker, issues } = createTracker();
    await surface(tracker, [], reportOf([failing('.acme'), failing('.gone')]), [], ['.acme']);

    expect(issues.map(({ title }) => title)).toEqual([
      '[Connectors][Validation] `.acme`: 1 action fails at runtime',
    ]);
  });

  it('closes the runtime issue of a registered connector without artifacts when it recovers', async () => {
    const { tracker, issues } = createTracker([runtimeIssue(7)]);
    const { actions } = await surface(tracker, [], reportOf([quiet('.acme')]), [], ['.acme']);

    expect(actions[0]).toMatchObject({ action: 'closed' });
    expect(issues[0].state).toBe('closed');
  });

  it('keeps the runtime issue of a registered connector without artifacts while runtime says nothing', async () => {
    const { tracker, issues } = createTracker([runtimeIssue(7)]);
    await surface(tracker, [], reportOf([], 'unavailable'), [], ['.acme']);

    expect(issues[0].state).toBe('open');
  });

  it('closes the drift issue of a connector that lost its artifacts, and that of a removed one', async () => {
    const { tracker, issues } = createTracker([driftIssue(7), driftIssue(8)]);
    issues[1] = { ...issues[1], body: issues[1].body.replace('.acme', '.gone') };
    await surface(tracker, [], reportOf([]), [], ['.acme']);

    expect(issues.map(({ state }) => state)).toEqual(['closed', 'closed']);
  });

  it('keeps the runtime failures a drift issue reported while the runtime check says nothing', async () => {
    const withRuntime = createTracker();
    await surface(withRuntime.tracker, [drifted], reportOf([failing('.acme')]));
    const [reported] = withRuntime.issues;
    expect(reported.body).toContain('### Runtime failures');

    for (const runtime of [reportOf([], 'unavailable'), reportOf([]), undefined]) {
      const { tracker, issues } = createTracker([{ ...reported, number: 7 }]);
      const { actions } = await surface(tracker, [drifted], runtime);

      expect(actions[0]).toMatchObject({ action: 'unchanged' });
      expect(issues[0].body).toContain('### Runtime failures');
      expect(issues[0].body).toContain('<!-- connector-validation-runtime -->');
    }
  });

  it('drops the runtime failures of a drift issue once the runtime check finds the connector healthy', async () => {
    const withRuntime = createTracker();
    await surface(withRuntime.tracker, [drifted], reportOf([failing('.acme')]));
    const { tracker, issues } = createTracker([{ ...withRuntime.issues[0], number: 7 }]);
    await surface(tracker, [drifted], reportOf([quiet('.acme')]));

    expect(issues[0].body).not.toContain('### Runtime failures');
    expect(issues[0].body.trimEnd().split('\n').at(-1)).toBe('cc @elastic/response-ops');
  });

  describe('when an open issue lists an action the runtime check did not judge clean', () => {
    const SEARCH_ROW = '| `search` | Error in connector code | 1-5% |';
    const GET_ROW = '| `get` | Error in connector code | 5-10% |';
    const unsettled: ConnectorRuntime = { ...quiet('.acme'), cleanSubActions: ['other'] };
    const failingOnGet: ConnectorRuntime = {
      ...failing('.acme'),
      findings: [{ kind: 'handler', subAction: 'get', rate: 0.07, deployments: 3 }],
    };
    const driftAndRuntimeIssue = async (): Promise<DriftIssue> => {
      const { tracker, issues } = createTracker();
      await surface(tracker, [drifted], reportOf([failing('.acme')]));
      return { ...issues[0], number: 7 };
    };

    it('keeps the action in a drift issue, and the issue open once the drift is gone', async () => {
      const { tracker, issues } = createTracker([await driftAndRuntimeIssue()]);
      const first = await surface(tracker, [drifted], reportOf([unsettled]));

      expect(first.actions[0]).toMatchObject({ action: 'unchanged' });
      expect(issues[0].body).toContain(SEARCH_ROW);

      const second = await surface(tracker, [healthy], reportOf([unsettled]));
      expect(second.actions[0]).toMatchObject({ action: 'inconclusive' });
      expect(issues[0].state).toBe('open');
    });

    it.each([
      ['a drift issue', driftAndRuntimeIssue, [drifted]],
      [
        'a drift issue whose drift entry failed',
        driftAndRuntimeIssue,
        [{ connector: '.acme', error: 'The vendor spec timed out' }],
      ],
      ['a drift issue whose drift is gone', driftAndRuntimeIssue, [healthy]],
      ['a runtime-only issue', async () => runtimeIssue(7), [healthy]],
    ])('keeps the action beside a new finding on another in %s', async (_name, issue, drift) => {
      const { tracker, issues } = createTracker([await issue()]);
      await surface(tracker, drift, reportOf([failingOnGet]));

      expect(issues[0].body).toContain(`${GET_ROW}\n${SEARCH_ROW}`);
    });

    it('counts the action in the title of a runtime-only issue', async () => {
      const { tracker, issues } = createTracker([runtimeIssue(7)]);
      await surface(tracker, [healthy], reportOf([failingOnGet]));

      expect(issues[0].title).toBe('[Connectors][Validation] `.acme`: 2 actions fail at runtime');
    });

    it('drops the action once it is judged clean while another fails', async () => {
      const { tracker, issues } = createTracker([runtimeIssue(7)]);
      await surface(
        tracker,
        [healthy],
        reportOf([{ ...failingOnGet, cleanSubActions: ['search'] }])
      );

      expect(issues[0].body).toContain(GET_ROW);
      expect(issues[0].body).not.toContain(SEARCH_ROW);
    });

    it('does not bring back the actions of a closed issue when reopening it', async () => {
      const { tracker, issues } = createTracker([runtimeIssue(7, 'closed')]);
      await surface(tracker, [healthy], reportOf([failingOnGet]));

      expect(issues[0].state).toBe('open');
      expect(issues[0].body).not.toContain(SEARCH_ROW);
    });
  });

  it('only updates the runtime section of an open drift issue when the drift entry failed', async () => {
    const { tracker, issues } = createTracker([driftIssue(7)]);
    const drift = [{ connector: '.acme', error: 'The vendor spec timed out' }];
    const { actions } = await surface(tracker, drift, reportOf([failing('.acme')]));

    expect(actions.map(({ action }) => action)).toEqual(['failed', 'updated']);
    expect(issues[0].title).toBe(driftIssue(7).title);
    expect(issues[0].body).toContain(driftIssue(7).body.split('\n')[2]);
    expect(isRuntimeOnly(issues[0].body)).toBe(false);
    expect(issues[0].body).toContain('| `search` | Error in connector code | 1-5% |');
    expect(issues[0].body.trimEnd().split('\n').at(-1)).toBe('cc @elastic/response-ops');
  });

  it('files a runtime-only issue when the drift entry is missing and there is no open drift issue', async () => {
    const { tracker, issues } = createTracker();
    await surface(tracker, [], reportOf([failing('.acme')]), ['.acme'], ['.acme']);

    expect(isRuntimeOnly(issues[0].body)).toBe(true);
  });

  it('closes the drift issue of a connector that lost its artifacts, once the runtime report names it', async () => {
    for (const runtime of [reportOf([quiet('.acme')]), reportOf([failing('.acme')])]) {
      const { tracker, issues, comments } = createTracker([driftIssue(7)]);
      await surface(tracker, [], runtime, [], ['.acme']);

      if (runtime.connectors[0].outcome === 'healthy') {
        expect(issues[0].state).toBe('closed');
        expect(comments[0][1]).toBe(
          'The drift check no longer covers `.acme` in https://buildkite.com/build/1; closing.'
        );
      } else {
        // Its stale drift findings are replaced, not kept beside the runtime failures.
        expect(issues[0].state).toBe('open');
        expect(isRuntimeOnly(issues[0].body)).toBe(true);
        expect(issues[0].title).toContain('fails at runtime');
      }
    }
  });

  it('reads the runtime report in a dry run without writing', async () => {
    const { tracker } = createTracker();
    await surfaceDrift({
      report: [healthy],
      runtime: reportOf([failing('.acme')]),
      tracker,
      repo: 'elastic/kibana',
      dryRun: true,
      ownersOf: () => OWNERS,
      knownConnectors: new Set(['.acme']),
      log: { info: () => {}, warning: () => {} },
    });

    expect(tracker.create).not.toHaveBeenCalled();
  });
});

describe('withRuntimeSection', () => {
  it('appends the section to a body without owners', () => {
    expect(withRuntimeSection('body', ['## s'])).toBe('body\n\n## s');
  });
});
