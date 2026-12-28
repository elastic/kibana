/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import type { EsqlCell } from '../lib/grounding/queries/run_esql_query';

type EsqlAnswer = Record<string, unknown> | Error;

/** An ES|QL response of named, typed columns and the given rows. */
export const tableOf = (
  columns: Array<[name: string, type: string]>,
  ...values: EsqlCell[][]
): { columns: Array<{ name: string; type: string }>; values: EsqlCell[][] } => ({
  columns: columns.map(([name, type]) => ({ name, type })),
  values,
});

/** The error Elasticsearch answers a query with that names a column it does not have. */
export const verificationError = (): Error =>
  new errors.ResponseError({
    statusCode: 400,
    body: { error: { type: 'verification_exception', reason: 'Unknown column [x]' } },
    headers: {},
    warnings: [],
    meta: {} as never,
  });

/**
 * A client that answers each ES|QL query with what `answer` returns for its text: a response
 * object, or an error, which is thrown. Every query it was asked is in `queries`.
 */
export const createEsqlClient = (
  answer: (query: string) => EsqlAnswer
): {
  esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  queries: string[];
} => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const queries: string[] = [];
  esClient.esql.query.mockImplementation((async ({ query }: { query: string }) => {
    queries.push(query);
    const response = answer(query);
    if (response instanceof Error) throw response;
    return response;
  }) as never);
  return { esClient, queries };
};
