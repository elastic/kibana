/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { EntityDefinitionsClient } from '@kbn/entity-store/server';
import { k8sReplicaSetDefinition } from '../definitions/kubernetes/k8s_replicaset';
import type { InventoryDefinitionFixture } from '../inventory/__fixtures__/definitions';
import {
  entityIdFixture,
  hostLikeFixture,
  k8sDeploymentOtelAndAgentFixture,
  k8sNodeFixture,
} from '../inventory/__fixtures__/definitions';
import {
  CLASSIC_ALERT_INDICES,
  MAX_ALERT_COUNT_ROWS,
  MAX_V2_ALERT_COUNT_ROWS,
  MAX_V2_RULE_IDS,
  V2_ALERT_INDEX,
} from '../inventory/alerts';
import { toV2AlertIdentity } from '../inventory/alerts/alert_identity';
import { buildColumns, getDynamicBlock } from '../inventory/generator';
import { alertCountLimitReason, uncountedAlertsReason } from '../inventory/reasons';
import type { ListAlertingV2Rules } from './inventory_service';
import { InventoryService } from './inventory_service';

jest.mock('../inventory/generator', () => {
  const actual = jest.requireActual('../inventory/generator');
  return { ...actual, buildColumns: jest.fn(actual.buildColumns) };
});

type RegisteredDefinitions = Awaited<ReturnType<EntityDefinitionsClient['list']>>;

const createService = (
  definitions: RegisteredDefinitions,
  listAlertingV2Rules?: ListAlertingV2Rules
) => {
  const list = jest.fn().mockResolvedValue(definitions);
  const get = jest.fn(async (type: string) =>
    definitions.find((definition) => definition.type === type)
  );
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggingSystemMock.createLogger();
  const service = new InventoryService(
    { get, list },
    esClient,
    logger,
    'default',
    listAlertingV2Rules
  );
  return { service, list, esClient, logger };
};

describe('InventoryService.listTypes', () => {
  it('returns type, name, description, identity fields, columns and sources for k8s.deployment', async () => {
    const { service } = createService([k8sDeploymentOtelAndAgentFixture]);

    const { types } = await service.listTypes();

    expect(types).toEqual([
      {
        type: 'k8s.deployment',
        name: k8sDeploymentOtelAndAgentFixture.name,
        description: k8sDeploymentOtelAndAgentFixture.description,
        identityFields: [
          'k8s.cluster.name',
          'k8s.namespace.name',
          'k8s.deployment.name',
          'orchestrator.cluster.name',
          'kubernetes.namespace',
          'kubernetes.deployment.name',
        ],
        columns: [
          { name: 'entity.id', kind: 'id', label: 'ID' },
          { name: 'k8s.cluster.name', kind: 'identity' },
          { name: 'k8s.namespace.name', kind: 'identity' },
          { name: 'k8s.deployment.name', kind: 'identity' },
          { name: 'orchestrator.cluster.name', kind: 'identity' },
          { name: 'kubernetes.namespace', kind: 'identity' },
          { name: 'kubernetes.deployment.name', kind: 'identity' },
          { name: 'available_replicas', kind: 'attribute' },
          { name: 'desired_replicas', kind: 'attribute' },
          { name: 'paused', kind: 'attribute' },
          { name: 'app', kind: 'attribute' },
          { name: 'resource_id', kind: 'attribute' },
          { name: 'last_seen', kind: 'last_seen', label: 'Last seen' },
        ],
        suggestedFilters: [],
        sources: [
          {
            indexPattern: 'metrics-kubernetes.state_deployment-*',
            filter: 'metricset.name == "state_deployment"',
          },
          { indexPattern: 'metrics-k8sclusterreceiver.otel-*' },
        ],
      },
    ]);
  });

  it('labels the columns of an identity field and an attribute from the display labels', async () => {
    const labelled = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        ...getDynamicBlock(k8sDeploymentOtelAndAgentFixture),
        displayLabels: [
          { name: 'kubernetes.namespace', label: 'Namespace' },
          { name: 'available_replicas', label: 'Available replicas' },
        ],
      },
    };
    const { service } = createService([labelled]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.columns.filter(({ label }) => label !== undefined)).toEqual([
      { name: 'entity.id', kind: 'id', label: 'ID' },
      { name: 'kubernetes.namespace', kind: 'identity', label: 'Namespace' },
      { name: 'available_replicas', kind: 'attribute', label: 'Available replicas' },
      { name: 'last_seen', kind: 'last_seen', label: 'Last seen' },
    ]);
  });

  it('returns the suggested filters of a definition, in the order it declares them', async () => {
    const suggesting = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        ...getDynamicBlock(k8sDeploymentOtelAndAgentFixture),
        suggestedFilters: ['paused', 'k8s.cluster.name'],
      },
    };
    const { service } = createService([suggesting]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.suggestedFilters).toStrictEqual(['paused', 'k8s.cluster.name']);
  });

  it('returns the labelled columns and the suggested filters of a definition that declares both', async () => {
    const both = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        ...getDynamicBlock(k8sDeploymentOtelAndAgentFixture),
        displayLabels: [{ name: 'kubernetes.namespace', label: 'Namespace' }],
        suggestedFilters: ['kubernetes.namespace', 'paused'],
      },
    };
    const { service } = createService([both]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.columns.find(({ name }) => name === 'kubernetes.namespace')?.label).toBe(
      'Namespace'
    );
    expect(type.suggestedFilters).toStrictEqual(['kubernetes.namespace', 'paused']);
  });

  it('returns the default columns a definition declares', async () => {
    const presented = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        ...getDynamicBlock(k8sDeploymentOtelAndAgentFixture),
        defaultColumns: ['kubernetes.namespace', 'available_replicas', 'last_seen'],
      },
    };
    const { service } = createService([presented]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type).toMatchObject({
      defaultColumns: ['kubernetes.namespace', 'available_replicas', 'last_seen'],
    });
  });

  it('leaves out the default columns a definition does not declare', async () => {
    const { service } = createService([k8sDeploymentOtelAndAgentFixture]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.defaultColumns).toBeUndefined();
  });

  it('returns the category a definition declares', async () => {
    const categorised: InventoryDefinitionFixture = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        ...getDynamicBlock(k8sDeploymentOtelAndAgentFixture),
        category: 'kubernetes',
      },
    };
    const { service } = createService([categorised]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.category).toBe('kubernetes');
  });

  it('leaves out the category a definition does not declare', async () => {
    const { service } = createService([k8sDeploymentOtelAndAgentFixture]);

    const {
      types: [type],
    } = await service.listTypes();

    expect(type.category).toBeUndefined();
  });

  it('omits definitions without a dynamic block', async () => {
    const { dynamic, ...withoutDynamic } = k8sNodeFixture;
    const { service } = createService([withoutDynamic, hostLikeFixture]);

    const { types } = await service.listTypes();

    expect(types.map(({ type }) => type)).toEqual([hostLikeFixture.type]);
  });

  it('includes definitions with a dynamic block whoever registered them', async () => {
    const builtIn = {
      ...k8sNodeFixture,
      type: 'host',
      managedBy: { kind: 'plugin' as const, id: 'entityStore' },
    };
    const integration = {
      ...k8sNodeFixture,
      type: 'integration.type',
      managedBy: { kind: 'integration' as const, package: 'kubernetes' },
    };
    const { service } = createService([builtIn, integration, hostLikeFixture]);

    const { types } = await service.listTypes();

    expect(types.map(({ type }) => type)).toEqual([
      builtIn.type,
      integration.type,
      hostLikeFixture.type,
    ]);
  });

  it('skips and warns on a definition that fails column derivation', async () => {
    const invalid = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-kubeletstatsreceiver.otel-default',
            attributes: [{ name: 'last_seen', field: 'host.os.name' }],
          },
        ],
      },
    };
    const { service, logger } = createService([invalid, hostLikeFixture]);

    const { types } = await service.listTypes();

    expect(types.map(({ type }) => type)).toEqual([hostLikeFixture.type]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(`"${invalid.type}"`));
  });

  it('rethrows errors other than InventoryDefinitionError from column derivation', async () => {
    jest.mocked(buildColumns).mockImplementationOnce(() => {
      throw new Error('column derivation crashed');
    });
    const { service, logger } = createService([k8sDeploymentOtelAndAgentFixture]);

    await expect(service.listTypes()).rejects.toThrow('column derivation crashed');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('rethrows errors from the definitions client', async () => {
    const { service, list } = createService([]);
    list.mockRejectedValue(new Error('registry unavailable'));

    await expect(service.listTypes()).rejects.toThrow('registry unavailable');
  });
});

