/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import * as connectorsSpecs from './all_specs';
import type { ActionDefinition, ConnectorSpec } from './connector_spec';

/**
 * Inputs whose format or pattern restates the vendor's, with values the vendor takes and values it
 * doesn't. A pattern copied from a vendor spec can reject what the vendor actually accepts (a
 * slug where the spec names a UUID, a SQL wildcard in a filter), which handler tests that skip the
 * schema never show. Each row is checked on every action of the connector whose input has the field.
 */
const FIELDS: ReadonlyArray<{
  readonly connector: string;
  readonly field: string;
  /** The actions to check, where others of the connector give the same name to another field. */
  readonly actions?: readonly string[];
  readonly accepts: readonly unknown[];
  readonly rejects: readonly unknown[];
}> = [
  {
    connector: '.rootly',
    field: 'incidentId',
    accepts: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', 'database-outage', 'inc1'],
    rejects: ['Database Outage', 'inc/1'],
  },
  ...['scanId', 'jobId'].map((field) => ({
    connector: '.censys',
    field,
    accepts: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', '00000000-0000-0000-0000-000000000001'],
    rejects: ['scan-1'],
  })),
  {
    connector: '.sophos_central',
    field: 'blockedItemId',
    accepts: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', 'abcdefab-abcd-abcd-abcd-abcdefabcdef'],
    rejects: ['blocked-1'],
  },
  ...[
    { field: 'folderId', actions: ['searchFilesKeyword', 'listFolderContent', 'getFolderDetails'] },
    { field: 'fileId', actions: ['getFileDetails', 'getComments'] },
  ].map(({ field, actions }) => ({
    connector: '.box',
    field,
    actions,
    accepts: ['0', '123456789'],
    rejects: ['', 'abc'],
  })),
  {
    connector: '.dropbox',
    field: 'path',
    accepts: ['/Documents/report.pdf', 'ns:1234//Shared/report.pdf'],
    rejects: ['Documents/report.pdf'],
  },
  {
    connector: '.workday',
    field: 'workerId',
    accepts: ['3aa5550b7fe348b98d7b5741afc65534', 'Employee_ID=21001', 'Contingent_Worker_ID=C-7'],
    rejects: ['wid-001', 'Employee_ID=21 001'],
  },
  {
    connector: '.workday',
    field: 'jobPostingId',
    accepts: ['c7d0b3e1a2f94e5d8b6a1f2e3d4c5b6a', 'Job_Posting_Anchor_ID=JP-1'],
    rejects: ['job-001'],
  },
  ...['effective', 'fromDate', 'toDate'].map((field) => ({
    connector: '.workday',
    field,
    accepts: ['2026-01-31'],
    rejects: ['2026-01-31T00:00:00Z', '31/01/2026'],
  })),
  ...['boardId', 'cardId', 'listId'].map((field) => ({
    connector: '.trello',
    field,
    accepts: ['5abbe4b7ddc1b351ef961414'],
    rejects: ['abc'],
  })),
  {
    connector: '.trello',
    field: 'idBoards',
    accepts: ['mine', '5abbe4b7ddc1b351ef961414,5abbe4b7ddc1b351ef961415'],
    rejects: ['all'],
  },
  {
    connector: '.trello',
    field: 'due',
    accepts: ['2026-01-31', '2026-01-31T09:00:00Z', '2026-01-31T09:00:00.000+01:00'],
    rejects: ['tomorrow'],
  },
  ...['start', 'end'].map((field) => ({
    connector: '.datadog',
    field,
    actions: ['scheduleDowntime'],
    accepts: ['2026-01-31T09:00:00Z', '2026-01-31 09:00', '2026-01-31T09:00:00+01:00'],
    rejects: ['1706691600', '2026-01-31'],
  })),
  {
    connector: '.aws_lambda',
    field: 'functionName',
    accepts: [
      'my-function',
      'my-function:prod',
      'arn:aws:lambda:us-east-1:123456789012:function:my-function',
    ],
    rejects: ['my function'],
  },
  {
    connector: '.aws_lambda',
    field: 'qualifier',
    accepts: ['$LATEST', '1', 'prod'],
    rejects: ['prod/1'],
  },
  {
    connector: '.azure_aks',
    field: 'clusterName',
    accepts: ['a', 'my-cluster_01'],
    rejects: ['-cluster', 'my cluster'],
  },
  {
    connector: '.azure_aks',
    field: 'nodePoolName',
    accepts: ['nodepool1'],
    rejects: ['NodePool', 'pool-1', 'abcdefghijklm'],
  },
  {
    connector: '.aws_cloudwatch',
    field: 'namespace',
    accepts: ['AWS/EC2', 'MyApp'],
    rejects: [':MyApp'],
  },
  {
    connector: '.aws_cloudwatch',
    field: 'logGroupName',
    accepts: ['/aws/lambda/my-function', 'app#prod.logs'],
    rejects: ['my group'],
  },
  {
    connector: '.aws_cloudwatch',
    field: 'logGroupNamePattern',
    accepts: ['lambda', 'prod-'],
    rejects: ['my group'],
  },
  ...['database', 'schema', 'warehouse', 'role'].map((field) => ({
    connector: '.snowflake',
    field,
    accepts: ['PROD_DB', 'prod_db', '"my-db"', '"say ""hi"""'],
    rejects: ['my-db', '"my-db" extra'],
  })),
  ...['like', 'startsWith', 'fromName'].map((field) => ({
    connector: '.snowflake',
    field,
    accepts: ['CUST%', '%_LOG', 'Sales 2025'],
    rejects: [],
  })),
  ...['publishedDateGte', 'validUntil'].map((field) => ({
    connector: '.sentinelone2',
    field,
    accepts: ['2026-01-31T00:00:00Z', '2026-01-31T00:00:00+01:00'],
    rejects: ['2026-01-31T00:00:00', '2026-01-31'],
  })),
  {
    connector: '.supabase',
    field: 'projectId',
    accepts: ['abcdefghijklmnopqrst', 'zyxwvutsrqponmlkjihg'],
    rejects: [
      'ABCDEFGHIJKLMNOPQRST',
      'abcdefghijklmnopqrs',
      'https://abcdefghijklmnopqrst.supabase.co',
    ],
  },
  {
    connector: '.supabase',
    field: 'functionSlug',
    accepts: ['send-email', 'hello_world2'],
    rejects: ['send/email', 'send email', ''],
  },
  ...['timestampStart', 'timestampEnd'].map((field) => ({
    connector: '.supabase',
    field,
    accepts: ['2026-12-01T08:00:00Z', '2026-12-01T08:00:00.123+01:00'],
    rejects: ['2026-12-01T08:00:00', '2026-12-01'],
  })),
  {
    connector: '.matrix',
    field: 'roomIdOrAlias',
    accepts: [
      '!O9r8OhMw95K7zgj64oxL:example.com',
      // Since version 12, the ID of a room has no server name.
      '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A',
      '#incident-42:example.com',
    ],
    rejects: ['incident-42', '@alice:example.com', ''],
  },
  {
    connector: '.matrix',
    field: 'roomId',
    accepts: ['!O9r8OhMw95K7zgj64oxL:example.com', '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A'],
    rejects: ['#incident-42:example.com', 'incident-42', ''],
  },
  {
    connector: '.matrix',
    field: 'userId',
    accepts: ['@alice:example.com', '@bot-alerts:example.com:8448'],
    rejects: ['alice', 'alice@example.com', ''],
  },
  {
    connector: '.matrix',
    field: 'alias',
    accepts: ['incident-42', 'incident_42.fr'],
    rejects: ['#incident-42', ''],
  },
  {
    connector: '.matrix',
    field: 'threadId',
    accepts: ['$WVKxUnhV1EBC43gQ-j5mGXIVkWpeQWXjoyxc9gQn-nc', '$1735689600abcde:example.com'],
    rejects: ['WVKxUnhV1EBC43gQ-j5mGXIVkWpeQWXjoyxc9gQn-nc', ''],
  },
  {
    connector: '.matrix',
    field: 'transactionId',
    accepts: ['3f2a1b4c-send_alert', 'alert/42 notify'],
    // The first two would change the path of the request.
    rejects: ['.', '..', ''],
  },
];

