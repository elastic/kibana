/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A workload type that Kibana no longer supports and whose old bindings may be removed. */
export interface RetiredWorkloadType {
  readonly pluginId: string;
  readonly workloadType: string;
}

/** Workload types explicitly retired by this Kibana release. */
export const RETIRED_WORKLOAD_TYPES: readonly RetiredWorkloadType[] = [];