const STATE_PATTERN = 'metrics-kubernetes.state_deployment-*';
const OTEL_PATTERN = 'metrics-k8sclusterreceiver.otel-*';
const WINDOW = { from: '2026-11-01T00:00:00.000Z', to: '2026-11-02T00:00:00.000Z' };
const IDENTITY_COLUMNS = [
  'k8s.cluster.name',
  'k8s.namespace.name',
  'k8s.deployment.name',
  'orchestrator.cluster.name',
  'kubernetes.namespace',
  'kubernetes.deployment.name',
];
const STATE_COLUMNS = [
  'entity.id',
  ...IDENTITY_COLUMNS,
  'available_replicas',
  'desired_replicas',
  'paused',
  'app',
  'last_seen',
];
const OTEL_COLUMNS = [
  'entity.id',
  ...IDENTITY_COLUMNS,
  'available_replicas',
  'desired_replicas',
  'resource_id',
  'last_seen',
];
const ALL_COLUMNS = [
  'entity.id',
  ...IDENTITY_COLUMNS,
  'available_replicas',
  'desired_replicas',
  'paused',
  'app',
  'resource_id',
  'last_seen',
];
const COLUMN_TYPES: Record<string, string> = {
  available_replicas: 'long',
  desired_replicas: 'long',
  paused: 'boolean',
  last_seen: 'date',
};

type Row = Record<string, string | number | boolean | null>;

interface ResponseOptions {
  nullTyped?: string[];
  isPartial?: boolean;
}

// An ES|QL response for one plan: its columns in plan order and one value array per row.
const esqlResponse = (
  names: string[],
  rows: Row[],
  { nullTyped = [], isPartial }: ResponseOptions = {}
) => ({
  columns: names.map((name) => ({
    name,
    type: nullTyped.includes(name) ? 'null' : (COLUMN_TYPES[name] ?? 'keyword'),
  })),
  values: rows.map((row) => names.map((name) => row[name] ?? null)),
  is_partial: isPartial ?? false,
  took: 4,
  documents_found: rows.length * 2,
});

const stateRow = (deployment: string, lastSeen: string): Row => ({
  'entity.id': `k8s.deployment:scout-cluster/checkout/${deployment}`,
  'orchestrator.cluster.name': 'scout-cluster',
  'kubernetes.namespace': 'checkout',
  'kubernetes.deployment.name': deployment,
  available_replicas: 2,
  desired_replicas: 3,
  paused: false,
  app: deployment,
  last_seen: lastSeen,
});

const otelRow = (deployment: string, lastSeen: string): Row => ({
  'entity.id': `k8s.deployment:scout-cluster/checkout/${deployment}`,
  'k8s.cluster.name': 'scout-cluster',
  'k8s.namespace.name': 'checkout',
  'k8s.deployment.name': deployment,
  available_replicas: 3,
  desired_replicas: 3,
  resource_id: `uid-${deployment}`,
  last_seen: lastSeen,
});

type EsqlResponse = ReturnType<typeof esqlResponse>;

const isProbe = (query: string) => query.includes('| LIMIT 0');
const patternOf = (query: string) => (query.includes(STATE_PATTERN) ? STATE_PATTERN : OTEL_PATTERN);

// A probe answer: `@timestamp` typed `date` when a time-series index exists behind the pattern.
const probeResponse = (hasTimeSeries: boolean) => ({
  columns: [{ name: '@timestamp', type: hasTimeSeries ? 'date' : 'null' }],
  values: [],
  is_partial: false,
  took: 1,
  documents_found: 0,
});

interface AnswerOptions {
  timeSeries?: string[];
  probeFails?: Record<string, { throws: Error }>;
}

// Answers each probe by its pattern (no time-series index unless listed) and each plan's query by
// its index pattern; a `{ throws }` answer is thrown as the client would.
const answerByPattern = (
  esClient: ReturnType<typeof createService>['esClient'],
  answers: Record<string, EsqlResponse | { throws: Error }>,
  { timeSeries = [], probeFails = {} }: AnswerOptions = {}
) => {
  esClient.esql.query.mockImplementation(async ({ query }) => {
    const pattern = patternOf(query);
    if (isProbe(query)) {
      if (pattern in probeFails) {
        throw probeFails[pattern].throws;
      }
      return probeResponse(timeSeries.includes(pattern));
    }
    const answer = answers[pattern];
    if ('throws' in answer) {
      throw answer.throws;
    }
    return answer;
  });
};

const esError = (status: number, type: string, reason: string) => ({
  throws: Object.assign(new Error(`${type}: ${reason}`), {
    meta: { statusCode: status, body: { error: { type, reason } } },
  }),
});

const { dynamic: _nodeDynamic, ...k8sNodeWithoutDynamic } = k8sNodeFixture;

