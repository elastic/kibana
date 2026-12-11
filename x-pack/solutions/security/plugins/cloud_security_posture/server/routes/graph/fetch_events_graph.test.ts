/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { fetchEvents } from './fetch_events_graph';
import { regroupEvents, enrichEventDocData } from './parse_records';
import type { Logger } from '@kbn/core/server';
import type { OriginEventId, EsQuery, EventEsqlRow } from './types';
import type { EntityEnrichmentFields } from './fetch_entity_enrichment';
import { hashIds } from './utils';

describe('fetchEvents', () => {
  const esClient = elasticsearchServiceMock.createScopedClusterClient();
  let logger: Logger;

  beforeEach(() => {
    const toRecordsMock = jest.fn().mockResolvedValue({ columns: [], records: [{ id: 'dummy' }] });
    esClient.asCurrentUser.helpers.esql.mockReturnValue({
      toRecords: toRecordsMock,
      toArrowTable: jest.fn(),
      toArrowReader: jest.fn(),
    });

    logger = {
      trace: jest.fn(),
      debug: jest.fn(),
      info: jest.fn(),
      error: jest.fn(),
    } as unknown as Logger;
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should throw an error for an invalid index pattern', async () => {
    await expect(() =>
      fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: false,
        indexPatterns: ['invalid pattern'],
        spaceId: 'default',
        esQuery: undefined,
      })
    ).rejects.toThrow(/Invalid index pattern/);
  });

  it('should execute the esql query and return records for valid inputs', async () => {
    const result = await fetchEvents({
      esClient,
      logger,
      start: 0,
      end: 1000,
      originEventIds: [] as OriginEventId[],
      showUnknownTarget: false,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery: undefined,
    });

    expect(esClient.asCurrentUser.helpers.esql).toHaveBeenCalledTimes(1);
    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    expect(args.query).toContain('FROM valid_index');
    expect(result).toEqual({ columns: [], records: [{ id: 'dummy' }] });
  });

  it('keeps principal-subject enrichment behind all existing actor identity types', async () => {
    await fetchEvents({
      esClient,
      logger,
      start: 0,
      end: 1000,
      originEventIds: [],
      showUnknownTarget: false,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery: undefined,
    });
    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    const query = args.query ?? '';
    const resolution =
      'actorEntityId = COALESCE(_actor_user_euid, _actor_host_euid, _actor_service_euid, `entity.id`)';
    expect(query).toContain(resolution);
    expect(query).toContain('gcp.vertexai.audit.authentication_info.principal_subject');
    expect(query.indexOf('gcp.vertexai.audit.authentication_info.principal_subject')).toBeLessThan(
      query.indexOf(resolution)
    );
  });

  it('casts user.id to keyword before the enrichment EVAL to prevent CASE type conflicts', () => {
    // When user.id is mapped as "long" (e.g. aws_bedrock.invocation), the merged enrichment
    // CASE has a preserve branch "user.id IS NOT NULL, user.id" that returns long, while all
    // other branches return keyword strings — causing "argument of [CASE] must be [long]".
    // The fix: emit "| EVAL user.id = TO_STRING(user.id)" before buildIntegrationRuntimeEvals() runs.
    void fetchEvents({
      esClient,
      logger,
      start: 0,
      end: 1000,
      originEventIds: [] as OriginEventId[],
      showUnknownTarget: false,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery: undefined,
    });

    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    const query: string = args.query;

    expect(query).toContain('EVAL user.id = TO_STRING(user.id)');

    // Must appear before the enrichment block (which starts with entity.sub_type or similar EVAL)
    const castPos = query.indexOf('EVAL user.id = TO_STRING(user.id)');
    const enrichmentPos = query.indexOf('| EVAL\n');
    expect(castPos).toBeLessThan(enrichmentPos);
  });

  it('omits user.id cast when integrationRuntimeEvalsEnabled is false (escape hatch)', () => {
    void fetchEvents({
      esClient,
      logger,
      start: 0,
      end: 1000,
      originEventIds: [] as OriginEventId[],
      showUnknownTarget: false,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery: undefined,
      integrationRuntimeEvalsEnabled: false,
    });

    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    expect(args.query).not.toContain('EVAL user.id = TO_STRING(user.id)');
  });

  it('expands and casts user.entity.id and user.target.entity.id for EUID resolution', async () => {
    await fetchEvents({
      esClient,
      logger,
      start: 0,
      end: 1000,
      originEventIds: [] as OriginEventId[],
      showUnknownTarget: true,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery: undefined,
    });

    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    expect(args.query).toContain('| MV_EXPAND `user.entity.id`');
    expect(args.query).toContain('| MV_EXPAND `user.target.entity.id`');
    expect(args.query).toContain('| EVAL `user.entity.id` = TO_STRING(`user.entity.id`)');
    expect(args.query).toContain(
      '| EVAL `user.target.entity.id` = TO_STRING(`user.target.entity.id`)'
    );
  });

  it('should include origin event parameters when originEventIds are provided', async () => {
    const originEventIds: OriginEventId[] = [
      { id: '1', isAlert: true },
      { id: '2', isAlert: false },
    ];
    const esQuery: EsQuery = {
      bool: { filter: [], must: [], should: [], must_not: [] },
    };

    await fetchEvents({
      esClient,
      logger,
      start: 100,
      end: 200,
      originEventIds,
      showUnknownTarget: true,
      indexPatterns: ['valid_index'],
      spaceId: 'default',
      esQuery,
    });

    const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
    // Two origin IDs → og_id0, og_id1; one alert → og_alrt_id0
    expect(args.params).toHaveLength(3);
    const params = args.params as Array<Record<string, string>>;
    const keys = params?.map((p) => Object.keys(p)[0]) ?? [];
    expect(keys.filter((k) => k.startsWith('og_id'))).toEqual(['og_id0', 'og_id1']);
    expect(keys.filter((k) => k.startsWith('og_alrt_id'))).toEqual(['og_alrt_id0']);
  });

  describe('pinned columns', () => {
    const fetchWithPinnedIds = async (pinnedIds?: string[]) => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [],
        showUnknownTarget: false,
        indexPatterns: ['valid_index'],
        spaceId: 'default',
        esQuery: undefined,
        pinnedIds,
      });
      return esClient.asCurrentUser.helpers.esql.mock.calls[0][0];
    };

    it('groups by one pinned column per role so a pinned actor cannot hide a pinned target', async () => {
      const { query } = await fetchWithPinnedIds(['host:host-2', 'user:alice']);

      // Only observable as the query string: the STATS BY keys and what each pinned column tests
      expect(query).toMatch(
        /BY action,\s*isOrigin,\s*isOriginAlert,\s*pinnedEvent,\s*pinnedActor,\s*pinnedTarget\s*\|/
      );
      expect(query).toContain(
        'pinnedEvent = CASE(COALESCE(_id, "") IN (?pinned_id0, ?pinned_id1), _id, null)'
      );
      expect(query).toContain(
        'pinnedActor = CASE(COALESCE(actorEntityId, "") IN (?pinned_id0, ?pinned_id1), actorEntityId, null)'
      );
      expect(query).toContain(
        'pinnedTarget = CASE(COALESCE(targetEntityId, "") IN (?pinned_id0, ?pinned_id1), targetEntityId, null)'
      );
      expect(query).toContain(
        'CASE(pinnedEvent IS NULL AND pinnedActor IS NULL AND pinnedTarget IS NULL, 1, 0)'
      );
    });

    it('passes pinnedIds to the query params as pinned_id{idx}', async () => {
      const { params } = await fetchWithPinnedIds(['host:host-2', 'user:alice']);

      expect(params).toEqual([{ pinned_id0: 'host:host-2' }, { pinned_id1: 'user:alice' }]);
    });

    it('leaves every pinned column null when nothing is pinned', async () => {
      const { query, params } = await fetchWithPinnedIds(undefined);

      expect(query).toMatch(
        /pinnedEvent = TO_STRING\(null\),\s*pinnedActor = TO_STRING\(null\),\s*pinnedTarget = TO_STRING\(null\)/
      );
      expect(params).toEqual([]);
    });
  });

  describe('Target entity filtering', () => {
    it('should filter unknown targets in ES|QL when showUnknownTarget is false', async () => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: false,
        indexPatterns: ['valid_index'],
        spaceId: 'default',
        esQuery: undefined,
      });

      const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
      const query: string = args.query;

      // Filtering happens in ES|QL (after enrichment), not in the DSL pre-filter,
      // so that enrichment-computed entity.target.id values are visible before the check.
      expect(query).toContain('| WHERE __target_exists');
      expect(query).toContain('__target_exists = ');
      // host.target.* must be included so wiz/cloud enrichment targets aren't dropped
      expect(query).toContain('host.target.id IS NOT NULL');
      expect(query).toContain('host.target.name IS NOT NULL');
      // The __target_exists EVAL must appear before the WHERE clause
      const evalPos = query.indexOf('__target_exists =');
      const wherePos = query.indexOf('| WHERE __target_exists');
      expect(evalPos).toBeLessThan(wherePos);
    });

    it('should not filter targets in ES|QL when showUnknownTarget is true', async () => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: true,
        indexPatterns: ['valid_index'],
        spaceId: 'default',
        esQuery: undefined,
      });

      const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
      const query: string = args.query;

      expect(query).not.toContain('| WHERE __target_exists');
    });
  });

  describe('projectRouting', () => {
    const ALERTS_PATTERN = '.alerts-security.alerts-default';

    it('omits project_routing when not supplied', async () => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: false,
        indexPatterns: ['logs-*'],
        spaceId: 'default',
        esQuery: undefined,
      });

      const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
      expect(args).not.toHaveProperty('project_routing');
    });

    it('forwards project_routing to the query when supplied', async () => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: false,
        indexPatterns: [ALERTS_PATTERN],
        spaceId: 'default',
        esQuery: undefined,
        projectRouting: '_alias:*',
      });

      const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
      expect(args.project_routing).toBe('_alias:*');
    });

    it('passes an arbitrary project_routing value through unchanged', async () => {
      await fetchEvents({
        esClient,
        logger,
        start: 0,
        end: 1000,
        originEventIds: [] as OriginEventId[],
        showUnknownTarget: false,
        indexPatterns: ['logs-*'],
        spaceId: 'default',
        esQuery: undefined,
        projectRouting: '_alias:_origin',
      });

      const [args] = esClient.asCurrentUser.helpers.esql.mock.calls[0];
      expect(args.project_routing).toBe('_alias:_origin');
    });
  });
});

