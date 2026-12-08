/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { platformCoreTools, ToolResultType, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import type { ElasticDocsClient, ElasticDocsResult } from './client';

const annotations = (title: string) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  // These tools read from www.elastic.co, outside the deployment.
  openWorldHint: true,
});

const DISABLED_MESSAGE =
  'Reading the public Elastic documentation is disabled on this deployment (xpack.agentBuilderPlatform.elasticDocs.enabled).';

/** The tool is hidden, instead of failing every call, when the deployment turns the remote off. */
const availableWhenEnabled = (
  client: ElasticDocsClient
): BuiltinToolDefinition['availability'] => ({
  cacheMode: 'global',
  handler: () =>
    client.isEnabled()
      ? { status: 'available' }
      : { status: 'unavailable', reason: DISABLED_MESSAGE },
});

/** Maps the client's failure kinds to the error a model can act on. */
const failureResult = (
  result: Exclude<ElasticDocsResult<unknown>, { kind: 'ok' }>,
  notFoundMessage: string
) => {
  switch (result.kind) {
    case 'disabled':
      return createErrorResult({ message: DISABLED_MESSAGE });
    case 'not_found':
      return createErrorResult({ message: notFoundMessage });
    case 'invalid_input':
      return createErrorResult({ message: result.reason });
    case 'unavailable':
      return createErrorResult({
        message: `The Elastic documentation service could not be reached (${result.reason}). Do not retry; answer from what you already know and say the documentation could not be checked.`,
      });
  }
};

const searchSchema = lazySchema(() =>
  z.object({
    query: z
      .string()
      .min(1)
      .max(500)
      .describe(
        'What to look for, in English. Natural language works best, for example "how to set up cross-cluster replication".'
      ),
    product: z
      .string()
      .max(100)
      .optional()
      .describe(
        'Optional product id to narrow the search, such as "elasticsearch", "kibana", "observability", "logstash", "beats" or "integrations".'
      ),
    max: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .default(5)
      .describe('Maximum results. Default 5.'),
  })
);

export const elasticDocsSearchTool = ({
  client,
  fallbackTool,
}: {
  client: ElasticDocsClient;
  /** Used when the public docs are turned off or cannot be reached. */
  fallbackTool: BuiltinToolDefinition<any>;
}): BuiltinToolDefinition<typeof searchSchema> => ({
  id: platformCoreTools.elasticDocsSearch,
  type: ToolType.builtin,
  description: `Search the current public Elastic documentation at elastic.co/docs (Elasticsearch, Kibana, Elastic Observability, Elastic Security, Elastic Cloud, integrations and more). Prefer this over ${platformCoreTools.productDocumentation} whenever it is available. It returns page titles, URLs, summaries and where each page sits in the docs. Read a full page with ${platformCoreTools.elasticDocsGetDocument}. For REST API endpoints use ${platformCoreTools.elasticApiReference}.`,
  annotations: annotations('Search Elastic Documentation'),
  schema: searchSchema,
  tags: [],
  handler: async ({ query, product, max = 5 }, context) => {
    const result = await client.search({ query, product, size: max });

    if (result.kind === 'ok') {
      if (result.value.hits.length === 0) {
        return {
          results: [
            createErrorResult({
              message: 'No documentation found for the given query.',
              metadata: { query, product: product ?? 'all' },
            }),
          ],
        };
      }
      return {
        results: result.value.hits.map((hit) => ({
          type: ToolResultType.other,
          data: {
            reference: { url: hit.url, title: hit.title },
            source: 'elastic.co/docs',
            content: {
              title: hit.title,
              url: hit.url,
              summary: hit.summary,
              breadcrumbs: hit.breadcrumbs,
              product: hit.product,
              lastUpdated: hit.lastUpdated,
            },
          },
        })),
      };
    }

    context.logger.debug(
      `Elastic docs search unavailable (${result.kind}), using the local product documentation`
    );
    return fallbackTool.handler(
      {
        query,
        // The local product documentation knows four products.
        product: ['kibana', 'elasticsearch', 'observability', 'security'].includes(product ?? '')
          ? product
          : undefined,
        max,
      },
      context
    );
  },
});

const getDocumentSchema = lazySchema(() =>
  z.object({
    url: z
      .string()
      .min(1)
      .max(2048)
      .describe(
        'URL or path of a documentation page, as returned by a documentation search, for example "/docs/solutions/search".'
      ),
  })
);

