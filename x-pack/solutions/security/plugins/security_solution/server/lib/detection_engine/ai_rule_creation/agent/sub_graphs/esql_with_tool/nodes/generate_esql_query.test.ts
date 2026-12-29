/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import {
  generateEsql,
  GenerateEsqlNoDataError,
  indexExplorer,
  listSearchSources,
} from '@kbn/agent-builder-genai-utils';
import { EsResourceType } from '@kbn/agent-builder-common';
import type { RuleCreationState } from '../../../state';
import { generateEsqlQueryNode } from './generate_esql_query';

jest.mock('@kbn/agent-builder-genai-utils', () => {
  const actual = jest.requireActual('@kbn/agent-builder-genai-utils');
  return {
    ...actual,
    generateEsql: jest.fn(),
    indexExplorer: jest.fn(),
    listSearchSources: jest.fn(),
  };
});

const generateEsqlMock = generateEsql as jest.MockedFunction<typeof generateEsql>;
const indexExplorerMock = indexExplorer as jest.MockedFunction<typeof indexExplorer>;
const listSearchSourcesMock = listSearchSources as jest.MockedFunction<typeof listSearchSources>;

const PICK = 'logs-endpoint.events.process-default';
const pickIndex = (name: string) =>
  indexExplorerMock.mockResolvedValue({
    resources: [{ type: EsResourceType.dataStream, name, reason: 'match' }],
  });
const sources = (names: string[]) =>
  ({
    indices: [],
    aliases: [],
    data_streams: names.map((name) => ({ type: EsResourceType.dataStream, name, indices: [] })),
  }) as unknown as Awaited<ReturnType<typeof listSearchSources>>;
const existing = (names: string[]) => listSearchSourcesMock.mockResolvedValue(sources(names));

const createState = (): RuleCreationState => ({
  userQuery: 'detect Langflow refresh requests with cross-origin credentials',
  context: undefined,
  rule: {},
  errors: [],
  warnings: [],
  rejectionReason: undefined,
  rejectionMessage: undefined,
});

const createNode = () =>
  generateEsqlQueryNode({
    model: {} as InferenceChatModel,
    esClient: {} as ElasticsearchClient,
    connectorId: 'connector-id',
    inference: {
      getClient: () => ({ getConnectorById: jest.fn().mockResolvedValue({}) }),
    } as unknown as InferenceServerStart,
    logger: loggingSystemMock.createLogger(),
    request: {} as KibanaRequest,
  });

describe('generateEsqlQueryNode', () => {
  beforeEach(() => {
    generateEsqlMock.mockReset();
    pickIndex(PICK);
    existing([PICK]);
  });

  it('sets the generated query on the rule when it reads from an index', async () => {
    const query = 'FROM logs-* METADATA _id, _index, _version | WHERE event.action == "login"';
    generateEsqlMock.mockResolvedValue({ query });

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual(
      expect.objectContaining({ rule: { query, language: 'esql', type: 'esql' } })
    );
    expect(result.rejectionReason).toBeUndefined();
  });

  it('generates the query over the index it picked', async () => {
    generateEsqlMock.mockResolvedValue({ query: `FROM ${PICK} | LIMIT 1` });

    const node = await createNode();
    await node(createState());

    expect(generateEsqlMock).toHaveBeenCalledWith(expect.objectContaining({ index: PICK }));
  });

  it('rejects with NO_DATA without generating when the model invents an index', async () => {
    pickIndex('logs-aws.cloudtrail-default');
    existing([]);

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual({
      rejectionReason: { code: 'NO_DATA', message: expect.any(String) },
    });
    expect(generateEsqlMock).not.toHaveBeenCalled();
  });

  it('rejects as INVALID_OUTPUT when the query reads an index other than the pick that does not exist', async () => {
    const query =
      'FROM logs-aws.cloudtrail-default | WHERE event.provider == "signin.amazonaws.com"';
    generateEsqlMock.mockResolvedValue({ query });
    listSearchSourcesMock.mockImplementation(async ({ pattern }) =>
      sources(pattern === PICK ? [PICK] : [])
    );

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual({
      rejectionReason: {
        code: 'INVALID_OUTPUT',
        message: 'The generated ES|QL query reads from no existing index',
        details: query,
      },
    });
  });

  it('rejects with NO_DATA without generating when no index fits', async () => {
    indexExplorerMock.mockResolvedValue({ resources: [] });

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual({
      rejectionReason: { code: 'NO_DATA', message: expect.any(String) },
    });
    expect(generateEsqlMock).not.toHaveBeenCalled();
  });

  it('rejects with NO_DATA when the generated query reads from no index', async () => {
    const query =
      'ROW status = "No suitable index was found in the supplied context. No rule was generated."';
    generateEsqlMock.mockResolvedValue({ query });

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual({
      rejectionReason: {
        code: 'NO_DATA',
        message: 'The generated ES|QL query does not read from any index',
        details: query,
      },
    });
  });

  it('rejects with NO_DATA when index discovery finds no index', async () => {
    generateEsqlMock.mockRejectedValue(new GenerateEsqlNoDataError('No index found'));

    const node = await createNode();
    const result = await node(createState());

    expect(result).toEqual({
      rejectionReason: { code: 'NO_DATA', message: 'No index found' },
    });
  });
});
