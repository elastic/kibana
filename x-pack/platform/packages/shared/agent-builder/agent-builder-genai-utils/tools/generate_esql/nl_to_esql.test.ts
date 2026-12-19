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

jest.mock('./graph', () => ({
  createNlToEsqlGraph: jest.fn(),
  requestDocumentationSchema: {},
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
import { createNlToEsqlGraph } from './graph';
import { indexExplorer } from '../index_explorer';
import { loadDocumentation } from './documentation';
import { generateEsql, DEFAULT_EXECUTION_TIMEOUT_MS, GenerateEsqlNoDataError } from './nl_to_esql';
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
});
