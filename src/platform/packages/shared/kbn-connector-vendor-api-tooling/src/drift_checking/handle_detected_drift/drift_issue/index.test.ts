/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorDrift, NewerVersionCheck, SpecChange } from '../../drift_types';
import type { DriftProblem } from '../../../shared/common/problems';
import { drifted, healthy } from '../../__fixtures__/drift_fixtures';
import { findingsOf, renderDriftIssue, renderNewerVersionIssue } from '.';

const moved: ConnectorDrift = {
  connector: '.sentry',
  displayName: 'Sentry',
  folder: 'src/specs/sentry',
  checkedAt: '2026-11-16T06:00:00.000Z',
  sources: {
    v0: {
      status: 'changed',
      url: 'https://example.com/sentry.json',
      servers: {
        snapshot: ['https://{region}.sentry.io'],
        latest: ['https://{region}.sentry.io/api/0'],
      },
      changes: [
        {
          kind: 'breaking',
          id: 'api-path-removed-without-deprecation',
          text: 'API path removed without deprecation',
          operation: 'GET /api/0/issues/{id}/',
        },
      ],
    },
  },
  operationsChanged: true,
  snapshotProblems: [],
  latestProblems: ['getIssue: GET /api/0/issues/string/ matches no operation of any source'],
  verdict: 'vendor-drift',
  outcome: 'issue',
  actions: [
    {
      action: 'getIssue',
      operations: [
        {
          source: 'v0',
          operation: 'GET /api/0/issues/{id}/',
          latest: { status: 'moved', path: '/issues/{id}/', serverPath: '/api/0' },
        },
      ],
      unmatched: [],
      snapshotProblems: [],
      latestProblems: [
        'GET /api/0/issues/string/ matches no operation of any source; correct the spec in overlay.yaml',
      ],
    },
    {
      action: 'listRules',
      operations: [],
      unmatched: [
        {
          operation: 'GET /api/0/rules/',
          reason:
            'Legacy endpoint, absent from the spec; see https://github.com/elastic/kibana/issues/296284',
        },
      ],
      snapshotProblems: [],
      latestProblems: [],
    },
  ],
  otherProblems: { snapshot: [], latest: [] },
  staleCorrections: [
    {
      index: 1,
      target: "$.paths['/api/0/issues/{id}/'].put.requestBody",
      latest: { status: 'moved', path: '/issues/{id}/', serverPath: '/api/0' },
    },
  ],
  serversCorrection: 0,
};