describe('InventoryService.list', () => {
  it('probes each source pattern once, then runs one FROM query per source', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
    });

    await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const sent = esClient.esql.query.mock.calls.map(([body]) => body.query);
    expect(sent.filter(isProbe).map(patternOf)).toEqual([STATE_PATTERN, OTEL_PATTERN]);
    const listQueries = esClient.esql.query.mock.calls
      .map(([body]) => body)
      .filter(({ query }) => !isProbe(query));
    // Every FROM plan excludes time-series indices, whether or not a TS plan reads them.
    expect(listQueries.map(({ query }) => query.split('\n')[1])).toEqual([
      `FROM ${STATE_PATTERN} METADATA _index_mode`,
      `FROM ${OTEL_PATTERN} METADATA _index_mode`,
    ]);
    listQueries.forEach(({ query, params }) => {
      expect(query).toContain('| LIMIT 11');
      expect(params).toEqual([{ from: WINDOW.from }, { to: WINDOW.to }]);
    });
  });

  it('adds a TS plan before the FROM plan of a source whose probe found a time-series index', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { timeSeries: [OTEL_PATTERN] }
    );

    await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const listQueries = esClient.esql.query.mock.calls
      .map(([body]) => body.query)
      .filter((query) => !isProbe(query));
    expect(listQueries.map((query) => query.split('\n')[1])).toEqual([
      `FROM ${STATE_PATTERN} METADATA _index_mode`,
      `TS ${OTEL_PATTERN}`,
      `FROM ${OTEL_PATTERN} METADATA _index_mode`,
    ]);
  });

  it('reports a failed probe on the probe and runs no plan of that source', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [
          otelRow('cart-api', '2026-11-01T10:02:00.000Z'),
        ]),
      },
      { probeFails: { [STATE_PATTERN]: esError(503, 'timeout_exception', 'timed out') } }
    );

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.probes.map(({ indexPattern, error }) => ({ indexPattern, error }))).toEqual([
      {
        indexPattern: STATE_PATTERN,
        error: { kind: 'failed', status: 503, reason: 'timeout_exception: timed out' },
      },
      { indexPattern: OTEL_PATTERN, error: null },
    ]);
    expect(response.queries.map(({ indexPattern, error }) => ({ indexPattern, error }))).toEqual([
      { indexPattern: OTEL_PATTERN, error: null },
    ]);
    expect(response.rows).toHaveLength(1);
    expect(response).toMatchObject({ truncated: false });
  });

  it('merges rows across sources, newest last_seen first, with every column on every row', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
        stateRow('payments', '2026-11-01T10:01:00.000Z'),
        stateRow('cart-api', '2026-11-01T10:00:00.000Z'),
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows.map((row) => row['entity.id'])).toEqual([
      'k8s.deployment:scout-cluster/checkout/cart-api',
      'k8s.deployment:scout-cluster/checkout/payments',
    ]);
    response.rows.forEach((row) => expect(Object.keys(row)).toEqual(ALL_COLUMNS));
    expect(response.rows[0]).toMatchObject({
      available_replicas: 3,
      paused: false,
      resource_id: 'uid-cart-api',
      last_seen: '2026-11-01T10:02:00.000Z',
    });
    expect(response.rows[1]).toMatchObject({ resource_id: null, 'k8s.cluster.name': null });
    expect(response.columns.map(({ name }) => name)).toEqual(ALL_COLUMNS);
    expect(response).toMatchObject({
      truncated: false,
      unavailableColumns: [],
      unsupportedMetrics: [],
    });
    expect(response.queries.map(({ error }) => error)).toEqual([null, null]);
  });

  it('returns the same columns as listTypes for the type, without the labels', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { timeSeries: [OTEL_PATTERN] }
    );

    const { columns } = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });
    const {
      types: [type],
    } = await service.listTypes();

    expect(columns).toEqual(type.columns.map(({ label, ...rest }) => rest));
  });

  it('returns metric columns in definition order when a filtered metric is declared before an unfiltered one', async () => {
    const withFilteredMetricFirst = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: OTEL_PATTERN,
            metrics: [
              {
                name: 'cpu_idle',
                field: 'system.cpu.utilization',
                agg: 'last' as const,
                filter: 'state == "idle"',
              },
              { name: 'memory', field: 'system.memory.utilization', agg: 'last' as const },
            ],
          },
        ],
      },
    };
    const { service, esClient } = createService([withFilteredMetricFirst]);
    answerByPattern(esClient, {
      [OTEL_PATTERN]: esqlResponse(
        ['entity.id', 'kubernetes.node.name', 'cpu_idle', 'memory', 'last_seen'],
        []
      ),
    });

    const { columns } = await service.list({
      type: withFilteredMetricFirst.type,
      window: WINDOW,
      limit: 10,
    });
    const {
      types: [type],
    } = await service.listTypes();

    const metricNames = (names: Array<{ name: string; kind: string }>) =>
      names.filter(({ kind }) => kind === 'metric').map(({ name }) => name);
    expect(metricNames(type.columns)).toEqual(['cpu_idle', 'memory']);
    expect(metricNames(columns)).toEqual(['cpu_idle', 'memory']);
  });

  it.each([
    ['another plugin', { kind: 'plugin' as const, id: 'entityStore' }],
    ['an integration', { kind: 'integration' as const, package: 'kubernetes' }],
  ])('lists the rows of a type that %s registered', async (_label, managedBy) => {
    const { service, esClient } = createService([
      { ...k8sDeploymentOtelAndAgentFixture, managedBy },
    ]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
        stateRow('cart-api', '2026-11-01T10:00:00.000Z'),
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows.map((row) => row['entity.id'])).toEqual([
      'k8s.deployment:scout-cluster/checkout/cart-api',
    ]);
    expect(response.queries.map(({ error }) => error)).toEqual([null, null]);
  });

  it('starts every list query before any resolves', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    const pending: Array<() => void> = [];
    esClient.esql.query.mockImplementation(({ query }) =>
      isProbe(query)
        ? Promise.resolve(probeResponse(false))
        : new Promise((resolve) => {
            const names = query.includes(STATE_PATTERN) ? STATE_COLUMNS : OTEL_COLUMNS;
            pending.push(() => resolve(esqlResponse(names, [])));
          })
    );

    const listing = service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });
    await new Promise(setImmediate);

    expect(pending).toHaveLength(2);
    pending.forEach((resolve) => resolve());
    await expect(listing).resolves.toMatchObject({ rows: [] });
  });

  it('reports a failed query on the query with its status and reason and returns the other source', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esError(400, 'verification_exception', 'Unknown column [x]'),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows).toHaveLength(1);
    expect(response.queries.map(({ error }) => error)).toEqual([
      { kind: 'failed', status: 400, reason: 'verification_exception: Unknown column [x]' },
      null,
    ]);
    expect(JSON.stringify(response.queries[0].error)).not.toContain('at ');
    expect(response).toMatchObject({ truncated: false });
  });

  it('drops a plan whose pattern maps no @timestamp and one whose identity is unmapped', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [], { nullTyped: STATE_COLUMNS }),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [], { nullTyped: IDENTITY_COLUMNS }),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows).toEqual([]);
    expect(response.queries.map(({ error }) => error)).toEqual([
      {
        kind: 'unusable',
        status: null,
        reason: `no readable index behind "${STATE_PATTERN}" maps @timestamp`,
      },
      {
        kind: 'unusable',
        status: null,
        reason: expect.stringContaining(`no index behind "${OTEL_PATTERN}" maps every field`),
      },
    ]);
    expect(response).toMatchObject({ truncated: false });
  });

  it('returns no rows when no source has data in the window', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response).toMatchObject({ rows: [], truncated: false });
    expect(response.queries.map(({ error }) => error)).toEqual([null, null]);
    expect(response.columns).toHaveLength(13);
  });

  it('returns no rows and lists each failure when every query fails', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esError(403, 'security_exception', 'unauthorized'),
      [OTEL_PATTERN]: { throws: new Error('connect ECONNREFUSED') },
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response).toMatchObject({
      rows: [],
      truncated: false,
      queries: [
        {
          indexPattern: STATE_PATTERN,
          error: { kind: 'failed', status: 403, reason: 'security_exception: unauthorized' },
        },
        {
          indexPattern: OTEL_PATTERN,
          error: { kind: 'failed', status: null, reason: 'connect ECONNREFUSED' },
        },
      ],
    });
  });

  it('nulls an attribute no index of its source maps and lists it in unavailableColumns', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [], {}),
      [OTEL_PATTERN]: esqlResponse(
        OTEL_COLUMNS,
        [{ ...otelRow('cart-api', '2026-11-01T10:02:00.000Z'), resource_id: null }],
        { nullTyped: ['resource_id'] }
      ),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows[0].resource_id).toBeNull();
    expect(response.unavailableColumns).toEqual([
      { column: 'resource_id', indexPattern: OTEL_PATTERN, field: 'k8s.deployment.uid' },
    ]);
    expect(response.columns.find(({ name }) => name === 'resource_id')).toEqual({
      name: 'resource_id',
      kind: 'attribute',
    });
  });

  it('lists only the computed metric in unavailableColumns when a rate omitted under FROM shares its unmapped field', async () => {
    const withRateOnSharedField = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: OTEL_PATTERN,
            metrics: [
              { name: 'network_bytes', field: 'host.network.bytes', agg: 'last' as const },
              { name: 'network_rate', field: 'host.network.bytes', agg: 'sum_rate' as const },
            ],
          },
        ],
      },
    };
    const { service, esClient } = createService([withRateOnSharedField]);
    answerByPattern(esClient, {
      [OTEL_PATTERN]: esqlResponse(
        ['entity.id', 'kubernetes.node.name', 'network_bytes', 'last_seen'],
        [],
        { nullTyped: ['network_bytes'] }
      ),
    });

    const response = await service.list({
      type: withRateOnSharedField.type,
      window: WINDOW,
      limit: 10,
    });

    expect(response.unsupportedMetrics).toEqual([
      {
        indexPattern: OTEL_PATTERN,
        engine: 'FROM',
        column: 'network_rate',
        field: 'host.network.bytes',
        agg: 'sum_rate',
      },
    ]);
    expect(response.unavailableColumns).toEqual([
      { column: 'network_bytes', indexPattern: OTEL_PATTERN, field: 'host.network.bytes' },
    ]);
  });

  it('lists rates omitted under FROM in unsupportedMetrics on list and plan', async () => {
    const withRate = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: OTEL_PATTERN,
            metrics: [
              { name: 'cpu', field: 'system.cpu.pct', agg: 'last' as const },
              { name: 'network_bytes', field: 'host.network.bytes', agg: 'sum_rate' as const },
            ],
          },
        ],
      },
    };
    const { service, esClient } = createService([withRate]);
    answerByPattern(
      esClient,
      {
        [OTEL_PATTERN]: esqlResponse(
          ['entity.id', 'kubernetes.node.name', 'cpu', 'network_bytes', 'last_seen'],
          []
        ),
      },
      { timeSeries: [OTEL_PATTERN] }
    );

    const list = await service.list({ type: withRate.type, window: WINDOW, limit: 10 });
    const plan = await service.plan({ type: withRate.type, window: WINDOW, limit: 10 });

    expect(list.unsupportedMetrics).toEqual([
      {
        indexPattern: OTEL_PATTERN,
        engine: 'FROM',
        column: 'network_bytes',
        field: 'host.network.bytes',
        agg: 'sum_rate',
      },
    ]);
    expect(plan.unsupportedMetrics).toEqual(list.unsupportedMetrics);
    expect(list.columns.find(({ name }) => name === 'network_bytes')).toEqual({
      name: 'network_bytes',
      kind: 'metric',
      agg: 'sum_rate',
    });
  });

  it('returns limit rows and reports truncated when the merge holds more rows than requested', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
        stateRow('payments', '2026-11-01T10:01:00.000Z'),
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 1 });

    expect(response.rows.map((row) => row['entity.id'])).toEqual([
      'k8s.deployment:scout-cluster/checkout/cart-api',
    ]);
    expect(response).toMatchObject({ truncated: true });
  });

  it('reports truncated when a plan returns more rows than requested', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
        stateRow('payments', '2026-11-01T10:01:00.000Z'),
        stateRow('cart-api', '2026-11-01T10:00:00.000Z'),
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 1 });

    expect(response.rows).toHaveLength(1);
    expect(response).toMatchObject({ truncated: true });
  });

  it('marks a partial result partial, keeping its rows, not truncating and with no error', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(
        STATE_COLUMNS,
        [stateRow('payments', '2026-11-01T10:01:00.000Z')],
        {
          isPartial: true,
        }
      ),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.rows).toHaveLength(2);
    expect(response).toMatchObject({ truncated: false });
    expect(response.queries[0]).toMatchObject({
      indexPattern: STATE_PATTERN,
      isPartial: true,
      error: null,
    });
  });

  it('marks a partial result that is also unusable partial, with an unusable error', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [], {
        nullTyped: STATE_COLUMNS,
        isPartial: true,
      }),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.queries[0]).toMatchObject({
      isPartial: true,
      error: { kind: 'unusable', status: null, reason: expect.any(String) },
    });
  });

  it('puts each query error on its own query when one pattern backs two sources', async () => {
    const [stateSource, otelSource] = k8sDeploymentOtelAndAgentFixture.dynamic?.sources ?? [];
    const legacyFilter = 'metricset.name == "state_deployment_legacy"';
    const definition = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: { sources: [stateSource, otelSource, { ...stateSource, filter: legacyFilter }] },
    };
    const { service, esClient } = createService([definition]);
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isProbe(query)) {
        return probeResponse(false);
      }
      if (query.includes('state_deployment_legacy')) {
        throw esError(403, 'security_exception', 'unauthorized').throws;
      }
      return patternOf(query) === STATE_PATTERN
        ? esqlResponse(STATE_COLUMNS, [stateRow('payments', '2026-11-01T10:01:00.000Z')])
        : esqlResponse(OTEL_COLUMNS, []);
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const failed = response.queries.filter(({ error }) => error !== null);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      indexPattern: STATE_PATTERN,
      rowCount: 0,
      error: { kind: 'failed', status: 403, reason: 'security_exception: unauthorized' },
    });
    expect(failed[0].esql).toContain('state_deployment_legacy');
    expect(response.queries[0]).toMatchObject({ indexPattern: STATE_PATTERN, error: null });
    expect(response.rows).toHaveLength(1);
  });

  it.each([
    [
      'an unknown type',
      'k8s.unknown',
      [k8sDeploymentOtelAndAgentFixture],
      'no entity definition is registered for it',
    ],
    [
      'a type without a dynamic block',
      k8sNodeFixture.type,
      [k8sNodeWithoutDynamic],
      'its entity definition has no dynamic block',
    ],
  ])(
    'throws InventoryTypeNotFoundError for %s without querying',
    async (_label, type, definitions, reason) => {
      const { service, esClient } = createService(definitions);

      await expect(service.list({ type, window: WINDOW, limit: 10 })).rejects.toMatchObject({
        name: 'InventoryTypeNotFoundError',
        statusCode: 404,
        message: `Entity type "${type}" is not available in the entity inventory: ${reason}`,
      });
      expect(esClient.esql.query).not.toHaveBeenCalled();
    }
  );

  it('passes the abort signal to every probe and list query', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { timeSeries: [OTEL_PATTERN] }
    );
    const { signal } = new AbortController();

    await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10, signal });

    // Two probes, then FROM, TS and FROM list queries.
    expect(esClient.esql.query).toHaveBeenCalledTimes(5);
    const sentSignals = esClient.esql.query.mock.calls.map(([, options]) => options?.signal);
    expect(sentSignals.every((sent) => sent === signal)).toBe(true);
  });

  it('throws InventoryTypeDefinitionError when the definition cannot be turned into queries', async () => {
    const invalid = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        sources: [{ indexPattern: STATE_PATTERN, attributes: [{ name: 'last_seen', field: 'x' }] }],
      },
    };
    const { service, esClient, logger } = createService([invalid]);
    answerByPattern(esClient, {});

    await expect(
      service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 })
    ).rejects.toMatchObject({
      name: 'InventoryTypeDefinitionError',
      statusCode: 400,
      message: expect.stringContaining(
        'Entity type "k8s.deployment" cannot be queried: attribute name "last_seen" is reserved'
      ),
    });
    // A registered definition that cannot be queried is a server bug, so it is logged at error level, not only answered with 400.
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Entity type "k8s.deployment" cannot be queried')
    );
  });
});

