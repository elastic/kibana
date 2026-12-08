/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { listSearchSources } from '@kbn/agent-builder-genai-utils';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';

const listIndicesSchema = z.object({
  pattern: z
    .string()
    .default('*')
    .describe(
      `Index pattern to match Elasticsearch indices, aliases, datastreams, and ES|QL view names.
      - Correct examples: '.logs-*', '*data*', 'metrics-prod-*', 'my-specific-index', '*'
      - Should only be used if you are certain of a specific index pattern to filter on. *Do not try to guess*.
      - Defaults to '*' to match all indices.`
    ),
});

export const listIndicesTool = (): BuiltinToolDefinition<typeof listIndicesSchema> => {
  return {
    id: platformCoreTools.listIndices,
    type: ToolType.builtin,
    description: `List the indices, aliases, datastreams, ES|QL views, and external ES|QL datasets from the Elasticsearch cluster.

The 'pattern' optional parameter is an index pattern which can be used to filter resources.
This parameter should only be used when you already know of a specific pattern to filter on,
e.g. if the user provided one. Otherwise, do not try to invent or guess a pattern.

ES|QL views and datasets are not indices. They can only be queried with ES|QL ("FROM <name>");
they do not support _search. A view name that is absent from the indices list can still be a
valid ES|QL source — check the views list before reporting that a name was not found.`,
    annotations: {
      title: 'List Indices, aliases, datastreams, ES|QL views, and Data Sources',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    schema: listIndicesSchema,
    handler: async ({ pattern }, { esClient, logger }) => {
      logger.debug(`list indices tool called with pattern: ${pattern}`);
      const {
        indices,
        data_streams: dataStreams,
        aliases,
        datasets,
        views,
        warnings,
      } = await listSearchSources({
        pattern,
        includeHidden: false,
        excludeIndicesRepresentedAsAlias: false,
        excludeIndicesRepresentedAsDatastream: true,
        includeDatasets: true,
        includeViews: true,
        esClient: esClient.asCurrentUser,
      });

      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              indices: indices.map((index) => ({ name: index.name })),
              aliases: aliases.map((alias) => ({ name: alias.name, indices: alias.indices })),
              data_streams: dataStreams.map((ds) => ({ name: ds.name, indices: ds.indices })),
              datasets: datasets.map((dataset) => ({
                name: dataset.name,
                data_source: dataset.data_source,
                resource: dataset.resource,
                ...(dataset.settings ? { settings: dataset.settings } : {}),
                ...(dataset.mappings ? { mappings: dataset.mappings } : {}),
              })),
              views: views.map((view) => ({
                name: view.name,
                query: view.query,
                ...(view.description ? { description: view.description } : {}),
              })),
              warnings,
            },
          },
        ],
      };
    },
    tags: [],
  };
};