// Helper to build a minimal EventEsqlRow (pre-aggregated ESQL output) for tests.
let nextRowId = 0;
const buildEventEsqlRow = (
  overrides: Partial<EventEsqlRow> & Pick<EventEsqlRow, 'actorEntityId'>
): EventEsqlRow => {
  const docId = `doc-${++nextRowId}`;
  const isAlert = overrides.isAlert ?? false;
  const rowDocIds = overrides.docIds
    ? Array.isArray(overrides.docIds)
      ? overrides.docIds
      : [overrides.docIds]
    : [docId];
  const targetIds = overrides.targetEntityId
    ? Array.isArray(overrides.targetEntityId)
      ? overrides.targetEntityId
      : [overrides.targetEntityId]
    : [];
  // Default attribution: every target (or the "" no-target sentinel) is referenced by every
  // document in the row — matching a single pre-aggregated row. Tests that need per-target
  // document attribution can override targetDocMap explicitly.
  const defaultTargetDocMap = (targetIds.length > 0 ? targetIds : ['']).flatMap((t) =>
    rowDocIds.map((d) => `${t}\n${d}`)
  );
  return {
    action: 'test-action',
    targetEntityId: overrides.targetEntityId ?? null,
    isOrigin: false,
    isOriginAlert: false,
    isAlert,
    pinnedEvent: null,
    pinnedActor: null,
    pinnedTarget: null,
    badge: 1,
    docs: [`{"id":"${docId}","type":"event"}`],
    docIds: [docId],
    alertDocIds: isAlert ? [docId] : [],
    nonAlertDocIds: isAlert ? [] : [docId],
    actorDocData: `{"id":"${overrides.actorEntityId}","type":"entity","sourceFields":{}}`,
    targetDocData: overrides.targetEntityId
      ? `{"id":"${overrides.targetEntityId}","type":"entity","sourceFields":{}}`
      : '',
    targetDocMap: defaultTargetDocMap,
    ...overrides,
  };
};