describe('InventoryService.list diagnostics', () => {
  const CART_API_ID = 'k8s.deployment:scout-cluster/checkout/cart-api';

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports provenance for the returned rows only, naming the source of each attribute', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
        stateRow('payments', '2026-11-01T10:01:00.000Z'),
        stateRow('cart-api', '2026-11-01T10:00:00.000Z'),
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 1 });

    expect(response.rows.map((row) => row['entity.id'])).toEqual([CART_API_ID]);
    expect(Object.keys(response.provenance)).toEqual([CART_API_ID]);
    expect(response.provenance[CART_API_ID]).toMatchObject({
      available_replicas: OTEL_PATTERN,
      resource_id: OTEL_PATTERN,
      paused: STATE_PATTERN,
      app: STATE_PATTERN,
    });
  });

  it('lists every plan query sent, in plan order, with its text, parameters and stats, and no probe', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, [
          stateRow('payments', '2026-11-01T10:01:00.000Z'),
        ]),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { timeSeries: [OTEL_PATTERN] }
    );

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const sentPlanQueries = esClient.esql.query.mock.calls
      .map(([body]) => body.query)
      .filter((query) => !isProbe(query));
    expect(response.queries.map(({ esql }) => esql)).toEqual(sentPlanQueries);
    expect(response.queries.map(({ indexPattern, engine }) => ({ indexPattern, engine }))).toEqual([
      { indexPattern: STATE_PATTERN, engine: 'FROM' },
      { indexPattern: OTEL_PATTERN, engine: 'TS' },
      { indexPattern: OTEL_PATTERN, engine: 'FROM' },
    ]);
    expect(response.queries[0]).toEqual({
      indexPattern: STATE_PATTERN,
      engine: 'FROM',
      esql: sentPlanQueries[0],
      params: [{ from: WINDOW.from }, { to: WINDOW.to }],
      took: 4,
      documentsFound: 2,
      valuesLoaded: null,
      rowsEmitted: null,
      cpuNanos: null,
      driverNanos: null,
      bytesRead: null,
      shards: null,
      isPartial: false,
      rowCount: 1,
      error: null,
    });
  });

  it('lists a failed plan query with null stats and no rows', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esError(400, 'verification_exception', 'Unknown column [x]'),
      [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, [otelRow('cart-api', '2026-11-01T10:02:00.000Z')]),
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.queries).toHaveLength(2);
    expect(response.queries[0]).toMatchObject({
      indexPattern: STATE_PATTERN,
      took: null,
      documentsFound: null,
      valuesLoaded: null,
      cpuNanos: null,
      shards: null,
      isPartial: null,
      rowCount: 0,
    });
    expect(response.queries[1]).toMatchObject({
      indexPattern: OTEL_PATTERN,
      rowCount: 1,
    });
  });

  it('leaves out the plan queries of a source whose probe failed', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { probeFails: { [STATE_PATTERN]: esError(503, 'timeout_exception', 'timed out') } }
    );

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.queries.map(({ indexPattern }) => indexPattern)).toEqual([OTEL_PATTERN]);
  });

  it('reports the wall time of the whole call, probes included, as timings.totalMs', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-01T12:00:00.000Z') });
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    // Each probe and plan query takes 100ms of wall time: two probes, then two FROM queries.
    esClient.esql.query.mockImplementation(async ({ query }) => {
      jest.advanceTimersByTime(100);
      if (isProbe(query)) {
        return probeResponse(false);
      }
      return query.includes(STATE_PATTERN)
        ? esqlResponse(STATE_COLUMNS, [])
        : esqlResponse(OTEL_COLUMNS, []);
    });

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(response.timings.totalMs).toBe(400);
  });

  it('splits the call into phases', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-01T12:00:00.000Z') });
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    // Each request advances the clock as it is sent; requests of one phase are sent together.
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isProbe(query)) {
        jest.advanceTimersByTime(query.includes(STATE_PATTERN) ? 10 : 20);
        return probeResponse(false);
      }
      jest.advanceTimersByTime(query.includes(STATE_PATTERN) ? 100 : 200);
      return query.includes(STATE_PATTERN)
        ? esqlResponse(STATE_COLUMNS, [])
        : esqlResponse(OTEL_COLUMNS, []);
    });

    const { timings } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
    });

    expect(timings).toEqual({
      definitionMs: 0,
      planningMs: 30,
      probesMs: 30,
      queriesMs: 300,
      processingMs: 0,
      totalMs: 330,
    });
  });

  it('lists every probe with its outcome, text and stats', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { probeFails: { [STATE_PATTERN]: esError(503, 'timeout_exception', 'timed out') } }
    );

    const { probes } = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const sentProbes = esClient.esql.query.mock.calls
      .map(([body]) => body.query)
      .filter((query) => isProbe(query));
    expect(probes.map(({ esql }) => esql)).toEqual(sentProbes);
    expect(probes[0]).toMatchObject({
      indexPattern: STATE_PATTERN,
      outcome: 'failed',
      took: null,
      isPartial: null,
    });
    expect(probes[1]).toEqual({
      indexPattern: OTEL_PATTERN,
      esql: sentProbes[1],
      params: expect.any(Array),
      outcome: 'no_time_series',
      took: 1,
      documentsFound: 0,
      valuesLoaded: null,
      rowsEmitted: null,
      cpuNanos: null,
      driverNanos: null,
      bytesRead: null,
      shards: null,
      isPartial: false,
      error: null,
    });
  });

  it('reports a probe that found a time-series index', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
      },
      { timeSeries: [OTEL_PATTERN] }
    );

    const { probes } = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(probes.map(({ outcome }) => outcome)).toEqual(['no_time_series', 'time_series']);
  });
});

describe('InventoryService.listAttributeValues', () => {
  const withSuggestedFilters = (suggestedFilters: string[]) => ({
    ...k8sDeploymentOtelAndAgentFixture,
    dynamic: {
      sources: k8sDeploymentOtelAndAgentFixture.dynamic?.sources ?? [],
      suggestedFilters,
    },
  });

  const request = {
    attribute: 'paused',
    types: ['k8s.deployment'],
    selections: {},
    selected: [],
    window: WINDOW,
    limit: 10,
  };

  it('lists the values of a suggested filter through the service clients', async () => {
    const { service, esClient } = createService([withSuggestedFilters(['paused'])]);
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isProbe(query)) {
        return probeResponse(false);
      }
      return {
        columns: [
          { name: 'value', type: 'keyword' },
          { name: 'last_seen', type: 'date' },
        ],
        values: [
          ['false', '2026-11-01T10:00:00.000Z'],
          ['true', '2026-11-01T10:00:00.000Z'],
        ],
        is_partial: false,
        took: 3,
        documents_found: 2,
      };
    });

    const response = await service.listAttributeValues(request);

    expect(response.values).toEqual(['false', 'true']);
    expect(response.errors).toEqual([]);
  });

  it('rejects an attribute that the type does not suggest', async () => {
    const { service, esClient } = createService([withSuggestedFilters([])]);

    await expect(service.listAttributeValues(request)).rejects.toThrow('not a suggested filter');
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });
});

