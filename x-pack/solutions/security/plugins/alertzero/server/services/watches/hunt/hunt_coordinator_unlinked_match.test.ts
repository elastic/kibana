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
import { HUNT_EVIDENCE_FIELD_VALUE_MAX } from '@kbn/alertzero-common';
import type { HuntModels } from './types';
import { buildTier1Result } from './tier1/tier1_result_fixtures';
import { huntForThreat } from './tier1/hunt_for_threat';
import { huntCoordinator } from './hunt_coordinator';
import { buildUnconfirmedSseData } from './common/sse_mapper';

// A hoisted function declaration (mock-prefixed) so the jest.mock factory below can call it.
function mockCatalogEntities(): MitreEntity[] {
  const { buildMockMitreTechnique, buildMockMitreSubtechnique } = jest.requireActual<
    typeof import('@kbn/security-mitre-attack-mocks')
  >('@kbn/security-mitre-attack-mocks');
  return [
    buildMockMitreTechnique({ id: 'T1566', name: 'Phishing', tactic_ids: ['TA0001'] }),
    buildMockMitreTechnique({ id: 'T1078', name: 'Valid Accounts', tactic_ids: ['TA0001'] }),
    buildMockMitreSubtechnique({
      id: 'T1078.004',
      name: 'Cloud Accounts',
      technique_id: 'T1078',
      tactic_ids: ['TA0001'],
    }),
  ];
}

jest.mock('./tier2/mitre_catalog', () => {
  const actual = jest.requireActual('./tier2/mitre_catalog');
  const catalog = actual.buildMitreCatalog(mockCatalogEntities());
  return { ...actual, getMitreCatalog: jest.fn(async () => catalog) };
});

jest.mock('@kbn/agent-builder-genai-utils', () => ({
  generateEsql: jest.fn(),
  executeEsql: jest.fn(),
}));

jest.mock('./common/resolve_index_scope', () => ({
  resolveHuntScope: jest.fn().mockResolvedValue({
    status: 'ok',
    resolution: 'universe',
    index_patterns: ['logs-*', '-*elastic-cloud-logs-*'],
    missing: [],
    discovered: [],
    report_matches: ['logs-aws.cloudtrail-*'],
    actionable_indices: [],
    window: { from: 'now-24h', to: 'now' },
    row_limit: 25,
  }),
}));

jest.mock('./common/match_hunt_datasets', () => ({
  ...jest.requireActual('./common/match_hunt_datasets'),
  matchDatasetsWithModel: jest.fn().mockResolvedValue({ status: 'empty' }),
}));

jest.mock('./common/load_report_context', () => ({
  loadReportHuntContext: jest.fn().mockResolvedValue({
    iocs: [{ type: 'ip', value: '192.0.2.30' }],
    techniques: ['T1078.004'],
    text: 'Incident report: cloud account abuse via AssumeRole was observed. The intrusion started with phishing, and an email delivered the payload from evil@example.com.',
    extraction_pending: false,
  }),
}));

jest.mock('./tier1/hunt_for_threat', () => ({
  ...jest.requireActual('./tier1/hunt_for_threat'),
  huntForThreat: jest.fn(),
}));

const generateEsqlMock = jest.mocked(generateEsql);
const executeEsqlMock = jest.mocked(executeEsql);
const huntForThreatMock = jest.mocked(huntForThreat);

const REPORT_ID = 'report-synthetic-1';
const INDEX = 'logs-aws.cloudtrail-default';

/** The report literal each technique's query filters on. */
const LITERALS: Record<string, string> = {
  'T1078.004': 'AssumeRole',
  T1566: 'evil@example.com',
};
const QUERIES: Record<string, string> = {
  'T1078.004': `FROM logs-aws.cloudtrail-*\n| WHERE aws.cloudtrail.event_name == "AssumeRole"\n| KEEP @timestamp, host.name, user.name, process.name, process.command_line, message\n| LIMIT 100`,
  T1566: `FROM logs-aws.cloudtrail-*\n| WHERE email.from.address == "evil@example.com"\n| KEEP @timestamp, host.name, user.name, process.name, process.command_line, message\n| LIMIT 100`,
};

const COLUMNS = [
  '_id',
  '_index',
  '@timestamp',
  'host.name',
  'user.name',
  'process.name',
  'process.command_line',
  'message',
].map((name) => ({ name, type: 'keyword' }));

const rowId = (techniqueId: string, i: number) =>
  `${techniqueId}-row-${String(i).padStart(2, '0')}`;
const timestampOf = (i: number) => `2026-12-01T00:00:${String(i).padStart(2, '0')}.000Z`;
const LONG_COMMAND_HEAD = 'c'.repeat(HUNT_EVIDENCE_FIELD_VALUE_MAX);
const commandLineOf = (id: string) => `${LONG_COMMAND_HEAD}command-tail-${id}`.padEnd(1024, 'x');
const messageOf = (id: string) => `message-column-${id}`;

const rowsFor = (techniqueId: string, count: number) => ({
  columns: COLUMNS,
  values: Array.from({ length: count }, (_, i) => {
    const id = rowId(techniqueId, i);
    return [
      id,
      INDEX,
      timestampOf(i),
      `workstation-${i}`,
      `user-${i}`,
      'tool.exe',
      commandLineOf(id),
      messageOf(id),
    ];
  }),
});

