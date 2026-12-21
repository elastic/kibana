/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { MitreEntity } from '@kbn/security-mitre-attack-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ScopedModel } from '@kbn/agent-builder-server';
import { executeEsql, generateEsql } from '@kbn/agent-builder-genai-utils';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { HUNT_EVIDENCE_FIELD_VALUE_MAX } from '@kbn/alertzero-common';
import { InferenceConnectorType, type InferenceConnector } from '@kbn/inference-common';
import type { HuntModels } from './types';
import { buildTier1Result } from './tier1/tier1_result_fixtures';
import { huntForThreat } from './tier1/hunt_for_threat';
import { huntCoordinator } from './hunt_coordinator';
import type { HuntCoordinatorParams, HuntCoordinatorResult } from './hunt_coordinator';
import { buildUnconfirmedSseData } from './common/sse_mapper';
import { validateHuntMatch } from './validation/validate_hunt_match';
import type { HuntMatchValidation } from './validation/validate_hunt_match';

/** What this hunt returned before the match check existed, recorded from that code. */
const WITHOUT_VALIDATION_FIXTURE = join(
  __dirname,
  'hunt_coordinator_without_match_validation.fixture.json'
);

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

jest.mock('./validation/validate_hunt_match', () => ({
  ...jest.requireActual('./validation/validate_hunt_match'),
  validateHuntMatch: jest.fn(),
}));

const generateEsqlMock = jest.mocked(generateEsql);
const executeEsqlMock = jest.mocked(executeEsql);
const huntForThreatMock = jest.mocked(huntForThreat);
const validateHuntMatchMock = jest.mocked(validateHuntMatch);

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

const rowsOn = (
  techniqueId: string,
  indices: string[],
  hostOf = (i: number) => `workstation-${i}`
) => ({
  columns: COLUMNS,
  values: indices.map((index, i) => {
    const id = rowId(techniqueId, i);
    return [
      id,
      index,
      timestampOf(i),
      hostOf(i),
      `user-${i}`,
      'tool.exe',
      commandLineOf(id),
      messageOf(id),
    ];
  }),
});

const rowsFor = (techniqueId: string, count: number) =>
  rowsOn(
    techniqueId,
    Array.from({ length: count }, () => INDEX)
  );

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

