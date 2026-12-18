/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { asCodeFilterSchema } from '@kbn/as-code-filters-schema';
import { asCodeQuerySchema } from '@kbn/as-code-shared-schemas';
import { ESQLVariableType } from '@kbn/esql-types';
import { MAX_VEGA_SPEC_LENGTH, toQueryList } from '@kbn/agent-builder-visualizations-common';
import {
  CUSTOM_CONTENT_MAX_ESQL_QUERIES,
  CUSTOM_CONTENT_MAX_ESQL_QUERY_LENGTH,
  CUSTOM_CONTENT_MAX_TEMPLATE_SCHEMA_LENGTH,
  CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
  CUSTOM_CONTENT_MIN_HEIGHT,
  CUSTOM_CONTENT_MAX_HEIGHT,
  CUSTOM_CONTENT_SCRIPT_PATTERN,
  ESQL_QUERIES_TOTAL_LENGTH_MESSAGE,
  fitsEsqlQueriesTotalLength,
} from '@kbn/custom-content-common';

export { MAX_VEGA_SPEC_LENGTH };

/** The same budget Cases applies to copied Lens attributes. */
const MAX_EMBEDDABLE_CONFIG_LENGTH = 200_000;

const timeRangeSchema = z.object({
  from: z.string().max(256),
  to: z.string().max(256),
});

const getSharedFields = () => ({
  time_range: timeRangeSchema.optional(),
  context: z
    .object({
      query: asCodeQuerySchema.extend({ expression: z.string().max(10_000) }).optional(),
      filters: z.array(asCodeFilterSchema).max(100).optional(),
      dashboard_attachment_id: z.string().max(512).optional(),
      panel_id: z.string().max(256).optional(),
      draft: z.string().max(128).optional(),
      controls: z
        .array(z.record(z.string().max(256), z.unknown()))
        .max(100)
        .optional(),
      esql_variables: z
        .array(
          z.object({
            key: z.string().max(256),
            value: z.union([
              z.string().max(1024),
              z.number(),
              z.array(z.union([z.string().max(1024), z.number()])).max(1000),
            ]),
            type: z.enum(ESQLVariableType),
          })
        )
        .max(100)
        .optional(),
      is_approximate: z.boolean().optional(),
      project_routing: z.string().max(1024).optional(),
    })
    .optional(),
  request_id: z.string().max(256).optional(),
});

/**
 * A Lens or Vega payload. `renderer` is optional because attachments predating the
 * discriminator are Lens; `esql` is absent for a Lens chart copied from a data view.
 */
const chartVisualizationSchema = lazySchema(() =>
  z
    .object({
      // Optional for backwards compatibility: attachments created before the Vega
      // renderer existed have no `renderer` field and are implicitly Lens.
      renderer: z.enum(['lens', 'vega']).optional(),
      query: z.string().max(2048),
      visualization: z.record(z.string().max(1024), z.unknown()),
      chart_type: z.string().max(256).optional(),
      esql: z.string().max(4096).optional(),
      panel_settings: z.record(z.string().max(256), z.unknown()).optional(),
      ...getSharedFields(),
    })
    .check((ctx) => {
      if (ctx.value.renderer !== 'vega') {
        return;
      }
      const spec = (ctx.value.visualization as { spec?: unknown }).spec;
      if (typeof spec !== 'string' || spec.length === 0) {
        ctx.issues.push({
          code: 'custom',
          message: 'Vega visualizations must provide visualization.spec',
          input: ctx.value,
        });
      } else if (spec.length > MAX_VEGA_SPEC_LENGTH) {
        ctx.issues.push({
          code: 'custom',
          message: `Vega visualization.spec must be at most ${MAX_VEGA_SPEC_LENGTH} characters`,
          input: ctx.value,
        });
      }
    })
);

/**
 * A custom content payload: an LLM-authored HTML/Liquid template. The sandbox and DOMPurify
 * are what make it safe at render time; rejecting scripts and oversized markup here keeps the
 * stored payload clean too, matching what the dashboard generation path enforces.
 */
const customContentVisualizationSchema = lazySchema(() =>
  z.object({
    renderer: z.literal('custom_content'),
    query: z.string().max(2048),
    visualization: z.object({
      template: z
        .string()
        .max(CUSTOM_CONTENT_MAX_TEMPLATE_SCHEMA_LENGTH)
        .refine(
          (template) => Buffer.byteLength(template, 'utf8') <= CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
          {
            message: `template must be at most ${CUSTOM_CONTENT_MAX_TEMPLATE_BYTES} bytes`,
          }
        )
        .refine((template) => !CUSTOM_CONTENT_SCRIPT_PATTERN.test(template), {
          message: 'template must not contain a <script> tag',
        }),
      title: z.string().max(256).optional(),
      height: z
        .number()
        .int()
        .min(CUSTOM_CONTENT_MIN_HEIGHT)
        .max(CUSTOM_CONTENT_MAX_HEIGHT)
        .optional(),
    }),
    // A custom content panel with no query renders static content. Attachments saved before a panel
    // could have several hold a single string: it is read as the first query.
    esql: z
      .union([
        z.string().max(CUSTOM_CONTENT_MAX_ESQL_QUERY_LENGTH),
        z
          .array(z.string().max(CUSTOM_CONTENT_MAX_ESQL_QUERY_LENGTH))
          .max(CUSTOM_CONTENT_MAX_ESQL_QUERIES)
          .refine(fitsEsqlQueriesTotalLength, { message: ESQL_QUERIES_TOTAL_LENGTH_MESSAGE }),
      ])
      .transform(toQueryList)
      .optional(),
    ...getSharedFields(),
  })
    // an empty panel on a dashboard reaches the chat as an empty linked copy, for the agent to fill
    .refine(
      ({ visualization, context }) =>
        visualization.template.length > 0 || Boolean(context?.dashboard_attachment_id),
      { message: 'template must not be empty', path: ['visualization', 'template'] }
    )
);

/** Any other Kibana panel, copied as its embeddable type and serialized state. */
const embeddableVisualizationSchema = lazySchema(() =>
  z.object({
    renderer: z.literal('embeddable'),
    query: z.string().max(2048),
    title: z.string().max(512).optional(),
    visualization: z.object({
      type: z.string().max(256),
      config: z
        .record(z.string().max(1024), z.unknown())
        .refine((config) => JSON.stringify(config).length <= MAX_EMBEDDABLE_CONFIG_LENGTH, {
          message: `The panel config must be at most ${MAX_EMBEDDABLE_CONFIG_LENGTH} characters long`,
        }),
    }),
    ...getSharedFields(),
  })
);

/**
 * Runtime validation for visualization attachment data; the matching type contract is
 * `VisualizationAttachmentData`. A union rather than conditional refinements, so the parser
 * enforces the same per-renderer guarantees the type expresses.
 */
export const visualizationAttachmentDataSchema = lazySchema(() =>
  z.union([
    customContentVisualizationSchema,
    embeddableVisualizationSchema,
    chartVisualizationSchema,
  ])
);