export const elasticDocsGetDocumentTool = ({
  client,
}: {
  client: ElasticDocsClient;
}): BuiltinToolDefinition<typeof getDocumentSchema> => ({
  id: platformCoreTools.elasticDocsGetDocument,
  type: ToolType.builtin,
  description: `Read one page of the public Elastic documentation as Markdown, including its title, description and the products it covers. Use it on a URL returned by ${platformCoreTools.elasticDocsSearch}. Long pages are cut and marked as truncated.`,
  annotations: annotations('Read an Elastic Documentation Page'),
  schema: getDocumentSchema,
  tags: [],
  availability: availableWhenEnabled(client),
  handler: async ({ url }) => {
    const result = await client.getPage(url);
    if (result.kind !== 'ok') {
      return {
        results: [failureResult(result, `No documentation page was found at "${url}".`)],
      };
    }
    const page = result.value;
    return {
      results: [
        {
          type: ToolResultType.other,
          data: {
            reference: { url: page.url, title: page.title ?? page.url },
            partial: page.truncated,
            source: 'elastic.co/docs',
            content: {
              title: page.title,
              url: page.url,
              description: page.description,
              products: page.products,
              truncated: page.truncated,
              content: page.content,
            },
          },
        },
      ],
    };
  },
});

const apiReferenceSchema = lazySchema(() =>
  z.object({
    api: z
      .string()
      .min(1)
      .max(100)
      .describe(
        'The API to look in: "elasticsearch", "kibana", "elasticsearch-serverless", "kibana-serverless", "cloud", "cloud-serverless", "cloud-enterprise" or "logstash".'
      ),
    query: z
      .string()
      .max(500)
      .optional()
      .describe(
        'Search words, a route such as "GET /_cluster/health", or a field name. End a field name with a dot, such as "retriever.", to list its child fields.'
      ),
    endpoint: z
      .string()
      .max(500)
      .optional()
      .describe('An exact request such as "GET /my-index/_search". Use instead of query.'),
    operationId: z
      .string()
      .max(200)
      .optional()
      .describe(
        'Read one operation in full, using an operationId from an earlier search. Overrides query and endpoint.'
      ),
    version: z
      .string()
      .max(20)
      .optional()
      .describe('"main" or a major version such as "9". Defaults to the current version.'),
    max: z
      .number()
      .int()
      .min(1)
      .max(20)
      .optional()
      .default(5)
      .describe('Maximum results. Default 5.'),
  })
);

export const elasticApiReferenceTool = ({
  client,
}: {
  client: ElasticDocsClient;
}): BuiltinToolDefinition<typeof apiReferenceSchema> => ({
  id: platformCoreTools.elasticApiReference,
  type: ToolType.builtin,
  description:
    'Look up REST API operations in the public Elastic API reference: Elasticsearch, Kibana, Elastic Cloud, Logstash and others. Search by task, route or field name, or pass an operationId to read one operation with its parameters and request and response fields. Use it when you need the exact endpoint, parameters or body of an API call.',
  annotations: annotations('Look up Elastic API Operations'),
  schema: apiReferenceSchema,
  tags: [],
  availability: availableWhenEnabled(client),
  handler: async ({ api, query, endpoint, operationId, version, max = 5 }) => {
    if (operationId) {
      const detail = await client.getOperation({
        api,
        operationId,
        version,
        includeBody: false,
      });
      if (detail.kind !== 'ok') {
        return {
          results: [
            failureResult(
              detail,
              `No operation "${operationId}" was found in the "${api}" API. Search for it first.`
            ),
          ],
        };
      }
      const { operation, versions, fields } = detail.value;
      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              reference: { url: operation.url, title: operation.title },
              source: 'elastic.co/docs',
              content: { operation, versions, fields },
            },
          },
        ],
      };
    }

    if (!query && !endpoint) {
      return {
        results: [createErrorResult({ message: 'Pass a query, an endpoint or an operationId.' })],
      };
    }
    const search = await client.searchOperations({ api, query, endpoint, version, size: max });
    if (search.kind !== 'ok') {
      return {
        results: [failureResult(search, `The "${api}" API was not found.`)],
      };
    }
    if (search.value.results.length === 0) {
      return {
        results: [
          createErrorResult({
            message: 'No API operations matched.',
            metadata: { api, query, endpoint },
          }),
        ],
      };
    }
    return {
      results: search.value.results.map(({ operation, score }) => ({
        type: ToolResultType.other,
        data: {
          reference: { url: operation.url, title: operation.title },
          source: 'elastic.co/docs',
          content: { ...operation, score },
        },
      })),
    };
  },
});