describe('renderDriftIssue', () => {
  it('keeps a table cell whole when its text has a backslash before a pipe', () => {
    const [search] = drifted.actions ?? [];
    const { body } = renderDriftIssue(
      {
        ...drifted,
        actions: [
          {
            ...search,
            latestProblems: ['GET /items breaks the spec: name must match a\\|b\\\\|c'],
          },
        ],
      },
      { owners: [] }
    );
    const row = body.split('\n').find((line) => line.startsWith('| `search` |')) ?? '';
    // GitHub reads a backslash and the character after it as one, so only a pipe that doesn't
    // follow an odd number of backslashes ends a cell.
    const cells = row.slice(1, -1).match(/(?:\\.|[^|\\])+/g);

    expect(cells).toHaveLength(4);
    expect(cells?.[3]).toContain('a\\\\\\|b\\\\\\\\\\|c');
  });

  it('says that paths moved into the server URL, why the check fails and how to fix it', () => {
    const { title, body } = renderDriftIssue(moved, { owners: [] });

    expect(title).toBe('[Connectors][Validation] `.sentry`: 2 actions need attention');
    expect(body).not.toContain('### Changes to review');
    expect(body).toContain(
      "The check can't match the requests of 1 action to the latest spec, so it didn't check it, but every operation it calls is still in the latest spec, at the same full URL."
    );
    expect(body).not.toContain('❌');
    expect(body).toContain('> [!NOTE]');
    expect(body).toContain(
      "**Sentry's spec moved `/api/0` from its paths into its server URL. The connector most likely still works.**"
    );
    expect(body).toContain(
      "`listRules` calls an endpoint no spec describes, so it isn't checked (see the table)."
    );
    expect(body).toContain(
      '| **Server URL** | `https://{region}.sentry.io` → `https://{region}.sentry.io/api/0` |'
    );
    expect(body).toContain(
      '[Committed snapshot](https://github.com/elastic/kibana/blob/main/src/specs/sentry/vendor_api/snapshots/v0.openapi.json)'
    );
    expect(body).toContain(
      "| `getIssue` | `GET /api/0/issues/{id}/` | ➖ Not checked | ⚠️ Moved in the spec, same URL, so it isn't checked against the latest spec (see below) |"
    );
    expect(body).toContain(
      '| `listRules` | `GET /api/0/rules/` | ➖ Not checked | No spec describes the endpoint ([#296284](https://github.com/elastic/kibana/issues/296284), see below) |'
    );
    expect(body).toContain(
      '➖ **Not in the spec** (`listRules`): the manifest records why: _Legacy endpoint, absent from the spec; see https://github.com/elastic/kibana/issues/296284_'
    );
    expect(body).toContain('### Why the check fails');
    expect(body).toContain('Correction 1 in [`overlay.yaml`]');
    expect(body).toContain(
      '| 2 | `PUT /api/0/issues/{id}/`: `requestBody` | Moved to `/issues/{id}/` |'
    );
    expect(body).toContain(
      '1. In `overlay.yaml`, keep the `/api/0` base path when correction 1 changes the servers, and point correction 2 at the moved paths.'
    );
    // Moves stand in for the generated request paths, which say nothing to a reader
    expect(body).not.toContain('string/');
    expect(body).not.toContain('cc ');
  });

  it('lists failing actions first, quoting their problem, and the changes to the spec', () => {
    const { body } = renderDriftIssue(drifted, { owners: [] });

    expect(body).toContain('> [!WARNING]');
    expect(body).toContain(
      '> **1 of 2 actions works with the latest spec. 1 action needs attention.**\n>\n> `search` fails against the latest vendor spec.\n>\n> Update the connector to ensure it will continue working.'
    );
    // A failing action isn't also described as passing with changes
    expect(body).not.toContain('`search` passes');
    expect(body.indexOf('| `search` |')).toBeLessThan(body.indexOf('| `getItem` |'));
    expect(body).toContain(
      '| `search` | `GET /items` | ❌ Fails | Against the latest spec: `GET /items` limit must be <= 50 |'
    );
    expect(body).toContain('| `getItem` | `GET /items/{id}` | ✅ Passes |');
    expect(body).toContain('<details><summary>2 spec changes</summary>');
    expect(body).toContain(
      '| breaking | `GET /items` | decreased the max of `limit` to 50 | `request-parameter-max-decreased` |'
    );
    expect(body).toContain(
      '| non-breaking | — | added `title` | `response-optional-property-added` |'
    );
    expect(body).toContain('node scripts/connector_vendor_api --drift --connector acme');
    expect(body).toContain('`/update-connector acme <link to this issue>`');
    expect(body).toContain('add the `ai:update-connector` label to this issue');
  });

  it("says why the issue is open when the actions pass, naming the change in the action's details", () => {
    const passing: ConnectorDrift = {
      ...drifted,
      verdict: 'healthy',
      latestProblems: [],
      sources: {
        main: {
          status: 'changed',
          changes: [
            {
              kind: 'deprecation',
              id: 'endpoint-deprecated',
              text: 'endpoint deprecated',
              operation: 'GET /items',
            },
            {
              kind: 'breaking',
              id: 'request-parameter-max-decreased',
              text: 'decreased the max of `limit` to 50',
              operation: 'GET /items',
            },
          ],
        },
      },
      actions: drifted.actions?.map((action) => ({
        ...action,
        latestProblems: [],
        tracked: true,
        fieldUse: {},
        fieldChanges: [],
      })),
    };
    const { title, body } = renderDriftIssue(passing, { owners: [] });

    expect(title).toBe('[Connectors][Validation] `.acme`: 1 action needs attention');
    expect(body).toContain(
      '> **1 of 2 actions works with the latest spec. 1 action needs attention.**\n>\n> `search` passes but uses a deprecated endpoint or field.\n>\n> Update the connector to ensure it will continue working.'
    );
    // The action's details name the change; the request change is verified by running it
    expect(body).toContain('| `search` | `GET /items` | ✅ Passes | ⚠️ Endpoint deprecated |');
    expect(body).not.toContain('### Changes to review');
  });

  it('counts only the actions that need a look, though another action fails', () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        sources: {
          main: {
            status: 'changed',
            changes: [
              ...(drifted.sources.main.changes ?? []),
              {
                kind: 'breaking',
                id: 'request-property-max-length-decreased',
                text: 'decreased the max length of `id`',
                operation: 'GET /items/{id}',
              },
              {
                kind: 'breaking',
                id: 'response-property-type-changed',
                text: 'changed the type of `title`',
                operation: 'GET /items/{id}',
              },
            ],
          },
        },
        actions: drifted.actions?.map((action) => ({ ...action, tracked: true })),
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 1 action needs attention');
    expect(body).toContain(
      '> **1 of 2 actions works with the latest spec. 1 action needs attention.**\n>\n> `search` fails against the latest vendor spec.\n>\n> Update the connector to ensure it will continue working.'
    );
    // `getItem` passes, which verifies the request change, and doesn't read `title`
    expect(body).not.toMatch(/^\| `GET \/items\/\{id\}` \| [^|]+ \| `getItem` \|/m);
    expect(body).toContain(
      "| ✅ Passes | Vendor request has changed, and Connector's requests still match it. Vendor response has changed, but Connector is not using changed fields. |"
    );
  });

  it('says when a passing action passes a changed response along whole', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'healthy',
        latestProblems: [],
        sources: {
          main: {
            status: 'changed',
            changes: [
              {
                kind: 'breaking',
                id: 'response-property-type-changed',
                text: 'changed the type of `title`',
                operation: 'GET /items/{id}',
              },
            ],
          },
        },
        actions: [
          {
            ...(drifted.actions?.[1] as NonNullable<ConnectorDrift['actions']>[number]),
            tracked: true,
            fieldUse: { 'main GET /items/{id}': { read: [], copied: [], returned: [''] } },
            fieldChanges: [],
          },
        ],
      },
      { owners: [] }
    );

    expect(body).toContain('| Action | Calls | Status | Details |');
    expect(body).toContain(
      '| `getItem` | `GET /items/{id}` | ✅ Passes | Vendor response has changed, and Connector is passing along the entire changed response. |'
    );
  });

  it('lists what the vendor added to the called operations, and whether it reaches consumers', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        sources: {
          main: {
            status: 'changed',
            changes: [
              ...(drifted.sources.main.changes ?? []),
              {
                kind: 'non-breaking',
                id: 'new-optional-request-parameter',
                text: 'added the new optional `query` request parameter `sort`',
                operation: 'GET /items',
              },
              {
                kind: 'non-breaking',
                id: 'response-optional-property-added',
                text: 'added the optional property `owner` to the response with the `200` status',
                operation: 'GET /items/{id}',
              },
            ],
          },
        },
        actions: drifted.actions?.map((action): NonNullable<ConnectorDrift['actions']>[number] =>
          action.action === 'getItem'
            ? {
                ...action,
                tracked: true,
                fieldUse: { 'main GET /items/{id}': { read: [], copied: [], returned: [''] } },
              }
            : { ...action, tracked: true, fieldUse: {} }
        ),
      },
      { owners: [] }
    );

    expect(body).toContain(
      [
        '### New in the vendor API',
        '',
        "What the vendor added to the operations the actions call. The connector doesn't need to change, but its consumers can only use what reaches them.",
        '',
        '| Operation | New | Connector Actions | Reaches consumers of Connector |',
        '|---|---|---|---|',
        '| `GET /items` | Query parameter `sort` | `search` | No, no action sends it |',
        '| `GET /items/{id}` | Response field `owner` | `getItem` | Yes, passed along as is |',
      ].join('\n')
    );
    expect(body).not.toContain('<summary>New in the vendor API');
  });

  it('names the changed GraphQL fields an action passes along, and groups additions by field', () => {
    const graphqlAction = (
      action: string,
      operation: string,
      passed: string[]
    ): NonNullable<ConnectorDrift['actions']>[number] => ({
      action,
      operations: [{ source: 'api', operation, latest: { status: 'present' } }],
      unmatched: [],
      snapshotProblems: [],
      latestProblems: [],
      tracked: true,
      fieldUse: { [`api ${operation}`]: { read: [], copied: [], returned: [''] } },
      fieldChanges: [],
      graphqlUse: {
        [`api ${operation}`]: {
          read: [],
          passed,
          types: [],
          selectedFields: [],
          sent: [],
          sentTypes: [],
          sentValues: [],
          omitted: [],
        },
      },
    });
    const change = (
      operation: string,
      id: string,
      coordinate: string,
      text: string,
      kind: 'breaking' | 'non-breaking' = 'breaking'
    ) => ({ kind, id, coordinate, operation, text });
    const { body } = renderDriftIssue(
      {
        ...healthy,
        outcome: 'refresh',
        sources: {
          api: {
            status: 'changed',
            format: 'graphql',
            changes: ['QUERY items', 'MUTATION delete_item'].flatMap((operation) => [
              change(
                operation,
                'response-property-type-changed',
                'Group.title',
                'Field Group.title changed type from String! to Int!.'
              ),
              change(
                operation,
                'response-optional-property-added',
                'Item.priority',
                'added the optional property `Item.priority` to the response',
                'non-breaking'
              ),
            ]),
          },
        },
        actions: [
          graphqlAction('getItem', 'QUERY items', ['Group.title', 'Item.name']),
          graphqlAction('deleteItem', 'MUTATION delete_item', ['Item.id']),
        ],
      },
      { owners: [] }
    );

    expect(body).toContain(
      '| `getItem` | `QUERY items` | ✅ Passes | Vendor response has changed, and Connector is passing along changed fields: `Group.title`. |'
    );
    expect(body).toContain(
      '| `deleteItem` | `MUTATION delete_item` | ✅ Passes | Vendor response has changed, but Connector is not using changed fields. |'
    );
    expect(body).toContain(
      "| `QUERY items`<br>`MUTATION delete_item` | Response field `Item.priority` | `getItem`, `deleteItem` | No, no action's query selects it |"
    );
  });

  it('judges what an action passes along from REST and GraphQL separately', () => {
    const { body } = renderDriftIssue(
      {
        ...healthy,
        outcome: 'refresh',
        sources: {
          main: {
            status: 'changed',
            changes: [
              {
                kind: 'breaking',
                id: 'response-property-type-changed',
                text: 'changed the type of the response property `size`',
                operation: 'GET /items',
              },
            ],
          },
          api: {
            status: 'changed',
            format: 'graphql',
            changes: [
              {
                kind: 'breaking',
                id: 'response-property-type-changed',
                text: 'Field Item.priority changed type from String! to Int!.',
                operation: 'QUERY boards',
                coordinate: 'Item.priority',
              },
            ],
          },
        },
        actions: [
          {
            action: 'sync',
            operations: [
              { source: 'main', operation: 'GET /items', latest: { status: 'present' } },
              { source: 'api', operation: 'QUERY boards', latest: { status: 'present' } },
            ],
            unmatched: [],
            snapshotProblems: [],
            latestProblems: [],
            tracked: true,
            // The GraphQL result is returned whole, but its query selects none of what changed
            fieldUse: {
              'main GET /items': { read: [], copied: [], returned: [] },
              'api QUERY boards': { read: [], copied: [], returned: [''] },
            },
            fieldChanges: [],
            graphqlUse: {
              'api QUERY boards': {
                read: [],
                passed: ['Item.name'],
                types: [],
                selectedFields: ['Item.name'],
                sent: [],
                sentTypes: [],
                sentValues: [],
                omitted: [],
              },
            },
          },
        ],
      },
      { owners: [] }
    );

    expect(body).toContain(
      'GraphQL: Vendor response has changed, but Connector is not using changed fields'
    );
    expect(body).toContain(
      'REST: Vendor response has changed, but Connector is not using changed fields'
    );
    expect(body).not.toContain('passing along the entire changed response');
  });

  it('lists the changed fields that passing actions read, and those that read none', () => {
    const passing: ConnectorDrift = {
      ...drifted,
      verdict: 'healthy',
      latestProblems: [],
      actions: [
        {
          ...(drifted.actions?.[0] as NonNullable<ConnectorDrift['actions']>[number]),
          latestProblems: [],
          tracked: true,
          fieldUse: { 'main GET /items': { read: ['items/state'], copied: [], returned: [] } },
          fieldChanges: [
            { operation: 'GET /items', field: 'items/state', changes: ['new values: locked'] },
          ],
        },
        {
          action: 'listAll',
          operations: [{ source: 'main', operation: 'GET /items', latest: { status: 'present' } }],
          unmatched: [],
          snapshotProblems: [],
          latestProblems: [],
          tracked: true,
          fieldUse: { 'main GET /items': { read: [], copied: [], returned: [''] } },
          fieldChanges: [],
        },
      ],
    };
    const { title, body } = renderDriftIssue(passing, { owners: [] });

    expect(title).toBe('[Connectors][Validation] `.acme`: 1 action needs attention');
    expect(body).toContain('`search` passes but reads fields that changed.');
    expect(body).toContain(
      '| `search` | `GET /items` | ✅ Passes | ⚠️ Vendor response has changed, including fields Connector reads: `items/state` (new values: locked) |'
    );
    expect(body).toContain(
      "| `listAll` | `GET /items` | ✅ Passes | Vendor request has changed, and Connector's requests still match it. |"
    );
    expect(body).toContain('| `search` | `GET /items` | `items/state` | new values: locked |');
  });

  it('names a path removed without deprecation as a removal', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'healthy',
        latestProblems: [],
        sources: {
          main: {
            status: 'changed',
            changes: [
              {
                kind: 'breaking',
                id: 'api-path-removed-without-deprecation',
                text: 'API path removed without deprecation',
                operation: 'GET /items',
              },
            ],
          },
        },
        actions: drifted.actions?.map((action) => ({ ...action, latestProblems: [] })),
      },
      { owners: [] }
    );

    expect(body).toContain('`search` passes but calls an endpoint removed from the current spec.');
    expect(body).toContain(
      '| `search` | `GET /items` | ✅ Passes | ⚠️ API path removed without deprecation |'
    );
  });

  it('counts the actions calling endpoints no spec describes, in an issue opened for another reason', () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'healthy',
        latestProblems: [],
        sources: { main: { status: 'unchanged' } },
        actions: [
          { ...(drifted.actions?.[1] as NonNullable<ConnectorDrift['actions']>[number]) },
          ...(moved.actions ?? []).filter(({ action }) => action === 'listRules'),
        ],
        staleCorrections: [{ index: 0, target: '$.servers' }],
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 1 action needs attention');
    expect(body).toContain(
      '> **1 of 2 actions works with the latest spec. 1 action needs attention.**'
    );
    expect(body).toContain(
      "> 1 spec correction in `overlay.yaml` no longer applies. `listRules` calls an endpoint no spec describes, so it isn't checked (see the table)."
    );
  });

  it('says when the actions pass but the check found problems outside them, as a table', () => {
    // The same invalid schema under two auth types is one problem to fix, so it shares a row.
    const invalid = (authType: string): DriftProblem => ({
      kind: 'invalid-schema',
      authType,
      operation: 'POST /items',
      location: 'response 200 application/json',
      message: '$ref "#/components/schemas/Void" does not resolve to a schema',
    });
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        sources: { main: { status: 'unchanged' } },
        actions: drifted.actions?.map((action) => ({ ...action, latestProblems: [] })),
        otherProblems: {
          snapshot: [],
          latest: [
            invalid('bearer'),
            invalid('oauth'),
            {
              kind: 'undeclared-pagination',
              operation: 'GET /items',
              source: 'main',
              reason: 'it returns an array',
            },
            { kind: 'other', text: 'something the renderer does not recognise' },
          ],
        },
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 3 problems need attention');
    expect(body).toContain('> **All 2 actions work with the latest spec.**');
    expect(body).toContain(
      `> The check found 3 problems outside the actions, which don't occur against the committed snapshot (see "Other problems").`
    );
    expect(body).toContain('| Problem | Operation | Details | How to fix |');
    expect(body).toContain(
      '| Invalid schema in the spec | `POST /items` | response 200 application/json: $ref "#/components/schemas/Void" does not resolve to a schema (auth types `bearer`, `oauth`) | Correct the spec in `overlay.yaml` |'
    );
    expect(body).toContain(
      '| Pagination not declared | `GET /items` (`main`) | returns a collection, as it returns an array | Declare its `pagination` in `manifest.json`, or `"none"` |'
    );
    expect(body).toContain('| Other | — | something the renderer does not recognise | — |');
  });

  it.each([
    [
      'POST https://api.example.com/scan/ breaks the spec: Request body at /tags/0: String is too long (64 > 30).',
      '`POST https://api.example.com/scan/` Request body at `/tags/0`: String is too long (`64` > `30`).',
    ],
    [
      'GET /items/string/ matches no operation of any source; correct the spec in overlay.yaml, or add it to "unmatched" in manifest.json with a reason',
      '`GET /items/string/` matches no operation of any source; correct the spec in `overlay.yaml`, or add it to `unmatched` in `manifest.json` with a reason',
    ],
    [
      "has scope 'read' but sent POST https://example.com/_query; if the operation only queries, add it to the action's \"queries\" in fixtures.json, otherwise correct the scope",
      "has scope `read` but sent `POST https://example.com/_query`; if the operation only queries, add it to the action's `queries` in `fixtures.json`, otherwise correct the scope",
    ],
  ])('quotes what a failure names in code spans: %s', (problem, quoted) => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        actions: drifted.actions?.map((action) =>
          action.action === 'search' ? { ...action, latestProblems: [problem] } : action
        ),
      },
      { owners: [] }
    );

    expect(body).toContain(
      `| \`search\` | \`GET /items\` | ❌ Fails | Against the latest spec: ${quoted} |`
    );
  });

  it('counts an unmatched action that fails against the latest spec as checked', () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        actions: [
          ...(drifted.actions ?? []).filter(({ action }) => action === 'getItem'),
          {
            action: 'scan',
            operations: [],
            unmatched: [{ operation: 'POST /scan/', reason: 'The spec has no trailing slash' }],
            snapshotProblems: [],
            latestProblems: ['POST https://api.example.com/scan/ breaks the spec: tags too long'],
          },
          {
            action: 'quota',
            operations: [],
            unmatched: [{ operation: 'GET /quota/', reason: 'Not in the spec' }],
            snapshotProblems: [],
            latestProblems: [],
          },
        ],
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 2 actions need attention');
    expect(body).toContain(
      '> **1 of 3 actions works with the latest spec. 2 actions need attention.**'
    );
    expect(body).toContain(
      '> `scan` fails against the latest vendor spec. 1 other spec change needs review (see "Other problems"). `quota` calls an endpoint no spec describes, so it isn\'t checked (see the table).'
    );
    expect(body).toContain('| `scan` | `POST /scan/` | ❌ Fails | Against the latest spec:');
    expect(body).not.toContain('**Not in the spec** (`scan`)');
    // The spec change on an operation no action calls
    expect(body).toContain(
      '| Request changed | `GET /items` | decreased the max of `limit` to 50 (`request-parameter-max-decreased`) | Refresh the artifacts, unless the connector depends on it |'
    );
  });

  it('fails an action that calls an endpoint the vendor removed, apart from those no spec describes', () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        actions: [
          ...(drifted.actions ?? []).filter(({ action }) => action === 'getItem'),
          {
            action: 'runPlay',
            operations: [],
            unmatched: [
              {
                operation: 'POST /plays/{id}/run',
                reason:
                  'Plays reached end of life; see https://github.com/elastic/kibana/issues/306704',
                status: 'removed',
              },
            ],
            snapshotProblems: [],
            latestProblems: [],
          },
          {
            action: 'quota',
            operations: [],
            unmatched: [{ operation: 'GET /quota/', reason: 'Not in the spec' }],
            snapshotProblems: [],
            latestProblems: [],
          },
        ],
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 2 actions need attention');
    expect(body).toContain(
      '> **1 of 3 actions works with the latest spec. 2 actions need attention.**'
    );
    expect(body).toContain('`runPlay` calls an endpoint the vendor removed.');
    expect(body).toContain(
      "`quota` calls an endpoint no spec describes, so it isn't checked (see the table)."
    );
    expect(body).not.toContain('`runPlay` calls an endpoint no spec describes');
    expect(body).toContain(
      '| `runPlay` | `POST /plays/{id}/run` | ❌ Fails | Removed by the vendor: `POST /plays/{id}/run` ([#306704](https://github.com/elastic/kibana/issues/306704), see below) |'
    );
    expect(body).toContain(
      '❌ **Removed by the vendor** (`runPlay`): the manifest records why: _Plays reached end of life; see https://github.com/elastic/kibana/issues/306704_'
    );
    expect(body).toContain(
      '➖ **Not in the spec** (`quota`): the manifest records why: _Not in the spec_'
    );
  });

  it('says when actions only fail on credentials, and to check the vendor before the connector', () => {
    const credentials =
      'GET https://api.example.com/items breaks the spec: Request has no credentials for the operation; expected Authorization: Bearer';
    // The operation the emulator matched the failing request to
    const latestViolations = [{ source: 'main', operation: 'GET /items' }];
    const withAuthChange = (actions: ConnectorDrift['actions']): ConnectorDrift => ({
      ...drifted,
      sources: {
        main: {
          status: 'changed',
          changes: [
            {
              kind: 'breaking',
              id: 'api-security-removed',
              text: 'the endpoint scheme security `basicAuth` was removed from the API',
              operation: 'GET /items',
            },
          ],
        },
      },
      actions,
    });
    const advice =
      "Check the vendor's docs on authentication: if they still accept the connector's credentials, correct the spec in `overlay.yaml` rather than the connector.";

    const { body } = renderDriftIssue(
      withAuthChange(
        drifted.actions?.map((action) =>
          action.action === 'search'
            ? { ...action, latestProblems: [credentials], latestViolations }
            : action
        )
      ),
      { owners: [] }
    );
    expect(body).toContain(
      `> \`search\` fails because the latest spec requires credentials it doesn't send.\n>\n> ${advice}`
    );
    expect(body).toContain(
      "| `search` | `GET /items` | ❌ Fails | The latest spec requires credentials the connector doesn't send: expected `Authorization: Bearer`. For this endpoint, the latest spec no longer accepts `basicAuth`. |"
    );
    expect(body).not.toContain('Update the connector to ensure it will continue working.');

    // What the spec requires instead, when it says so, as Zendesk's did with OAuth.
    const withOAuth = withAuthChange(
      drifted.actions?.map((action) =>
        action.action === 'search'
          ? { ...action, latestProblems: [credentials], latestViolations }
          : action
      )
    );
    const withChanges = (...extra: SpecChange[]): ConnectorDrift => ({
      ...withOAuth,
      sources: {
        main: { status: 'changed', changes: [...(withOAuth.sources.main.changes ?? []), ...extra] },
      },
    });
    const security = (id: string, text: string, operation = 'GET /items'): SpecChange => ({
      kind: 'non-breaking',
      id,
      text,
      operation,
    });
    const { body: oauthBody } = renderDriftIssue(
      withChanges(
        security(
          'api-security-added',
          'the endpoint scheme security `oauth2: [tickets:read]` was added to the API'
        )
      ),
      { owners: [] }
    );
    // An added scheme may be one of several the endpoint accepts, so it is told as a change
    expect(oauthBody).toContain(
      "| `search` | `GET /items` | ❌ Fails | The latest spec requires credentials the connector doesn't send: expected `Authorization: Bearer`. For this endpoint, the latest spec adds `oauth2` (scope `tickets:read`) and no longer accepts `basicAuth`. |"
    );

    // A scope removed from a scheme the endpoint still accepts doesn't drop the scheme
    const { body: scopeBody } = renderDriftIssue(
      withChanges(
        security(
          'api-security-scope-removed',
          "the security scope `tickets:write` was removed from the endpoint's security scheme `oauth2`"
        )
      ),
      { owners: [] }
    );
    expect(scopeBody).toContain(
      'For this endpoint, the latest spec removes scope `tickets:write` from `oauth2` and no longer accepts `basicAuth`. |'
    );

    // Scopes that end the same keep their whole URL
    const { body: scopeUrls } = renderDriftIssue(
      withChanges(
        security(
          'api-security-added',
          'the endpoint scheme security `oauth2: [https://a.example/auth/read, https://b.example/auth/read]` was added to the API'
        )
      ),
      { owners: [] }
    );
    expect(scopeUrls).toContain(
      'adds `oauth2` (scopes `https://a.example/auth/read` and `https://b.example/auth/read`)'
    );

    // A scheme removed and added again only changes by the scopes that differ
    const regroup = (before: string, after: string) =>
      renderDriftIssue(
        withChanges(
          security(
            'api-security-removed',
            `the endpoint scheme security \`oauth2: [${before}]\` was removed from the API`
          ),
          security(
            'api-security-added',
            `the endpoint scheme security \`oauth2: [${after}]\` was added to the API`
          )
        ),
        { owners: [] }
      ).body;
    expect(regroup('a, b', 'b, a')).toContain(
      'For this endpoint, the latest spec no longer accepts `basicAuth`. |'
    );
    expect(regroup('a, b', 'a')).toContain(
      'For this endpoint, the latest spec removes scope `b` from `oauth2` and no longer accepts `basicAuth`. |'
    );
    expect(regroup('a', 'a, c')).toContain(
      'For this endpoint, the latest spec adds scope `c` to `oauth2` and no longer accepts `basicAuth`. |'
    );

    // An operation that moved is matched by its latest path
    const { body: movedBody } = renderDriftIssue(
      {
        ...withChanges(
          security(
            'api-security-added',
            'the endpoint scheme security `apiKey` was added to the API',
            'GET /v1/items'
          )
        ),
        actions: withOAuth.actions?.map((action) =>
          action.action === 'search'
            ? {
                ...action,
                operations: [
                  {
                    source: 'main',
                    operation: 'GET /v1/items',
                    latest: { status: 'moved', path: '/items', serverPath: '/v1' },
                  },
                ],
              }
            : action
        ),
      },
      { owners: [] }
    );
    expect(movedBody).toContain('For this endpoint, the latest spec adds `apiKey`. |');

    // Only the auth changes of the request that failed count, not those of another it makes
    const { body: otherBody } = renderDriftIssue(
      {
        ...withOAuth,
        actions: withOAuth.actions?.map((action) =>
          action.action === 'search'
            ? {
                ...action,
                operations: [
                  ...action.operations,
                  { source: 'main', operation: 'GET /profile', latest: { status: 'present' } },
                ],
              }
            : action
        ),
        sources: {
          main: {
            status: 'changed',
            changes: [
              security(
                'api-security-added',
                'the endpoint scheme security `apiKey` was added to the API',
                'GET /profile'
              ),
            ],
          },
        },
      },
      { owners: [] }
    );
    expect(otherBody).toContain(
      "❌ Fails | The latest spec requires credentials the connector doesn't send: expected `Authorization: Bearer`. |"
    );
    expect(otherBody).not.toContain('adds `apiKey`');

    // A scheme one failing endpoint drops and another adds is a change to both, not a regrouping
    const { body: acrossBody } = renderDriftIssue(
      {
        ...withChanges(
          security(
            'api-security-removed',
            'the endpoint scheme security `oauth2: [read]` was removed from the API'
          ),
          security(
            'api-security-added',
            'the endpoint scheme security `oauth2: [read]` was added to the API',
            'GET /profile'
          )
        ),
        actions: withOAuth.actions?.map((action) =>
          action.action === 'search'
            ? {
                ...action,
                operations: [
                  ...action.operations,
                  { source: 'main', operation: 'GET /profile', latest: { status: 'present' } },
                ],
                latestViolations: [
                  ...latestViolations,
                  { source: 'main', operation: 'GET /profile' },
                ],
              }
            : action
        ),
      },
      { owners: [] }
    );
    expect(acrossBody).toContain(
      'For the endpoints it calls, the latest spec adds `oauth2` (scope `read`)'
    );
    expect(acrossBody).toContain('no longer accepts `oauth2`');

    // With another failure, the advice follows the credentials sentence
    const { body: mixed } = renderDriftIssue(
      withAuthChange(
        drifted.actions?.map((action) => ({
          ...action,
          ...(action.action === 'search' ? { latestViolations } : {}),
          latestProblems:
            action.action === 'search'
              ? [credentials]
              : ['GET https://api.example.com/items/0 breaks the spec: limit must be <= 50'],
        }))
      ),
      { owners: [] }
    );
    expect(mixed).toContain(
      `> \`search\` fails because the latest spec requires credentials it doesn't send. ${advice} \`getItem\` fails against the latest vendor spec.`
    );
    expect(mixed).toContain('Update the connector to ensure it will continue working.');
  });

  it('counts problems outside the actions as the table lists them, and says what to fix', () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        sources: { main: { status: 'unchanged' } },
        actions: drifted.actions?.map((action) => ({ ...action, latestProblems: [] })),
        otherProblems: {
          snapshot: [],
          latest: ['/a', '/b'].map((path) => ({
            kind: 'invalid-schema' as const,
            authType: 'bearer',
            operation: `POST ${path}`,
            location: 'response 207 application/json',
            message: '$ref "#/components/schemas/Void" does not resolve to a schema',
          })),
        },
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 2 problems need attention');
    expect(body).toContain('The check found 2 problems outside the actions');
    expect(body).toContain(
      '| **Result** | Vendor drift: every checked action passes, but the latest spec has problems the committed snapshot has not |'
    );
    expect(body).toContain("> The actions don't need to change; fix what the tables below list.");
    expect(body).not.toContain('Update the connector to ensure it will continue working.');
  });

  it("doesn't say actions pass when the latest spec didn't load", () => {
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'unknown',
        latestProblems: undefined,
        sources: { main: { status: 'unreachable', error: '404 Not Found' } },
        actions: drifted.actions?.map((action) => ({ ...action, latestProblems: undefined })),
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 2 actions need attention');
    expect(body).toContain(
      "| `getItem` | `GET /items/{id}` | ➖ Not checked | The latest spec didn't load; passes against the committed snapshot |"
    );
    expect(body).not.toContain('✅');
  });

  it('reports unreachable sources and caps long change lists', () => {
    const many = Array.from({ length: 70 }, (_, index) => ({
      kind: 'breaking' as const,
      id: 'api-removed',
      text: `removed ${index}`,
    }));
    const { title, body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'unknown',
        sources: {
          main: { status: 'changed', changes: many },
          extra: { status: 'unreachable', error: '404 Not Found' },
        },
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 2 actions need attention');
    expect(body).toContain('…and 10 more; run the check for all of them.');
    expect(body).toContain('- `extra`: unreachable: `404 Not Found`');
    expect(body).toContain('| **Vendor spec `extra`** | Latest (unreachable: `404 Not Found`)');
  });

  it('shows a pinned source as checked at its pinned URL', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        sources: {
          main: {
            status: 'unreachable',
            error: '404 Not Found',
            url: 'https://x.test/v1.json',
            pinned: true,
          },
        },
      },
      { owners: [] }
    );

    expect(body).toContain(
      '| **Vendor spec `main`** | [Checked](https://x.test/v1.json) (unreachable: `404 Not Found`, pinned URL)'
    );
  });

  it('shows a captured source as not fetched, and a source not compared in words', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        verdict: 'unknown',
        sources: {
          main: { status: 'unreachable', error: '404 Not Found' },
          box: { status: 'captured' },
          extra: { status: 'not-compared', url: 'https://x.test/extra.json' },
        },
      },
      { owners: [] }
    );

    expect(body).toContain('| **Vendor spec `box`** | Not fetched (captured)');
    expect(body).toContain(
      "| **Vendor spec `extra`** | [Latest](https://x.test/extra.json) (not compared, as another source didn't load)"
    );
  });

  it('names a newer version in an issue about other findings, with how to move to it', () => {
    const { body } = renderDriftIssue(
      {
        ...drifted,
        sources: {
          main: { status: 'unchanged', newerVersion: { current: 'v1', latest: 'v2' } },
        },
      },
      { owners: [] }
    );

    expect(body).toContain('<!-- connector-validation-newer-version:main -->');
    expect(body).toContain('The vendor has also published a newer version of `main`.');
    expect(body).toContain(
      'node scripts/connector_vendor_api --connector acme --source main=<URL of the newer version>'
    );
  });
});

