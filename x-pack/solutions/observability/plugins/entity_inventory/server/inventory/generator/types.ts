/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicAttribute, DynamicMetric } from '@kbn/entity-store/common';
import type { NamedParams, QueryEngine } from '../../../common';

/** What the probe found behind one source's pattern; no data when it failed or found no rows. */
export interface SourceProbe {
  /** Whether a readable time-series index behind the pattern holds a document: the `TS` plan runs. */
  hasTimeSeries: boolean;
  /**
   * Whether a readable index of any other mode behind the pattern holds a document and the pattern
   * maps `@timestamp`: the `FROM` plan runs.
   */
  hasNonTimeSeries: boolean;
  /** The probed fields no readable index behind the pattern maps; empty when the probe failed. */
  unmappedFields: readonly string[];
}

/**
 * The unit the generator queries: one source under one engine, with the plan's filter (source
 * and/or metric filter), attributes, and the metrics of this filter group. Every plan of a source
 * names the pattern exactly as the author wrote it.
 */
export interface QueryPlan {
  /** Position in plan order, 0-based; the order the merge reads plans in. */
  index: number;
  /** The source of the definition the plan came from. */
  sourceIndex: number;
  indexPattern: string;
  /** Combined canonical source + metric-group filter, when either is set. */
  filter?: string;
  /** The source's attributes; every plan of a source carries them. */
  attributes: DynamicAttribute[];
  /** Metrics of this filter group (empty when the source has none for the group). */
  metrics: DynamicMetric[];
  /** `TS` reads the pattern's time-series indices, `FROM` every other index behind it. */
  engine: QueryEngine;
}

/** The query window as ISO 8601 bounds, `[from, to)`. */
export interface TimeWindow {
  from: string;
  to: string;
}

/** ES|QL text with the named parameters it references. */
export interface GeneratedQuery {
  esql: string;
  params: NamedParams;
}

/** The most plans a definition may expand to, since each plan is a concurrent query. */
export const MAX_QUERY_PLANS = 32;
