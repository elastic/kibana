/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  HuntBehaviorArticleContext,
  HuntBehaviorIoc,
  HuntBehaviorStatus,
  HostOrigin,
  HuntForThreatHit,
  HuntIncompleteness,
  HuntIncompleteReason,
  HuntUnlinkedMatch,
} from '@kbn/alertzero-common';

/** Severity level for a hunted behavior. */
export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low';

export interface BehaviorExecution {
  /** Dry-run passed and an execute call was attempted. */
  executed: boolean;
  /** Required-index rows tied to the report. Under `unlinked_to_report`, the rows that matched and were not. */
  row_count: number;
  /** True when at least one required-index row is tied to the report. */
  hit: boolean;
  /** The query returned as many rows as it may, so `row_count` is a floor. */
  row_limit_reached?: boolean;
  /**
   * Why this behavior's result is not a statement about the environment. Absent
   * means it is one: `executed: true` ran and classified its rows, `executed:
   * false` was never asked to run. Present means `hit: false` records that nothing
   * was learned rather than that nothing is there, which is the distinction a
   * caller writing hunt evidence has to make.
   */
  inconclusive_reason?: HuntIncompleteReason;
}

export interface HuntBehaviorParams {
  text: string;
  report_id?: string;
  llm_confidence_threshold?: number;
  iocs?: HuntBehaviorIoc[];
  /** IOCs the run must not search: adjudicated out, deferred, or a non-routable `ip` / `cidr`. */
  excluded_iocs?: HuntBehaviorIoc[];
  article_context?: HuntBehaviorArticleContext;
  /**
   * Hunt window. When present (and dry-run passed), grounded queries execute
   * against the environment. Absent → dry-run only, `has_hit` stays false.
   */
  window?: { from: string; to: string };
  /** Overrides `row_limit`, same resolution as Tier 1 (`size ?? scope.row_limit`). */
  size?: number;
  /** Scope row bound when `size` is absent. */
  row_limit?: number;
  /**
   * The index patterns Tier 2 may read: the FROM target, the probe and publish/execute allowlist,
   * and the hit bar. Empty allows nothing, so every generated query is refused.
   */
  allowed_indices?: string[];
  /**
   * Cross-project search is on: an unqualified source fans out to every routed project, so the
   * source gate checks that reach against the allowlist's project-qualified exclusions.
   */
  cross_project_search?: boolean;
  /**
   * Index patterns the hunt universe excludes by name without a project. Appended to every
   * generated `FROM` as `-pattern` so the read itself drops them, local or linked.
   */
  excluded_indices?: string[];
  /**
   * Technique ids an earlier run on this report already searched. Candidates with these ids are
   * dropped before the generation budget is spent, so a rerun covers what the earlier one did not
   * rather than the same highest-confidence techniques again. They take no slot and leave no gap.
   */
  already_searched_technique_ids?: string[];
  /**
   * Technique ids earlier runs left for a later one. One this run's extraction does not return, and
   * that nothing searched, is reported as a gap, so the run does not read as complete because the
   * model happened to name different techniques. It gets this one run and no more.
   */
  pending_technique_ids?: string[];
}

/** A candidate behavior that passed ATT&CK catalog validation. */
export interface ValidatedBehavior {
  technique_id: string;
  evidence_quote: string;
  llm_confidence: number;
  confidence: number;
  technique_name: string;
  reference: string;
  tactic_ids: string[];
  parent_technique_id?: string;
  /** The query Tier 2 generated and validated (and, when grounded, executed) to hunt this technique. */
  validated_esql: string;
  /** Display title for this finding, e.g. `Hunt: Cloud Accounts (T1078.004) [abcd1234]`. */
  title: string;
  severity: SeverityLevel;
  risk_score: number;
  execution?: BehaviorExecution;
  affected_hosts?: string[];
  affected_users?: string[];
  /** Where each `affected_hosts` entry was seen, from its rows' `_index`. */
  affected_host_origins?: HostOrigin[];
  affected_hosts_truncated?: boolean;
  affected_users_truncated?: boolean;
  /** Required-index execute rows; same Discover-ref shape as Tier 1 `hits[]`. */
  hits?: HuntForThreatHit[];
  /** The rows of an `unlinked_to_report` execution. */
  unlinked_match?: HuntUnlinkedMatch;
}

export interface HuntBehaviorResult {
  status: HuntBehaviorStatus;
  report_id?: string;
  behaviors: ValidatedBehavior[];
  /**
   * Mapping-safe projection for `.kibana-threat-reports` extraction workflows —
   * strict nested `extracted.behaviors` rejects extra keys.
   */
  indexed_behaviors: IndexedBehavior[];
  /**
   * Every technique Tier 2 was asked about but could not corroborate, each with
   * why — an id outside the ATT&CK catalog, a quote absent from the report, a query
   * that could not be generated, published or executed, or a technique the per-run
   * generation budget never reached. Absent means every extracted technique was
   * searched, so no hits is a statement about the environment rather than about
   * how far Tier 2 got.
   */
  incomplete?: HuntIncompleteness[];
  message?: string;
  next_step: string;
  /** True when any behavior's `execution.hit` is. */
  has_hit: boolean;
}

/** What the match check reads for one match nothing ties to the report. Held in memory, never stored. */
export interface UnlinkedMatchRows {
  /** The query as generated, before the header and the index exclusions. */
  esql: string;
  columns: ReadonlyArray<{ name: string }>;
  /** The required-index rows the check is shown, every column kept. */
  requiredRows: ReadonlyArray<readonly unknown[]>;
  /** The Discover ref of each row in `requiredRows`, by position, where it has one a finding can store. */
  rowHits: ReadonlyArray<HuntForThreatHit | undefined>;
}

/** What `huntBehavior` returns: its result, and beside it the rows of each match by technique id. */
export interface HuntBehaviorRun extends HuntBehaviorResult {
  unlinkedMatchRows?: ReadonlyMap<string, UnlinkedMatchRows>;
}

/** Mapping-safe projection for `extracted.behaviors` in `.kibana-threat-reports`. */
export interface IndexedBehavior {
  id: string;
  technique_id: string;
  description: string;
  telemetry_targets?: string[];
  llm_confidence: number;
  confidence: number;
}
