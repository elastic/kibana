/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScopedModel } from '@kbn/agent-builder-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { SourcePin } from './graph';
import { createNlToEsqlGraph } from './graph';
import type { EsqlLoadedDocumentation } from './documentation';
import type { RequestDocumentationAction } from './actions';
import type { ResolvedResourceWithSampling } from '../utils/resources';

jest.mock('../utils/resources', () => ({
  ...jest.requireActual('../utils/resources'),
  resolveResourceForEsqlWithSamplingStats: jest.fn(),
}));

jest.mock('../utils/esql', () => ({
  ...jest.requireActual('../utils/esql'),
  validateEsqlQuery: jest.fn().mockResolvedValue(null),
  executeEsql: jest.fn(),
}));

import { resolveResourceForEsqlWithSamplingStats } from '../utils/resources';
import { executeEsql, EsqlExecutionTimeoutError } from '../utils/esql';
import { ESQLVariableType } from '@kbn/esql-types';

const mockResolveResource = resolveResourceForEsqlWithSamplingStats as jest.MockedFn<
  typeof resolveResourceForEsqlWithSamplingStats
>;
const mockedExecuteEsql = jest.mocked(executeEsql);

const ESQL_QUERY = 'FROM logs-test | LIMIT 10';
const GENERATE_RESPONSE = `\`\`\`esql\n${ESQL_QUERY}\n\`\`\``;

const fakeResource: ResolvedResourceWithSampling = {
  name: 'logs-test',
  type: 'index' as any,
  fields: [],
  isTsdb: false,
};

const createMockModel = (
  generateResponse:
    | string
    | { content: string; additional_kwargs?: Record<string, unknown> } = GENERATE_RESPONSE
) => {
  const docModelInvoke = jest.fn().mockResolvedValue({ commands: ['LIMIT'], functions: [] });
  const docRunnable = { withConfig: jest.fn(() => ({ invoke: docModelInvoke })) };

  const generateModelInvoke = jest
    .fn()
    .mockResolvedValue(
      typeof generateResponse === 'string' ? { content: generateResponse } : generateResponse
    );
  const generateRunnable = { invoke: generateModelInvoke };

  const chatModel = {
    withStructuredOutput: jest.fn(() => docRunnable),
    withConfig: jest.fn(() => generateRunnable),
  };

  return { chatModel, docModelInvoke, generateModelInvoke };
};

const createDocBase = () => ({ getDocumentation: jest.fn().mockReturnValue({}) });

const buildGraph = (
  chatModel: ReturnType<typeof createMockModel>['chatModel'],
  docBase = createDocBase()
) =>
  createNlToEsqlGraph({
    model: { chatModel } as unknown as ScopedModel,
    esClient: {} as ElasticsearchClient,
    docBase: docBase as any,
    documentation: {
      getDocContent: jest.fn().mockReturnValue(''),
    } as unknown as EsqlLoadedDocumentation,
    esqlCallbacks: {} as any,
  });

const BASE_INPUT = {
  nlQuery: 'count log lines',
  target: 'logs-test',
  execute: 'none' as const,
  maxRetries: 0,
  timeRange: { from: 'now-24h', to: 'now' },
  actions: [],
};