describe('InventoryService.plan', () => {
  const answers = {
    [STATE_PATTERN]: esqlResponse(STATE_COLUMNS, []),
    [OTEL_PATTERN]: esqlResponse(OTEL_COLUMNS, []),
  };

  it('sends the probes and no list query', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, answers, { timeSeries: [OTEL_PATTERN] });

    await service.plan({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    const sent = esClient.esql.query.mock.calls.map(([body]) => body.query);
    expect(sent.map(patternOf)).toEqual([STATE_PATTERN, OTEL_PATTERN]);
    expect(sent.every(isProbe)).toBe(true);
  });

  it('returns the exact probe and list request bodies list sends for the same request', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, answers, { timeSeries: [OTEL_PATTERN] });
    const request = { type: 'k8s.deployment', window: WINDOW, limit: 3 };

    await service.list(request);
    const sentByList = esClient.esql.query.mock.calls.map(([body]) => body);
    const plan = await service.plan(request);

    expect(plan.probes.map(({ request: body }) => body)).toEqual(
      sentByList.filter(({ query }) => isProbe(query))
    );
    expect(plan.queries.map(({ request: body }) => body)).toEqual(
      sentByList.filter(({ query }) => !isProbe(query))
    );
  });

  it('plans a TS query before the FROM query of a source whose probe found a time-series index', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, answers, { timeSeries: [OTEL_PATTERN] });

    const plan = await service.plan({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(
      plan.probes.map(({ indexPattern, hasTimeSeries }) => ({ indexPattern, hasTimeSeries }))
    ).toEqual([
      { indexPattern: STATE_PATTERN, hasTimeSeries: false },
      { indexPattern: OTEL_PATTERN, hasTimeSeries: true },
    ]);
    expect(plan.queries.map(({ indexPattern, engine }) => ({ indexPattern, engine }))).toEqual([
      { indexPattern: STATE_PATTERN, engine: 'FROM' },
      { indexPattern: OTEL_PATTERN, engine: 'TS' },
      { indexPattern: OTEL_PATTERN, engine: 'FROM' },
    ]);
    expect(plan.probes.map(({ error }) => error)).toEqual([null, null]);
  });

  it('reports a failed probe on the probe, with no time-series answer and none of its queries', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, answers, {
      timeSeries: [OTEL_PATTERN],
      probeFails: { [STATE_PATTERN]: esError(503, 'timeout_exception', 'timed out') },
    });

    const plan = await service.plan({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(
      plan.probes.map(({ indexPattern, hasTimeSeries, error }) => ({
        indexPattern,
        hasTimeSeries,
        error,
      }))
    ).toEqual([
      {
        indexPattern: STATE_PATTERN,
        hasTimeSeries: null,
        error: { kind: 'failed', status: 503, reason: 'timeout_exception: timed out' },
      },
      { indexPattern: OTEL_PATTERN, hasTimeSeries: true, error: null },
    ]);
    expect(plan.queries.map(({ indexPattern, engine }) => ({ indexPattern, engine }))).toEqual([
      { indexPattern: OTEL_PATTERN, engine: 'TS' },
      { indexPattern: OTEL_PATTERN, engine: 'FROM' },
    ]);
  });

  it.each([
    ['an unknown type', 'k8s.unknown', [k8sDeploymentOtelAndAgentFixture]],
    ['a type without a dynamic block', k8sNodeFixture.type, [k8sNodeWithoutDynamic]],
  ])(
    'throws InventoryTypeNotFoundError for %s without querying',
    async (_label, type, definitions) => {
      const { service, esClient } = createService(definitions);

      await expect(service.plan({ type, window: WINDOW, limit: 10 })).rejects.toMatchObject({
        name: 'InventoryTypeNotFoundError',
        statusCode: 404,
      });
      expect(esClient.esql.query).not.toHaveBeenCalled();
    }
  );

  it('throws InventoryTypeDefinitionError when the definition cannot be turned into queries', async () => {
    const invalid = {
      ...k8sDeploymentOtelAndAgentFixture,
      dynamic: {
        sources: [{ indexPattern: STATE_PATTERN, attributes: [{ name: 'last_seen', field: 'x' }] }],
      },
    };
    const { service, esClient, logger } = createService([invalid]);
    answerByPattern(esClient, {});

    await expect(
      service.plan({ type: 'k8s.deployment', window: WINDOW, limit: 10 })
    ).rejects.toMatchObject({
      name: 'InventoryTypeDefinitionError',
      statusCode: 400,
      message: expect.stringContaining('Entity type "k8s.deployment" cannot be queried'),
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Entity type "k8s.deployment" cannot be queried')
    );
  });

  it('passes the abort signal to every probe', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answerByPattern(esClient, answers);
    const { signal } = new AbortController();

    await service.plan({ type: 'k8s.deployment', window: WINDOW, limit: 10, signal });

    expect(esClient.esql.query.mock.calls.map(([, options]) => options)).toEqual([
      { signal },
      { signal },
    ]);
  });
});

