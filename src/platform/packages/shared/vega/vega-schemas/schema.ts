/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, displayName, description, searchFilter, lazySchema } from '@kbn/zod';
import { asCodeFilterSchema } from '@kbn/as-code-filters-schema';
import { asCodeQuerySchema, getAsCodeTagsSchema } from '@kbn/as-code-shared-schemas';
import {
  serializedTimeRangeSchema,
  serializedTitlesSchema,
} from '@kbn/presentation-publishing-schemas';
import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';

export const vegaSpecSchema = lazySchema(() =>
  z
    .discriminatedUnion('format', [
      z
        .object({
          format: z.literal('hjson'),
          value: z.string().min(1).max(VEGA_MAX_SPEC_LENGTH).meta({
            description:
              'The Vega or Vega-Lite specification in HJSON format. Comments and unquoted keys are preserved.',
          }),
        })
        .meta({ title: 'HJSON spec' }),
      z
        .object({
          format: z.literal('json'),
          value: z.looseObject({}).meta({
            description: 'The Vega or Vega-Lite specification as a JSON object.',
          }),
        })
        .meta({ title: 'JSON spec' }),
    ])
    .meta({
      id: 'kbn-vega-spec',
      title: 'Vega spec',
      description:
        'The Vega or Vega-Lite specification. Use `{ "format": "hjson", "value": "<hjson-string>" }` for HJSON (comments and unquoted keys are preserved) or `{ "format": "json", "value": { ... } }` for a JSON object.',
    })
);

/** A Vega panel or library item spec: an HJSON string or a JSON object. */
export type VegaSpec = z.output<typeof vegaSpecSchema>;

// TODO: Remove the expression override once the shared query schema is bounded (https://github.com/elastic/kibana/issues/299890)
export const vegaQuerySchema = asCodeQuerySchema
  .extend({
    expression: searchFilter({ maxLength: 1_000_000 }).meta({
      description: 'A query expression in KQL or Lucene syntax.',
    }),
  })
  .optional();

export const vegaFiltersSchema = lazySchema(() =>
  z.array(asCodeFilterSchema).max(VEGA_MAX_FILTERS).optional()
);

/**
 * The by-value `vega` panel config without drilldowns, which the Vega plugin adds when it registers
 * the panel schema.
 */
export const vegaByValuePanelSchema = lazySchema(() =>
  z.object({
    ...serializedTitlesSchema.shape,
    ...serializedTimeRangeSchema.shape,
    query: vegaQuerySchema.meta({
      description:
        'Panel-level KQL or Lucene query. Applied together with the dashboard query to Elasticsearch and ES|QL data sources that use `%context%: true`, and to Elasticsearch data sources that use `%dashboard_context-*%` placeholders.',
    }),
    filters: vegaFiltersSchema.meta({
      description:
        'Panel-level filters. Applied together with the dashboard filters to Elasticsearch and ES|QL data sources that use `%context%: true`, and to Elasticsearch data sources that use `%dashboard_context-*%` placeholders.',
    }),
    spec: vegaSpecSchema,
  })
);

export type VegaByValuePanelState = z.output<typeof vegaByValuePanelSchema>;

export const vegaLibraryItemSchema = z
  .object({
    title: displayName().meta({ description: 'The Vega library item title.' }),
    description: description()
      .optional()
      .meta({ description: 'A short description of the Vega library item.' }),
    spec: vegaSpecSchema,
    tags: getAsCodeTagsSchema().optional(),
    query: vegaQuerySchema.meta({
      description:
        'KQL or Lucene query. Applied together with the dashboard query to Elasticsearch and ES|QL data sources that use `%context%: true`, and to Elasticsearch data sources that use `%dashboard_context-*%` placeholders.',
    }),
    filters: vegaFiltersSchema.meta({
      description:
        'Filters. Applied together with the dashboard filters to Elasticsearch and ES|QL data sources that use `%context%: true`, and to Elasticsearch data sources that use `%dashboard_context-*%` placeholders.',
    }),
  })
  .strict();

export type VegaLibraryItemState = z.output<typeof vegaLibraryItemSchema>;