describe('findingsOf', () => {
  it("ignores the lines on how to run the update-connector skill, which aren't findings", () => {
    const { body } = renderDriftIssue(drifted, { owners: ['team'] });
    const withoutHowTo = body
      .split('\n')
      .filter(
        (line) =>
          !line.startsWith('The `update-connector` skill (') &&
          !line.startsWith('To have an agent try it on CI instead')
      )
      .join('\n');

    expect(withoutHowTo).not.toBe(body);
    expect(findingsOf(withoutHowTo)).toBe(findingsOf(body));
  });
});

describe('renderNewerVersionIssue', () => {
  const NEWER = { current: 'v1', latest: 'v2' };
  const withNewer = (newer: Omit<NewerVersionCheck, 'sources'>): ConnectorDrift => ({
    ...healthy,
    sources: {
      main: { status: 'unchanged', url: 'https://x.test/v1.json', newerVersion: NEWER },
      other: { status: 'unchanged' },
    },
    newer: { sources: { main: { ...NEWER, url: 'https://x.test/v2.json' } }, ...newer },
  });

  it('names the versions, what fails against the newer one, and how to move', () => {
    const { title, body } = renderNewerVersionIssue(
      withNewer({ validates: false, sentByConnector: false, drift: drifted }),
      { owners: ['elastic/response-ops'] }
    );

    expect(title).toBe(
      '[Connectors][Validation] `.acme`: newer vendor version, 1 action needs attention'
    );
    expect(body).toContain('<!-- connector-validation:.acme -->');
    expect(body).toContain('<!-- connector-validation-newer-version:main -->');
    expect(body).toContain('add the `ai:update-connector` label to this issue');
    expect(body).toContain(
      "**The vendor has published a newer version of `main`, and `.acme` doesn't pass against it yet.**"
    );
    expect(body).toContain(
      '| **Vendor spec `main`** | [`v1`](https://x.test/v1.json) → [`v2`](https://x.test/v2.json) |'
    );
    expect(body).toContain('### Actions');
    expect(body).toContain(
      'node scripts/connector_vendor_api --connector acme --source main=https://x.test/v2.json'
    );
    expect(body).toContain('cc @elastic/response-ops');
    expect(body).not.toContain('`other`');
  });

  it('says why the newer version could not be checked', () => {
    const { title, body } = renderNewerVersionIssue(
      withNewer({
        validates: false,
        sentByConnector: false,
        error: "main at https://x.test/v2.json didn't load: 404",
      }),
      { owners: [] }
    );

    expect(title).toBe("[Connectors][Validation] `.acme`: newer vendor version didn't load");
    expect(body).toContain(
      "> The newer version couldn't be checked: main at https://x.test/v2.json didn't load: 404"
    );
  });

  it('asks the owners to move a version the connector passes against but sends itself', () => {
    const { title, body } = renderNewerVersionIssue(
      {
        ...withNewer({ validates: true, sentByConnector: true, drift: healthy }),
        newer: {
          sources: { main: { ...NEWER, url: 'https://x.test/v2.json', sentByConnector: true } },
          validates: true,
          sentByConnector: true,
          drift: healthy,
        },
      },
      { owners: [] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 1 newer vendor version to move to');
    expect(body).toContain('> [!NOTE]');
    expect(body).toContain(
      '**Every action of `.acme` passes against the newer version of `main` its vendor published, but the connector sends the version itself,** so moving to it changes'
    );
    expect(body).toContain('whose snapshot the weekly check keeps up to date');
    expect(body).toContain(
      "2. Set the API version the connector sends to the new one, such as Azure's `api-version` or `x-ms-version` or GitHub's `X-GitHub-Api-Version`: `main` to `v2`."
    );
    expect(body).toContain("3. Check the vendor's changelog between the versions");
    expect(body).toContain(
      'The weekly check updates this issue, and closes it once the sources have moved.'
    );
    expect(body).not.toContain('Fix what fails above');
  });

  it('names every source, and asks to set only the versions the connector sends', () => {
    const names = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
    const movedTo = (name: string) => ({
      ...NEWER,
      url: `https://x.test/${name}/v2.json`,
      ...(name === 'epsilon' ? {} : { sentByConnector: true as const }),
    });
    const { body } = renderNewerVersionIssue(
      {
        ...healthy,
        sources: Object.fromEntries(
          names.map((name) => [name, { status: 'unchanged' as const, newerVersion: NEWER }])
        ),
        newer: {
          sources: Object.fromEntries(names.map((name) => [name, movedTo(name)])),
          validates: true,
          sentByConnector: true,
          drift: healthy,
        },
      },
      { owners: [] }
    );

    expect(body).toContain(
      'newer version of `alpha`, `beta`, `gamma`, `delta` and `epsilon` its vendor published'
    );
    expect(body).toContain(
      ': `alpha` to `v2`, `beta` to `v2`, `gamma` to `v2` and `delta` to `v2`.'
    );
    expect(body).not.toContain('`epsilon` to `v2`');
    expect(body).not.toContain('more');
  });
});

describe('renderDriftIssue, older reports', () => {
  it('renders a report from before the per-action fields', () => {
    const { title, body } = renderDriftIssue(
      { ...healthy, verdict: 'vendor-drift', latestProblems: ['search: limit must be <= 50'] },
      { owners: ['elastic/response-ops'] }
    );

    expect(title).toBe('[Connectors][Validation] `.acme`: 0 actions need attention');
    expect(body).toContain('| Other | — | search: limit must be <= 50 | — |');
    expect(body).toContain('cc @elastic/response-ops');
  });
});
