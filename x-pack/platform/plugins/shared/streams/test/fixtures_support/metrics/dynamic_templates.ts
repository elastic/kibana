/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricsDocument } from './rebase_recorded_metrics';

interface FieldMapping {
  type?: string;
  time_series_metric?: string;
}

/** The `mappings.json` of a capture: the mappings of each backing index, by index name. */
export type RecordedMappings = Record<
  string,
  { mappings: { properties?: { metrics?: { properties?: Record<string, FieldMapping> } } } }
>;

/**
 * The name of the dynamic template of `metrics-otel@mappings` that maps a metric field. The
 * collector names one per field in every bulk action, and without it a histogram is indexed as a
 * plain object that no query can average.
 */
const toTemplateName = ({ type, time_series_metric: metric }: FieldMapping): string | undefined => {
  if (type === 'exponential_histogram' || type === 'histogram') {
    return type;
  }
  if (!metric) {
    return undefined;
  }
  return `${metric}_${type === 'double' || type === 'float' ? 'double' : 'long'}`;
};

/** The template of every metric field of a capture, by field name. */
export const resolveMetricTemplates = (mappings: RecordedMappings): Record<string, string> =>
  Object.fromEntries(
    Object.values(mappings).flatMap(({ mappings: { properties } }) =>
      Object.entries(properties?.metrics?.properties ?? {}).flatMap(([name, field]) => {
        const template = toTemplateName(field);
        return template ? [[name, template]] : [];
      })
    )
  );

/** The `dynamic_templates` of one bulk action, keyed by the full path of each metric field. */
export const dynamicTemplatesOf = (
  document: MetricsDocument,
  templates: Record<string, string>
): Record<string, string> => {
  const metrics = document.metrics;
  if (typeof metrics !== 'object' || metrics === null) {
    return {};
  }
  return Object.fromEntries(
    Object.keys(metrics).flatMap((name) =>
      templates[name] ? [[`metrics.${name}`, templates[name]]] : []
    )
  );
};
