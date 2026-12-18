/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorCoverageDocument } from '../../record_connectors/connector_coverage/connector_coverage';
import type { ConnectorDrift, DriftReportEntry, NewerVersionCheck } from '../drift_types';
import { DRIFT_ISSUE_LABEL } from './issue_marker';
import { drifted, healthy } from '../__fixtures__/drift_fixtures';
import { renderDriftIssue, renderNewerVersionIssue } from './drift_issue';
import type { DriftIssue, IssueTracker, SurfaceDriftOptions } from './surface_drift';
import { renderRefreshPrBody, surfaceDrift } from './surface_drift';

const NEWER = { current: 'v1', latest: 'v2' };

const refreshable: ConnectorDrift = {
  ...healthy,
  connector: '.other',
  sources: {
    main: {
      status: 'changed',
      changes: [
        { kind: 'non-breaking', id: 'response-optional-property-added', text: 'added `title`' },
      ],
    },
  },
  outcome: 'refresh',
};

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
    addLabels: jest.fn(async (number, labels) => {
      const index = issues.findIndex((issue) => issue.number === number);
      issues[index] = { ...issues[index], labels: [...issues[index].labels, ...labels] };
    }),
  };
  return { tracker, issues, comments };
};

const surface = (
  report: DriftReportEntry[],
  tracker: IssueTracker,
  options: Partial<SurfaceDriftOptions> = {}
) =>
  surfaceDrift({
    report,
    tracker,
    repo: 'elastic/kibana',
    dryRun: false,
    ownersOf: () => ['elastic/response-ops'],
    knownConnectors: new Set(['.acme', '.other']),
    buildUrl: 'https://buildkite.com/build/1',
    log: { info: () => {}, warning: () => {} },
    ...options,
  });

const issueOf = (drift: ConnectorDrift, number: number, state: 'open' | 'closed'): DriftIssue => ({
  number,
  state,
  ...renderDriftIssue(drift, {
    owners: ['elastic/response-ops'],
    buildUrl: 'https://buildkite.com/build/1',
  }),
  url: `url/${number}`,
  labels: [DRIFT_ISSUE_LABEL],
});

