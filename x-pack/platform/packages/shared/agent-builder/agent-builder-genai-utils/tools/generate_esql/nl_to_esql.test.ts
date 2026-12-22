/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScopedModel } from '@kbn/agent-builder-server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';

jest.mock('@kbn/inference-tracing', () => ({
  withActiveInferenceSpan: jest.fn((_name: string, _opts: unknown, fn: () => unknown) => fn()),
  ElasticGenAIAttributes: { InferenceSpanKind: 'InferenceSpanKind' },
}));

jest.mock('@kbn/inference-plugin/server/tasks/nl_to_esql/doc_base', () => ({
  EsqlDocumentBase: { load: jest.fn() },
}));

jest.mock('@kbn/esql-server-utils', () => ({
  buildServerESQLCallbacks: jest.fn().mockReturnValue({}),
}));

jest.mock('./resolve_query_target', () => ({
  ...jest.requireActual('./resolve_query_target'),
  resolveQueryTarget: jest.fn(),
}));

jest.mock('./graph', () => ({
  createNlToEsqlGraph: jest.fn(),
  requestDocumentationSchema: {},
  checkSourcePin: jest.fn(),
}));

jest.mock('../utils/resources', () => ({
  ...jest.requireActual('../utils/resources'),
  resolveResourceForEsql: jest.fn(),
}));

jest.mock('../index_explorer', () => ({
  indexExplorer: jest.fn(),
}));

jest.mock('./documentation', () => ({
  loadDocumentation: jest.fn(),
  // EsqlDocEntry is imported by prompts.ts (not nl_to_esql.ts); the mock must export it
  // so that createRequestDocumentationPromptNoResource can call documentation.getDocContent(entry).
  EsqlDocEntry: {
    syntax: 'syntax',
    tsQueries: 'tsQueries',
    promqlQueries: 'promqlQueries',
    examples: 'examples',
  },
}));

import { EsqlDocumentBase } from '@kbn/inference-plugin/server/tasks/nl_to_esql/doc_base';
import { buildServerESQLCallbacks } from '@kbn/esql-server-utils';
import { checkSourcePin, createNlToEsqlGraph } from './graph';
import { resolveResourceForEsql } from '../utils/resources';
import { indexExplorer } from '../index_explorer';
import { loadDocumentation } from './documentation';
import { generateEsql, DEFAULT_EXECUTION_TIMEOUT_MS, GenerateEsqlNoDataError } from './nl_to_esql';
import { resolveQueryTarget } from './resolve_query_target';
import { GenerateEsqlError } from './errors';

const mockDocBase = { getDocumentation: jest.fn().mockReturnValue({}) };
const mockGraphOutput = {
  error: undefined,
  answer: 'FROM logs-test | LIMIT 10',
  query: 'FROM logs-test | LIMIT 10',
  results: undefined,
};

const createMockModel = () => {
  const docInvoke = jest.fn().mockResolvedValue({ commands: ['LIMIT'], functions: ['COUNT'] });
  const chatModel = {
    withStructuredOutput: jest.fn(() => ({ invoke: docInvoke })),
    withConfig: jest.fn(() => ({ invoke: jest.fn() })),
  };
  return { model: { chatModel } as unknown as ScopedModel, docInvoke };
};

