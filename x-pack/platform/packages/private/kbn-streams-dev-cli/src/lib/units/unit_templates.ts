/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assetPath } from '../kubernetes/manifests';

export interface UnitTemplate {
  id: string;
  description: string;
  /** Environment variables the template reads; without them it cannot be published. */
  requiredEnv?: string[];
}

/**
 * Ready-made units for the scenarios UI work most often needs. Each is a plain unit file in
 * `assets/units`, in the same format `publish --config` accepts, and each one validates
 * against the distributor.
 */
export const UNIT_TEMPLATES: readonly UnitTemplate[] = [
  {
    id: 'single_destination',
    description: 'One OTLP source written unchanged to one data stream. The smallest useful map.',
  },
  {
    id: 'environment_routing',
    description:
      'Routes on deployment.environment.name: production and staging get their own data stream, and staging drops debug logs.',
  },
  {
    id: 'processing_chain',
    description:
      'Filter, add fields, delete fields and transform in a row, so every processor node has stats.',
  },
  {
    id: 'error_fan_out',
    description:
      'Two sources into two destinations: everything to one data stream, errors copied to a second.',
  },
  {
    id: 'all_signals',
    description: 'One OTLP source carrying logs, metrics and traces, one data stream per signal.',
  },
  {
    id: 'prometheus_metrics',
    description: 'A Prometheus remote write source into a metrics data stream.',
  },
  {
    id: 'managed_bulk',
    description:
      'A managed _bulk source: documents routed on one of their fields into two indices.',
  },
  {
    id: 'all_sources',
    description:
      'Every source type on one map: OTLP, Prometheus remote write and managed _bulk, with logs, metrics, traces and docs.',
  },
  {
    id: 'field_routing',
    description:
      'Routes on custom fields: VIP and audit log records and audit documents get their own data streams. Goes with `traffic --fields assets/fields/routing_cases.yaml`.',
  },
  {
    id: 'remote_elasticsearch',
    description: 'This project plus a second Elasticsearch cluster on Elastic Cloud.',
    requiredEnv: ['STREAMS_REMOTE_ES_ENDPOINT', 'STREAMS_REMOTE_ES_API_KEY'],
  },
  {
    id: 's3_archive',
    description: 'This project plus an archive of every record in an S3 bucket.',
    requiredEnv: ['STREAMS_S3_BUCKET', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
  },
];

export const DEFAULT_TEMPLATE_ID = 'environment_routing';

export const findUnitTemplate = (id: string): UnitTemplate | undefined =>
  UNIT_TEMPLATES.find((template) => template.id === id);

export const getUnitTemplatePath = (id: string): string => assetPath('units', `${id}.yaml`);
