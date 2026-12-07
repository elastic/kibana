/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z, isoDateTime } from '@kbn/zod/v4';
import { NonEmptyString } from '@kbn/zod-helpers/v4';
import { esqlQuerySchema, queryFeatureSchema } from '../queries';
import {
  MAX_ARRAY_LENGTH,
  MAX_ID_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
} from '../significant_events/constants';

export const VISUALIZATION_CHART_TYPES = ['line', 'area', 'bar', 'metric', 'table'] as const;

export type VisualizationChartType = (typeof VISUALIZATION_CHART_TYPES)[number];

/** Most measures one chart plots: more lines than this stop being readable. */
export const MAX_VISUALIZATION_Y_COLUMNS = 5;

const columnNameSchema = lazySchema(() => z.string().min(1).max(MAX_ID_LENGTH));

/**
 * A chart worth showing for a source: an aggregated ES|QL query and how to plot its output. Column
 * names refer to the query's own output, so a dashboard builder can lay the chart out without
 * inferring axes. Unlike a query KI it detects nothing and never backs a rule.
 */
export const knowledgeIndicatorVisualizationSchema = lazySchema(() =>
  z.object({
    id: NonEmptyString.max(MAX_ID_LENGTH),
    title: NonEmptyString.max(MAX_TITLE_LENGTH),
    description: z.string().max(MAX_TEXT_LENGTH),
    esql: esqlQuerySchema,
    chart_type: z.enum(VISUALIZATION_CHART_TYPES),
    /** The column on the horizontal axis, or the row label of a table. Omitted by a metric. */
    x: columnNameSchema.optional(),
    /** The measured columns. */
    y: z.array(columnNameSchema).min(1).max(MAX_VISUALIZATION_Y_COLUMNS),
    /** A low-cardinality column that splits each measure into one series per value. */
    breakdown: columnNameSchema.optional(),
    /** The features the chart is about. A dashboard groups charts by the entity named here. */
    features: z.array(queryFeatureSchema).min(1).max(MAX_ARRAY_LENGTH),
    evidence: z.array(z.string().max(MAX_TEXT_LENGTH)).max(MAX_ARRAY_LENGTH).optional(),
    expires_at: isoDateTime().optional(),
  })
);

export type KnowledgeIndicatorVisualization = z.infer<typeof knowledgeIndicatorVisualizationSchema>;

/** A stored visualization KI and the source it belongs to, like `QueryLink` for queries. */
export interface VisualizationLink {
  visualization: KnowledgeIndicatorVisualization;
  source_id: string;
  /** ISO timestamp of the latest revision in storage. Read-only at the domain layer. */
  updated_at?: string;
  /** ISO timestamp after which this visualization is considered stale. */
  expires_at?: string;
}