describe('InventoryService.details', () => {
  const deploymentWithMetrics = {
    ...k8sDeploymentOtelAndAgentFixture,
    dynamic: {
      sources: [
        {
          indexPattern: STATE_PATTERN,
          metrics: [
            {
              name: 'available_replicas',
              field: 'kubernetes.deployment.replicas.available',
              agg: 'last' as const,
            },
          ],
        },
        {
          indexPattern: OTEL_PATTERN,
          metrics: [
            { name: 'available_replicas', field: 'k8s.deployment.available', agg: 'last' as const },
            { name: 'desired_replicas', field: 'k8s.deployment.desired', agg: 'last' as const },
          ],
        },
      ],
    },
  };
  const AGENT_ENTITY = {
    'orchestrator.cluster.name': 'scout-cluster',
    'kubernetes.namespace': 'checkout',
    'kubernetes.deployment.name': 'payments',
  };
  const OTEL_ENTITY = {
    'k8s.cluster.name': 'scout-cluster',
    'k8s.namespace.name': 'checkout',
    'k8s.deployment.name': 'cart-api',
  };
  const PAYMENTS_ID = 'k8s.deployment:scout-cluster/checkout/payments';
  const CART_API_ID = 'k8s.deployment:scout-cluster/checkout/cart-api';
  const FIRST_BUCKET = '2026-11-01T00:00:00.000Z';
  const SECOND_BUCKET = '2026-11-01T00:14:24.000Z';
  const STATE_DETAILS_COLUMNS = ['entity.id', 'available_replicas', 'tbucket'];
  const OTEL_DETAILS_COLUMNS = ['entity.id', 'available_replicas', 'desired_replicas', 'tbucket'];

  const sentDetailsQueries = (esClient: ReturnType<typeof createService>['esClient']) =>
    esClient.esql.query.mock.calls.map(([body]) => body).filter(({ query }) => !isProbe(query));

  it('runs one details query per plan and returns the series of each entity', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_DETAILS_COLUMNS, [
        { 'entity.id': PAYMENTS_ID, available_replicas: 2, tbucket: FIRST_BUCKET },
        { 'entity.id': PAYMENTS_ID, available_replicas: 3, tbucket: SECOND_BUCKET },
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, [
        {
          'entity.id': CART_API_ID,
          available_replicas: 1,
          desired_replicas: 2,
          tbucket: FIRST_BUCKET,
        },
      ]),
    });

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY, OTEL_ENTITY],
    });

    expect(response.timeseries).toEqual({
      [PAYMENTS_ID]: {
        available_replicas: [
          { x: FIRST_BUCKET, y: 2 },
          { x: SECOND_BUCKET, y: 3 },
        ],
      },
      [CART_API_ID]: {
        available_replicas: [{ x: FIRST_BUCKET, y: 1 }],
        desired_replicas: [{ x: FIRST_BUCKET, y: 2 }],
      },
    });
    expect(response).toMatchObject({ truncated: false, unsupportedMetrics: [] });
    expect(
      response.queries.map(({ indexPattern, engine, rowCount, error }) => ({
        indexPattern,
        engine,
        rowCount,
        error,
      }))
    ).toEqual([
      { indexPattern: STATE_PATTERN, engine: 'FROM', rowCount: 2, error: null },
      { indexPattern: OTEL_PATTERN, engine: 'FROM', rowCount: 1, error: null },
    ]);
    expect(response.probes.map(({ indexPattern, error }) => ({ indexPattern, error }))).toEqual([
      { indexPattern: STATE_PATTERN, error: null },
      { indexPattern: OTEL_PATTERN, error: null },
    ]);

    const sent = sentDetailsQueries(esClient);
    expect(sent.map(({ query }) => query.split('\n')[1])).toEqual([
      `FROM ${STATE_PATTERN} METADATA _index_mode`,
      `FROM ${OTEL_PATTERN} METADATA _index_mode`,
    ]);
    sent.forEach(({ query, params }) => {
      expect(query).toContain('`tbucket` = TBUCKET(100, ?from, ?to)');
      expect(query).toContain('| LIMIT 10000');
      expect(params).toEqual([
        { from: WINDOW.from },
        { to: WINDOW.to },
        { id_0_3: 'scout-cluster' },
        { id_0_4: 'checkout' },
        { id_0_5: 'payments' },
        { id_1_0: 'scout-cluster' },
        { id_1_1: 'checkout' },
        { id_1_2: 'cart-api' },
      ]);
    });
    expect(response.queries.map(({ esql, params }) => ({ query: esql, params }))).toEqual(
      sent.map(({ query, params }) => ({ query, params }))
    );
  });

  it('takes the series of an entity in two plans from the first plan that has a value', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_DETAILS_COLUMNS, [
        { 'entity.id': PAYMENTS_ID, available_replicas: 2, tbucket: FIRST_BUCKET },
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, [
        {
          'entity.id': PAYMENTS_ID,
          available_replicas: 5,
          desired_replicas: 6,
          tbucket: FIRST_BUCKET,
        },
      ]),
    });

    const { timeseries } = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY],
    });

    expect(timeseries).toEqual({
      [PAYMENTS_ID]: {
        available_replicas: [{ x: FIRST_BUCKET, y: 2 }],
        desired_replicas: [{ x: FIRST_BUCKET, y: 6 }],
      },
    });
  });

  it('reports a failed query on its queries entry and returns the series of the other plan', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esError(500, 'illegal_state_exception', 'shard failed'),
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, [
        {
          'entity.id': CART_API_ID,
          available_replicas: 1,
          desired_replicas: 2,
          tbucket: FIRST_BUCKET,
        },
      ]),
    });

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY, OTEL_ENTITY],
    });

    expect(
      response.queries.map(({ indexPattern, rowCount, error }) => ({
        indexPattern,
        rowCount,
        error,
      }))
    ).toEqual([
      {
        indexPattern: STATE_PATTERN,
        rowCount: 0,
        error: { kind: 'failed', status: 500, reason: 'illegal_state_exception: shard failed' },
      },
      { indexPattern: OTEL_PATTERN, rowCount: 1, error: null },
    ]);
    expect(response.timeseries).toEqual({
      [CART_API_ID]: {
        available_replicas: [{ x: FIRST_BUCKET, y: 1 }],
        desired_replicas: [{ x: FIRST_BUCKET, y: 2 }],
      },
    });
  });

  it('runs no query for a source whose probe failed and reports the failure on its probe', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    answerByPattern(
      esClient,
      {
        [STATE_PATTERN]: esqlResponse(STATE_DETAILS_COLUMNS, []),
        [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, []),
      },
      { probeFails: { [STATE_PATTERN]: esError(503, 'timeout_exception', 'timed out') } }
    );

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY],
    });

    expect(sentDetailsQueries(esClient).map(({ query }) => patternOf(query))).toEqual([
      OTEL_PATTERN,
    ]);
    expect(response.queries.map(({ indexPattern }) => indexPattern)).toEqual([OTEL_PATTERN]);
    expect(response.probes.map(({ indexPattern, error }) => ({ indexPattern, error }))).toEqual([
      {
        indexPattern: STATE_PATTERN,
        error: { kind: 'failed', status: 503, reason: 'timeout_exception: timed out' },
      },
      { indexPattern: OTEL_PATTERN, error: null },
    ]);
  });

  it('runs no query for a plan without a computable metric and lists its metrics in unsupportedMetrics', async () => {
    const withRateOnlySource = {
      ...deploymentWithMetrics,
      dynamic: {
        sources: [
          {
            indexPattern: STATE_PATTERN,
            metrics: [
              {
                name: 'restart_rate',
                field: 'kubernetes.container.restarts',
                agg: 'sum_rate' as const,
              },
            ],
          },
          deploymentWithMetrics.dynamic.sources[1],
        ],
      },
    };
    const { service, esClient } = createService([withRateOnlySource]);
    answerByPattern(esClient, {
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, []),
    });

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY],
    });

    expect(sentDetailsQueries(esClient).map(({ query }) => patternOf(query))).toEqual([
      OTEL_PATTERN,
    ]);
    expect(response.queries.map(({ indexPattern }) => indexPattern)).toEqual([OTEL_PATTERN]);
    expect(response.unsupportedMetrics).toEqual([
      {
        indexPattern: STATE_PATTERN,
        engine: 'FROM',
        column: 'restart_rate',
        field: 'kubernetes.container.restarts',
        agg: 'sum_rate',
      },
    ]);
  });

  it('reports truncated when a details query returns 10,000 rows', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    const tenThousandRows = Array.from({ length: 10000 }, (_unused, position) => ({
      'entity.id': PAYMENTS_ID,
      available_replicas: position,
      tbucket: new Date(Date.parse(FIRST_BUCKET) + position * 1000).toISOString(),
    }));
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_DETAILS_COLUMNS, tenThousandRows),
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, []),
    });

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [AGENT_ENTITY],
    });

    expect(response.truncated).toBe(true);
    expect(response.queries.map(({ rowCount }) => rowCount)).toEqual([10000, 0]);
  });

  it.each([
    [
      'a field that is not an identity field of the type',
      deploymentWithMetrics,
      [{ ...AGENT_ENTITY, 'kubernetes.pod.name': 'payments-1' }],
      '"kubernetes.pod.name" is not an identity field of type "k8s.deployment"',
    ],
    [
      'an entity without a non-null identity value',
      deploymentWithMetrics,
      [AGENT_ENTITY, { 'kubernetes.namespace': null }],
      'The entity at position 1 does not have a non-null value for every field of any identity of type "k8s.deployment"',
    ],
    [
      'an empty entity',
      deploymentWithMetrics,
      [{}],
      'The entity at position 0 does not have a non-null value for every field of any identity of type "k8s.deployment"',
    ],
    [
      'an entity with only some fields of each identity',
      deploymentWithMetrics,
      [AGENT_ENTITY, { 'kubernetes.namespace': 'partner-api' }],
      'The entity at position 1 does not have a non-null value for every field of any identity of type "k8s.deployment"',
    ],
    [
      'a type whose identity is the entity.id field',
      entityIdFixture,
      [{ 'entity.id': 'inventory_generic:node-1' }],
      'Details are not available for type "inventory_generic"',
    ],
  ])(
    'throws InventoryRequestError for %s without querying',
    async (_label, definition, entities, message) => {
      const { service, esClient } = createService([definition]);

      await expect(
        service.details({ type: definition.type, window: WINDOW, entities })
      ).rejects.toMatchObject({
        name: 'InventoryRequestError',
        statusCode: 400,
        message: expect.stringContaining(message),
      });
      expect(esClient.esql.query).not.toHaveBeenCalled();
    }
  );

  it('accepts an entity that fills one identity of a ranking and leaves the other null', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);
    answerByPattern(esClient, {
      [STATE_PATTERN]: esqlResponse(STATE_DETAILS_COLUMNS, [
        { 'entity.id': PAYMENTS_ID, available_replicas: 2, tbucket: FIRST_BUCKET },
      ]),
      [OTEL_PATTERN]: esqlResponse(OTEL_DETAILS_COLUMNS, []),
    });

    const response = await service.details({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [{ ...AGENT_ENTITY, 'k8s.cluster.name': null, 'k8s.namespace.name': 'checkout' }],
    });

    expect(sentDetailsQueries(esClient)).toHaveLength(2);
    expect(response.timeseries).toEqual({
      [PAYMENTS_ID]: { available_replicas: [{ x: FIRST_BUCKET, y: 2 }] },
    });
  });

  it('throws InventoryRequestError for no entities without querying', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);

    await expect(
      service.details({ type: 'k8s.deployment', window: WINDOW, entities: [] })
    ).rejects.toMatchObject({
      name: 'InventoryRequestError',
      statusCode: 400,
      message: 'At least one entity is required to get the details of type "k8s.deployment"',
    });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it('throws InventoryTypeNotFoundError for an unknown type without querying', async () => {
    const { service, esClient } = createService([deploymentWithMetrics]);

    await expect(
      service.details({ type: 'k8s.unknown', window: WINDOW, entities: [AGENT_ENTITY] })
    ).rejects.toMatchObject({ name: 'InventoryTypeNotFoundError', statusCode: 404 });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });
});