describe('surfaceDrift', () => {
  it('files an issue for a connector that needs one, labelled and mentioning its owners', async () => {
    const { tracker, issues } = createTracker();
    const { actions } = await surface([drifted], tracker);

    expect(actions).toEqual([
      { connector: '.acme', action: 'created', issue: expect.objectContaining({ number: 100 }) },
    ]);
    expect(tracker.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '[Connectors][Validation] `.acme`: 1 action needs attention',
        labels: [DRIFT_ISSUE_LABEL],
      })
    );
    expect(issues[0].body).toContain('cc @elastic/response-ops');
    expect(issues[0].body).toContain('([build](https://buildkite.com/build/1))');
  });

  it("labels a new issue with its owners' team labels", async () => {
    const { tracker } = createTracker();
    await surface([drifted], tracker, { teamLabelsOf: () => ['Team:ResponseOps'] });

    expect(tracker.create).toHaveBeenCalledWith(
      expect.objectContaining({ labels: [DRIFT_ISSUE_LABEL, 'Team:ResponseOps'] })
    );
    expect(tracker.addLabels).not.toHaveBeenCalled();
  });

  it('adds the team labels an existing issue lacks, keeping the labels it has', async () => {
    const labelled = { ...issueOf(drifted, 7, 'open'), labels: [DRIFT_ISSUE_LABEL, 'Team:A'] };
    const { tracker, issues } = createTracker([labelled]);

    await surface([drifted], tracker, { teamLabelsOf: () => ['Team:A', 'Team:B'] });
    expect(tracker.addLabels).toHaveBeenCalledWith(7, ['Team:B']);
    expect(issues[0].labels).toEqual([DRIFT_ISSUE_LABEL, 'Team:A', 'Team:B']);

    await surface([drifted], tracker, { teamLabelsOf: () => ['Team:A', 'Team:B'] });
    expect(tracker.addLabels).toHaveBeenCalledTimes(1);
  });

  it('mentions and labels new owners without reporting new findings', async () => {
    const { tracker, issues, comments } = createTracker([issueOf(drifted, 7, 'open')]);
    const { actions } = await surface([drifted], tracker, {
      ownersOf: () => ['elastic/workchat-eng'],
      teamLabelsOf: () => ['Team:agent-builder'],
    });

    expect(actions[0]).toMatchObject({ action: 'unchanged', issue: { number: 7 } });
    expect(comments).toEqual([]);
    expect(issues[0].body).toContain('cc @elastic/workchat-eng');
    expect(issues[0].body).not.toContain('@elastic/response-ops');
    expect(issues[0].labels).toEqual([DRIFT_ISSUE_LABEL, 'Team:agent-builder']);
  });

  it('labels nothing in a dry run, and an issue it closes not at all', async () => {
    const { tracker } = createTracker([issueOf(drifted, 7, 'open')]);
    await surface([drifted], tracker, { dryRun: true, teamLabelsOf: () => ['Team:A'] });
    await surface([healthy], tracker, { teamLabelsOf: () => ['Team:A'] });

    expect(tracker.addLabels).not.toHaveBeenCalled();
  });

  it('files no duplicate on the next run with the same findings', async () => {
    const { tracker } = createTracker();
    await surface([drifted], tracker);
    const { actions } = await surface([drifted], tracker);

    expect(actions[0].action).toBe('unchanged');
    expect(tracker.create).toHaveBeenCalledTimes(1);
    expect(tracker.update).not.toHaveBeenCalled();
  });

  it('refreshes when the issue was last checked without commenting, when only that changed', async () => {
    const { tracker, issues, comments } = createTracker([issueOf(drifted, 7, 'open')]);
    const nextWeek: ConnectorDrift = { ...drifted, checkedAt: '2026-11-23T06:00:00.000Z' };

    const { actions } = await surface([nextWeek], tracker, {
      buildUrl: 'https://buildkite.com/build/2',
    });

    expect(actions[0]).toMatchObject({ action: 'unchanged', issue: { number: 7 } });
    expect(comments).toEqual([]);
    expect(issues[0].body).toContain('2026-11-23 ([build](https://buildkite.com/build/2))');
  });

  it('updates the open issue, its title included, and comments when the findings change', async () => {
    const { tracker, issues, comments } = createTracker([issueOf(drifted, 7, 'open')]);
    const changed: ConnectorDrift = {
      ...drifted,
      actions: drifted.actions?.map((action) => ({
        ...action,
        latestProblems: ['another problem'],
      })),
    };
    const { actions } = await surface([changed], tracker);

    expect(actions[0]).toMatchObject({ action: 'updated', issue: { number: 7 } });
    expect(issues[0].body).toContain('another problem');
    expect(issues[0].title).toBe('[Connectors][Validation] `.acme`: 2 actions need attention');
    expect(comments).toEqual([[7, expect.stringContaining('https://buildkite.com/build/1')]]);
  });

  it('updates the issue when only its title differs', async () => {
    const { tracker, issues } = createTracker([
      { ...issueOf(drifted, 7, 'open'), title: '[Connector validation] Vendor API drift in .acme' },
    ]);
    const { actions } = await surface([drifted], tracker);

    expect(actions[0].action).toBe('updated');
    expect(issues[0].title).toBe('[Connectors][Validation] `.acme`: 1 action needs attention');
  });

  it('reopens a closed issue when the connector drifts again', async () => {
    const { tracker, issues } = createTracker([issueOf(drifted, 7, 'closed')]);
    const { actions } = await surface([drifted], tracker);

    expect(actions[0]).toMatchObject({ action: 'reopened', issue: { number: 7 } });
    expect(issues[0].state).toBe('open');
    expect(tracker.create).not.toHaveBeenCalled();
  });

  it('prefers the open issue over older closed ones', async () => {
    const { tracker } = createTracker([issueOf(drifted, 9, 'closed'), issueOf(drifted, 7, 'open')]);
    const { actions } = await surface([drifted], tracker);

    expect(actions[0]).toMatchObject({ action: 'unchanged', issue: { number: 7 } });
  });

  it('closes the issue of a connector that is healthy again', async () => {
    const { tracker, issues, comments } = createTracker([issueOf(drifted, 7, 'open')]);
    const { actions } = await surface([healthy], tracker);

    expect(actions[0]).toMatchObject({ action: 'closed', issue: { number: 7 } });
    expect(issues[0].state).toBe('closed');
    expect(comments[0][1]).toContain('healthy');
  });

  it('closes the issue of a connector that only needs a refresh, without calling it healthy', async () => {
    const { tracker, issues, comments } = createTracker([
      issueOf({ ...drifted, connector: '.other' }, 7, 'open'),
    ]);
    const { actions } = await surface([refreshable], tracker);

    expect(actions[0]).toMatchObject({ action: 'closed', issue: { number: 7 } });
    expect(issues[0].state).toBe('closed');
    expect(comments[0][1]).toContain('refresh PR');
    expect(comments[0][1]).not.toContain('healthy');
  });

  describe('a call to an endpoint the vendor removed', () => {
    const removed: ConnectorDrift = {
      ...refreshable,
      outcome: 'issue',
      actions: [
        {
          action: 'listRules',
          operations: [],
          unmatched: [{ operation: 'GET /rules', reason: 'Removed', status: 'removed' }],
          snapshotProblems: [],
          latestProblems: [],
        },
      ],
    };

    it('opens an issue, and still refreshes the snapshots', async () => {
      const { tracker, issues } = createTracker();

      const { actions, refresh, refreshPrBody } = await surface([removed], tracker);

      expect(actions).toEqual([
        expect.objectContaining({ connector: '.other', action: 'created' }),
      ]);
      expect(issues[0].body).toContain('listRules');
      expect(refresh).toEqual(['.other']);
      expect(refreshPrBody).toContain('### `.other`');
    });

    it('refreshes nothing when the specs need an issue too', async () => {
      const { tracker } = createTracker();

      const { refresh } = await surface([{ ...removed, verdict: 'vendor-drift' }], tracker);

      expect(refresh).toEqual([]);
    });
  });

  describe('a newer version', () => {
    const NEWER_URL = 'https://x.test/v2.json';
    const withNewer = (
      newer: Omit<NewerVersionCheck, 'sources'>,
      base = refreshable
    ): ConnectorDrift => ({
      ...base,
      sources: {
        main: { ...base.sources.main, url: 'https://x.test/v1.json', newerVersion: NEWER },
      },
      newer: { sources: { main: { ...NEWER, url: NEWER_URL } }, ...newer },
    });
    const passing = withNewer({
      validates: true,
      sentByConnector: false,
      drift: { ...refreshable, sources: { main: { status: 'changed', url: NEWER_URL } } },
    });
    const failing = withNewer({
      validates: false,
      sentByConnector: false,
      drift: { ...drifted, connector: '.other' },
    });

    it('moves to one the connector passes against in the refresh PR, without an issue', async () => {
      const { tracker } = createTracker();

      const { actions, refresh, adopt, refreshPrBody } = await surface([passing], tracker);

      expect(refresh).toEqual(['.other']);
      expect(adopt).toEqual({ '.other': { main: NEWER_URL } });
      expect(actions[0]).toMatchObject({ connector: '.other', action: 'refresh' });
      expect(refreshPrBody).toContain('- `.other`: `main` `v1` → `v2`');
      expect(tracker.create).not.toHaveBeenCalled();
    });

    describe('the refresh PR description, as the refresh went', () => {
      const MOVE = '- `.other`: `main` `v1` → `v2`';

      it('matches the summary when every refresh succeeded', async () => {
        const { refreshPrBody } = await surface([passing], createTracker().tracker);

        expect(renderRefreshPrBody([passing], 'https://buildkite.com/build/1')).toBe(refreshPrBody);
      });

      it('lists no move for a connector whose move failed, and describes its latest specs', () => {
        const body = renderRefreshPrBody([passing], undefined, { notMoved: new Set(['.other']) });

        expect(body).not.toContain(MOVE);
        expect(body).toContain('### `.other`');
        expect(body).toBe(renderRefreshPrBody([refreshable]));
      });

      it('leaves out a connector whose move failed when only the move would have changed it', () => {
        const movingOnly = withNewer(
          { validates: true, sentByConnector: false, drift: passing.newer?.drift },
          { ...healthy, connector: '.other' }
        );

        const body = renderRefreshPrBody([movingOnly], undefined, {
          notMoved: new Set(['.other']),
        });

        expect(body).not.toContain('.other');
      });

      it('leaves out a connector whose refresh failed', () => {
        const body = renderRefreshPrBody(
          [passing, { ...refreshable, connector: '.acme' }],
          undefined,
          {
            leftOut: new Set(['.other']),
          }
        );

        expect(body).not.toContain('.other');
        expect(body).toContain('### `.acme`');
      });
    });

    it('opens an issue about one the connector passes against but sends itself, and moves nothing', async () => {
      const { tracker, issues } = createTracker();
      const entry: ConnectorDrift = {
        ...passing,
        newer: {
          sources: { main: { ...NEWER, url: NEWER_URL, sentByConnector: true } },
          validates: true,
          sentByConnector: true,
          drift: passing.newer?.drift,
        },
      };

      const { actions, refresh, adopt } = await surface([entry], tracker);

      expect(refresh).toEqual(['.other']);
      expect(adopt).toEqual({});
      expect(actions[0]).toMatchObject({ action: 'created' });
      expect(issues[0].title).toBe(
        '[Connectors][Validation] `.other`: 1 newer vendor version to move to'
      );
      expect(issues[0].body).toContain('passes against the newer version of `main`');
      expect(issues[0].body).toContain('Set the API version the connector sends to the new one');
    });

    it('opens an issue about one the connector fails against, and still refreshes', async () => {
      const { tracker, issues } = createTracker();

      const { actions, refresh, adopt } = await surface([failing], tracker);

      expect(refresh).toEqual(['.other']);
      expect(adopt).toEqual({});
      expect(actions[0]).toMatchObject({ connector: '.other', action: 'created' });
      expect(issues[0].title).toBe(
        '[Connectors][Validation] `.other`: newer vendor version, 1 action needs attention'
      );
      expect(issues[0].body).toContain(`--source main=${NEWER_URL}`);
    });

    it('opens an issue when the newer version does not load', async () => {
      const { tracker, issues } = createTracker();

      await surface(
        [
          withNewer({
            validates: false,
            sentByConnector: false,
            error: `main at ${NEWER_URL} didn't load: 404`,
          }),
        ],
        tracker
      );

      expect(issues[0].title).toBe(
        "[Connectors][Validation] `.other`: newer vendor version didn't load"
      );
      expect(issues[0].body).toContain("The newer version couldn't be checked: main at");
    });

    it('keeps its issue as the current version changes from week to week', async () => {
      const { tracker } = createTracker();
      await surface([failing], tracker);
      const nextWeek: ConnectorDrift = {
        ...failing,
        sources: {
          main: {
            ...failing.sources.main,
            changes: [
              {
                kind: 'non-breaking',
                id: 'response-optional-property-added',
                text: 'added `body`',
              },
            ],
          },
        },
      };

      const { actions } = await surface([nextWeek], tracker);

      expect(actions[0]).toMatchObject({ action: 'unchanged' });
      expect(tracker.comment).not.toHaveBeenCalled();
    });

    it('closes its issue once the connector passes against the newer version', async () => {
      const { tracker, issues, comments } = createTracker();
      await surface([failing], tracker);

      const { actions } = await surface([passing], tracker);

      expect(actions[0]).toMatchObject({ action: 'closed' });
      expect(issues[0].state).toBe('closed');
      expect(comments[0][1]).toContain('which the refresh PR moves to');
    });

    it('updates an issue about other findings to one about the newer version', async () => {
      const { tracker, issues, comments } = createTracker([
        issueOf({ ...drifted, connector: '.other' }, 7, 'open'),
      ]);

      const { actions } = await surface([failing], tracker);

      expect(actions[0]).toMatchObject({ action: 'updated', issue: { number: 7 } });
      expect(issues[0].title).toContain('newer vendor version, ');
      expect(comments).toHaveLength(1);
    });

    it('reopens a closed issue as one about the newer version', async () => {
      const { tracker, issues } = createTracker([
        issueOf({ ...drifted, connector: '.other' }, 7, 'closed'),
      ]);

      const { actions } = await surface([failing], tracker);

      expect(actions[0]).toMatchObject({ action: 'reopened', issue: { number: 7 } });
      expect(issues[0]).toMatchObject({ state: 'open' });
      expect(issues[0].body).toContain('<!-- connector-validation-newer-version:main -->');
    });

    it('describes the move in the refresh PR from the newer version when nothing else refreshes', async () => {
      const { tracker } = createTracker();
      const quiet = withNewer(
        {
          validates: true,
          sentByConnector: false,
          drift: {
            ...refreshable,
            sources: {
              main: {
                status: 'changed',
                url: NEWER_URL,
                changes: [
                  {
                    kind: 'non-breaking',
                    id: 'response-optional-property-added',
                    text: 'added `color`',
                  },
                ],
              },
            },
          },
        },
        {
          ...healthy,
          connector: '.other',
          outcome: 'none',
          sources: { main: { status: 'unchanged' } },
        }
      );

      const { refresh, refreshPrBody } = await surface([quiet], tracker);

      expect(refresh).toEqual(['.other']);
      expect(refreshPrBody).toContain('+ color');
      expect(refreshPrBody).toContain('- `.other`: `main` `v1` → `v2`');
    });

    it('describes the refresh in the refresh PR when the connector refreshes as well as moves', async () => {
      const { tracker } = createTracker();

      const { refreshPrBody } = await surface([passing], tracker);

      expect(refreshPrBody).toContain('+ title');
      expect(refreshPrBody).toContain('- `.other`: `main` `v1` → `v2`');
    });

    it('updates its issue when a newer version it failed against passes but is sent', async () => {
      const { tracker, issues, comments } = createTracker();
      await surface([failing], tracker);
      const sent: ConnectorDrift = {
        ...passing,
        newer: {
          sources: { main: { ...NEWER, url: NEWER_URL, sentByConnector: true } },
          validates: true,
          sentByConnector: true,
          drift: passing.newer?.drift,
        },
      };

      const { actions } = await surface([sent], tracker);

      expect(actions[0]).toMatchObject({ action: 'updated' });
      expect(issues[0].title).toBe(
        '[Connectors][Validation] `.other`: 1 newer vendor version to move to'
      );
      expect(comments).toHaveLength(1);
    });

    it('closes its issue once the source has moved, and no newer version is left', async () => {
      const { tracker, issues, comments } = createTracker();
      await surface(
        [
          {
            ...passing,
            newer: {
              sources: { main: { ...NEWER, url: NEWER_URL, sentByConnector: true } },
              validates: true,
              sentByConnector: true,
              drift: passing.newer?.drift,
            },
          },
        ],
        tracker
      );

      const { actions } = await surface([refreshable], tracker);

      expect(actions[0]).toMatchObject({ action: 'closed' });
      expect(issues[0].state).toBe('closed');
      expect(comments[0][1]).toContain('refresh PR picks up');
    });

    it('leaves a newer version alone when the latest specs need an issue', async () => {
      const { tracker } = createTracker();

      const { adopt, refresh, actions } = await surface(
        [{ ...passing, outcome: 'issue', verdict: 'vendor-drift' }],
        tracker
      );

      expect({ adopt, refresh }).toEqual({ adopt: {}, refresh: [] });
      expect(actions[0]).toMatchObject({ action: 'created' });
    });
  });

  describe('a release page that could not be read', () => {
    const unchecked: ConnectorDrift = {
      ...healthy,
      sources: { main: { status: 'unchanged', newerVersionError: 'HTTP 503' } },
    };
    const newerIssue: DriftIssue = {
      number: 7,
      state: 'open',
      url: 'url',
      labels: [DRIFT_ISSUE_LABEL],
      ...renderNewerVersionIssue(
        {
          ...healthy,
          sources: { main: { status: 'unchanged', newerVersion: NEWER } },
          newer: {
            sources: { main: { ...NEWER, url: 'https://x.test/v2.json' } },
            validates: false,
            sentByConnector: false,
            error: '404',
          },
        },
        { owners: [] }
      ),
    };

    it('leaves open an issue that reported a newer version of that source', async () => {
      const { tracker, issues } = createTracker([newerIssue]);

      const { actions } = await surface([unchecked], tracker);

      expect(actions[0]).toMatchObject({ action: 'inconclusive', issue: { number: 7 } });
      expect(issues[0].state).toBe('open');
      expect(tracker.update).not.toHaveBeenCalled();
    });

    it('still lists a connector to refresh', async () => {
      const { tracker } = createTracker([newerIssue]);
      const refreshing: ConnectorDrift = {
        ...refreshable,
        connector: '.acme',
        sources: { main: { ...refreshable.sources.main, newerVersionError: 'HTTP 503' } },
      };

      const { actions, refresh } = await surface([refreshing], tracker);

      expect(actions[0]).toMatchObject({ action: 'inconclusive' });
      expect(refresh).toEqual(['.acme']);
    });

    it('closes an open issue about anything else', async () => {
      const { tracker, issues } = createTracker([issueOf(drifted, 7, 'open')]);

      const { actions } = await surface([unchecked], tracker);

      expect(actions[0]).toMatchObject({ action: 'closed', issue: { number: 7 } });
      expect(issues[0].state).toBe('closed');
    });
  });

  it('closes the open issue of a connector that no longer exists', async () => {
    const { tracker, issues, comments } = createTracker([
      issueOf({ ...drifted, connector: '.removed' }, 7, 'open'),
    ]);
    const { actions } = await surface([healthy], tracker);

    expect(actions[1]).toMatchObject({
      connector: '.removed',
      action: 'closed',
      issue: { number: 7 },
    });
    expect(issues[0].state).toBe('closed');
    expect(comments[0][1]).toContain('.removed');
  });

  it('ignores labelled issues without a marker and closed issues of removed connectors', async () => {
    const { tracker } = createTracker([
      {
        number: 3,
        state: 'open',
        title: 'By hand',
        body: 'Filed by hand',
        url: 'url',
        labels: [DRIFT_ISSUE_LABEL],
      },
      issueOf({ ...drifted, connector: '.removed' }, 7, 'closed'),
    ]);
    const { actions } = await surface([], tracker);

    expect(actions).toEqual([]);
    expect(tracker.update).not.toHaveBeenCalled();
  });

  it('leaves the issues of other connectors alone', async () => {
    const { tracker } = createTracker([issueOf(refreshable, 3, 'open')]);
    const { actions } = await surface([healthy], tracker);

    expect(actions[0].action).toBe('none');
    expect(tracker.update).not.toHaveBeenCalled();
  });

  it('lists connectors that only need a refresh for the refresh PR', async () => {
    const { tracker } = createTracker();
    const summary = await surface([healthy, refreshable], tracker);

    expect(summary.refresh).toEqual(['.other']);
    expect(summary.refreshPrBody).toContain('### `.other`');
    expect(tracker.create).not.toHaveBeenCalled();
  });

  it('summarizes the coverage when given the coverage report, and only then', async () => {
    const { tracker } = createTracker();
    const covered: ConnectorDrift = {
      ...healthy,
      coverage: {
        trackedActions: 1,
        totalActions: 1,
        followingSources: ['main'],
        capturedSources: [],
        unmatchedRequests: 0,
      },
    };
    const coverageDocuments: ConnectorCoverageDocument[] = [
      {
        connector_id: covered.connector,
        total_actions: 1,
        drift_checkable: true,
      } as ConnectorCoverageDocument,
      {
        connector_id: '.mysql',
        total_actions: 2,
        drift_checkable: false,
        exemption_category: 'permanent',
      } as ConnectorCoverageDocument,
    ];

    const summary = await surface([covered], tracker, { coverageDocuments });

    expect(summary.coverage?.totals).toMatchObject({ connectors: 2, recorded: 1, exempt: 1 });
    expect(summary.coverageAnnotation).toContain('**Coverage:** 1 of 2 connectors recorded');
    expect(await surface([covered], createTracker().tracker)).not.toHaveProperty('coverage');
  });

  it('reports connectors the check failed on, and failed GitHub writes, without stopping', async () => {
    const { tracker } = createTracker();
    const failing: IssueTracker = {
      ...tracker,
      create: async () => {
        throw new Error('403');
      },
    };
    const { actions } = await surface(
      [{ connector: '.broken', error: 'no manifest' }, drifted, refreshable],
      failing
    );

    expect(actions).toEqual([
      { connector: '.broken', action: 'failed', error: 'no manifest' },
      { connector: '.acme', action: 'failed', error: '403' },
      { connector: '.other', action: 'refresh' },
    ]);
  });

  it('only reads in a dry run', async () => {
    const { tracker } = createTracker([issueOf(healthy, 7, 'open')]);
    const info = jest.fn();
    const { actions } = await surface([drifted, { ...healthy, connector: '.gone' }], tracker, {
      dryRun: true,
      log: { info, warning: () => {} },
    });

    expect(actions.map(({ action }) => action)).toEqual(['updated', 'none']);
    expect(tracker.update).not.toHaveBeenCalled();
    expect(tracker.comment).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('Would update #7 for .acme');
  });
});

// Sentry's spec moved `/api/0` from its paths into its server URL, which an overlay correction