describe('createNlToEsqlGraph — requestDocumentation node', () => {
  beforeEach(() => {
    mockResolveResource.mockResolvedValue(fakeResource);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('skips the in-graph LLM call when a precomputed RequestDocumentationAction is already in state.actions', async () => {
    const { chatModel, docModelInvoke } = createMockModel();
    const graph = buildGraph(chatModel);

    const precomputed: RequestDocumentationAction = {
      type: 'request_documentation',
      requestedKeywords: ['LIMIT'],
      fetchedDoc: { LIMIT: 'LIMIT syntax ...' },
    };

    await graph.invoke({ ...BASE_INPUT, actions: [precomputed] }, { recursionLimit: 25 });

    expect(docModelInvoke).not.toHaveBeenCalled();
  });

  it('invokes the LLM to select documentation when no precomputed action is in state.actions', async () => {
    const { chatModel, docModelInvoke } = createMockModel();
    const graph = buildGraph(chatModel);

    await graph.invoke({ ...BASE_INPUT, actions: [] }, { recursionLimit: 25 });

    expect(docModelInvoke).toHaveBeenCalledTimes(1);
  });

  it('fetches the PROMQL documentation when the query mentions PromQL, even if the LLM did not request it', async () => {
    const { chatModel } = createMockModel();
    const docBase = createDocBase();
    const graph = buildGraph(chatModel, docBase);

    await graph.invoke(
      { ...BASE_INPUT, nlQuery: 'cpu utilization using PromQL', actions: [] },
      { recursionLimit: 25 }
    );

    expect(docBase.getDocumentation).toHaveBeenCalledWith(['LIMIT', 'PROMQL']);
  });
});

describe('createNlToEsqlGraph — generate_esql node', () => {
  beforeEach(() => {
    mockResolveResource.mockResolvedValue(fakeResource);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('retries an empty completion up to maxRetries and reports that no query was generated', async () => {
    // What a provider refusal looked like before the inference layer surfaced it: an empty
    // message, indistinguishable from a model that simply wrote nothing.
    const { chatModel, generateModelInvoke } = createMockModel({ content: '' });
    const graph = buildGraph(chatModel);

    const outState = await graph.invoke({ ...BASE_INPUT, maxRetries: 3 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(3);
    expect(outState.query).toBeUndefined();
    expect(outState.error).toBe('No query was generated');
  });

  it('stops after one attempt and reports the refusal when the model refused the prompt', async () => {
    const refusal = 'The response was stopped by the provider content filter.';
    const { chatModel, generateModelInvoke } = createMockModel({
      content: '',
      additional_kwargs: { refusal },
    });
    const graph = buildGraph(chatModel);

    const outState = await graph.invoke({ ...BASE_INPUT, maxRetries: 3 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(1);
    expect(outState.query).toBeUndefined();
    expect(outState.error).toBe(`The model refused to generate a query: ${refusal}`);
  });

  it('keeps a query the model wrote even when the response also carries a refusal', async () => {
    const { chatModel } = createMockModel({
      content: GENERATE_RESPONSE,
      additional_kwargs: { refusal: 'partial' },
    });
    const graph = buildGraph(chatModel);

    const outState = await graph.invoke(BASE_INPUT, { recursionLimit: 25 });

    expect(outState.query).toContain('FROM logs-test');
    expect(outState.error).toBeFalsy();
  });
});

describe('createNlToEsqlGraph — execute_query node', () => {
  beforeEach(() => {
    mockResolveResource.mockResolvedValue(fakeResource);
    mockedExecuteEsql.mockResolvedValue({ columns: [], values: [] });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('none execute does not call executeEsql', async () => {
    const { chatModel } = createMockModel();
    const graph = buildGraph(chatModel);

    await graph.invoke(BASE_INPUT, { recursionLimit: 25 });

    expect(mockedExecuteEsql).not.toHaveBeenCalled();
  });

  it('data execute runs the query without a schema cap and returns rows', async () => {
    const { chatModel } = createMockModel();
    const graph = buildGraph(chatModel);
    const results = {
      columns: [{ name: 'count', type: 'long' as const }],
      values: [[42]],
    };
    mockedExecuteEsql.mockResolvedValue(results);

    const outState = await graph.invoke(
      { ...BASE_INPUT, execute: 'data', maxRetries: 1 },
      { recursionLimit: 25 }
    );

    const call = mockedExecuteEsql.mock.calls[0][0];
    expect(call.limit).toBeUndefined();
    expect(call.dropNullColumns).toBeUndefined();
    expect(outState.results).toEqual(results);
  });

  it('schema execute uses limit 1, keeps null columns, and returns the probe row', async () => {
    const { chatModel } = createMockModel();
    const graph = buildGraph(chatModel);
    mockedExecuteEsql.mockResolvedValue({
      columns: [{ name: 'count', type: 'long' }],
      values: [[42]],
    });

    const outState = await graph.invoke(
      { ...BASE_INPUT, execute: 'schema', maxRetries: 1 },
      { recursionLimit: 25 }
    );

    expect(mockedExecuteEsql).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 1, dropNullColumns: false })
    );
    expect(mockedExecuteEsql.mock.calls[0][0].query).toContain('FROM logs-test');
    expect(mockedExecuteEsql.mock.calls[0][0].filter).toBeUndefined();
    expect(outState.results).toEqual({
      columns: [{ name: 'count', type: 'long' }],
      values: [[42]],
    });
  });

  const TS_QUERY = 'TS metrics-test | STATS SUM(RATE(requests))';
  const TS_RESPONSE = `\`\`\`esql\n${TS_QUERY}\n\`\`\``;

  it('schema execute bounds a TS query to the time range with a @timestamp filter', async () => {
    const { chatModel } = createMockModel(TS_RESPONSE);
    const graph = buildGraph(chatModel);

    await graph.invoke(
      {
        ...BASE_INPUT,
        execute: 'schema',
        maxRetries: 1,
        timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
      },
      { recursionLimit: 25 }
    );

    expect(mockedExecuteEsql.mock.calls[0][0].filter).toEqual({
      range: {
        '@timestamp': {
          gte: '2026-01-01T00:00:00.000Z',
          lte: '2026-01-02T00:00:00.000Z',
          format: 'strict_date_optional_time',
        },
      },
    });
  });

  describe('control values', () => {
    const HOST_QUERY = 'FROM logs-test | WHERE host.name == ?host | STATS hits = COUNT(*)';
    const HOST_RESPONSE = `\`\`\`esql\n${HOST_QUERY}\n\`\`\``;
    const esqlVariables = [
      { key: 'host', value: 'web-1', type: ESQLVariableType.VALUES },
      { key: 'unused', value: 'nope', type: ESQLVariableType.VALUES },
    ];

    it("executes a query that uses a control with the control's value, after the time range", async () => {
      const { chatModel } = createMockModel(HOST_RESPONSE);
      const graph = buildGraph(chatModel);

      await graph.invoke(
        { ...BASE_INPUT, execute: 'schema', maxRetries: 1, esqlVariables },
        { recursionLimit: 25 }
      );

      const { params } = mockedExecuteEsql.mock.calls[0][0];
      expect(params?.slice(0, 2)).toEqual([
        { _tstart: expect.any(String) },
        { _tend: expect.any(String) },
      ]);
      expect(params?.slice(2)).toEqual([{ host: 'web-1' }]);
    });
  });

  it('data execute does not filter a TS query', async () => {
    const { chatModel } = createMockModel(TS_RESPONSE);
    const graph = buildGraph(chatModel);

    await graph.invoke({ ...BASE_INPUT, execute: 'data', maxRetries: 1 }, { recursionLimit: 25 });

    expect(mockedExecuteEsql.mock.calls[0][0].query).toContain('TS metrics-test');
    expect(mockedExecuteEsql.mock.calls[0][0].filter).toBeUndefined();
  });

  it('passes the execution deadline down to executeEsql', async () => {
    const { chatModel } = createMockModel();
    const graph = buildGraph(chatModel);

    await graph.invoke(
      { ...BASE_INPUT, execute: 'data', maxRetries: 1, executionTimeoutMs: 30_000 },
      { recursionLimit: 25 }
    );

    expect(mockedExecuteEsql.mock.calls[0][0].timeoutMs).toBe(30_000);
  });

  it('runs without a deadline when none is provided', async () => {
    const { chatModel } = createMockModel();
    const graph = buildGraph(chatModel);

    await graph.invoke({ ...BASE_INPUT, execute: 'data', maxRetries: 1 }, { recursionLimit: 25 });

    expect(mockedExecuteEsql.mock.calls[0][0].timeoutMs).toBeUndefined();
  });

  describe('execution timeout', () => {
    const TIMEOUT_MESSAGE =
      'Stopped waiting for the ES|QL query after 30s. Do not re-run it or a near variant; narrow the time range or use a more selective filter.';
    const timeoutError = () => new EsqlExecutionTimeoutError(TIMEOUT_MESSAGE);
    const DATA_INPUT = { ...BASE_INPUT, execute: 'data' as const, maxRetries: 3 };

    it('regenerates once after a timeout and asks for a cheaper query rather than a fix', async () => {
      const { chatModel, generateModelInvoke } = createMockModel();
      const graph = buildGraph(chatModel);
      mockedExecuteEsql
        .mockRejectedValueOnce(timeoutError())
        .mockResolvedValueOnce({ columns: [{ name: 'count', type: 'long' }], values: [[1]] });

      const outState = await graph.invoke(DATA_INPUT, { recursionLimit: 25 });

      expect(generateModelInvoke).toHaveBeenCalledTimes(2);
      expect(mockedExecuteEsql).toHaveBeenCalledTimes(2);
      const retryPrompt = JSON.stringify(generateModelInvoke.mock.calls[1][0]);
      expect(retryPrompt).toContain('too expensive to run as written');
      expect(retryPrompt).toContain(TIMEOUT_MESSAGE);
      expect(retryPrompt).not.toContain('Can you fix the query?');
      expect(outState.results).toEqual({
        columns: [{ name: 'count', type: 'long' }],
        values: [[1]],
      });
      expect(outState.error).toBeFalsy();
    });

    it('ends the call with the timeout error after a second timeout, even with retries left', async () => {
      const { chatModel, generateModelInvoke } = createMockModel();
      const graph = buildGraph(chatModel);
      mockedExecuteEsql.mockRejectedValue(timeoutError());

      const outState = await graph.invoke(DATA_INPUT, { recursionLimit: 25 });

      expect(generateModelInvoke).toHaveBeenCalledTimes(2);
      expect(mockedExecuteEsql).toHaveBeenCalledTimes(2);
      expect(outState.query).toContain('FROM logs-test');
      expect(outState.results).toBeUndefined();
      expect(outState.error).toBe(TIMEOUT_MESSAGE);
    });

    it('does not regenerate after a timeout when no retries are allowed', async () => {
      const { chatModel, generateModelInvoke } = createMockModel();
      const graph = buildGraph(chatModel);
      mockedExecuteEsql.mockRejectedValue(timeoutError());

      const outState = await graph.invoke({ ...DATA_INPUT, maxRetries: 1 }, { recursionLimit: 25 });

      expect(generateModelInvoke).toHaveBeenCalledTimes(1);
      expect(mockedExecuteEsql).toHaveBeenCalledTimes(1);
      expect(outState.error).toBe(TIMEOUT_MESSAGE);
    });

    it('keeps the regular fixer loop for a timeout followed by an ordinary execution error', async () => {
      const { chatModel, generateModelInvoke } = createMockModel();
      const graph = buildGraph(chatModel);
      mockedExecuteEsql
        .mockRejectedValueOnce(timeoutError())
        .mockRejectedValueOnce(new Error('verification_exception: unknown column [missing]'))
        .mockResolvedValueOnce({ columns: [], values: [] });

      const outState = await graph.invoke(DATA_INPUT, { recursionLimit: 25 });

      expect(generateModelInvoke).toHaveBeenCalledTimes(3);
      expect(mockedExecuteEsql).toHaveBeenCalledTimes(3);
      const fixPrompt = JSON.stringify(generateModelInvoke.mock.calls[2][0]);
      expect(fixPrompt).toContain('Can you fix the query?');
      expect(outState.error).toBeFalsy();
    });

    it('retries ordinary execution errors up to maxRetries', async () => {
      const { chatModel, generateModelInvoke } = createMockModel();
      const graph = buildGraph(chatModel);
      mockedExecuteEsql.mockRejectedValue(new Error('verification_exception: boom'));

      const outState = await graph.invoke(DATA_INPUT, { recursionLimit: 25 });

      expect(generateModelInvoke).toHaveBeenCalledTimes(3);
      expect(mockedExecuteEsql).toHaveBeenCalledTimes(3);
      expect(outState.error).toBe('verification_exception: boom');
    });
  });
});

describe('createNlToEsqlGraph — source pin', () => {
  const buildPinnedGraph = (
    chatModel: ReturnType<typeof createMockModel>['chatModel'],
    sourcePin: SourcePin = {},
    sourceGuidance?: { target: string; availableSources?: string[] }
  ) =>
    createNlToEsqlGraph({
      model: { chatModel } as unknown as ScopedModel,
      esClient: {} as ElasticsearchClient,
      docBase: createDocBase() as any,
      documentation: {
        getDocContent: jest.fn().mockReturnValue(''),
      } as unknown as EsqlLoadedDocumentation,
      esqlCallbacks: {} as any,
      sourcePin,
      sourceGuidance,
    });

  beforeEach(() => {
    mockResolveResource.mockResolvedValue(fakeResource);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('fails validation and retries when the query reads another source', async () => {
    const { chatModel, generateModelInvoke } = createMockModel();
    generateModelInvoke
      .mockResolvedValueOnce({ content: '```esql\nFROM logz-* | LIMIT 10\n```' })
      .mockResolvedValueOnce({ content: GENERATE_RESPONSE });
    const graph = buildPinnedGraph(chatModel);

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 2 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(2);
    expect(result.query).toContain('FROM logs-test');
    expect(result.error).toBeFalsy();
  });

  it('reports the pin error when the retries run out', async () => {
    const { chatModel } = createMockModel('```esql\nFROM logz-* | LIMIT 10\n```');
    const graph = buildPinnedGraph(chatModel);

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 1 }, { recursionLimit: 25 });

    expect(result.error).toContain('"logz-*"');
  });

  it('rejects a query that drops a source of the target', async () => {
    const { chatModel } = createMockModel();
    const graph = buildPinnedGraph(chatModel);

    const result = await graph.invoke(
      { ...BASE_INPUT, target: 'logs-test,metrics-test', maxRetries: 1 },
      { recursionLimit: 25 }
    );

    expect(result.error).toContain('no longer reads "metrics-test"');
  });

  it('removes a project routing the model adds when none is pinned', async () => {
    const { chatModel, generateModelInvoke } = createMockModel(
      '```esql\nSET project_routing = "_alias:*"; FROM logs-test | LIMIT 10\n```'
    );
    const graph = buildPinnedGraph(chatModel, { projectRouting: null });

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 1 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(1);
    expect(result.error).toBeFalsy();
    expect(result.query).toMatch(/^FROM logs-test\s*\| LIMIT 10$/);
  });

  it('executes and returns the query with the pinned routing instead of the generated one', async () => {
    const { chatModel, generateModelInvoke } = createMockModel(
      '```esql\nSET project_routing = "_alias:*"; FROM logs-test | LIMIT 10\n```'
    );
    const results = { columns: [{ name: 'count', type: 'long' as const }], values: [[42]] };
    mockedExecuteEsql.mockResolvedValue(results);
    const graph = buildPinnedGraph(chatModel, { projectRouting: '_alias:_origin' });

    const result = await graph.invoke(
      { ...BASE_INPUT, execute: 'data', maxRetries: 1 },
      { recursionLimit: 25 }
    );

    const executedQuery = mockedExecuteEsql.mock.calls[0][0].query;
    expect(generateModelInvoke).toHaveBeenCalledTimes(1);
    expect(executedQuery).toMatch(/^SET project_routing = "_alias:_origin";\nFROM logs-test\b/);
    expect(executedQuery).not.toContain('_alias:*');
    expect(result.query).toBe(executedQuery);
    expect(result.results).toEqual(results);
    expect(result.error).toBeFalsy();
  });

  it('leaves the routing to the model when none is pinned', async () => {
    const { chatModel } = createMockModel(
      '```esql\nSET project_routing = "_alias:*"; FROM logs-test | LIMIT 10\n```'
    );
    const graph = buildPinnedGraph(chatModel, {});

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 1 }, { recursionLimit: 25 });

    expect(result.query).toMatch(/^SET project_routing = "_alias:\*"; FROM logs-test\b/);
  });

  it('ends the pass when the model switches to sources that exist', async () => {
    const { chatModel, generateModelInvoke } = createMockModel(
      '```esql\nFROM metrics-test | STATS c = COUNT(*)\n```'
    );
    const graph = buildPinnedGraph(chatModel, { availableSources: ['logs-test', 'metrics-test'] });

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 3 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(1);
    expect(result.switchedTarget).toBe('metrics-test');
    expect(result.error).toBeFalsy();
  });

  it('ends the pass on a switch without executing the query', async () => {
    const { chatModel } = createMockModel('```esql\nFROM metrics-test | LIMIT 10\n```');
    const graph = buildPinnedGraph(chatModel, { availableSources: ['logs-test', 'metrics-test'] });

    const result = await graph.invoke(
      { ...BASE_INPUT, execute: 'data', maxRetries: 3 },
      { recursionLimit: 25 }
    );

    expect(mockedExecuteEsql).not.toHaveBeenCalled();
    expect(result.switchedTarget).toBe('metrics-test');
  });

  it('feeds back sources that match nothing, and keeps going', async () => {
    const { chatModel, generateModelInvoke } = createMockModel();
    generateModelInvoke
      .mockResolvedValueOnce({ content: '```esql\nFROM mtrics-* | LIMIT 10\n```' })
      .mockResolvedValueOnce({ content: GENERATE_RESPONSE });
    const graph = buildPinnedGraph(chatModel, { availableSources: ['logs-test', 'metrics-test'] });

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 2 }, { recursionLimit: 25 });

    expect(generateModelInvoke).toHaveBeenCalledTimes(2);
    const retryMessages = JSON.stringify(generateModelInvoke.mock.calls[1][0]);
    expect(retryMessages).toContain('matches no source');
    expect(result.switchedTarget).toBeUndefined();
    expect(result.error).toBeFalsy();
  });

  it('tells the model which sources to keep and which it may switch to', async () => {
    const { chatModel, generateModelInvoke } = createMockModel();
    const graph = buildPinnedGraph(
      chatModel,
      {},
      {
        target: 'logs-test',
        availableSources: ['logs-test', 'metrics-test'],
      }
    );

    await graph.invoke(BASE_INPUT, { recursionLimit: 25 });

    const prompt = JSON.stringify(generateModelInvoke.mock.calls[0][0]);
    expect(prompt).toContain('reads `logs-test`. Keep reading exactly these sources');
    expect(prompt).toContain('such as \\"only errors\\", is a WHERE condition');
    expect(prompt).toContain(
      '<available-sources>\\nlogs-test\\nmetrics-test\\n</available-sources>'
    );
  });

  it('enforces a pinned source command', async () => {
    const { chatModel } = createMockModel();
    const graph = buildPinnedGraph(chatModel, { sourceCommand: 'TS' });

    const result = await graph.invoke({ ...BASE_INPUT, maxRetries: 1 }, { recursionLimit: 25 });

    expect(result.error).toContain('TS source command');
  });

  it('resolves the target with the given resolver', async () => {
    const { chatModel } = createMockModel();
    const resolveResource = jest.fn().mockResolvedValue(fakeResource);
    const graph = createNlToEsqlGraph({
      model: { chatModel } as unknown as ScopedModel,
      esClient: {} as ElasticsearchClient,
      docBase: createDocBase() as any,
      documentation: {
        getDocContent: jest.fn().mockReturnValue(''),
      } as unknown as EsqlLoadedDocumentation,
      esqlCallbacks: {} as any,
      resolveResource,
    });

    await graph.invoke(BASE_INPUT, { recursionLimit: 25 });

    expect(mockResolveResource).toHaveBeenCalledWith(
      expect.objectContaining({ resourceName: 'logs-test', resolve: resolveResource })
    );
  });

  describe('a fix that needs another source command', () => {
    const RATE_INPUT = {
      ...BASE_INPUT,
      nlQuery: 'Fix the following ES|QL query. Return only the corrected query.',
      target: 'metrics-*',
      maxRetries: 1,
    };

    it('accepts a TS rewrite that keeps the pinned sources', async () => {
      const { chatModel } = createMockModel('```esql\nTS metrics-* | STATS RATE(bytes)\n```');
      const graph = buildPinnedGraph(chatModel, {
        referenceQuery: 'FROM metrics-* | STATS RATE(bytes)',
        projectRouting: null,
      });

      const result = await graph.invoke(RATE_INPUT, { recursionLimit: 25 });

      expect(result.error).toBeFalsy();
      expect(result.query).toContain('TS metrics-*');
    });

    it('rejects a TS rewrite over other sources', async () => {
      const { chatModel } = createMockModel('```esql\nTS logs-* | STATS RATE(bytes)\n```');
      const graph = buildPinnedGraph(chatModel, {
        referenceQuery: 'FROM metrics-* | STATS RATE(bytes)',
        projectRouting: null,
      });

      const result = await graph.invoke(RATE_INPUT, { recursionLimit: 25 });

      expect(result.error).toContain('reads from "logs-*"');
    });

    it('rejects a PROMQL rewrite without an index, which reads all of metrics-*', async () => {
      const { chatModel } = createMockModel(
        '```esql\nPROMQL step=1m start=?_tstart end=?_tend (rate(bytes[5m]))\n```'
      );
      const graph = buildPinnedGraph(chatModel, { projectRouting: null });

      const result = await graph.invoke(
        { ...RATE_INPUT, target: 'metrics-app-*' },
        { recursionLimit: 25 }
      );

      expect(result.error).toContain('reads from "metrics-*"');
    });
  });

  it('resolves and samples the target with the project routing', async () => {
    const { chatModel } = createMockModel();
    const graph = createNlToEsqlGraph({
      model: { chatModel } as unknown as ScopedModel,
      esClient: {} as ElasticsearchClient,
      docBase: createDocBase() as any,
      documentation: {
        getDocContent: jest.fn().mockReturnValue(''),
      } as unknown as EsqlLoadedDocumentation,
      esqlCallbacks: {} as any,
      projectRouting: '_alias:_origin',
    });

    await graph.invoke(BASE_INPUT, { recursionLimit: 25 });

    expect(mockResolveResource).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:_origin' })
    );
  });
});
