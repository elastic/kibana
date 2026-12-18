/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The step of an integration run that threw, used to attribute an 'error' outcome.
 *
 * These values ship verbatim as `sources[].failedStage` in the
 * `entity_store_entity_maintainer_run_summary` telemetry event, so they are a
 * contract with anything querying it. Adding a stage is safe — consumers should
 * group by the field rather than enumerate it. Renaming or removing one orphans
 * historical data, so treat it as a breaking change and update consumers in step.
 */
export type IntegrationStage = 'fetch-actors' | 'fetch-targets' | 'entity-write' | 'metadata-write';

export interface RelationshipMaintainerSourceResult {
  /** Integration id from RelationshipIntegrationConfig.id (e.g. 'elastic_defend'). */
  id: string;
  /** Composite-agg buckets observed (actors discovered) for this integration. */
  scanned: number;
  /** Records produced from ES|QL parse for this integration. */
  qualified: number;
  /** Terminal state for this integration's run. */
  outcome: 'index_missing' | 'empty' | 'partial' | 'producing' | 'error';
  /** Entity writes that landed in the store for this integration. */
  applied: number;
  /** Which step threw. Present only when `outcome` is 'error'. */
  failedStage?: IntegrationStage;
}

/**
 * Optional mutable collector passed by callers that want full-fidelity telemetry.
 * Engine populates `sources` once per integration and accumulates `relationshipTypeApplied`,
 * `relationshipTypeLinks` and `relationshipTypeLinkChanges` across integrations. Callers read
 * it after `runRelationshipMaintainer` returns.
 */
export interface RelationshipMaintainerTelemetryCollector {
  sources: RelationshipMaintainerSourceResult[];
  /** Entities written, per relationship type. */
  relationshipTypeApplied: Record<string, number>;
  /** Target ids written to those entities, per relationship type. */
  relationshipTypeLinks: Record<string, number>;
  /**
   * Target ids the writes added to and removed from the lists the store held, per relationship
   * type. `added - removed` is the net change in stored ids. A type is left out when the count
   * does not cover every write of it in the run: its lists were cleared by a pre-run reset, or
   * the stored lists could not be read.
   */
  relationshipTypeLinkChanges: Record<string, { added: number; removed: number }>;
}