const specs = Object.values(connectorsSpecs as Record<string, ConnectorSpec>);

const hasField = (input: ActionDefinition['input'], field: string): boolean => {
  if (input === undefined) {
    return false;
  }
  const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>;
  };
  return schema.properties?.[field] !== undefined;
};

/** The issues an input raises at the field, leaving out those for the fields it doesn't give. */
const issuesAt = (input: ActionDefinition['input'], field: string, value: unknown) =>
  input
    ?.safeParse({ [field]: value })
    .error?.issues.filter(({ path }) => path.join('.') === field) ?? [];

describe('connector input formats', () => {
  describe.each(FIELDS)(
    '$connector $field',
    ({ connector, field, actions: named, accepts, rejects }) => {
      const spec = specs.find(({ metadata }) => metadata.id === connector);
      const actions = Object.entries(spec?.actions ?? {}).filter(
        ([name, { input }]) =>
          (named === undefined || named.includes(name)) && hasField(input, field)
      );

      it('belongs to the actions it names, or to at least one action of the connector', () => {
        const names = actions.map(([name]) => name);
        if (named === undefined) {
          expect(names).not.toEqual([]);
        } else {
          expect(names).toEqual(named);
        }
      });

      it.each(accepts.map((value) => [value]))('takes %j', (value) => {
        for (const [name, { input }] of actions) {
          expect({ action: name, issues: issuesAt(input, field, value) }).toEqual({
            action: name,
            issues: [],
          });
        }
      });

      if (rejects.length > 0) {
        it.each(rejects.map((value) => [value]))('rejects %j', (value) => {
          for (const [name, { input }] of actions) {
            expect({ action: name, rejected: issuesAt(input, field, value).length > 0 }).toEqual({
              action: name,
              rejected: true,
            });
          }
        });
      }
    }
  );
});