const buildModels = (): HuntModels => {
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
            { technique_id: 'T1566', evidence_quote: 'phishing', llm_confidence: 0.9 },
          ],
          recommendations: [],
        }),
      }),
    } as unknown as ScopedModel['chatModel'],
    inferenceClient: {} as ScopedModel['inferenceClient'],
    connector: {} as ScopedModel['connector'],
  };
  return { efficient: model, balanced: model, frontier: model };
};

const esClient = {
  search: jest.fn().mockResolvedValue({ hits: { hits: [] } }),
  esql: { query: jest.fn().mockResolvedValue({ columns: [], values: [] }) },
} as unknown as ElasticsearchClient;
const logger = loggingSystemMock.createLogger();

/** IOC Hunt searched one indicator; with `corroborates`, it hit a required index and attributed the hit to that technique. */
const tier1Result = (corroborates?: string) =>
  buildTier1Result({
    iocs: [{ type: 'ip', value: '192.0.2.30' }],
    searchedIocCount: 1,
    techniques: ['T1078.004'],
    ...(corroborates
      ? {
          totalHits: 1,
          overrides: {
            counts: { total_hits: 1, returned_hits: 1, affected_hosts: 0, affected_users: 0 },
            hits: [
              {
                index: INDEX,
                id: 'ioc-hit-1',
                timestamp: '2026-12-01T00:00:00.000Z',
                matched: { technique_id: corroborates, field: 'source.ip' },
              },
            ],
            per_index: [{ index: INDEX, hit_count: 1, required: true }],
          },
        }
      : {}),
  });

/** Answers each technique's query with `count` rows on hosts IOC Hunt never matched. */
const answerEachQuery = (counts: Record<string, number>) =>
  executeEsqlMock.mockImplementation(async ({ query }) => {
    const techniqueId = Object.keys(LITERALS).find((id) => query.includes(LITERALS[id]));
    return techniqueId
      ? rowsFor(techniqueId, counts[techniqueId] ?? 0)
      : { columns: [], values: [] };
  });

const run = () =>
  huntCoordinator({ esClient, reportsEsClient: esClient }, buildModels(), logger, {
    spaceId: 'default',
    indexPatterns: ['logs-*', '-*elastic-cloud-logs-*'],
    trigger: 'scheduled',
    run_id: 'run-synthetic-1',
    report_id: REPORT_ID,
  });

describe('huntCoordinator, a Behavior Hunt match nothing ties to the report', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    generateEsqlMock.mockImplementation(async ({ nlQuery }) => {
      const techniqueId = Object.keys(QUERIES).find((id) => nlQuery.includes(id));
      return techniqueId ? { query: QUERIES[techniqueId] } : { error: 'no query' };
    });
  });

  it.each([
    {
      name: 'opens no gap and no Needs review finding for a technique IOC Hunt corroborated, and keeps the match on its behavior',
      corroborates: 'T1078.004',
      needsReview: ['T1566'],
      confirmed: true,
    },
    {
      name: 'opens a gap and a Needs review finding for each match when IOC Hunt corroborated nothing',
      corroborates: undefined,
      needsReview: ['T1078.004', 'T1566'],
      confirmed: false,
    },
  ])('$name', async ({ corroborates, needsReview, confirmed }) => {
    huntForThreatMock.mockResolvedValue(tier1Result(corroborates));
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });

    const result = await run();
    const behaviors = result.tier2?.behaviors ?? [];

    expect(result.has_confirmed_hit).toBe(confirmed);
    expect(
      behaviors.map(({ technique_id: techniqueId, execution, unlinked_match: match }) => ({
        techniqueId,
        reason: execution?.inconclusive_reason,
        rows: match?.hits?.length,
      }))
    ).toEqual([
      { techniqueId: 'T1078.004', reason: 'unlinked_to_report', rows: 2 },
      { techniqueId: 'T1566', reason: 'unlinked_to_report', rows: 2 },
    ]);
    expect(
      (result.tier2?.incomplete ?? [])
        .filter(({ reason }) => reason === 'unlinked_to_report')
        .map(({ technique_id: techniqueId }) => techniqueId)
    ).toEqual(needsReview);
    expect(
      buildUnconfirmedSseData(result, REPORT_ID, { spaceId: 'default' }).map(
        ({ data }) => data.unconfirmed_technique_id
      )
    ).toEqual(needsReview);
  });

  it('writes no row past the tenth, no column outside the evidence allowlist, and no query as generated into the result or its Needs review finding', async () => {
    huntForThreatMock.mockResolvedValue(tier1Result());
    answerEachQuery({ T1566: 25 });

    const result = await run();
    const unconfirmedSse = buildUnconfirmedSseData(result, REPORT_ID, { spaceId: 'default' });
    const written = JSON.stringify({ ...result, unconfirmed_sse: unconfirmedSse });
    const [finding] = unconfirmedSse;

    expect(finding.data.unconfirmed_technique_id).toBe('T1566');
    expect(finding.data.events?.map(({ event_id: eventId }) => eventId)).toEqual(
      Array.from({ length: 10 }, (_, i) => rowId('T1566', i))
    );
    for (let i = 0; i < 25; i++) {
      const id = rowId('T1566', i);
      expect(written).not.toContain(messageOf(id));
      expect(written).not.toContain(`command-tail-${id}`);
      if (i >= 10) {
        expect(written).not.toContain(JSON.stringify(id));
        expect(written).not.toContain(timestampOf(i));
      }
    }
    expect(written).toContain(JSON.stringify(LONG_COMMAND_HEAD));
    for (const query of Object.values(QUERIES)) {
      expect(written).not.toContain(JSON.stringify(query));
    }
  });
});