describe('generateEsql — doc-prefetch orchestration', () => {
  let mockGraphInvoke: jest.Mock;

  beforeEach(() => {
    mockGraphInvoke = jest.fn().mockResolvedValue(mockGraphOutput);
    (EsqlDocumentBase.load as jest.Mock).mockResolvedValue(mockDocBase);
    (createNlToEsqlGraph as jest.Mock).mockReturnValue({ invoke: mockGraphInvoke });
    (indexExplorer as jest.Mock).mockResolvedValue({ resources: [{ name: 'logs-test' }] });
    (loadDocumentation as jest.Mock).mockResolvedValue({
      getDocContent: jest.fn().mockReturnValue(''),
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('pre-fetches doc keywords and passes a RequestDocumentationAction to graph.invoke when no index is provided', async () => {
    const { model, docInvoke } = createMockModel();

    await generateEsql({
      nlQuery: 'count log lines',
      model,
      esClient: {} as ElasticsearchClient,
      logger: { debug: jest.fn() } as unknown as Logger,
    });

    expect(docInvoke).toHaveBeenCalledTimes(1);
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({
        actions: [expect.objectContaining({ type: 'request_documentation' })],
      }),
      expect.anything()
    );
  });

  it('skips the pre-fetch and passes an empty actions array to graph.invoke when an index is provided', async () => {
    const { model, docInvoke } = createMockModel();

    await generateEsql({
      nlQuery: 'count log lines',
      index: 'logs-test',
      model,
      esClient: {} as ElasticsearchClient,
      logger: { debug: jest.fn() } as unknown as Logger,
    });

    expect(docInvoke).not.toHaveBeenCalled();
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ actions: [] }),
      expect.anything()
    );
  });

  it('defaults execute to data and forwards schema and none', async () => {
    const { model } = createMockModel();
    const logger = { debug: jest.fn() } as unknown as Logger;
    const esClient = {} as ElasticsearchClient;
    const base = { nlQuery: 'count log lines', index: 'logs-test', model, esClient, logger };

    await generateEsql(base);
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ execute: 'data' }),
      expect.anything()
    );

    await generateEsql({ ...base, execute: 'none' });
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ execute: 'none' }),
      expect.anything()
    );

    await generateEsql({ ...base, execute: 'schema' });
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ execute: 'schema' }),
      expect.anything()
    );
  });

  it('bounds query execution to 30s by default and forwards an explicit executionTimeoutMs', async () => {
    const { model } = createMockModel();
    const logger = { debug: jest.fn() } as unknown as Logger;
    const esClient = {} as ElasticsearchClient;
    const base = { nlQuery: 'count log lines', index: 'logs-test', model, esClient, logger };

    await generateEsql(base);
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ executionTimeoutMs: DEFAULT_EXECUTION_TIMEOUT_MS }),
      expect.anything()
    );
    expect(DEFAULT_EXECUTION_TIMEOUT_MS).toBe(30_000);

    await generateEsql({ ...base, executionTimeoutMs: 5_000 });
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ executionTimeoutMs: 5_000 }),
      expect.anything()
    );
  });
});