describe('regroupEvents', () => {
  it('returns empty array for empty input', () => {
    expect(regroupEvents([], new Map())).toEqual([]);
  });

  it('single record with no enrichment has null entity types (EUID prefix is not used)', () => {
    const record = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });

    const [group] = regroupEvents([record], new Map());

    expect(group.actorNodeId).toBe('user:alice');
    expect(group.actorEntityType).toBeNull();
    expect(group.targetEntityType).toBeNull();
    expect(group.actorsDocData).toEqual([record.actorDocData]);
    expect(group.targetsDocData).toEqual([record.targetDocData]);
  });

  it('uses enrichment type and subType over EUID prefix when enrichment is present', () => {
    const record = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      [
        'user:alice',
        { name: 'Alice', type: 'user', subType: 'admin', engineType: 'ecs', hostIps: [] },
      ],
    ]);

    const [group] = regroupEvents([record], enrichmentMap);

    expect(group.actorEntityType).toBe('user');
    expect(group.actorEntitySubType).toBe('admin');
    expect(group.actorsDocData).toEqual([record.actorDocData]);
  });

  it('aggregates risk score and asset criticality across the actors merged into a group', () => {
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:bob',
      targetEntityId: 'host:server1',
    });
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { type: 'user', riskScore: 94.1, assetCriticality: 'extreme_impact' }],
      ['user:bob', { type: 'user', riskScore: 12.4, assetCriticality: 'low_impact' }],
      ['host:server1', { type: 'host' }],
    ]);

    const [group] = regroupEvents([record1, record2], enrichmentMap);

    // Both actors merge into one node, so the node reports the spread and the distribution
    // rather than either entity's own value.
    expect(group.actorRiskScore).toEqual({ min: 12.4, max: 94.1 });
    expect(group.actorAssetCriticality).toEqual([
      { level: 'extreme_impact', count: 1 },
      { level: 'low_impact', count: 1 },
    ]);
    // The target has neither, so no aggregate is emitted for it.
    expect(group.targetRiskScore).toBeUndefined();
    expect(group.targetAssetCriticality).toBeUndefined();
  });

  it('merges multiple rows of the same type group into one group and sums badges', () => {
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:bob',
      targetEntityId: 'host:server1',
    });
    const record3 = buildEventEsqlRow({
      actorEntityId: 'user:bob',
      targetEntityId: 'host:server1',
    });

    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { name: 'Alice', type: 'user', subType: null, engineType: null, hostIps: [] }],
      ['user:bob', { name: 'Bob', type: 'user', subType: null, engineType: null, hostIps: [] }],
      [
        'host:server1',
        { name: 'server1', type: 'host', subType: null, engineType: null, hostIps: [] },
      ],
    ]);

    const result = regroupEvents([record1, record2, record3], enrichmentMap);

    expect(result).toHaveLength(1);
    expect(result[0].badge).toBe(3);

    // actorNodeId is SHA-256 of sorted unique entity IDs joined by ","
    const expectedNodeId = createHash('sha256')
      .update(['user:alice', 'user:bob'].sort().join(','))
      .digest('hex');
    expect(result[0].actorNodeId).toBe(expectedNodeId);
  });

  it('produces separate groups for rows with different actorType after enrichment', () => {
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'host:webserver',
      targetEntityId: 'host:server1',
    });

    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { name: 'Alice', type: 'user', subType: null, engineType: null, hostIps: [] }],
      [
        'host:webserver',
        { name: 'webserver', type: 'host', subType: null, engineType: null, hostIps: [] },
      ],
    ]);

    expect(regroupEvents([record1, record2], enrichmentMap)).toHaveLength(2);
  });

  it('unenriched entities collapse into a single group regardless of EUID prefix', () => {
    // Neither entity is in the store, so both get a null type. Per the grouping rule,
    // unenriched entities acted on by the same event must land in the same group even
    // when their EUID prefixes differ (service: vs generic).
    const record = buildEventEsqlRow({
      actorEntityId: 'user:actor',
      targetEntityId: ['service:iam.googleapis.com', 'projects/my-proj'] as unknown as string,
    });

    const result = regroupEvents([record], new Map());

    expect(result).toHaveLength(1);
    expect(result[0].targetEntityType).toBeNull();
    expect(result[0].targetIdsCount).toBe(2);
  });

  it('enriched and unenriched targets from the same row share one event node', () => {
    // One ES|QL row with an enriched target (type Host) and an unenriched target (null)
    // that share the same single document. They form two type groups, but because the label
    // node is keyed on documents only, both groups share the same eventNodeId — the event node
    // then fans out to both targets via separate edges (see parse_records dedup).
    const record = buildEventEsqlRow({
      actorEntityId: 'user:actor',
      targetEntityId: ['host:server', 'projects/generic'] as unknown as string,
      docIds: ['doc-shared'],
      docs: ['{"id":"doc-shared","type":"event"}'],
      nonAlertDocIds: ['doc-shared'],
      alertDocIds: [],
    });
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      [
        'host:server',
        { name: 'Server', type: 'Host', subType: null, engineType: 'ecs', hostIps: [] },
      ],
    ]);

    const result = regroupEvents([record], enrichmentMap);

    expect(result).toHaveLength(2);
    const labelIds = result.map((g) => g.eventNodeId);
    expect(labelIds[0]).toBe(labelIds[1]);
    // Single document → eventNodeId is the raw document _id.
    expect(labelIds[0]).toBe('doc-shared');
  });

  it('eventNodeId is SHA-256 of sorted document _ids across merged rows', () => {
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      docIds: ['doc-a'],
      nonAlertDocIds: ['doc-a'],
      alertDocIds: [],
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      docIds: ['doc-b'],
      nonAlertDocIds: ['doc-b'],
      alertDocIds: [],
    });

    const [group] = regroupEvents([record1, record2], new Map());

    // Multiple documents → hashIds sorts inputs before hashing.
    const expectedEventNodeId = createHash('sha256')
      .update(['doc-a', 'doc-b'].join(','))
      .digest('hex');
    expect(group.eventNodeId).toBe(expectedEventNodeId);
  });

  it('does not double-count uniqueEventsCount when the same doc appears in multiple rows', () => {
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
      docIds: ['shared-doc-1'],
      nonAlertDocIds: ['shared-doc-1'],
      alertDocIds: [],
      isAlert: false,
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:bob',
      targetEntityId: 'host:server1',
      docIds: ['shared-doc-1'],
      nonAlertDocIds: ['shared-doc-1'],
      alertDocIds: [],
      isAlert: false,
    });

    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { name: 'Alice', type: 'user', subType: null, engineType: null, hostIps: [] }],
      ['user:bob', { name: 'Bob', type: 'user', subType: null, engineType: null, hostIps: [] }],
    ]);

    const result = regroupEvents([record1, record2], enrichmentMap);

    expect(result).toHaveLength(1);
    expect(result[0].uniqueEventsCount).toBe(1);
    expect(result[0].uniqueAlertsCount).toBe(0);
  });

  it('uniqueAlertsCount and uniqueEventsCount count distinct _ids across merged rows', () => {
    const records = [
      buildEventEsqlRow({
        actorEntityId: 'user:alice',
        docIds: ['evt-1'],
        nonAlertDocIds: ['evt-1'],
        alertDocIds: [],
        isAlert: false,
      }),
      buildEventEsqlRow({
        actorEntityId: 'user:alice',
        docIds: ['evt-2'],
        nonAlertDocIds: ['evt-2'],
        alertDocIds: [],
        isAlert: false,
      }),
      buildEventEsqlRow({
        actorEntityId: 'user:alice',
        docIds: ['evt-1'],
        nonAlertDocIds: ['evt-1'],
        alertDocIds: [],
        isAlert: false,
      }), // dup
      buildEventEsqlRow({
        actorEntityId: 'user:alice',
        docIds: ['alert-1'],
        nonAlertDocIds: [],
        alertDocIds: ['alert-1'],
        isAlert: true,
      }),
      buildEventEsqlRow({
        actorEntityId: 'user:alice',
        docIds: ['alert-1'],
        nonAlertDocIds: [],
        alertDocIds: ['alert-1'],
        isAlert: true,
      }), // dup
    ];

    const [group] = regroupEvents(records, new Map());

    expect(group.uniqueEventsCount).toBe(2); // evt-1, evt-2
    expect(group.uniqueAlertsCount).toBe(1); // alert-1
    expect(group.badge).toBe(5); // sum of per-row badges
    expect(group.isAlert).toBe(true);
  });

  it('deduplicates actorsDocData when the same actor appears in multiple rows', () => {
    const actorDoc = '{"id":"user:alice","type":"entity","sourceFields":{}}';
    const targetBDoc = '{"id":"host:b","type":"entity","sourceFields":{}}';
    const targetCDoc = '{"id":"host:c","type":"entity","sourceFields":{}}';

    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:b',
      actorDocData: actorDoc,
      targetDocData: targetBDoc,
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:c',
      actorDocData: actorDoc,
      targetDocData: targetCDoc,
    });

    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { name: 'Alice', type: 'user', subType: null, engineType: null, hostIps: [] }],
      ['host:b', { name: 'B', type: 'host', subType: null, engineType: null, hostIps: [] }],
      ['host:c', { name: 'C', type: 'host', subType: null, engineType: null, hostIps: [] }],
    ]);

    const [group] = regroupEvents([record1, record2], enrichmentMap);

    expect((group.actorsDocData as string[]).length).toBe(1);
    expect(group.actorsDocData).toContain(actorDoc);
    expect((group.targetsDocData as string[]).length).toBe(2);
    expect(group.targetsDocData).toContain(targetBDoc);
    expect(group.targetsDocData).toContain(targetCDoc);
  });

  it('does not leak targetsDocData across type groups from the same row', () => {
    // One ES|QL row: actor → [host:server (enriched, type Host), projects/generic (unenriched)].
    // The enriched and unenriched targets form separate type groups, and each group must only
    // contain its own target's doc data.
    const hostDoc = '{"id":"host:server","type":"entity","sourceFields":{}}';
    const genericDoc = '{"id":"projects/generic","type":"entity","sourceFields":{}}';

    const record = buildEventEsqlRow({
      actorEntityId: 'user:actor',
      targetEntityId: ['host:server', 'projects/generic'] as unknown as string,
      targetDocData: [hostDoc, genericDoc] as unknown as string,
    });
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      [
        'host:server',
        { name: 'Server', type: 'Host', subType: null, engineType: 'ecs', hostIps: [] },
      ],
    ]);

    const result = regroupEvents([record], enrichmentMap);

    expect(result).toHaveLength(2);
    const hostGroup = result.find((g) => g.targetEntityType === 'Host')!;
    const genericGroup = result.find((g) => g.targetEntityType === null)!;

    expect(hostGroup.targetsDocData).toContain(hostDoc);
    expect(hostGroup.targetsDocData).not.toContain(genericDoc);
    expect(genericGroup.targetsDocData).toContain(genericDoc);
    expect(genericGroup.targetsDocData).not.toContain(hostDoc);
  });

  it('deduplicates docs when the same document appears across merged rows', () => {
    const sharedDocData = '{"id":"shared-_id","type":"event","index":".alerts"}';
    const record1 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:b',
      docIds: ['shared-_id'],
      docs: [sharedDocData],
      nonAlertDocIds: ['shared-_id'],
      alertDocIds: [],
    });
    const record2 = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:c',
      docIds: ['shared-_id'],
      docs: [sharedDocData],
      nonAlertDocIds: ['shared-_id'],
      alertDocIds: [],
    });

    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['user:alice', { name: 'Alice', type: 'user', subType: null, engineType: null, hostIps: [] }],
      ['host:b', { name: 'B', type: 'host', subType: null, engineType: null, hostIps: [] }],
      ['host:c', { name: 'C', type: 'host', subType: null, engineType: null, hostIps: [] }],
    ]);

    const [group] = regroupEvents([record1, record2], enrichmentMap);

    expect((group.docs as string[]).filter((d) => d === sharedDocData).length).toBe(1);
  });

  it('does not add the empty-string sentinel to targetsDocData when targetDocData is ""', () => {
    const record = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: null,
      targetDocData: '',
    });

    const [group] = regroupEvents([record], new Map());

    expect(group.targetsDocData).toEqual([]);
    expect(group.targetsDocData).not.toContain('');
  });

  it('sorts groups by action DESC then pinned ASC then isOrigin DESC', () => {
    const recordA = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      action: 'aaa-action',
      isOrigin: false,
    });
    const recordB = buildEventEsqlRow({
      actorEntityId: 'user:bob',
      action: 'zzz-action',
      isOrigin: true,
    });
    const recordC = buildEventEsqlRow({
      actorEntityId: 'user:charlie',
      action: 'mmm-action',
      isOrigin: false,
      pinnedActor: 'user:charlie',
    });

    const result = regroupEvents([recordA, recordB, recordC], new Map());

    expect(result[0].action).toBe('zzz-action');
    expect(result[1].action).toBe('mmm-action');
    expect(result[2].action).toBe('aaa-action');
  });

  it.each([
    ['pinnedEvent', { pinnedEvent: 'doc-pinned' }],
    ['pinnedActor', { pinnedActor: 'user:alice' }],
    ['pinnedTarget', { pinnedTarget: 'host:server1' }],
  ] as const)(
    'sorts an edge with only %s set before an unpinned edge of the same action',
    (_column, pin) => {
      const unpinned = buildEventEsqlRow({
        actorEntityId: 'user:bob',
        targetEntityId: 'host:server2',
        isOrigin: true,
      });
      const pinned = buildEventEsqlRow({
        actorEntityId: 'user:alice',
        targetEntityId: 'host:server1',
        isOrigin: false,
        ...pin,
      });

      const result = regroupEvents([unpinned, pinned], new Map());

      expect(result.map((edge) => edge.actorNodeId)).toEqual(['user:alice', 'user:bob']);
    }
  );

  describe('pinned actor and pinned target of the same event', () => {
    const alice = 'user:alice@example.com@okta';
    const host2 = 'host:okta-demo-host-2';
    const host3 = 'host:okta-demo-host-3';
    const docId = 'd1';
    const docs = [`{"id":"${docId}","type":"event"}`];

    // Both hosts share type AND sub-type so the type/sub-type regroup alone would merge them.
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      [alice, { name: 'Alice', type: 'Identity', subType: 'Okta User' }],
      [host2, { name: 'okta-demo-host-2', type: 'Host', subType: 'Linux Server' }],
      [host3, { name: 'okta-demo-host-3', type: 'Host', subType: 'Linux Server' }],
    ]);

    const buildRow = (overrides: Partial<EventEsqlRow> & Pick<EventEsqlRow, 'targetEntityId'>) =>
      buildEventEsqlRow({
        actorEntityId: alice,
        action: 'application.user_membership.add',
        docIds: [docId],
        docs,
        nonAlertDocIds: [docId],
        alertDocIds: [],
        ...overrides,
      });

    it('isolates the pinned target when the actor is pinned too, instead of grouping both hosts', () => {
      // Rows exactly as the events query returns them with alice and host-2 pinned: the same
      // document, split in two by the pinnedTarget column.
      const rows = [
        buildRow({ targetEntityId: host2, pinnedActor: alice, pinnedTarget: host2 }),
        buildRow({ targetEntityId: host3, pinnedActor: alice, pinnedTarget: null }),
      ];

      const result = regroupEvents(rows, enrichmentMap);

      expect(result).toHaveLength(2);
      // Raw host ids, never a grouped (hashed) target node.
      expect(result.map((edge) => edge.targetNodeId).sort()).toEqual([host2, host3]);
      for (const edge of result) {
        expect(edge.actorNodeId).toBe(alice);
        expect(edge.eventNodeId).toBe(docId);
        expect(edge.targetIdsCount).toBe(1);
      }
    });

    it('isolates the pinned target when only the target is pinned', () => {
      const rows = [
        buildRow({ targetEntityId: host2, pinnedTarget: host2 }),
        buildRow({ targetEntityId: host3 }),
      ];

      const result = regroupEvents(rows, enrichmentMap);

      expect(result).toHaveLength(2);
      expect(result.map((edge) => edge.targetNodeId).sort()).toEqual([host2, host3]);
      expect(result[0].targetNodeId).toBe(host2);
      expect(result[0].pinnedTarget).toBe(host2);
      expect(result[1].pinnedTarget).toBeNull();
    });

    it('keeps same-type targets grouped when only the actor is pinned', () => {
      const rows = [buildRow({ targetEntityId: [host2, host3], pinnedActor: alice })];

      const result = regroupEvents(rows, enrichmentMap);

      expect(result).toHaveLength(1);
      expect(result[0].targetNodeId).toBe(hashIds([host2, host3]));
      expect(result[0].targetIdsCount).toBe(2);
      expect(result[0].pinnedActor).toBe(alice);
    });
  });

  it('sums badge and unions docs across pre-aggregated rows of the same type group', () => {
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      ['host:a', { type: 'host', subType: 'linux', name: 'A' }],
      ['host:b', { type: 'host', subType: 'linux', name: 'B' }],
      ['host:t', { type: 'host', subType: 'linux', name: 'T' }],
    ]);
    const rows: EventEsqlRow[] = [
      {
        action: 'connect',
        actorEntityId: 'host:a',
        targetEntityId: 'host:t',
        isOrigin: false,
        isOriginAlert: false,
        isAlert: false,
        pinnedEvent: null,
        pinnedActor: null,
        pinnedTarget: null,
        badge: 3,
        docs: ['{"id":"d1"}', '{"id":"d2"}', '{"id":"d3"}'],
        docIds: ['d1', 'd2', 'd3'],
        alertDocIds: [],
        nonAlertDocIds: ['d1', 'd2', 'd3'],
        actorDocData: '{"id":"host:a"}',
        targetDocData: '{"id":"host:t"}',
        targetDocMap: ['host:t\nd1', 'host:t\nd2', 'host:t\nd3'],
      },
      {
        action: 'connect',
        actorEntityId: 'host:b',
        targetEntityId: 'host:t',
        isOrigin: false,
        isOriginAlert: false,
        isAlert: false,
        pinnedEvent: null,
        pinnedActor: null,
        pinnedTarget: null,
        badge: 2,
        docs: ['{"id":"d4"}', '{"id":"d5"}'],
        docIds: ['d4', 'd5'],
        alertDocIds: [],
        nonAlertDocIds: ['d4', 'd5'],
        actorDocData: '{"id":"host:b"}',
        targetDocData: '{"id":"host:t"}',
        targetDocMap: ['host:t\nd4', 'host:t\nd5'],
      },
    ];

    const result = regroupEvents(rows, enrichmentMap);

    expect(result).toHaveLength(1);
    expect(result[0].badge).toBe(5);
    expect(result[0].uniqueEventsCount).toBe(5);
    expect(result[0].uniqueAlertsCount).toBe(0);
    expect(result[0].actorIdsCount).toBe(2);
    expect(result[0].targetIdsCount).toBe(1);
    expect(result[0].actorNodeId).toBe(hashIds(['host:a', 'host:b']));
    expect(result[0].targetNodeId).toBe('host:t');
  });
});

