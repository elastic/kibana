/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod';
import {
  asCodeEsqlApproximationSchema,
  asCodeIdSchema,
  getAsCodeTagsSchema,
} from '@kbn/as-code-shared-schemas';
import { refreshIntervalSchema } from '@kbn/data-service-server';
import { timeRangeSchema } from '@kbn/es-query-server';
import {
  MAX_DISCOVER_SESSION_COLUMNS,
  MAX_DISCOVER_SESSION_TABS,
  MAX_SESSION_TITLE_LENGTH,
  MAX_SESSION_DESCRIPTION_LENGTH,
  MAX_TAB_LABEL_LENGTH,
  MAX_BREAKDOWN_FIELD_LENGTH,
  MAX_DISCOVER_SESSION_TAGS,
  DiscoverTabType,
} from '@kbn/discover-session-constants';
import { discoverSessionApiClassicTabBaseSchema, discoverSessionApiEsqlTabBaseSchema } from './tab';
import { visContextSchema } from './vis_context';
import { discoverSessionApiControlPanelsSchema } from './control_panel';
import { discoverSessionApiMetricsTabTypeStateSchema } from './metrics_tab';

const discoverSessionTabPresentationSchema = z
  .object({
    hide_chart: z
      .boolean()
      .default(false)
      .meta({ description: 'When `true`, the chart is hidden.' }),
    hide_table: z
      .boolean()
      .default(false)
      .meta({ description: 'When `true`, the data table is hidden.' }),
    breakdown_field: z
      .string()
      .max(MAX_BREAKDOWN_FIELD_LENGTH)
      .optional()
      .meta({ description: 'Field name used to split chart data into series.' }),
    time_range: timeRangeSchema.optional().meta({
      description:
        'Time range to restore when the tab is opened. When omitted, Discover uses the global time settings.',
    }),
    refresh_interval: refreshIntervalSchema.optional().meta({
      description:
        'The refresh interval of the tab. Applied only when `time_range` is set. When omitted, Discover uses the global refresh interval.',
    }),
    vis_context: visContextSchema.optional(),
    control_panels: discoverSessionApiControlPanelsSchema.optional(),
  })
  .strict();

const discoverSessionTabIdentitySchema = z
  .object({
    id: asCodeIdSchema,
    label: z.string().max(MAX_TAB_LABEL_LENGTH).meta({ description: 'The label of the tab.' }),
  })
  .strict();

export const discoverSessionApiDefaultTabTypeStateSchema = z
  .object({
    type: z.literal(`${DiscoverTabType.Default}`).default(DiscoverTabType.Default).meta({
      description: 'The tab type. `default` tabs have no type-specific settings.',
    }),
  })
  .strict();

export const discoverSessionApiClassicTabSchema = z
  .object({
    ...discoverSessionTabIdentitySchema.shape,
    ...discoverSessionApiClassicTabBaseSchema.shape,
    ...discoverSessionTabPresentationSchema.shape,
    chart_interval: z.enum(['auto', 'ms', 's', 'm', 'h', 'd', 'w', 'M', 'y']).optional().meta({
      description: 'Time interval for the chart histogram on this tab.',
    }),
    hide_aggregated_preview: z
      .boolean()
      .optional()
      .meta({
        description:
          'Applies to the field statistics view. ' +
          'When `true`, hides the distribution preview shown for each field. ' +
          'If omitted, previews are shown.',
      }),
    ...discoverSessionApiDefaultTabTypeStateSchema.shape,
  })
  .strict();

export const discoverSessionApiEsqlTabSchema = z
  .object({
    ...discoverSessionTabIdentitySchema.shape,
    ...discoverSessionApiEsqlTabBaseSchema.omit({ sample_size: true }).shape,
    ...discoverSessionTabPresentationSchema.shape,
    ...asCodeEsqlApproximationSchema.shape,
    ...discoverSessionApiDefaultTabTypeStateSchema.shape,
  })
  .strict();

export const discoverSessionApiMetricsTabSchema = discoverSessionApiEsqlTabSchema
  .extend(discoverSessionApiMetricsTabTypeStateSchema.shape)
  .meta({
    title: 'Metrics tab',
    description: 'An ES|QL tab with saved metrics grid settings.',
  });

export const discoverSessionApiTabSchema = z
  .union([
    discoverSessionApiClassicTabSchema,
    discoverSessionApiEsqlTabSchema,
    discoverSessionApiMetricsTabSchema,
  ])
  .meta({
    description:
      'A Discover tab definition. `data_source.type` identifies the data source; `type` identifies the tab type. ' +
      'The tab type describes the saved settings and does not change how Discover displays the tab. ' +
      'Default tabs support data views and ES|QL; metrics tabs support only ES|QL.',
  });

export const discoverSessionApiDataSchema = z
  .object({
    title: z
      .string()
      .min(1)
      .max(MAX_SESSION_TITLE_LENGTH)
      .meta({ description: 'The title of the Discover session.' }),
    description: z
      .string()
      .max(MAX_SESSION_DESCRIPTION_LENGTH)
      .default('')
      .meta({ description: 'A short description of the Discover session.' }),
    tags: getAsCodeTagsSchema(
      'Tag IDs to associate with this Discover session.',
      MAX_DISCOVER_SESSION_TAGS
    ).optional(),
    tabs: z
      .array(discoverSessionApiTabSchema)
      .min(1)
      .max(MAX_DISCOVER_SESSION_TABS)
      .refine(
        (tabs) => new Set(tabs.map((t) => t.id)).size === tabs.length,
        'tabs must have unique ids'
      )
      .meta({
        description:
          'Ordered list of tabs in the Discover session. Each tab requires a stable, unique ID, which other saved objects and links can reference.',
      }),
  })
  .strict()
  .meta({
    id: 'kbn-discover-session-data',
    title: 'Discover session data',
    description: 'Configuration data for a Discover session.',
  });

const columnOrder = discoverSessionApiClassicTabSchema.shape.column_order;
export const sessionColumns = {
  column_order: lazySchema(() =>
    z
      .array(columnOrder.unwrap().element)
      .max(MAX_DISCOVER_SESSION_COLUMNS)
      .optional()
      .meta({ ...columnOrder.meta() })
  ),
};

export const discoverSessionGetDataSchema = lazySchema(() => {
  const discoverSessionGetTabSchema = z
    .union([
      discoverSessionApiClassicTabSchema.extend(sessionColumns),
      discoverSessionApiEsqlTabSchema.extend(sessionColumns),
      discoverSessionApiMetricsTabSchema
        .extend(sessionColumns)
        .meta({ ...discoverSessionApiMetricsTabSchema.meta() }),
    ])
    .meta({ ...discoverSessionApiTabSchema.meta() });

  const { tabs } = discoverSessionApiDataSchema.shape;
  return discoverSessionApiDataSchema
    .extend({
      tabs: tabs
        .clone({ ...tabs.def, element: discoverSessionGetTabSchema })
        .meta({ ...tabs.meta() }),
    })
    .meta({ ...discoverSessionApiDataSchema.meta(), id: 'kbn-discover-session-get-data' });
});