describe('InventoryService.list with includeAlertCounts', () => {
  const CART = 'k8s.deployment:scout-cluster/checkout/cart-api';
  const ORPHAN = 'k8s.deployment:scout-cluster/payments/not-listed';
  const isAlertQuery = (query: string) => query.includes('kibana.alert.status');

  // Answers probes, the two list plans and the alert count query, which `answerByPattern` cannot
  // tell apart from the OpenTelemetry plan.
  const answer = (
    esClient: ReturnType<typeof createService>['esClient'],
    alertAnswer: EsqlResponse | { throws: Error }
  ) => {
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isAlertQuery(query)) {
        if ('throws' in alertAnswer) {
          throw alertAnswer.throws;
        }
        return alertAnswer;
      }
      if (isProbe(query)) {
        return probeResponse(false);
      }
      return patternOf(query) === STATE_PATTERN
        ? esqlResponse(STATE_COLUMNS, [stateRow('cart-api', '2026-11-01T10:02:00.000Z')])
        : esqlResponse(OTEL_COLUMNS, []);
    });
  };

  // A row is [total, in a maintenance window, entity id], in the column order of the query's STATS.
  const alertResponse = (rows: Array<[number, number, string]>) => ({
    columns: [
      { name: 'alerts', type: 'long' },
      { name: 'in_maintenance', type: 'long' },
      { name: 'entity.id', type: 'keyword' },
    ],
    values: rows,
    is_partial: false,
    took: 3,
    documents_found: 40,
  });

  it('sends no alert query and returns no alert counts by default', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(esClient, alertResponse([[2, 0, CART]]));

    const response = await service.list({ type: 'k8s.deployment', window: WINDOW, limit: 10 });

    expect(esClient.esql.query.mock.calls.some(([{ query }]) => isAlertQuery(query))).toBe(false);
    expect(response).not.toHaveProperty('alertCounts');
    expect(response).not.toHaveProperty('alertCountsBySystem');
  });

  it('counts the alerts of the listed entities with one query for the space', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(
      esClient,
      alertResponse([
        [2, 1, CART],
        [5, 4, ORPHAN],
      ])
    );

    const { alertCounts, alertCountsBySystem, queries } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    const alertQueries = esClient.esql.query.mock.calls
      .map(([body]) => body)
      .filter(({ query }) => isAlertQuery(query));
    expect(alertQueries).toHaveLength(1);
    expect(alertQueries[0].params).toEqual([{ spaceId: 'default' }]);
    // An entity the list did not return is left out of both maps.
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 2 });
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({ [CART]: 1 });
    expect(alertCounts?.errors).toEqual([]);
    expect(alertCountsBySystem?.classic).toEqual({
      query: expect.objectContaining({ engine: 'FROM', rowCount: 2, took: 3, error: null }),
      errors: [],
    });
    expect(queries.every(({ error }) => error === null)).toBe(true);
  });

  it('leaves an entity without alerts in a maintenance window out of the maintained counts', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(esClient, alertResponse([[2, 0, CART]]));

    const { alertCounts } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(alertCounts?.byEntityId).toEqual({ [CART]: 2 });
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({});
  });

  it('reports a failed alert query in alertCounts.errors and still returns the entities', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(esClient, esError(503, 'search_phase_execution_exception', 'shards failed'));

    const { rows, alertCounts, alertCountsBySystem, queries } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(rows).toHaveLength(1);
    expect(alertCounts?.byEntityId).toEqual({});
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({});
    expect(alertCounts?.errors).toEqual([
      expect.objectContaining({
        indexPattern: '.alerts-stack.*,.alerts-observability.*',
        kind: 'failed',
        status: 503,
      }),
    ]);
    expect(alertCountsBySystem?.classic.query?.error).toMatchObject({
      kind: 'failed',
      status: 503,
    });
    expect(queries.every(({ error }) => error === null)).toBe(true);
  });

  it('reports a partial alert result in alertCounts.errors and keeps its counts', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(esClient, { ...alertResponse([[2, 0, CART]]), is_partial: true });

    const { alertCounts, queries } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(alertCounts?.byEntityId).toEqual({ [CART]: 2 });
    expect(alertCounts?.errors).toEqual([
      expect.objectContaining({
        kind: 'partial',
        reason: expect.stringContaining('partial result'),
      }),
    ]);
    expect(queries.every(({ error }) => error === null)).toBe(true);
  });

  it('reports reaching the alert count row limit and keeps the counts of the listed entities', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    const unlisted = Array.from(
      { length: MAX_ALERT_COUNT_ROWS - 1 },
      (_, index): [number, number, string] => [
        1,
        1,
        `k8s.deployment:scout-cluster/other/unlisted-${index}`,
      ]
    );
    answer(esClient, alertResponse([[7, 3, CART], ...unlisted]));

    const { alertCounts, queries } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(alertCounts?.errors).toContainEqual(
      expect.objectContaining({
        kind: 'limitReached',
        reason: alertCountLimitReason(MAX_ALERT_COUNT_ROWS),
      })
    );
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 7 });
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({ [CART]: 3 });
    expect(queries.every(({ error }) => error === null)).toBe(true);
  });

  it('reports an identity with fieldEvaluations in alertCounts.errors without querying the alerts', async () => {
    const { identityField } = k8sDeploymentOtelAndAgentFixture;
    const withFieldEvaluations = {
      ...k8sDeploymentOtelAndAgentFixture,
      identityField: {
        ...identityField,
        fieldEvaluations: [
          {
            destination: 'entity.namespace',
            sources: [{ field: 'event.module' }],
            fallbackValue: 'local',
            whenClauses: [],
          },
        ],
      },
    };
    const { service, esClient } = createService([withFieldEvaluations]);
    answer(esClient, alertResponse([[2, 0, CART]]));

    const { rows, alertCounts, alertCountsBySystem, queries } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(rows.length).toBeGreaterThan(0);
    expect(alertCounts?.byEntityId).toEqual({});
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({});
    expect(alertCountsBySystem?.classic.query).toBeNull();
    expect(alertCounts?.errors).toHaveLength(1);
    expect(alertCounts?.errors[0]).toMatchObject({
      indexPattern: CLASSIC_ALERT_INDICES,
      kind: 'unusable',
    });
    expect(
      esClient.esql.query.mock.calls.some(([{ query }]) => query.includes(CLASSIC_ALERT_INDICES))
    ).toBe(false);
    expect(queries.every(({ error }) => error === null)).toBe(true);
  });
});