const run = (overrides: Partial<HuntCoordinatorParams> = {}, models = buildModels()) =>
  huntCoordinator({ esClient, reportsEsClient: esClient }, models, logger, {
    spaceId: 'default',
    indexPatterns: ['logs-*', '-*elastic-cloud-logs-*'],
    trigger: 'scheduled',
    run_id: 'run-synthetic-1',
    report_id: REPORT_ID,
    ...overrides,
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

describe('huntCoordinator, checking each match nothing ties to the report', () => {
  /** The model's words. They may sit on the stored match and nowhere else the coordinator writes. */
  const REASON = 'synthetic-model-reason-sentinel';
  const LINKED_PROJECT_INDEX = 'linked-project:logs-aws.cloudtrail-default';
  const QUERY_CONNECTOR: InferenceConnector = {
    connectorId: 'query-model',
    type: InferenceConnectorType.Inference,
    name: 'query-model',
    config: {},
    capabilities: {},
    isInferenceEndpoint: true,
    isPreconfigured: true,
  };

  const answer = (over: Partial<HuntMatchValidation> = {}): HuntMatchValidation => ({
    verdict: 'inconclusive',
    severity: 'low',
    reason: REASON,
    row_ids: [],
    ...over,
  });

  /** Answers each technique's query with the rows `rowsOf` gives it. */
  const answerEachQueryWith = (rowsOf: Record<string, () => ReturnType<typeof rowsOn>>) =>
    executeEsqlMock.mockImplementation(async ({ query }) => {
      const techniqueId = Object.keys(LITERALS).find((id) => query.includes(LITERALS[id]));
      const rows = techniqueId ? rowsOf[techniqueId] : undefined;
      return rows ? rows() : { columns: [], values: [] };
    });

  const checkedTechniques = () =>
    validateHuntMatchMock.mock.calls.map(([{ input }]) => input.technique.id);

  const validationOf = (result: HuntCoordinatorResult, techniqueId: string) =>
    result.tier2?.behaviors.find(({ technique_id: id }) => id === techniqueId)?.unlinked_match
      ?.validation;

  const unlinkedGapDetail = (result: HuntCoordinatorResult, techniqueId: string) =>
    result.tier2?.incomplete?.find(
      ({ reason, technique_id: id }) => reason === 'unlinked_to_report' && id === techniqueId
    )?.detail;

  /** Every string in a value, Map entries included, since JSON would hide a Map. */
  const stringsIn = (value: unknown): string[] => {
    if (typeof value === 'string') return [value];
    if (value instanceof Map) return [...value.entries()].flatMap(stringsIn);
    if (Array.isArray(value)) return value.flatMap(stringsIn);
    if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsIn);
    return [];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    generateEsqlMock.mockImplementation(async ({ nlQuery }) => {
      const techniqueId = Object.keys(QUERIES).find((id) => nlQuery.includes(id));
      return techniqueId ? { query: QUERIES[techniqueId] } : { error: 'no query' };
    });
    huntForThreatMock.mockResolvedValue(tier1Result());
    validateHuntMatchMock.mockReset().mockResolvedValue(answer());
  });

  it('hands the check the query as generated, the required-index rows with every column but _id and _index, the report and the technique, on the model that writes the query', async () => {
    answerEachQueryWith({
      T1566: () =>
        rowsOn('T1566', [INDEX, LINKED_PROJECT_INDEX, INDEX, LINKED_PROJECT_INDEX, INDEX]),
    });
    const models = buildModels();
    const queryModel = {
      ...models.frontier,
      connector: QUERY_CONNECTOR,
      inferenceClient: { chatComplete: jest.fn() },
    } as unknown as ScopedModel;

    await run({ validateMatches: true }, { ...models, frontier: queryModel });
    const [[{ model, input }]] = validateHuntMatchMock.mock.calls;

    expect(validateHuntMatchMock).toHaveBeenCalledTimes(1);
    expect(model.connector).toBe(queryModel.connector);
    expect(model.inferenceClient).toBe(queryModel.inferenceClient);
    expect({
      esql: input.esql,
      technique: input.technique,
      story: input.attack_story,
      rowLimitReached: input.row_limit_reached,
      rows: input.rows.map(({ fields }) => fields),
    }).toEqual({
      esql: QUERIES.T1566,
      technique: { id: 'T1566', name: 'Phishing' },
      story: expect.stringContaining('evil@example.com'),
      rowLimitReached: false,
      rows: [0, 2, 4].map((i) => {
        const id = rowId('T1566', i);
        return {
          '@timestamp': timestampOf(i),
          'host.name': `workstation-${i}`,
          'user.name': `user-${i}`,
          'process.name': 'tool.exe',
          'process.command_line': commandLineOf(id),
          message: messageOf(id),
        };
      }),
    });
  });

  it('runs the check on a model that makes one attempt, so a failed call is not retried', async () => {
    answerEachQuery({ T1566: 2 });
    const chatComplete = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('Request failed with status code 503'), { status: 503 })
      );
    const models = buildModels();
    const queryModel = {
      ...models.frontier,
      connector: QUERY_CONNECTOR,
      inferenceClient: { chatComplete },
    } as unknown as ScopedModel;

    await run({ validateMatches: true }, { ...models, frontier: queryModel });
    const [[{ model }]] = validateHuntMatchMock.mock.calls;

    await expect(model.chatModel.invoke('probe')).rejects.toThrow('503');
    expect(chatComplete).toHaveBeenCalledTimes(1);
  });

  it('makes no call for a technique IOC Hunt corroborated and leaves its match unchecked', async () => {
    huntForThreatMock.mockResolvedValue(tier1Result('T1078.004'));
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });

    const result = await run({ validateMatches: true });

    expect(checkedTechniques()).toEqual(['T1566']);
    expect(validationOf(result, 'T1078.004')).toBeUndefined();
    expect(validationOf(result, 'T1566')).toEqual({
      outcome: 'needs_review',
      severity: 'low',
      reason_code: 'inconclusive',
      verdict: 'inconclusive',
      reason: REASON,
    });
  });

  it('makes no call for a match at the row limit and records it as row_limit with no verdict', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 25 });

    const result = await run({ validateMatches: true });

    expect(checkedTechniques()).toEqual(['T1078.004']);
    expect(validationOf(result, 'T1566')).toEqual({
      outcome: 'needs_review',
      severity: 'low',
      reason_code: 'row_limit',
    });
  });

  it('makes no call and writes no check for an ad hoc hunt, which has no report to attach a finding to', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });

    const result = await run({
      validateMatches: true,
      report_id: undefined,
      text: 'Incident report: cloud account abuse via AssumeRole was observed. The intrusion started with phishing, and an email delivered the payload from evil@example.com.',
      iocs: [{ type: 'ip', value: '192.0.2.30' }],
      techniques: ['T1078.004'],
    });

    expect(validateHuntMatchMock).not.toHaveBeenCalled();
    expect(result.tier2?.behaviors.map(({ unlinked_match: match }) => match?.validation)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('makes no call, writes no check, and returns what a hunt without the check returns when the flag is off', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 3 });

    const result = await run({ validateMatches: false });

    expect(validateHuntMatchMock).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(result))).toEqual(
      JSON.parse(readFileSync(WITHOUT_VALIDATION_FIXTURE, 'utf8'))
    );
  });

  it('still checks the matches on a run a later sweep retries', async () => {
    answerEachQueryWith({
      'T1078.004': () => {
        throw new Error('synthetic execute failure');
      },
      T1566: () => rowsFor('T1566', 2),
    });

    const result = await run({ validateMatches: true });

    expect(result.completeness).toBe('incomplete_retryable');
    expect(checkedTechniques()).toEqual(['T1566']);
  });

  it('writes the outcome on the match, and puts the outcome and severity but never the reason in the gap detail and next step', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });
    validateHuntMatchMock.mockImplementation(async ({ input }) =>
      input.technique.id === 'T1566'
        ? answer({ verdict: 'needs_more_work', severity: 'critical' })
        : answer({ verdict: 'not_important', severity: 'low' })
    );

    const result = await run({ validateMatches: true });
    const withoutStoredReasons: HuntCoordinatorResult = {
      ...result,
      tier2: result.tier2 && {
        ...result.tier2,
        behaviors: result.tier2.behaviors.map((behavior) => {
          const { unlinked_match: match } = behavior;
          if (!match?.validation) return behavior;
          const { reason, ...validation } = match.validation;
          return { ...behavior, unlinked_match: { ...match, validation } };
        }),
      },
    };

    expect({
      suspected: validationOf(result, 'T1566'),
      routine: validationOf(result, 'T1078.004'),
      rowsKept: result.tier2?.behaviors.map(({ unlinked_match: match }) => match?.hits?.length),
      suspectedDetail: unlinkedGapDetail(result, 'T1566')?.split(':')[0],
      routineDetail: unlinkedGapDetail(result, 'T1078.004')?.split(':')[0],
      nextStepNamesOutcome: result.next_step.includes(
        'Suspected hit, critical: the query for T1566'
      ),
      reasonOutsideTheMatch: stringsIn(withoutStoredReasons).some((text) => text.includes(REASON)),
    }).toEqual({
      suspected: {
        outcome: 'suspected',
        severity: 'critical',
        reason_code: 'attack',
        verdict: 'needs_more_work',
        reason: REASON,
      },
      routine: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'read_as_routine',
        verdict: 'not_important',
        reason: REASON,
      },
      rowsKept: [2, 2],
      suspectedDetail: 'Suspected hit, critical',
      routineDetail: 'Needs review, low',
      nextStepNamesOutcome: true,
      reasonOutsideTheMatch: false,
    });
  });

  it('keeps the headline byte-identical for a critical Suspected hit and the same run read as Needs review', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });
    validateHuntMatchMock.mockResolvedValue(
      answer({ verdict: 'needs_more_work', severity: 'critical' })
    );
    const suspected = await run({ validateMatches: true });
    validateHuntMatchMock.mockResolvedValue(answer({ verdict: 'not_important', severity: 'low' }));
    const needsReview = await run({ validateMatches: true });

    expect(validationOf(suspected, 'T1566')?.outcome).toBe('suspected');
    expect(validationOf(needsReview, 'T1566')?.outcome).toBe('needs_review');
    expect(suspected.headline).toBe(needsReview.headline);
    expect(suspected.headline).toContain('2 matches need review');
  });

  describe('the rows the check cited', () => {
    const storedRowIds = (result: HuntCoordinatorResult) =>
      result.tier2?.behaviors
        .find(({ technique_id: id }) => id === 'T1566')
        ?.unlinked_match?.hits?.map(({ id }) => id);
    const findingEventIds = (result: HuntCoordinatorResult) =>
      buildUnconfirmedSseData(result, REPORT_ID, { spaceId: 'default' })
        .find(({ data }) => data.unconfirmed_technique_id === 'T1566')
        ?.data.events?.map(({ event_id: eventId }) => eventId);
    const rowIds = (positions: number[]) => positions.map((i) => rowId('T1566', i));
    const FIRST_TEN = Array.from({ length: 10 }, (_, i) => i);

    it.each([
      {
        name: 'puts a cited row past the tenth first, and the last of the first ten gives way',
        cited: ['15'],
        stored: [14, ...FIRST_TEN.slice(0, 9)],
      },
      {
        name: 'puts cited rows first in the order the check gave them, each kept once',
        cited: ['3', '20', '3'],
        stored: [2, 19, 0, 1, 3, 4, 5, 6, 7, 8],
      },
      {
        name: 'keeps the first ten rows when the check cited none',
        cited: [],
        stored: FIRST_TEN,
      },
      {
        name: 'ignores ids that name no row the check read',
        cited: ['r15', '0', '21', '15 ', 'row-15'],
        stored: FIRST_TEN,
      },
    ])('$name', async ({ cited, stored }) => {
      answerEachQuery({ T1566: 20 });
      validateHuntMatchMock.mockResolvedValue(
        answer({ verdict: 'needs_more_work', severity: 'high', row_ids: cited })
      );

      const result = await run({ validateMatches: true });

      expect({
        stored: storedRowIds(result),
        finding: findingEventIds(result),
        outcome: validationOf(result, 'T1566')?.outcome,
      }).toEqual({ stored: rowIds(stored), finding: rowIds(stored), outcome: 'suspected' });
    });

    it('stores a cited row with the same allowlisted, cut fields as any stored row', async () => {
      answerEachQuery({ T1566: 20 });
      validateHuntMatchMock.mockResolvedValue(
        answer({ verdict: 'needs_more_work', severity: 'high', row_ids: ['15'] })
      );

      const result = await run({ validateMatches: true });
      const [cited] =
        result.tier2?.behaviors.find(({ technique_id: id }) => id === 'T1566')?.unlinked_match
          ?.hits ?? [];

      expect(cited).toEqual({
        id: rowId('T1566', 14),
        index: INDEX,
        timestamp: timestampOf(14),
        host: 'workstation-14',
        user: 'user-14',
        fields: { 'process.name': 'tool.exe', 'process.command_line': LONG_COMMAND_HEAD },
      });
      expect(stringsIn(result).filter((value) => value.includes('message-column-'))).toEqual([]);
      expect(stringsIn(result).filter((value) => value.includes('command-tail-'))).toEqual([]);
    });

    it('adds no row to a match stored without its rows, even one the check cited', async () => {
      answerEachQueryWith({
        T1566: () => rowsOn('T1566', [INDEX, INDEX], () => 'h'.repeat(600)),
      });
      validateHuntMatchMock.mockResolvedValue(answer({ row_ids: ['1'] }));

      const result = await run({ validateMatches: true });

      expect(
        result.tier2?.behaviors.find(({ technique_id: id }) => id === 'T1566')?.unlinked_match?.hits
      ).toBeUndefined();
    });
  });

  it('records the check alone when the rows fall outside the bounds a finding stores', async () => {
    answerEachQueryWith({
      T1566: () => rowsOn('T1566', [INDEX, INDEX], () => 'h'.repeat(600)),
    });

    const result = await run({ validateMatches: true });

    expect(
      result.tier2?.behaviors.find(({ technique_id: id }) => id === 'T1566')?.unlinked_match
    ).toEqual({
      validation: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'inconclusive',
        verdict: 'inconclusive',
        reason: REASON,
      },
    });
  });

  it('holds no row the check read anywhere in the result', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 2 });

    const result = await run({ validateMatches: true });

    expect(validateHuntMatchMock).toHaveBeenCalledTimes(2);
    expect(stringsIn(result).filter((value) => value.includes('message-column-'))).toEqual([]);
    expect(stringsIn(result).filter((value) => value.includes('command-tail-'))).toEqual([]);
  });

  it('logs one line for the hunt naming the calls and the outcomes', async () => {
    answerEachQuery({ 'T1078.004': 2, T1566: 25 });

    await run({ validateMatches: true });
    const lines = logger.info.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.startsWith('[hunt:validate]'));

    expect(lines).toEqual([expect.stringContaining('1 model call')]);
    expect(lines[0]).toContain('inconclusive=1');
    expect(lines[0]).toContain('row_limit=1');
    expect(lines[0]).toContain('1 at the row limit');
  });
});