describe('enrichEventDocData', () => {
  it('returns empty array for empty input', () => {
    expect(enrichEventDocData([], new Map())).toEqual([]);
  });

  it('rebuilds actorsDocData with availableInEntityStore=false when no enrichment', () => {
    const record = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const [group] = enrichEventDocData(regroupEvents([record], new Map()), new Map());

    const actorDoc = JSON.parse((group.actorsDocData as string[])[0]);
    expect(actorDoc.entity.availableInEntityStore).toBe(false);

    const targetDoc = JSON.parse((group.targetsDocData as string[])[0]);
    expect(targetDoc.entity.availableInEntityStore).toBe(false);
  });

  it('rebuilds actorsDocData with availableInEntityStore=true and metadata when enrichment found', () => {
    const record = buildEventEsqlRow({
      actorEntityId: 'user:alice',
      targetEntityId: 'host:server1',
    });
    const enrichmentMap = new Map<string, EntityEnrichmentFields>([
      [
        'user:alice',
        { name: 'Alice', type: 'user', subType: 'admin', engineType: 'ecs', hostIps: [] },
      ],
    ]);

    const [group] = enrichEventDocData(regroupEvents([record], enrichmentMap), enrichmentMap);

    const actorDoc = JSON.parse((group.actorsDocData as string[])[0]);
    expect(actorDoc.entity.availableInEntityStore).toBe(true);
    expect(actorDoc.entity.name).toBe('Alice');
    expect(actorDoc.entity.type).toBe('user');
    expect(actorDoc.entity.sub_type).toBe('admin');
  });
});
