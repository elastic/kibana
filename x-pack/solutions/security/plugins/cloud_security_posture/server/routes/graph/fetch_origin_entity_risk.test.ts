/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  fetchOriginEntityRisk,
  getReferenceWindowStart,
  withOriginEntityRisk,
} from './fetch_origin_entity_risk';

const ENTITY_STORE_INDEX = '.entities.v2.latest.default-00001';
const OWN_SCORED_AT = '2026-12-12T09:00:00.000Z';
const GROUP_SCORED_AT = '2026-12-12T09:30:00.000Z';

interface EsqlArgs {
  query: string;
  params: Array<Record<string, string>>;
  filter?: unknown;
  project_routing?: string;
}

const isHistoryQuery = ({ query }: EsqlArgs) => query.includes('risk-score.risk-score-');
const isAliasQuery = ({ query }: EsqlArgs) => query.includes('alias_count');
const queriedIds = ({ params }: EsqlArgs) => params.flatMap((param) => Object.values(param));

describe('fetchOriginEntityRisk', () => {
  const esClient = elasticsearchServiceMock.createScopedClusterClient();
  const logger = loggingSystemMock.createLogger();
  const internalEsqlMock = esClient.asInternalUser.helpers.esql as unknown as jest.Mock;
  const currentUserEsqlMock = esClient.asCurrentUser.helpers.esql as unknown as jest.Mock;
  const esqlCalls = () =>
    [...internalEsqlMock.mock.calls, ...currentUserEsqlMock.mock.calls].map(
      ([args]) => args as EsqlArgs
    );

  const baseParams = {
    esClient,
    logger,
    entityStoreIndexName: ENTITY_STORE_INDEX,
    spaceId: 'default',
    start: 'now-30d',
    isResolvedMode: true,
    includeDetails: true,
  };

  /**
   * Answers entity store queries from `entities` (by id), alias queries from `aliasCounts` (by
   * target id) and history queries with `history`.
   */
  const mockEsql = ({
    entities = {},
    aliasCounts = {},
    history = [],
    historyError,
    entityStoreError,
  }: {
    entities?: Record<string, Record<string, unknown>>;
    aliasCounts?: Record<string, number>;
    history?: Array<Record<string, unknown>>;
    historyError?: Error;
    entityStoreError?: Error;
  }) => {
    const answer = (args: EsqlArgs) => ({
      toRecords: async () => {
        if (isHistoryQuery(args)) {
          if (historyError) throw historyError;
          return { records: history };
        }
        if (entityStoreError) throw entityStoreError;
        if (isAliasQuery(args)) {
          return {
            records: queriedIds(args).flatMap((id) =>
              aliasCounts[id]
                ? [
                    {
                      'entity.relationships.resolution.resolved_to': id,
                      alias_count: aliasCounts[id],
                    },
                  ]
                : []
            ),
          };
        }
        return {
          records: queriedIds(args).flatMap((id) =>
            entities[id] ? [{ 'entity.id': id, ...entities[id] }] : []
          ),
        };
      },
    });
    internalEsqlMock.mockImplementation(answer);
    currentUserEsqlMock.mockImplementation(answer);
  };

  const historyCalls = () => esqlCalls().filter(isHistoryQuery);
  const aliasCalls = () => esqlCalls().filter(isAliasQuery);

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('returns an empty map without origin entities or entity store index', async () => {
    expect((await fetchOriginEntityRisk({ ...baseParams, originEntityIds: [] })).size).toBe(0);
    expect(
      (
        await fetchOriginEntityRisk({
          ...baseParams,
          originEntityIds: ['user:alice'],
          entityStoreIndexName: null,
        })
      ).size
    ).toBe(0);
    expect(esqlCalls()).toHaveLength(0);
  });

  it('reads the reference scores as the current user', async () => {
    mockEsql({ entities: { 'user:alice': {} } });

    await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    const [history] = currentUserEsqlMock.mock.calls.map(([args]) => args as EsqlArgs);
    expect(isHistoryQuery(history)).toBe(true);
    expect(internalEsqlMock.mock.calls.map(([args]) => args).some(isHistoryQuery)).toBe(false);
  });

  it('pins the reference scores to the local project only under CPS routing', async () => {
    mockEsql({ entities: { 'user:alice': {} } });

    await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });
    expect(historyCalls()[0]).not.toHaveProperty('project_routing');

    await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice'],
      projectRouting: '_alias:*',
    });
    expect(historyCalls()[1].project_routing).toBe('_alias:_origin');
  });

  it('reads the scores of the space in the 2h before the time range', async () => {
    mockEsql({ entities: { 'user:alice': {} } });

    await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    const [history] = historyCalls();
    expect(history.query).toContain('FROM risk-score.risk-score-default');
    expect(history.query).toContain(
      'reference_score = LAST(score, @timestamp), reference_at = MAX(@timestamp) BY entity_id, is_group'
    );
    expect(history.filter).toEqual({
      range: { '@timestamp': { gte: 'now-30d-2h', lt: 'now-30d' } },
    });
    expect(queriedIds(history)).toEqual(['user:alice']);
  });

  it('returns the own risk level and the last own reference score', async () => {
    mockEsql({
      entities: { 'user:alice': { 'entity.risk.calculated_level': 'High' } },
      history: [
        { entity_id: 'user:alice', is_group: 0, reference_score: 50, reference_at: OWN_SCORED_AT },
      ],
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({
      riskLevel: 'High',
      reference: { score: 50, at: OWN_SCORED_AT },
    });
  });

  it('returns no reference without a score in the window', async () => {
    mockEsql({ entities: { 'user:alice': { 'entity.risk.calculated_level': 'High' } } });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({ riskLevel: 'High' });
  });

  it('ignores the group score of an entity no other entity resolves to', async () => {
    mockEsql({
      entities: {
        'user:alice': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
          'entity.relationships.resolution.risk.calculated_level': 'High',
        },
      },
      history: [
        { entity_id: 'user:alice', is_group: 0, reference_score: 40, reference_at: OWN_SCORED_AT },
        {
          entity_id: 'user:alice',
          is_group: 1,
          reference_score: 70,
          reference_at: GROUP_SCORED_AT,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({
      riskLevel: 'Moderate',
      reference: { score: 40, at: OWN_SCORED_AT },
    });
  });

  it('returns the group score, level and last group reference of a group target', async () => {
    mockEsql({
      entities: {
        'user:alice@okta': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
          'entity.relationships.resolution.risk.calculated_level': 'High',
        },
      },
      aliasCounts: { 'user:alice@okta': 1 },
      history: [
        {
          entity_id: 'user:alice@okta',
          is_group: 0,
          reference_score: 40,
          reference_at: OWN_SCORED_AT,
        },
        {
          entity_id: 'user:alice@okta',
          is_group: 1,
          reference_score: 70,
          reference_at: GROUP_SCORED_AT,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta'],
    });

    expect(result.get('user:alice@okta')).toEqual({
      groupRiskScore: 85,
      riskLevel: 'High',
      reference: { score: 70, at: GROUP_SCORED_AT },
      resolvedFromCount: 2,
    });
    expect(queriedIds(aliasCalls()[0])).toEqual(['user:alice@okta']);
  });

  it('sends the alias count of a group target', async () => {
    mockEsql({
      entities: {
        'user:alice@okta': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
          'entity.relationships.resolution.risk.calculated_level': 'High',
        },
      },
      aliasCounts: { 'user:alice@okta': 2 },
      history: [
        {
          entity_id: 'user:alice@okta',
          is_group: 1,
          reference_score: 70,
          reference_at: GROUP_SCORED_AT,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta'],
    });

    expect(result.get('user:alice@okta')).toEqual({
      groupRiskScore: 85,
      riskLevel: 'High',
      reference: { score: 70, at: GROUP_SCORED_AT },
      resolvedFromCount: 3,
    });
  });

  it('sends the alias count of a group target without a group score', async () => {
    mockEsql({
      entities: { 'user:alice@okta': { 'entity.risk.calculated_level': 'Moderate' } },
      aliasCounts: { 'user:alice@okta': 1 },
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta'],
    });

    expect(result.get('user:alice@okta')).toEqual({
      riskLevel: 'Moderate',
      resolvedFromCount: 2,
    });
    expect(result.get('user:alice@okta')).not.toHaveProperty('groupRiskScore');
  });

  it('measures a group target without a group score in the window from its own', async () => {
    mockEsql({
      entities: {
        'user:alice@okta': {
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
        },
      },
      aliasCounts: { 'user:alice@okta': 2 },
      history: [
        {
          entity_id: 'user:alice@okta',
          is_group: 0,
          reference_score: 40,
          reference_at: OWN_SCORED_AT,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta'],
    });

    expect(result.get('user:alice@okta')).toEqual({
      groupRiskScore: 85,
      reference: { score: 40, at: OWN_SCORED_AT },
      resolvedFromCount: 3,
    });
  });

  it('shows the own risk of an alias', async () => {
    mockEsql({
      entities: {
        'user:alice@aws': {
          'entity.risk.calculated_level': 'High',
          'entity.relationships.resolution.resolved_to': 'user:alice@okta',
        },
      },
      history: [
        {
          entity_id: 'user:alice@aws',
          is_group: 0,
          reference_score: 50,
          reference_at: OWN_SCORED_AT,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@aws'],
    });

    expect(result.get('user:alice@aws')).toEqual({
      riskLevel: 'High',
      reference: { score: 50, at: OWN_SCORED_AT },
    });
  });

  it('shows the own risk of a group target outside resolved mode', async () => {
    mockEsql({
      entities: {
        'user:alice@okta': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
        },
      },
      aliasCounts: { 'user:alice@okta': 1 },
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta'],
      isResolvedMode: false,
    });

    expect(result.get('user:alice@okta')).toEqual({ riskLevel: 'Moderate' });
    expect(aliasCalls()).toHaveLength(0);
  });

  it('omits the alias count outside resolved mode', async () => {
    mockEsql({
      entities: { id: { 'entity.risk.calculated_level': 'Moderate' } },
      aliasCounts: { id: 1 },
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['id'],
      isResolvedMode: false,
    });

    expect(result.get('id')).not.toHaveProperty('resolvedFromCount');
    expect(aliasCalls()).toHaveLength(0);
  });

  it('reads nothing without the details or the resolved mode (e.g. the event graph preview)', async () => {
    mockEsql({ entities: { 'user:alice': { 'entity.risk.calculated_level': 'Low' } } });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice'],
      isResolvedMode: false,
      includeDetails: false,
    });

    expect(result.size).toBe(0);
    expect(esqlCalls()).toHaveLength(0);
  });

  it('only reads the group score in resolved mode without the details (the entity preview)', async () => {
    mockEsql({
      entities: {
        'user:alice@okta': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
          'entity.relationships.resolution.risk.calculated_level': 'High',
        },
        'user:bob': { 'entity.risk.calculated_level': 'Low' },
      },
      aliasCounts: { 'user:alice@okta': 1 },
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@okta', 'user:bob'],
      includeDetails: false,
    });

    expect(result.get('user:alice@okta')).toEqual({ groupRiskScore: 85 });
    expect(result.get('user:alice@okta')).not.toHaveProperty('resolvedFromCount');
    expect(result.has('user:bob')).toBe(false);
    expect(historyCalls()).toHaveLength(0);
  });

  it('drops a risk level the graph does not model', async () => {
    mockEsql({ entities: { 'user:alice': { 'entity.risk.calculated_level': 'Extreme' } } });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.has('user:alice')).toBe(false);
  });

  it('keeps the risk level and only logs at debug when the reference query fails', async () => {
    mockEsql({
      entities: { 'user:alice': { 'entity.risk.calculated_level': 'Low' } },
      historyError: new Error('security_exception'),
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({ riskLevel: 'Low' });
    expect(logger.debug).toHaveBeenCalledWith(
      'Skipping origin entity risk score change: security_exception'
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('returns an empty map and logs a warning when the entity store query fails', async () => {
    mockEsql({ entityStoreError: new Error('Connection refused') });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to fetch origin entity risk: Connection refused'
    );
  });
});

describe('getReferenceWindowStart', () => {
  it.each([
    ['an epoch', 1_800_000_000_000, 1_800_000_000_000 - 2 * 60 * 60 * 1000],
    ['an epoch string', '1800000000000', '1800000000000||-2h'],
    ['relative date math', 'now-7d', 'now-7d-2h'],
    ['rounded date math', 'now-3d/d', 'now-3d/d-2h'],
    ['an ISO date', '2026-12-22T10:00:00.000Z', '2026-12-22T10:00:00.000Z||-2h'],
    ['anchored date math', '2026-12-22T10:00:00.000Z||-30m', '2026-12-22T10:00:00.000Z||-30m-2h'],
  ])('moves %s back 2h', (_, start, expected) => {
    expect(getReferenceWindowStart(start)).toBe(expected);
  });
});

describe('withOriginEntityRisk', () => {
  it('measures the change of the own score from the reference', () => {
    expect(
      withOriginEntityRisk(
        { name: 'alice', riskScore: 72 },
        { riskLevel: 'High', reference: { score: 50, at: OWN_SCORED_AT } }
      )
    ).toEqual({
      name: 'alice',
      riskScore: 72,
      riskLevel: 'High',
      riskScoreChange: 22,
      riskScoreChangeSince: OWN_SCORED_AT,
    });
  });

  it('replaces the own score with the group score and measures the change from it', () => {
    expect(
      withOriginEntityRisk(
        { riskScore: 45 },
        { groupRiskScore: 85, riskLevel: 'High', reference: { score: 70, at: GROUP_SCORED_AT } }
      )
    ).toEqual({
      riskScore: 85,
      riskLevel: 'High',
      riskScoreChange: 15,
      riskScoreChangeSince: GROUP_SCORED_AT,
    });
  });

  it('copies the alias count', () => {
    expect(withOriginEntityRisk({ riskScore: 50 }, { resolvedFromCount: 3 })).toEqual({
      riskScore: 50,
      resolvedFromCount: 3,
    });
  });

  it('keeps a zero change', () => {
    expect(
      withOriginEntityRisk({ riskScore: 40 }, { reference: { score: 40, at: OWN_SCORED_AT } })
    ).toEqual({ riskScore: 40, riskScoreChange: 0, riskScoreChangeSince: OWN_SCORED_AT });
  });

  it('has no change without a current score or a reference', () => {
    expect(
      withOriginEntityRisk({ riskScore: null }, { reference: { score: 40, at: OWN_SCORED_AT } })
    ).toEqual({ riskScore: null });
    expect(withOriginEntityRisk({ riskScore: 40 }, { riskLevel: 'Moderate' })).toEqual({
      riskScore: 40,
      riskLevel: 'Moderate',
    });
  });
});