describe('generateEsql — source from the current query', () => {
  let mockGraphInvoke: jest.Mock;

  const resource = { name: 'logs-*', type: 'index_pattern', fields: [] };

  beforeEach(() => {
    mockGraphInvoke = jest.fn().mockResolvedValue(mockGraphOutput);
    (EsqlDocumentBase.load as jest.Mock).mockResolvedValue(mockDocBase);
    (createNlToEsqlGraph as jest.Mock).mockReturnValue({ invoke: mockGraphInvoke });
    (indexExplorer as jest.Mock).mockResolvedValue({ resources: [{ name: 'logs-test' }] });
    (loadDocumentation as jest.Mock).mockResolvedValue({
      getDocContent: jest.fn().mockReturnValue(''),
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const base = () => {
    const { model, docInvoke } = createMockModel();
    return {
      docInvoke,
      params: {
        nlQuery: 'add a sparkline of errors',
        model,
        esClient: {} as ElasticsearchClient,
        logger: { debug: jest.fn() } as unknown as Logger,
        execute: 'none' as const,
        sourceResolution: 'cascade' as const,
      },
    };
  };

  it('generates over the current sources, pinned, without the picker', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: 'TS',
      projectRouting: '_alias:*',
    });
    const { params, docInvoke } = base();

    const result = await generateEsql({ ...params, currentQuery: 'TS logs-* | LIMIT 10' });

    expect(indexExplorer).not.toHaveBeenCalled();
    expect(docInvoke).not.toHaveBeenCalled();
    expect(createNlToEsqlGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePin: {
          sourceCommand: 'TS',
          projectRouting: '_alias:*',
          referenceQuery: 'TS logs-* | LIMIT 10',
        },
        projectRouting: '_alias:*',
      })
    );
    const { resolveResource } = (createNlToEsqlGraph as jest.Mock).mock.calls[0][0];
    await expect(resolveResource('logs-*')).resolves.toBe(resource);
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'logs-*', actions: [] }),
      expect.anything()
    );
    expect(result).toEqual(expect.objectContaining({ query: mockGraphOutput.query }));
  });

  it.each([
    ['rewrite this with TS', 'FROM', false],
    ['show it in PromQL', 'TS', false],
    ['sort the time series by host', 'TS', true],
    ['only errors FROM the last hour', 'FROM', true],
    ['errors from nginx', 'TS', true],
    ['switch from FROM to ts and calculate RATE(request_count)', 'FROM', false],
    ['rewrite it using promql', 'TS', false],
  ])('for "%s" over %s, keeps the source command pinned: %s', async (nlQuery, command, kept) => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: command,
    });
    const { params } = base();

    await generateEsql({ ...params, nlQuery, currentQuery: `${command} logs-*` });

    expect(createNlToEsqlGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePin: {
          ...(kept ? { sourceCommand: command } : {}),
          projectRouting: null,
          referenceQuery: `${command} logs-*`,
        },
      })
    );
  });

  it('does not pin the source command when the caller allows a change', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: 'FROM',
    });
    const { params } = base();

    await generateEsql({
      ...params,
      nlQuery: 'Fix the following ES|QL query. Return only the corrected query.',
      currentQuery: 'FROM metrics-* | STATS RATE(bytes)',
      allowSourceCommandChange: true,
    });

    expect(createNlToEsqlGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePin: {
          projectRouting: null,
          referenceQuery: 'FROM metrics-* | STATS RATE(bytes)',
        },
      })
    );
  });

  it('discovers a source instead of returning a final query that breaks the pin', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: 'FROM',
    });
    mockGraphInvoke
      .mockResolvedValueOnce({
        query: 'FROM metrics-* | STATS c = COUNT(*)',
        error: 'The query reads from "metrics-*"',
        currentTry: 3,
      })
      .mockResolvedValueOnce(mockGraphOutput);
    (checkSourcePin as jest.Mock).mockReturnValueOnce({
      status: 'invalid',
      error: 'The query reads from "metrics-*"',
    });
    const { params } = base();

    const result = await generateEsql({ ...params, currentQuery: 'FROM logs-* | LIMIT 10' });

    expect(checkSourcePin).toHaveBeenCalledWith({
      query: 'FROM metrics-* | STATS c = COUNT(*)',
      target: 'logs-*',
      sourcePin: {
        sourceCommand: 'FROM',
        projectRouting: null,
        referenceQuery: 'FROM logs-* | LIMIT 10',
      },
    });
    expect(indexExplorer).toHaveBeenCalledTimes(1);
    // The discovery pass gets what the cascade left of the budget, at least one generation.
    expect(mockGraphInvoke).toHaveBeenLastCalledWith(
      expect.objectContaining({ target: 'logs-test', maxRetries: 1 }),
      expect.anything()
    );
    expect(result.query).toBe(mockGraphOutput.query);
  });

  it('pins no routing when the current query only has other settings', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: 'FROM',
    });
    const { params } = base();

    await generateEsql({
      ...params,
      currentQuery: 'SET time_zone = "UTC"; FROM logs-* | LIMIT 10',
    });

    const { sourcePin } = (createNlToEsqlGraph as jest.Mock).mock.calls[0][0];
    expect(sourcePin.projectRouting).toBeNull();
  });

  it('leaves the routing unchecked when the current query has a routing it cannot read', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({
      strategy: 'current_query',
      resource,
      sourceCommand: 'FROM',
    });
    const { params } = base();

    await generateEsql({
      ...params,
      currentQuery: 'SET Project_Routing = "_alias:*"; FROM logs-* | LIMIT 10',
    });

    const { sourcePin } = (createNlToEsqlGraph as jest.Mock).mock.calls[0][0];
    expect(sourcePin.projectRouting).toBeUndefined();
  });

  it('lists sources and validates with the routing of the current query', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue(undefined);
    const { params } = base();

    await generateEsql({
      ...params,
      currentQuery: 'SET project_routing = "_alias:_origin"; FROM logs-*',
    });

    expect(buildServerESQLCallbacks).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:_origin' })
    );
  });

  it('validates the discovery pass without the routing, as discovery lists sources', async () => {
    const routedCallbacks = { getSources: jest.fn() };
    const unroutedCallbacks = { getSources: jest.fn() };
    (buildServerESQLCallbacks as jest.Mock)
      .mockReturnValueOnce(routedCallbacks)
      .mockReturnValueOnce(unroutedCallbacks);
    (resolveQueryTarget as jest.Mock).mockResolvedValue(undefined);
    const { params } = base();

    await generateEsql({
      ...params,
      currentQuery: 'SET project_routing = "_alias:_origin"; FROM logs-*',
    });

    expect(buildServerESQLCallbacks).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ projectRouting: expect.anything() })
    );
    expect(indexExplorer).toHaveBeenCalledTimes(1);
    const { esqlCallbacks } = (createNlToEsqlGraph as jest.Mock).mock.calls.at(-1)[0];
    expect(esqlCallbacks).toBe(unroutedCallbacks);
  });

  it('builds one set of callbacks when the current query has no routing', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue(undefined);
    const { params } = base();

    await generateEsql({ ...params, currentQuery: 'FROM logs-*' });

    expect(buildServerESQLCallbacks).toHaveBeenCalledTimes(1);
  });

  describe('with the list of sources', () => {
    const getSources = jest.fn();

    beforeEach(() => {
      getSources.mockResolvedValue([
        { name: 'logs-jan', hidden: false },
        { name: 'logs-feb', hidden: false },
      ]);
      (buildServerESQLCallbacks as jest.Mock).mockReturnValue({ getSources });
      (resolveQueryTarget as jest.Mock).mockResolvedValue({
        strategy: 'current_query',
        resource: { name: 'logs-jan', type: 'index', fields: [] },
        sourceCommand: 'FROM',
      });
    });

    afterEach(() => {
      (buildServerESQLCallbacks as jest.Mock).mockReturnValue({});
    });

    it('lets the model switch to listed sources, and keeps the current ones otherwise', async () => {
      const { params } = base();

      await generateEsql({ ...params, currentQuery: 'FROM logs-jan | LIMIT 10' });

      expect(createNlToEsqlGraph).toHaveBeenCalledTimes(1);
      expect(createNlToEsqlGraph).toHaveBeenCalledWith(
        expect.objectContaining({
          sourcePin: {
            sourceCommand: 'FROM',
            projectRouting: null,
            referenceQuery: 'FROM logs-jan | LIMIT 10',
            availableSources: ['logs-jan', 'logs-feb'],
            allowSwitch: expect.any(Function),
          },
          sourceGuidance: { target: 'logs-jan', availableSources: ['logs-feb', 'logs-jan'] },
        })
      );
      expect(resolveResourceForEsql).not.toHaveBeenCalled();
    });

    it('accepts a switch only when the instruction asks for the new data', async () => {
      const { params } = base();

      await generateEsql({ ...params, currentQuery: 'FROM logs-jan | LIMIT 10' });
      await generateEsql({
        ...params,
        nlQuery: 'same for feb',
        currentQuery: 'FROM logs-jan | LIMIT 10',
      });

      const [[onlyErrors], [sameForFeb]] = (createNlToEsqlGraph as jest.Mock).mock.calls;
      expect(onlyErrors.sourcePin.allowSwitch('logs-feb')).toBe(false);
      expect(sameForFeb.sourcePin.allowSwitch('logs-feb')).toBe(true);
    });

    it('offers and accepts only visible local sources', async () => {
      getSources.mockResolvedValue([
        { name: 'logs-jan', hidden: false },
        { name: '.kibana_1', hidden: true },
        { name: 'remote:logs-x', hidden: false },
      ]);
      const { params } = base();

      await generateEsql({ ...params, currentQuery: 'FROM logs-jan | LIMIT 10' });

      const [[{ sourcePin, sourceGuidance }]] = (createNlToEsqlGraph as jest.Mock).mock.calls;
      expect(sourcePin.availableSources).toEqual(['logs-jan']);
      expect(sourceGuidance.availableSources).toEqual(['logs-jan']);
    });

    it('does not offer a switch to Fix with AI, or for a query with subqueries', async () => {
      const { params } = base();

      await generateEsql({
        ...params,
        currentQuery: 'FROM logs-jan | LIMIT 10',
        sourceSwitching: false,
      });
      (resolveQueryTarget as jest.Mock).mockResolvedValue({
        strategy: 'current_query',
        resource: { name: 'logs-jan,logs-feb', type: 'index_pattern', fields: [] },
        sourceCommand: 'FROM',
        hasSubqueries: true,
      });
      await generateEsql({ ...params, currentQuery: 'FROM logs-jan, (FROM logs-feb)' });

      expect(getSources).not.toHaveBeenCalled();
      for (const [{ sourcePin }] of (createNlToEsqlGraph as jest.Mock).mock.calls) {
        expect(sourcePin.availableSources).toBeUndefined();
      }
    });

    it('generates again over the sources the model switched to, pinned to them', async () => {
      const switched = { name: 'logs-feb', type: 'index', fields: [] };
      (resolveResourceForEsql as jest.Mock).mockResolvedValue(switched);
      mockGraphInvoke
        .mockResolvedValueOnce({
          query: 'FROM logs-feb | STATS c = COUNT(*)',
          switchedTarget: 'logs-feb',
          currentTry: 1,
        })
        .mockResolvedValueOnce({ query: 'FROM logs-feb | STATS c = COUNT(*) BY host.name' });
      const { params } = base();

      const result = await generateEsql({
        ...params,
        nlQuery: 'same for the next month',
        currentQuery: 'FROM logs-jan | LIMIT 10',
      });

      expect(resolveResourceForEsql).toHaveBeenCalledWith(
        expect.objectContaining({ resourceName: 'logs-feb' })
      );
      expect(createNlToEsqlGraph).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sourcePin: { sourceCommand: 'FROM', projectRouting: null },
          sourceGuidance: { target: 'logs-feb' },
        })
      );
      const { resolveResource } = (createNlToEsqlGraph as jest.Mock).mock.calls[1][0];
      await expect(resolveResource('logs-feb')).resolves.toBe(switched);
      // The second pass gets the generations the first one left.
      expect(mockGraphInvoke).toHaveBeenLastCalledWith(
        expect.objectContaining({ target: 'logs-feb', maxRetries: 2 }),
        expect.anything()
      );
      expect(result.query).toBe('FROM logs-feb | STATS c = COUNT(*) BY host.name');
      expect(indexExplorer).not.toHaveBeenCalled();
    });

    it('discovers a source when the switched sources cannot be resolved', async () => {
      (resolveResourceForEsql as jest.Mock).mockRejectedValue(new Error('No resource found'));
      mockGraphInvoke.mockResolvedValueOnce({
        query: 'FROM logs-feb | LIMIT 10',
        switchedTarget: 'logs-feb',
      });
      const { params } = base();

      await generateEsql({ ...params, currentQuery: 'FROM logs-jan | LIMIT 10' });

      expect(indexExplorer).toHaveBeenCalledTimes(1);
    });

    it('fetches the sources once for the list and every validation', async () => {
      const { params } = base();

      await generateEsql({ ...params, currentQuery: 'FROM logs-jan | LIMIT 10' });
      const { esqlCallbacks } = (createNlToEsqlGraph as jest.Mock).mock.calls[0][0];
      await esqlCallbacks.getSources();
      await esqlCallbacks.getSources();

      expect(getSources).toHaveBeenCalledTimes(1);
    });
  });

  it('returns a final query whose only errors are not about its sources', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue({ strategy: 'current_query', resource });
    mockGraphInvoke.mockResolvedValueOnce({
      query: 'FROM logs-* | EVAL x = unknown_fn()',
      error: 'Unknown function [unknown_fn]',
    });
    const { params } = base();

    const result = await generateEsql({ ...params, currentQuery: 'FROM logs-* | LIMIT 10' });

    expect(indexExplorer).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        query: 'FROM logs-* | EVAL x = unknown_fn()',
        error: 'Unknown function [unknown_fn]',
      })
    );
  });

  it('falls back to the picker when the current query gives no source', async () => {
    (resolveQueryTarget as jest.Mock).mockResolvedValue(undefined);
    const { params, docInvoke } = base();

    await generateEsql({ ...params, currentQuery: 'ROW a = 1' });

    expect(indexExplorer).toHaveBeenCalledTimes(1);
    expect(docInvoke).toHaveBeenCalledTimes(1);
    expect(createNlToEsqlGraph).toHaveBeenCalledWith(
      expect.not.objectContaining({ sourcePin: expect.anything() })
    );
    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'logs-test' }),
      expect.anything()
    );
  });

  it('ignores the current query without the cascade, and when an index is given', async () => {
    const { params } = base();

    await generateEsql({ ...params, sourceResolution: undefined, currentQuery: 'FROM logs-*' });
    await generateEsql({ ...params, index: 'metrics-*', currentQuery: 'FROM logs-*' });

    expect(resolveQueryTarget).not.toHaveBeenCalled();
  });
});

