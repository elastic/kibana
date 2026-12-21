/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MitreEntity } from '@kbn/security-mitre-attack-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ScopedModel } from '@kbn/agent-builder-server';
import { executeEsql, generateEsql } from '@kbn/agent-builder-genai-utils';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  HUNT_EVIDENCE_FIELD_KEYS,
  HUNT_EVIDENCE_FIELD_VALUE_MAX,
  HuntBehaviorResponse,
} from '@kbn/alertzero-common';
import type { HuntBehaviorModels } from '../types';
import { huntBehavior } from './hunt_behavior';

// A hoisted function declaration (mock-prefixed) so the jest.mock factory below can call it.
function mockCatalogEntities(): MitreEntity[] {
  const { buildMockMitreTechnique, buildMockMitreSubtechnique } = jest.requireActual<
    typeof import('@kbn/security-mitre-attack-mocks')
  >('@kbn/security-mitre-attack-mocks');
  return [
    buildMockMitreTechnique({ id: 'T1078', name: 'Valid Accounts', tactic_ids: ['TA0001'] }),
    buildMockMitreSubtechnique({
      id: 'T1078.004',
      name: 'Cloud Accounts',
      technique_id: 'T1078',
      tactic_ids: ['TA0001'],
    }),
  ];
}

jest.mock('./mitre_catalog', () => {
  const actual = jest.requireActual('./mitre_catalog');
  const catalog = actual.buildMitreCatalog(mockCatalogEntities());
  return { ...actual, getMitreCatalog: jest.fn(async () => catalog) };
});

jest.mock('@kbn/agent-builder-genai-utils', () => ({
  generateEsql: jest.fn(),
  executeEsql: jest.fn(),
}));

const generateEsqlMock = jest.mocked(generateEsql);
const executeEsqlMock = jest.mocked(executeEsql);

const REPORT_TEXT =
  'Incident report: cloud account abuse via AssumeRole was observed across accounts.';
const INDEX = 'logs-aws.cloudtrail-default';
/** The same dataset on a linked project: outside the local patterns the hunt confirms on. */
const LINKED_PROJECT_INDEX = 'linked-project:logs-aws.cloudtrail-default';

const queryWithLimit = (limit: number) =>
  'FROM logs-aws.cloudtrail-*\n' +
  '| WHERE aws.cloudtrail.event_name == "AssumeRole"\n' +
  '| KEEP @timestamp, host.name, user.name, process.name, process.command_line, message, labels.note\n' +
  `| LIMIT ${limit}`;

const buildModels = (): HuntBehaviorModels => {
  const model: ScopedModel = {
    chatModel: {
      withStructuredOutput: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          candidates: [
            {
              technique_id: 'T1078.004',
              evidence_quote: 'cloud account abuse via AssumeRole',
              llm_confidence: 0.9,
            },
          ],
        }),
      }),
    } as unknown as ScopedModel['chatModel'],
    inferenceClient: {} as ScopedModel['inferenceClient'],
    connector: {} as ScopedModel['connector'],
  };
  return { extraction: model, esql: model };
};

const esClient = {
  esql: { query: jest.fn().mockResolvedValue({ columns: [], values: [] }) },
} as unknown as ElasticsearchClient;
const logger = loggingSystemMock.createLogger();

const COLUMNS = [
  '_id',
  '_index',
  '@timestamp',
  'host.name',
  'user.name',
  'process.name',
  'process.command_line',
  'message',
  'labels.note',
].map((name) => ({ name, type: 'keyword' }));

const rowId = (i: number) => `row-${String(i).padStart(2, '0')}`;
const timestampOf = (i: number) => `2026-12-01T00:00:${String(i).padStart(2, '0')}.000Z`;
const LONG_COMMAND_HEAD = 'c'.repeat(HUNT_EVIDENCE_FIELD_VALUE_MAX);
const commandLineOf = (i: number) =>
  `${LONG_COMMAND_HEAD}command-tail-${rowId(i)}`.padEnd(1024, 'x');
const messageOf = (i: number) => `message-column-${rowId(i)}`;
const noteOf = (i: number) => `note-column-${rowId(i)}`;

const rowsOn = (indices: string[]) => ({
  columns: COLUMNS,
  values: indices.map((index, i) => [
    rowId(i),
    index,
    timestampOf(i),
    `host-${i}`,
    `user-${i}`,
    'tool.exe',
    commandLineOf(i),
    messageOf(i),
    noteOf(i),
  ]),
});

