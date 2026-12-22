/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { fetchOriginEntityRisk } from './fetch_origin_entity_risk';

const ENTITY_STORE_INDEX = '.entities.v2.latest.default-00001';
const FIRST_SCORED_AT = '2026-12-12T10:00:00.000Z';
const GROUP_FIRST_SCORED_AT = '2026-12-14T10:00:00.000Z';

interface EsqlArgs {
  query: string;
  params: Array<Record<string, string>>;
  filter?: unknown;
  project_routing?: string;
}

const isHistoryQuery = ({ query }: EsqlArgs) => query.includes('risk-score.risk-score-');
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
    end: 'now',
    hasEntityResolutionLicense: true,
  };

  /** Answers entity store queries from `entities` (by id) and history queries with `history`. */
  const mockEsql = ({
    entities = {},
    history = [],
    historyError,
    entityStoreError,
  }: {
    entities?: Record<string, Record<string, unknown>>;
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
  const entityStoreCalls = () => esqlCalls().filter((args) => !isHistoryQuery(args));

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

  it('reads the history as the current user, pinned to the local project', async () => {
    mockEsql({ entities: { 'user:alice': {} } });

    await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    const [history] = currentUserEsqlMock.mock.calls.map(([args]) => args as EsqlArgs);
    expect(isHistoryQuery(history)).toBe(true);
    expect(history.project_routing).toBe('_alias:_origin');
    expect(internalEsqlMock.mock.calls.map(([args]) => args).some(isHistoryQuery)).toBe(false);
  });

  it('returns the own risk level and the score change within the time range', async () => {
    mockEsql({
      entities: { 'user:alice': { 'entity.risk.calculated_level': 'High' } },
      history: [
        {
          entity_id: 'user:alice',
          is_group: 0,
          first_score: 50,
          last_score: 72.5,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 3,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice'],
      hasEntityResolutionLicense: false,
    });

    expect(result.get('user:alice')).toEqual({
      riskLevel: 'High',
      riskScoreChange: 22.5,
      riskScoreChangeSince: FIRST_SCORED_AT,
    });
  });

  it('reads the history of the space within the graph time range', async () => {
    mockEsql({ entities: { 'user:alice': {} } });

    await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    const [history] = historyCalls();
    expect(history.query).toContain('FROM risk-score.risk-score-default');
    expect(history.query).toContain('first_timestamp = MIN(@timestamp)');
    expect(history.filter).toEqual({ range: { '@timestamp': { gte: 'now-30d', lte: 'now' } } });
    expect(queriedIds(history)).toEqual(['user:alice']);
  });

  it('keeps a zero change but omits the change when the range holds a single score', async () => {
    mockEsql({
      entities: { 'user:alice': {}, 'user:bob': {} },
      history: [
        {
          entity_id: 'user:alice',
          is_group: 0,
          first_score: 40,
          last_score: 40,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 2,
        },
        {
          entity_id: 'user:bob',
          is_group: 0,
          first_score: 40,
          last_score: 40,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 1,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice', 'user:bob'],
      hasEntityResolutionLicense: false,
    });

    expect(result.get('user:alice')).toEqual({
      riskScoreChange: 0,
      riskScoreChangeSince: FIRST_SCORED_AT,
    });
    expect(result.has('user:bob')).toBe(false);
  });

  it('drops a risk level the graph does not model', async () => {
    mockEsql({ entities: { 'user:alice': { 'entity.risk.calculated_level': 'Extreme' } } });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice'],
    });

    expect(result.has('user:alice')).toBe(false);
  });

  it('returns the group risk of a group target from its own record and resolution scores', async () => {
    mockEsql({
      entities: {
        'user:alice': {
          'entity.risk.calculated_level': 'Moderate',
          'entity.relationships.resolution.risk.calculated_score_norm': 85,
          'entity.relationships.resolution.risk.calculated_level': 'High',
        },
      },
      history: [
        {
          entity_id: 'user:alice',
          is_group: 0,
          first_score: 40,
          last_score: 45,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 4,
        },
        {
          entity_id: 'user:alice',
          is_group: 1,
          first_score: 70,
          last_score: 85,
          first_timestamp: GROUP_FIRST_SCORED_AT,
          score_count: 4,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({
      riskLevel: 'Moderate',
      riskScoreChange: 5,
      riskScoreChangeSince: FIRST_SCORED_AT,
      resolutionRiskScore: 85,
      resolutionRiskLevel: 'High',
      resolutionRiskScoreChange: 15,
      resolutionRiskScoreChangeSince: GROUP_FIRST_SCORED_AT,
    });
    expect(entityStoreCalls()).toHaveLength(1);
  });

  it('returns the group risk of a group member from the target it resolves to', async () => {
    mockEsql({
      entities: {
        'user:alice@aws': {
          'entity.risk.calculated_level': 'High',
          'entity.relationships.resolution.resolved_to': 'user:alice@okta',
        },
        'user:alice@okta': {
          'entity.relationships.resolution.risk.calculated_score_norm': 91,
          'entity.relationships.resolution.risk.calculated_level': 'Critical',
        },
      },
      history: [
        {
          entity_id: 'user:alice@aws',
          is_group: 0,
          first_score: 60,
          last_score: 75,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 2,
        },
        {
          entity_id: 'user:alice@okta',
          is_group: 1,
          first_score: 80,
          last_score: 91,
          first_timestamp: GROUP_FIRST_SCORED_AT,
          score_count: 2,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@aws'],
    });

    expect(result.get('user:alice@aws')).toEqual({
      riskLevel: 'High',
      riskScoreChange: 15,
      riskScoreChangeSince: FIRST_SCORED_AT,
      resolutionRiskScore: 91,
      resolutionRiskLevel: 'Critical',
      resolutionRiskScoreChange: 11,
      resolutionRiskScoreChangeSince: GROUP_FIRST_SCORED_AT,
    });
    expect(queriedIds(entityStoreCalls()[1])).toEqual(['user:alice@okta']);
    expect(queriedIds(historyCalls()[0])).toEqual(['user:alice@aws', 'user:alice@okta']);
  });

  it('returns no group risk without an Enterprise license', async () => {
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
          is_group: 1,
          first_score: 10,
          last_score: 90,
          first_timestamp: FIRST_SCORED_AT,
          score_count: 2,
        },
      ],
    });

    const result = await fetchOriginEntityRisk({
      ...baseParams,
      originEntityIds: ['user:alice@aws'],
      hasEntityResolutionLicense: false,
    });

    expect(result.get('user:alice@aws')).toEqual({ riskLevel: 'High' });
    expect(entityStoreCalls()).toHaveLength(1);
    expect(queriedIds(historyCalls()[0])).toEqual(['user:alice@aws']);
  });

  it('keeps the risk level when the history query fails', async () => {
    mockEsql({
      entities: { 'user:alice': { 'entity.risk.calculated_level': 'Low' } },
      historyError: new Error('index_not_found_exception'),
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({ riskLevel: 'Low' });
    expect(logger.debug).toHaveBeenCalledWith(
      'Skipping origin entity risk score change: index_not_found_exception'
    );
  });

  it('keeps the risk level when the user cannot read the risk score index', async () => {
    mockEsql({
      entities: { 'user:alice': { 'entity.risk.calculated_level': 'High' } },
      historyError: new Error('security_exception'),
    });

    const result = await fetchOriginEntityRisk({ ...baseParams, originEntityIds: ['user:alice'] });

    expect(result.get('user:alice')).toEqual({ riskLevel: 'High' });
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
