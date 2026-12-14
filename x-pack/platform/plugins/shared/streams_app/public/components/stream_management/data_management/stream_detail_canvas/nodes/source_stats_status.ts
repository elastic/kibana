/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SourceType } from '../../../../streams_layout/sources/types';

/**
 * The source types that report metrics. They are the managed sources, served by the ingest
 * collector. A direct source posts to an Elasticsearch endpoint, so it never reaches the collector
 * and has no metrics.
 */
export const SOURCE_TYPES_WITH_STATS: ReadonlyArray<SourceType> = [
  'otlp',
  'async_bulk',
  'prometheus_remote_write',
];
