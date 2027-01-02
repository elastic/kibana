/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import { ToolResultType } from '@kbn/agent-builder-common';
import type { CoreSetup } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { RetrieveDocumentationResultDoc } from '@kbn/llm-tasks-plugin/server';
import type { LlmTasksPluginStart } from '@kbn/llm-tasks-plugin/server';
import {
  resolveDefaultInferenceIdFromInferenceGet,
  resolveInstalledProductDocInferenceId,
} from '@kbn/product-doc-common';
import type { AgentBuilderPlatformPluginStart, PluginStartDependencies } from '../types';
import type { ElasticDocsClient } from './elastic_docs/client';

const productDocumentationSchema = lazySchema(() =>
  z.object({
    query: z
      .string()
      .min(1)
      .max(500)
      .describe(
        'Search query to retrieve documentation about Elastic products. Rewritten in English to best match the documentation content.'
      ),
    product: z
      .enum(['kibana', 'elasticsearch', 'observability', 'security'])
      .optional()
      .describe('Product to filter by: "kibana", "elasticsearch", "observability", or "security"'),
    max: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .default(3)
      .describe('Maximum number of documents to return. Defaults to 3.'),
  })
);

// Path to GenAI Settings within the management app
const GENAI_SETTINGS_APP_PATH = '/app/management/ai/genAiSettings';

/**
 * Searches the public Elastic documentation at elastic.co/docs when `elasticDocs` is given and
 * enabled, and the locally installed product documentation otherwise or when the public docs
 * cannot be reached. The local documentation covers four products and has to be installed from
 * GenAI Settings; the public documentation covers everything and needs no installation.
 */
export const productDocumentationTool = (
  coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>,
  elasticDocs?: ElasticDocsClient
): BuiltinToolDefinition<typeof productDocumentationSchema> => {
  let startServicesPromise:
    | ReturnType<
        CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>['getStartServices']
      >
    | undefined;
  const getStartServices = () => {
    if (!startServicesPromise) {
      startServicesPromise = coreSetup.getStartServices();
    }
    return startServicesPromise;
  };

  const getLlmTasks = async (): Promise<LlmTasksPluginStart | undefined> => {
    const [, plugins] = await getStartServices();
    return plugins?.llmTasks;
  };

  const getDefaultInferenceId = async () => {
    const [coreStart] = await getStartServices();
    return resolveDefaultInferenceIdFromInferenceGet(() =>
      coreStart.elasticsearch.client.asInternalUser.inference.get({})
    );
  };

  const searchRemote = async ({
    query,
    product,
    max,
    logger,
  }: {
    query: string;
    product?: string;
    max: number;
    logger: Logger;
  }) => {
    if (!elasticDocs?.isEnabled()) {
      return { kind: 'skipped' as const };
    }
    // The product only steers the ranking: the API's `product=` filter is a hard filter and
    // would drop pages that are not tagged with that product.
    const result = await elasticDocs.search({
      query: product ? `${query} ${product}` : query,
      size: max,
    });
    if (result.kind !== 'ok') {
      logger.debug(
        `Online Elastic documentation unavailable (${result.kind}), using the local product documentation`
      );
      return { kind: 'unreachable' as const };
    }
    if (result.value.hits.length === 0) {
      return {
        kind: 'answered' as const,
        results: [
          createErrorResult({
            message: 'No documentation found for the given query.',
            metadata: { query, product: product || 'all' },
          }),
        ],
      };
    }
    return {
      kind: 'answered' as const,
      results: result.value.hits.map((hit) => ({
        type: ToolResultType.other,
        data: {
          reference: { url: hit.url, title: hit.title },
          // The page is not included, only its summary.
          partial: true,
          source: 'elastic.co',
          content: { title: hit.title, url: hit.url, content: hit.summary, summarized: true },
        },
      })),
    };
  };

  const baseTool: BuiltinToolDefinition<typeof productDocumentationSchema> = {
    id: platformCoreTools.productDocumentation,
    type: ToolType.builtin,
    description: `Search and retrieve documentation about Elastic products (Elasticsearch, Kibana, Elastic Security, Elastic Observability, Elastic Cloud, integrations and more). Each result has a "source". Results with source "elastic.co" are short summaries of a page of the current public documentation: read the full page with ${platformCoreTools.elasticDocsGetDocument} using the result's url when the summary is not enough. For REST API endpoints use ${platformCoreTools.elasticApiReference}.`,
    annotations: {
      title: 'Search Elastic Product Documentation',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    schema: productDocumentationSchema,
    handler: async ({ query, product, max = 3 }, { modelProvider, logger, request }) => {
      const remote = await searchRemote({ query, product, max, logger });
      if (remote.kind === 'answered') {
        return { results: remote.results };
      }
      const onlineDocsUnreachable = remote.kind === 'unreachable';

      const llmTasks = await getLlmTasks();
      if (!llmTasks) {
        return {
          results: [
            createErrorResult({
              message:
                'Product documentation tool is not available. LlmTasks plugin is not available.',
            }),
          ],
        };
      }

      const inferenceId = await resolveInstalledProductDocInferenceId({
        getDefaultInferenceId,
        isDocumentationAvailable: (candidateInferenceId) =>
          llmTasks.retrieveDocumentationAvailable({ inferenceId: candidateInferenceId }),
      });
      if (!inferenceId) {
        const basePath = coreSetup.http.basePath.get(request);
        const settingsUrl = `${basePath}${GENAI_SETTINGS_APP_PATH}`;

        return {
          results: [
            createErrorResult({
              message: `Product documentation is not installed.${
                onlineDocsUnreachable
                  ? ' The online Elastic documentation could not be reached.'
                  : ''
              } To use this tool, please install Elastic documentation from the GenAI Settings page: ${settingsUrl}. Do not perform any other tool calls, and provide the user with a link to install the documentation.`,
              metadata: {
                settingsUrl,
              },
            }),
          ],
        };
      }

      try {
        const model = await modelProvider.getDefaultModel();
        const connector = model.connector;

        const result = await llmTasks.retrieveDocumentation({
          searchTerm: query,
          products: product ? [product as any] : undefined,
          max,
          connectorId: connector.connectorId,
          request,
          inferenceId,
        });

        if (!result.success || result.documents.length === 0) {
          return {
            results: [
              createErrorResult({
                message: 'No documentation found for the given query.',
                metadata: {
                  query,
                  product: product || 'all',
                },
              }),
            ],
          };
        }

        return {
          results: result.documents.map((doc: RetrieveDocumentationResultDoc) => ({
            type: ToolResultType.other,
            data: {
              reference: {
                url: doc.url,
                title: doc.title,
              },
              partial: doc.summarized,
              source: 'local',
              content: {
                title: doc.title,
                url: doc.url,
                content: doc.content,
                summarized: doc.summarized,
              },
            },
          })),
        };
      } catch (error) {
        logger.error(`Error retrieving product documentation: ${error.message}`);
        return {
          results: [
            createErrorResult({
              message: `Failed to retrieve product documentation: ${error.message}`,
            }),
          ],
        };
      }
    },
    tags: [],
    // Tool is always available - handler will check if docs are installed and provide guidance
    availability: {
      cacheMode: 'global',
      handler: async () => {
        return { status: 'available' };
      },
    },
  };

  return baseTool;
};
