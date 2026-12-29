/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DriftIssue, IssueTracker } from './surface_drift';
import type { EndpointsDrift } from '../endpoints/compare_endpoints';
import type { EndpointsDriftEntry } from './surface_endpoints_drift';
import {
  endpointsMarkerOf,
  needsEndpointsIssue,
  renderEndpointsIssue,
  surfaceEndpointsDrift,
} from './surface_endpoints_drift';

const URL_OF_PAGE = 'https://www.qualys.com/platform-identification/';
const quiet = { info: () => {}, warning: () => {} };

const entryOf = (endpoints: Partial<EndpointsDrift>): EndpointsDriftEntry => ({
  connector: '.qualys',
  displayName: 'Qualys',
  folder: 'src/platform/packages/shared/kbn-connector-specs/src/specs/qualys',
  endpoints: { status: 'unchanged', url: URL_OF_PAGE, added: [], review: [], ...endpoints },
});

const REVIEW = entryOf({
  status: 'changed',
  review: [{ kind: 'new-domain', key: 'SA1', vendor: 'qualysapi.qg1.apps.qualys.sa' }],
});

const trackerOf = (issues: DriftIssue[]) => {
  const calls: string[] = [];
  const tracker: IssueTracker = {
    list: async () => issues,
    create: async ({ title, body }) => {
      calls.push(`create ${title}`);
      return { number: 7, state: 'open', title, body, url: 'u', labels: [] };
    },
    update: async (number, changes) => {
      calls.push(`update #${number} ${changes.state ?? ''}`.trim());
    },
    comment: async (number) => {
      calls.push(`comment #${number}`);
    },
    addLabels: async () => {},
  };
  return { tracker, calls };
};

const run = (entries: EndpointsDriftEntry[], issues: DriftIssue[], dryRun = false) => {
  const { tracker, calls } = trackerOf(issues);
  return surfaceEndpointsDrift({
    entries,
    tracker,
    dryRun,
    ownersOf: () => ['elastic/workflows-eng'],
    checkedAt: '2026-12-28T00:00:00.000Z',
    log: quiet,
  }).then((actions) => ({ actions, calls }));
};

describe('needsEndpointsIssue', () => {
  it('is false when only hosts were added or nothing differs', () => {
    expect(needsEndpointsIssue(entryOf({}).endpoints)).toBe(false);
    expect(
      needsEndpointsIssue(
        entryOf({
          status: 'changed',
          added: [
            {
              key: 'UK2',
              host: 'qualysapi.qg2.apps.qualys.co.uk',
              plan: { servers: ['shared'], values: {} },
            },
          ],
        }).endpoints
      )
    ).toBe(false);
  });

  it('is true for a review item, a page that fails to load or one that cannot be read', () => {
    expect(needsEndpointsIssue(REVIEW.endpoints)).toBe(true);
    expect(
      needsEndpointsIssue(entryOf({ status: 'unreachable', error: 'HTTP 503' }).endpoints)
    ).toBe(true);
    expect(
      needsEndpointsIssue(entryOf({ status: 'unparsable', error: 'No table' }).endpoints)
    ).toBe(true);
  });
});

describe('renderEndpointsIssue', () => {
  it('names the connector, the differences and the file to edit', () => {
    const { title, body } = renderEndpointsIssue(REVIEW, {
      owners: ['elastic/workflows-eng'],
      checkedAt: '2026-12-28T00:00:00.000Z',
    });
    expect(title).toContain('Qualys');
    expect(body).toContain(endpointsMarkerOf('.qualys'));
    expect(body).toContain('| SA1 | — | `qualysapi.qg1.apps.qualys.sa` |');
    expect(body).toContain('specs/qualys/endpoints.json');
    expect(body).toContain('node scripts/connector_vendor_api --endpoints --connector qualys');
    expect(body).toContain('cc @elastic/workflows-eng');
  });
});

describe('surfaceEndpointsDrift', () => {
  const existing = (state: 'open' | 'closed', body: string): DriftIssue => ({
    number: 5,
    state,
    title: 'old',
    body,
    url: 'u',
    labels: [],
  });
  const rendered = renderEndpointsIssue(REVIEW, {
    owners: [],
    checkedAt: '2026-01-01T00:00:00.000Z',
  });

  it('creates an issue for a difference a person has to settle', async () => {
    const { actions, calls } = await run([REVIEW], []);
    expect(actions).toEqual([
      { connector: '.qualys', action: 'created', issue: expect.anything() },
    ]);
    expect(calls).toEqual([expect.stringContaining('create [Connector validation] Qualys')]);
  });

  it('writes nothing in a dry run', async () => {
    const { calls } = await run([REVIEW], [], true);
    expect(calls).toEqual([]);
  });

  it('leaves an open issue alone when only when it was last checked changed', async () => {
    const { actions, calls } = await run(
      [REVIEW],
      [existing('open', rendered.body)].map((i) => ({ ...i, title: rendered.title }))
    );
    expect(actions[0].action).toBe('unchanged');
    expect(calls).toEqual([]);
  });

  it('updates an open issue whose findings changed, and reopens a closed one', async () => {
    expect(
      (await run([REVIEW], [existing('open', endpointsMarkerOf('.qualys'))])).actions[0].action
    ).toBe('updated');
    expect(
      (await run([REVIEW], [existing('closed', endpointsMarkerOf('.qualys'))])).actions[0].action
    ).toBe('reopened');
  });

  it('closes an open issue once the hosts match again', async () => {
    const { actions, calls } = await run(
      [entryOf({})],
      [existing('open', endpointsMarkerOf('.qualys'))]
    );
    expect(actions[0].action).toBe('closed');
    expect(calls).toEqual(['comment #5', 'update #5 closed']);
  });

  it("does not touch the connector's vendor spec issue", async () => {
    const { calls } = await run(
      [entryOf({})],
      [existing('open', '<!-- connector-validation:.qualys -->')]
    );
    expect(calls).toEqual([]);
  });
});