describe('InventoryService.list with includeAlertCounts for alerting v2', () => {
  const CART = 'k8s.deployment:scout-cluster/checkout/cart-api';
  const ORPHAN = 'k8s.deployment:scout-cluster/payments/not-listed';
  // Rules that group by every identity field of the definition, unless a test says otherwise.
  const IDENTITY_FIELDS = toV2AlertIdentity(k8sDeploymentOtelAndAgentFixture).fields;
  const rules = (
    ids: string[],
    total = ids.length,
    groupingFields: string[] = IDENTITY_FIELDS
  ): ListAlertingV2Rules =>
    jest.fn().mockResolvedValue({ rules: ids.map((id) => ({ id, groupingFields })), total });
  const isClassicQuery = (query: string) => query.includes('kibana.alert.status');
  const isV2Query = (query: string) => query.includes(`FROM ${V2_ALERT_INDEX}`);

  const v2Response = (rows: Array<[number, string]>) => ({
    columns: [
      { name: 'alerts', type: 'long' },
      { name: 'entity.id', type: 'keyword' },
    ],
    values: rows,
    is_partial: false,
    took: 4,
    documents_found: 40,
  });

  const classicResponse = (rows: Array<[number, number, string]>) => ({
    columns: [
      { name: 'alerts', type: 'long' },
      { name: 'in_maintenance', type: 'long' },
      { name: 'entity.id', type: 'keyword' },
    ],
    values: rows,
    is_partial: false,
    took: 3,
    documents_found: 40,
  });

  // Answers probes, the two list plans, the classic count (empty unless given) and the v2 count.
  const answer = (
    esClient: ReturnType<typeof createService>['esClient'],
    v2Answer: EsqlResponse | { throws: Error },
    classicAnswer: EsqlResponse = classicResponse([])
  ) => {
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isV2Query(query)) {
        if ('throws' in v2Answer) {
          throw v2Answer.throws;
        }
        return v2Answer;
      }
      if (isClassicQuery(query)) {
        return classicAnswer;
      }
      if (isProbe(query)) {
        return probeResponse(false);
      }
      return patternOf(query) === STATE_PATTERN
        ? esqlResponse(STATE_COLUMNS, [stateRow('cart-api', '2026-11-01T10:02:00.000Z')])
        : esqlResponse(OTEL_COLUMNS, []);
    });
  };

  it('sends no v2 query and returns the classic counts alone when alerting v2 is not available', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture]);
    answer(esClient, v2Response([[1, CART]]), classicResponse([[2, 1, CART]]));

    const { alertCounts, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(esClient.esql.query.mock.calls.some(([{ query }]) => isV2Query(query))).toBe(false);
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 2 });
    expect(alertCountsBySystem).toEqual({
      classic: { query: expect.objectContaining({ engine: 'FROM', rowCount: 1 }), errors: [] },
    });
  });

  it('counts v2 alerts of the listed entities beside the classic counts', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['rule-1', 'rule-2'])
    );
    answer(
      esClient,
      v2Response([
        [3, CART],
        [5, ORPHAN],
      ])
    );

    const { alertCounts, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    const v2Queries = esClient.esql.query.mock.calls
      .map(([body]) => body)
      .filter(({ query }) => isV2Query(query));
    expect(v2Queries).toHaveLength(1);
    expect(v2Queries[0].params).toEqual([
      { from: expect.any(String) },
      { spaceId: 'default' },
      { rule_id_0: 'rule-1' },
      { rule_id_1: 'rule-2' },
    ]);
    expect(alertCountsBySystem?.v2).toEqual({
      query: expect.objectContaining({ engine: 'FROM', rowCount: 2, took: 4 }),
      errors: [],
    });
    // The classic count is empty, so the combined count is the v2 count of the listed entities.
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 3 });
    expect(alertCounts?.errors).toEqual([]);
  });

  it('adds the classic and v2 counts of the listed entities into one count', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['rule-1'])
    );
    answer(
      esClient,
      v2Response([
        [3, CART],
        [5, ORPHAN],
      ]),
      classicResponse([
        [2, 1, CART],
        [4, 0, ORPHAN],
      ])
    );

    const { alertCounts, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(alertCounts?.byEntityId).toEqual({ [CART]: 5 });
    expect(alertCounts?.inMaintenanceByEntityId).toEqual({ [CART]: 1 });
    expect(alertCounts).not.toHaveProperty('query');
    // Each system's own diagnostics carry its query and errors, not its counts.
    expect(alertCountsBySystem?.classic).toEqual({
      query: expect.objectContaining({ rowCount: 2, took: 3 }),
      errors: [],
    });
    expect(alertCountsBySystem?.v2).toEqual({
      query: expect.objectContaining({ rowCount: 2, took: 4 }),
      errors: [],
    });
  });

  it('reports a failed v2 query in its own counts and shows the classic counts as partial', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['rule-1', 'rule-2'])
    );
    answer(
      esClient,
      { throws: new Error('unknown function FIELD_EXTRACT') },
      classicResponse([[2, 0, CART]])
    );

    const { rows, alertCounts, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(rows.length).toBeGreaterThan(0);
    expect(alertCountsBySystem?.v2?.errors).toEqual([
      expect.objectContaining({ indexPattern: V2_ALERT_INDEX, kind: 'failed' }),
    ]);
    expect(alertCountsBySystem?.classic.errors).toEqual([]);
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 2 });
    expect(alertCounts?.errors).toEqual([
      {
        indexPattern: V2_ALERT_INDEX,
        kind: 'partial',
        status: null,
        reason: uncountedAlertsReason(),
      },
    ]);
  });

  it('reports reaching the v2 entity limit', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['rule-1', 'rule-2'])
    );
    const unlisted = Array.from(
      { length: MAX_V2_ALERT_COUNT_ROWS - 1 },
      (_, index): [number, string] => [1, `k8s.deployment:scout-cluster/other/unlisted-${index}`]
    );
    answer(esClient, v2Response([[7, CART], ...unlisted]));

    const { alertCounts, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(alertCountsBySystem?.v2?.errors).toContainEqual(
      expect.objectContaining({ kind: 'limitReached' })
    );
    expect(alertCounts?.errors).toContainEqual(expect.objectContaining({ kind: 'limitReached' }));
    expect(alertCounts?.byEntityId).toEqual({ [CART]: 7 });
  });

  it('counts nothing and sends no v2 query when the space has no rule', async () => {
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture], rules([]));
    answer(esClient, v2Response([[1, CART]]));

    const { alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(esClient.esql.query.mock.calls.some(([{ query }]) => isV2Query(query))).toBe(false);
    expect(alertCountsBySystem?.v2).toEqual({ query: null, errors: [] });
  });

  it('reports a space with more rules than a count can be limited to, without a v2 query', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['rule-1'], MAX_V2_RULE_IDS + 1)
    );
    answer(esClient, v2Response([[1, CART]]));

    const { alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(esClient.esql.query.mock.calls.some(([{ query }]) => isV2Query(query))).toBe(false);
    expect(alertCountsBySystem?.v2?.query).toBeNull();
    expect(alertCountsBySystem?.v2?.errors).toEqual([
      expect.objectContaining({ indexPattern: V2_ALERT_INDEX, kind: 'limitReached' }),
    ]);
  });

  it('reports a failed rule lookup as failed with its status, and still lists the rows', async () => {
    const forbidden = Object.assign(new Error('Unauthorized to find rules'), {
      output: { statusCode: 403 },
    });
    const lookup: ListAlertingV2Rules = jest.fn().mockRejectedValue(forbidden);
    const { service, esClient, logger } = createService([k8sDeploymentOtelAndAgentFixture], lookup);
    answer(esClient, v2Response([[1, CART]]));

    const { rows, alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(rows.length).toBeGreaterThan(0);
    expect(alertCountsBySystem?.v2?.query).toBeNull();
    expect(alertCountsBySystem?.v2?.errors).toEqual([
      {
        indexPattern: V2_ALERT_INDEX,
        kind: 'failed',
        status: 403,
        reason: 'Unauthorized to find rules',
      },
    ]);
    // A user without rule access is expected, so nothing is logged as an error on each request.
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('counts nothing and sends no v2 query when no rule groups by an identity field', async () => {
    const { service, esClient } = createService(
      [k8sDeploymentOtelAndAgentFixture],
      rules(['ungrouped-rule'], 1, [])
    );
    answer(esClient, v2Response([[1, CART]]));

    const { alertCountsBySystem } = await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    expect(esClient.esql.query.mock.calls.some(([{ query }]) => isV2Query(query))).toBe(false);
    expect(alertCountsBySystem?.v2?.errors).toEqual([]);
  });

  it('sends only the rules that group by an identity field', async () => {
    const lookup: ListAlertingV2Rules = jest.fn().mockResolvedValue({
      rules: [
        { id: 'grouped', groupingFields: IDENTITY_FIELDS },
        { id: 'ungrouped', groupingFields: [] },
        { id: 'other-fields', groupingFields: ['service.name'] },
      ],
      total: 3,
    });
    const { service, esClient } = createService([k8sDeploymentOtelAndAgentFixture], lookup);
    answer(esClient, v2Response([[1, CART]]));

    await service.list({
      type: 'k8s.deployment',
      window: WINDOW,
      limit: 10,
      includeAlertCounts: true,
    });

    const [v2Query] = esClient.esql.query.mock.calls
      .map(([body]) => body)
      .filter(({ query }) => isV2Query(query));
    expect(v2Query.params).toContainEqual({ rule_id_0: 'grouped' });
    expect(JSON.stringify(v2Query.params)).not.toContain('ungrouped');
    expect(JSON.stringify(v2Query.params)).not.toContain('other-fields');
  });
});

describe('InventoryService.list with entity events', () => {
  const COLUMNS = [
    'entity.id',
    'orchestrator.cluster.name',
    'kubernetes.namespace',
    'kubernetes.replicaset.name',
    'k8s.deployment.name',
    'k8s.replicaset.uid',
    'last_seen',
  ];

  const response = (rows: Row[]) => esqlResponse(COLUMNS, rows);

  const listReplicaSets = async (entityEventsEnabled: boolean, events: Row[] | Error) => {
    const { esClient, logger } = createService([k8sReplicaSetDefinition]);
    const service = new InventoryService(
      { get: jest.fn().mockResolvedValue(k8sReplicaSetDefinition), list: jest.fn() },
      esClient,
      logger,
      'default',
      undefined,
      { entityEventsEnabled }
    );
    esClient.esql.query.mockImplementation(async ({ query }) => {
      if (isProbe(query)) {
        return probeResponse(false);
      }
      if (query.includes('entity.state')) {
        if (events instanceof Error) {
          throw events;
        }
        return response(events);
      }
      return response(
        query.includes(OTEL_PATTERN)
          ? [
              {
                'entity.id': 'k8s.replicaset:prod/checkout/cart-1',
                'k8s.replicaset.uid': 'uid-1',
                last_seen: '2026-11-01T10:00:00.000Z',
              },
            ]
          : []
      );
    });
    const result = await service.list({ type: 'k8s.replicaset', window: WINDOW, limit: 10 });
    return { result, esClient };
  };

  const eventRow = (name: string, uid: string): Row => ({
    'entity.id': `k8s.replicaset:checkout/${name}`,
    'k8s.replicaset.uid': uid,
    'k8s.deployment.name': name,
    last_seen: '2026-11-01T11:00:00.000Z',
  });

  it('does not query entity events while the feature is off', async () => {
    const { esClient } = await listReplicaSets(false, []);

    expect(
      esClient.esql.query.mock.calls.some(([{ query }]) => query.includes('entity.state'))
    ).toBe(false);
  });

  it('enriches source rows by uid and adds entities only events report', async () => {
    const { result } = await listReplicaSets(true, [
      eventRow('cart-1', 'uid-1'),
      eventRow('pay-1', 'uid-2'),
    ]);

    const rows = result.rows.map((row) => [row['entity.id'], row['k8s.deployment.name']]);
    expect(rows.sort()).toEqual([
      ['k8s.replicaset:checkout/pay-1', 'pay-1'],
      ['k8s.replicaset:prod/checkout/cart-1', 'cart-1'],
    ]);
  });

  it('keeps the source rows and reports nothing when the logs hold no entity events', async () => {
    const error = Object.assign(new Error('verification_exception'), {
      meta: { body: { error: { type: 'verification_exception' } } },
    });

    const { result } = await listReplicaSets(true, error);

    expect(result.rows).toHaveLength(1);
    expect(result.queries.filter((query) => query.error)).toEqual([]);
  });
});