describe('generateEsql — stage and diagnostics', () => {
  const logger = { debug: jest.fn() } as unknown as Logger;
  const esClient = {} as ElasticsearchClient;
  let mockGraphInvoke: jest.Mock;

  beforeEach(() => {
    mockGraphInvoke = jest.fn().mockResolvedValue(mockGraphOutput);
    (EsqlDocumentBase.load as jest.Mock).mockResolvedValue(mockDocBase);
    (createNlToEsqlGraph as jest.Mock).mockReturnValue({ invoke: mockGraphInvoke });
    (indexExplorer as jest.Mock).mockResolvedValue({ resources: [{ name: 'logs-test' }] });
    (loadDocumentation as jest.Mock).mockResolvedValue({
      getDocContent: jest.fn().mockReturnValue(''),
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reports the number of generations as attempts', async () => {
    const { model } = createMockModel();
    mockGraphInvoke.mockResolvedValue({ ...mockGraphOutput, currentTry: 3 });

    const result = await generateEsql({ nlQuery: 'count log lines', model, esClient, logger });

    expect(result.pipelineDiagnostics).toEqual({ attempts: 3 });
  });

  it('keeps the message and adds the cause and the generation stage when the graph fails', async () => {
    const { model } = createMockModel();
    const cause = new Error('model unavailable');
    mockGraphInvoke.mockRejectedValue(cause);

    const error = await generateEsql({ nlQuery: 'count log lines', model, esClient, logger }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(GenerateEsqlError);
    expect(error).toMatchObject({
      message: 'Could not generate ESQL query: model unavailable',
      stage: 'generation',
      cause,
    });
  });

  it('reports the selection stage when the source picker fails', async () => {
    const { model } = createMockModel();
    const cause = new Error('picker failed');
    (indexExplorer as jest.Mock).mockRejectedValue(cause);

    const error = await generateEsql({ nlQuery: 'count log lines', model, esClient, logger }).catch(
      (e: unknown) => e
    );

    expect(error).toMatchObject({
      message: 'Could not generate ESQL query: picker failed',
      stage: 'selection',
      cause,
    });
    expect(mockGraphInvoke).not.toHaveBeenCalled();
  });

  it('rethrows GenerateEsqlNoDataError unchanged when the picker chooses nothing', async () => {
    const { model } = createMockModel();
    (indexExplorer as jest.Mock).mockResolvedValue({ resources: [] });

    const error = await generateEsql({ nlQuery: 'count log lines', model, esClient, logger }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(GenerateEsqlNoDataError);
    expect(error).toMatchObject({ code: 'NO_DATA' });
  });

  describe('with the sources of the current query', () => {
    const generate = () =>
      generateEsql({
        nlQuery: 'count log lines',
        model: createMockModel().model,
        esClient,
        logger,
        sourceResolution: 'cascade',
        currentQuery: 'FROM logs-* | LIMIT 10',
      });
    // The current-query run uses up its tries on a query that reads other sources.
    const breakPinOnce = () => {
      mockGraphInvoke.mockResolvedValueOnce({ ...mockGraphOutput, currentTry: 3 });
      (checkSourcePin as jest.Mock).mockReturnValueOnce({ status: 'invalid', error: 'pin' });
    };

    beforeEach(() => {
      (resolveQueryTarget as jest.Mock).mockResolvedValue({
        strategy: 'current_query',
        resource: { name: 'logs-*', type: 'index_pattern', fields: [] },
      });
    });

    it('reports the attempts of the current-query run', async () => {
      mockGraphInvoke.mockResolvedValue({ ...mockGraphOutput, currentTry: 2 });

      const result = await generate();

      expect(indexExplorer).not.toHaveBeenCalled();
      expect(result.pipelineDiagnostics).toEqual({ attempts: 2 });
    });

    it('sums the attempts over the current-query and picker runs', async () => {
      breakPinOnce();
      mockGraphInvoke.mockResolvedValueOnce({ ...mockGraphOutput, currentTry: 1 });

      const result = await generate();

      expect(indexExplorer).toHaveBeenCalledTimes(1);
      expect(result.pipelineDiagnostics).toEqual({ attempts: 4 });
    });

    it('reports the generation stage when the current-query run fails', async () => {
      mockGraphInvoke.mockRejectedValue(new Error('model unavailable'));

      await expect(generate()).rejects.toMatchObject({ stage: 'generation' });
      expect(indexExplorer).not.toHaveBeenCalled();
    });

    it('reports the selection stage when the picker fails after the current-query run', async () => {
      breakPinOnce();
      (indexExplorer as jest.Mock).mockRejectedValue(new Error('picker failed'));

      await expect(generate()).rejects.toMatchObject({ stage: 'selection' });
      expect(mockGraphInvoke).toHaveBeenCalledTimes(1);
    });
  });
});