const rows = (count: number) => rowsOn(Array.from({ length: count }, () => INDEX));

const hunt = (params: Record<string, unknown> = {}) =>
  huntBehavior(
    buildModels(),
    logger,
    {
      text: REPORT_TEXT,
      window: { from: 'now-30d', to: 'now' },
      allowed_indices: ['logs-aws.*'],
      row_limit: 25,
      ...params,
    },
    esClient
  );

describe('huntBehavior, the rows of a match it could not tie to the report', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    generateEsqlMock.mockResolvedValue({ query: queryWithLimit(100) });
  });

  describe('what leaves huntBehavior', () => {
    it('keeps the first 10 rows with only allowlisted fields cut to 256 characters, and no other column or row', async () => {
      executeEsqlMock.mockResolvedValue(rows(25));

      const result = await hunt();
      const [behavior] = result.behaviors;
      const hits = behavior.unlinked_match?.hits ?? [];
      const serialized = JSON.stringify(result);

      expect(behavior.execution).toEqual({
        executed: true,
        row_count: 25,
        hit: false,
        inconclusive_reason: 'unlinked_to_report',
        row_limit_reached: true,
      });
      expect(hits.map(({ id }) => id)).toEqual(Array.from({ length: 10 }, (_, i) => rowId(i)));
      expect(hits.map(({ timestamp }) => timestamp)).toEqual(
        Array.from({ length: 10 }, (_, i) => timestampOf(i))
      );
      expect(hits.map(({ fields }) => fields)).toEqual(
        Array.from({ length: 10 }, () => ({
          'process.name': 'tool.exe',
          'process.command_line': LONG_COMMAND_HEAD,
        }))
      );
      expect(
        hits.every(({ fields }) =>
          Object.keys(fields ?? {}).every((key) =>
            (HUNT_EVIDENCE_FIELD_KEYS as readonly string[]).includes(key)
          )
        )
      ).toBe(true);
      for (let i = 0; i < 25; i++) {
        expect(serialized).not.toContain(messageOf(i));
        expect(serialized).not.toContain(noteOf(i));
        expect(serialized).not.toContain(`command-tail-${rowId(i)}`);
      }
      for (let i = 10; i < 25; i++) {
        expect(serialized).not.toContain(JSON.stringify(rowId(i)));
        expect(serialized).not.toContain(timestampOf(i));
      }
      expect(HuntBehaviorResponse.safeParse(result).success).toBe(true);
    });

    it.each([
      {
        name: 'adds the header and the excluded indices, so the query as generated is not in the result',
        excluded: ['*elastic-cloud-logs-*'],
        bodyIsAsGenerated: false,
      },
      {
        name: 'adds only the header when the hunt excludes no index, so the query as generated follows it',
        excluded: [],
        bodyIsAsGenerated: true,
      },
    ])('$name', async ({ excluded, bodyIsAsGenerated }) => {
      const generated = queryWithLimit(100);
      executeEsqlMock.mockResolvedValue(rows(2));

      const result = await hunt({ excluded_indices: excluded });
      const validated = result.behaviors[0].validated_esql;
      const lines = validated.split('\n');
      const headerLength = lines.findIndex((line) => !line.startsWith('//'));
      const body = lines.slice(headerLength).join('\n');
      const [{ query: executed }] = executeEsqlMock.mock.calls[0];

      expect(headerLength).toBeGreaterThan(0);
      expect(body === generated).toBe(bodyIsAsGenerated);
      expect(JSON.stringify(result).includes(JSON.stringify(generated))).toBe(false);
      for (const index of excluded) {
        expect(body).toContain(`-${index}`);
        expect(executed).toContain(`-${index}`);
      }
      expect(executed).not.toBe(generated);
      expect(executed).toMatch(/METADATA _id, _index/);
    });
  });

  describe('what it holds beside the result for the match check', () => {
    it('keys each match by technique, with the query as generated, every column, and only the required-index rows', async () => {
      executeEsqlMock.mockResolvedValue(rowsOn([INDEX, LINKED_PROJECT_INDEX, INDEX]));

      const { unlinkedMatchRows } = await hunt();
      const held = unlinkedMatchRows?.get('T1078.004');

      expect({
        techniques: [...(unlinkedMatchRows?.keys() ?? [])],
        esql: held?.esql,
        columns: held?.columns.map(({ name }) => name),
        rows: held?.requiredRows.map((row) => row[0]),
        commandLines: held?.requiredRows.map((row) => row[6]),
      }).toEqual({
        techniques: ['T1078.004'],
        esql: queryWithLimit(100),
        columns: COLUMNS.map(({ name }) => name),
        rows: [rowId(0), rowId(2)],
        commandLines: [commandLineOf(0), commandLineOf(2)],
      });
    });

    it('holds at most the 25 rows the check reads, while the execution counts every row that matched', async () => {
      executeEsqlMock.mockResolvedValue(rows(30));

      const { behaviors, unlinkedMatchRows } = await hunt({ row_limit: 50 });

      expect({
        held: unlinkedMatchRows?.get('T1078.004')?.requiredRows.length,
        execution: behaviors[0].execution,
      }).toEqual({
        held: 25,
        execution: {
          executed: true,
          row_count: 30,
          hit: false,
          inconclusive_reason: 'unlinked_to_report',
        },
      });
    });

    it('holds the ref a finding would store for each row it holds, by position, and none for a row with no document id', async () => {
      const { columns, values } = rows(3);
      executeEsqlMock.mockResolvedValue({
        columns,
        values: values.map((row, i) => (i === 1 ? [null, ...row.slice(1)] : row)),
      });

      const { unlinkedMatchRows } = await hunt();

      expect(unlinkedMatchRows?.get('T1078.004')?.rowHits).toEqual([
        {
          id: rowId(0),
          index: INDEX,
          timestamp: timestampOf(0),
          host: 'host-0',
          user: 'user-0',
          fields: { 'process.name': 'tool.exe', 'process.command_line': LONG_COMMAND_HEAD },
        },
        undefined,
        {
          id: rowId(2),
          index: INDEX,
          timestamp: timestampOf(2),
          host: 'host-2',
          user: 'user-2',
          fields: { 'process.name': 'tool.exe', 'process.command_line': LONG_COMMAND_HEAD },
        },
      ]);
    });

    it.each([
      { name: 'rows the report ties', count: 2, context: { indicator_hosts: ['host-0'] } },
      { name: 'no rows', count: 0, context: undefined },
    ])('holds nothing for a query that matched $name', async ({ count, context }) => {
      executeEsqlMock.mockResolvedValue(rows(count));

      const result = await hunt({ article_context: context });

      expect(result.unlinkedMatchRows).toBeUndefined();
    });
  });

  describe('when it says the row limit was reached', () => {
    it.each([
      {
        name: 'a query with LIMIT 10 that returned 10 rows',
        query: queryWithLimit(10),
        indices: Array.from({ length: 10 }, () => INDEX),
        rowCount: 10,
        reached: true,
      },
      {
        name: 'a query with LIMIT 10 that returned 9 rows',
        query: queryWithLimit(10),
        indices: Array.from({ length: 9 }, () => INDEX),
        rowCount: 9,
        reached: false,
      },
      {
        name: 'a query with LIMIT 10 that returned 10 rows, 4 from an index the hunt confirms on',
        query: queryWithLimit(10),
        indices: [
          ...Array.from({ length: 4 }, () => INDEX),
          ...Array.from({ length: 6 }, () => LINKED_PROJECT_INDEX),
        ],
        rowCount: 4,
        reached: true,
      },
      {
        name: 'a query with a LIMIT above the row limit of 25 that returned 25 rows',
        query: queryWithLimit(100),
        indices: Array.from({ length: 25 }, () => INDEX),
        rowCount: 25,
        reached: true,
      },
      {
        name: 'a query with a LIMIT above the row limit of 25 that returned 24 rows',
        query: queryWithLimit(100),
        indices: Array.from({ length: 24 }, () => INDEX),
        rowCount: 24,
        reached: false,
      },
    ])('$name', async ({ query, indices, rowCount, reached }) => {
      generateEsqlMock.mockResolvedValue({ query });
      executeEsqlMock.mockResolvedValue(rowsOn(indices));

      const [{ execution }] = (await hunt({ row_limit: 25 })).behaviors;

      expect(execution).toEqual({
        executed: true,
        row_count: rowCount,
        hit: false,
        inconclusive_reason: 'unlinked_to_report',
        ...(reached ? { row_limit_reached: true } : {}),
      });
    });
  });
});
