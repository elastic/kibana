/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ActionCatalogEntry,
  ActionSubjectKind,
  HuntUnlinkedMatchValidation,
} from '@kbn/alertzero-common';
import type {
  PackageReportBehavior,
  PackageReportCoverageGap,
  PackageReportMintPayload,
} from '../../../../../common/workers/continuous_threat_hunt/package_report';
import type { CapabilitiesSource } from '../../../fleet/resolve_host_enrollment';

/** One host observed on the current-run SSE, with enrollment resolution applied. */
export interface CurrentRunHost {
  name: string;
  /** Elastic Defend agent id when enrolled; absent when unenrolled or unknown. */
  agentId?: string;
  enrolled: boolean;
  /** `Endpoint.capabilities` from the endpoint metadata document. */
  capabilities: string[];
  /**
   * Set for enrolled hosts. `'unavailable'` when the metadata could not be read, so an empty
   * `capabilities` means nothing is known rather than that the endpoint reports none.
   */
  capabilitiesSource?: CapabilitiesSource;
  /**
   * The remote cluster aliases (never empty), set when the hunt saw this host only on remote
   * clusters. Such a host is never resolved against local Fleet.
   */
  remoteClusters?: string[];
}

/** Process selector fillable into kill/suspend `parameters`. */
export interface ProcessSelector {
  pid?: number;
  entityId?: string;
  /** Stable key for the subject uuidv5 when process-scoped. */
  processKey: string;
  /**
   * host.name (or host.hostname) of the document the selector came from. A
   * selector is only ever applied to the agent of the host it was observed
   * on, never fanned out to every enrolled host.
   */
  hostName: string;
  /** e.g. `powershell.exe`; drives both the Proposal title and comment. */
  processName: string;
  /** Full executable path (`process.executable`) when the source document carried one. */
  processExecutable?: string;
  observedAt?: string;
  /** When the process exited; absent if it is live or unknown. */
  exitedAt?: string;
  /**
   * ATT&CK technique this specific process was matched against (from the source event's
   * `matched.technique_id`), when the event that produced this selector carried one. Lets the
   * proposal comment name the one technique this process is actually implicated in instead of
   * every technique confirmed anywhere on the host.
   */
  techniqueId?: string;
  /**
   * Every technique any ref for this process was attributed to (`techniqueId` is the one
   * representative). Lets rules see a destructive technique the representative did not carry.
   */
  techniqueIds?: string[];
  /** True when a Tier 1 ref that rehydrated to this process carried `matched.ioc`. */
  iocMatched: boolean;
}

export type SubjectKind = ActionSubjectKind;

/**
 * One thing packaging could act on. Hosts and processes are reachable when the host is
 * enrolled with an agent id. `value` is the human-readable name the proposal is about.
 */
export type Subject =
  | { kind: 'host'; value: string; reachable: boolean; host: CurrentRunHost }
  | {
      kind: 'process';
      value: string;
      reachable: boolean;
      host: CurrentRunHost;
      processSelector: ProcessSelector;
    };

/** One confirmed Tier 2 behavior, deduped by `technique_id` across current-run SSEs. */
export interface HuntEvidenceTechnique {
  techniqueId: string;
  techniqueName?: string;
  rowCount: number;
}

/**
 * Structured hunt evidence extracted once from `hunt_result`, replacing the repeated
 * `evidence_for`/`evidence_against` sentences (one copy per SSE) that used to be quoted
 * verbatim into the proposal comment.
 */
export interface HuntEvidenceSummary {
  /** Max `hunt_result.tier1.counts.total_hits` across current-run SSEs (the report's total, not per-SSE). */
  tier1HitCount?: number;
  /** Union by `technique_id` of `hunt_result.tier2.behaviors[]` with `execution.hit === true`. */
  tier2Confirmed: HuntEvidenceTechnique[];
}

/** Whether the query a coverage KI carries matched anything in the hunt window. */
export type EsqlStatus = 'executed_hit' | 'executed_no_rows' | 'executed_inconclusive';

/** One Tier 2 behavior that executed, normalized from the coordinator result or an SSE. */
export interface CoverageBehavior {
  techniqueId: string;
  techniqueName?: string;
  title?: string;
  /** Report quote the behavior was derived from; only the coordinator result carries it. */
  evidenceQuote?: string;
  confidence: number;
  severity?: string;
  validatedEsql: string;
  rowCount: number;
  hit: boolean;
  /** Why a `hit: false` execution is not evidence of absence (rows it could not evaluate). */
  inconclusiveReason?: string;
}

/** The coordinator result packaging is handed because a clean run leaves no SSE to read it from. */
export interface CoordinatorInputs {
  /** The coordinator's report-intent datasets: where a rule for this report would query. */
  reportIntentTargets?: string[];
  behaviors?: PackageReportBehavior[];
  /** What a `retired_incomplete` run could not search; absent on an older Worker. */
  coverageGaps?: PackageReportCoverageGap[];
}

/** What packaging reads from one unconfirmed finding. Never the model's reason. */
export interface UnconfirmedFinding {
  hosts: string[];
  /** The model's severity, set only on a Suspected hit. */
  suspectedSeverity?: HuntUnlinkedMatchValidation['severity'];
  /** Set only when the model check of the match returned no answer in time. */
  checkFailed?: true;
}

/** A Behavior Hunt query whose rows nothing ties to the report, which the review recommendation lists. */
export interface UnconfirmedMatch {
  techniqueId: string;
  techniqueName?: string;
  rowCount: number;
  /** The query stopped at its row limit, so `rowCount` is a floor. */
  rowLimitReached: boolean;
  /** Hosts its unconfirmed finding names; absent when that finding was not read. */
  hosts?: string[];
  /** Set when its finding is a Suspected hit; absent when it needs review or was not read. */
  suspectedSeverity?: HuntUnlinkedMatchValidation['severity'];
  /** Set only when the model check of the match returned no answer in time. */
  checkFailed?: true;
}

/** What one current-run SSE contributes to a coverage subject. */
export interface CurrentRunFinding {
  title: string;
  /** `hypothesis_tested`, absent when it is the generic "evaluated report" fallback. */
  hypothesis?: string;
  severity: string;
  corroboratedTechniqueId?: string;
  /** Source event refs only; alert refs never feed coverage `data_sources`. */
  eventRefs: Array<{ index: string; techniqueId?: string }>;
  /** Tier 1 `per_index` hit indices, the complete list `eventRefs` samples from. */
  tier1Indices: string[];
  behaviors: CoverageBehavior[];
  window?: { from: string; to: string };
  evidenceLines: string[];
  hosts: string[];
  users: string[];
}

/**
 * Current-run Investigation state packaging reads from confirmed findings only, scoped by `runId`.
 */
export interface CurrentRunState {
  runId: string;
  reportId: string;
  /** Count of confirmed current-run SSE attachments matched (scoped by runId/reportId). */
  sseCount: number;
  /** True when at least one current-run SSE has `hunt_result.has_confirmed_hit`. */
  hasConfirmedHit: boolean;
  /** Max SSE `confidence` across current-run SSEs. */
  confidence: number;
  /** Min `from` / max `to` of `hunt_result.time_range` across current-run SSEs; absent when none carried one. */
  huntWindow?: { from: string; to: string };
  /** SSE titles for the closure summary. */
  titles: string[];
  /** Short evidence lines for the closure summary. */
  evidenceLines: string[];
  /** Technique ids from current-run SKIs (`type: technique`), proposed or corroborated. */
  techniques: string[];
  /** One entry per current-run SSE, with the pieces coverage subjects are derived from. */
  findings: CurrentRunFinding[];
  /** Technique id to display name, from SSE behaviors and technique SKIs (`T1078.004 (Cloud Accounts)`). */
  techniqueNames: Record<string, string>;
  /**
   * Distinct `user.name` entities across current-run SSEs, in SSE order. Tier 1's CloudTrail
   * identity-type vote decides whether an identity lands here or in `services`.
   */
  users: string[];
  /** Hunt window of the first current-run SSE that names one. */
  window?: { from: string; to: string };
  /**
   * Highest current-run SSE `severity` (critical > high > medium > low), or undefined when
   * there is no current-run SSE at all (the report-scoped clean/no-SSE packaging branch).
   */
  severity?: string;
  /**
   * Subset of `techniques` this run actually corroborated (the SSE entry naming it carried
   * `corroborated_technique_id`), as opposed to one merely named on the report-scoped
   * fallback entry's indicator list. Only this subset may claim a confirmed hit.
   */
  corroboratedTechniques: string[];
  hosts: CurrentRunHost[];
  /**
   * Process selectors already rehydrated from current-run alerts/events.
   * Empty means kill/suspend cannot be filled.
   */
  processSelectors: ProcessSelector[];
  /** Deduped `service.name` entity values across current-run SSEs (assumed roles, service accounts). */
  services: string[];
  /** True when any current-run SSE security knowledge indicator is IOC-typed. */
  hasIocIndicator: boolean;
  /**
   * True when a current-run SSE entity names an identity by `user.email`, `user.id`, or
   * `service.id` -- allowlisted fields the deterministic mapper never emits, but an
   * agent-written SSE could. Not resolvable to a `users`/`services` entry, so this is the
   * only signal that evidence exists for it at all.
   */
  hasUnnamedIdentityEntity: boolean;
  /** False when a current-run SSE event ref's `source_index` falls outside the run's `actionable_indices`. */
  allEventsActionable: boolean;
  /** True when a current-run SSE event ref's `source_index` is one of the run's `actionable_indices`. */
  hasProcessBearingEvent: boolean;
  /** Analyst recommendation lines the hunt child wrote onto the current-run SSEs, deduped. */
  manualRemediation: string[];
  /** Structured Tier 1 / Tier 2 evidence for the proposal comment; see `HuntEvidenceSummary`. */
  evidence: HuntEvidenceSummary;
}

export type CatalogListResult =
  | { ok: true; actions: ActionCatalogEntry[] }
  | { ok: false; reason: 'catalog_error' };

export type CoverageSkipReason = 'disabled' | 'denied' | 'storage_failure' | 'already_processed';

export interface CoverageSubject {
  kiId: string;
  reportId: string;
  technique?: string;
  investigationConversationId: string;
  title: string;
  description: string;
  content: string;
  /** Short threat / finding description; hit prefers SSE, no-hit prefers the threat report. */
  threatSummary?: string;
  /** Dataset patterns a rule would query: hit event indices, else report-intent Tier 2 targets. */
  dataSources: string[];
  /** Executed Tier 2 query for this subject; omitted when none executed or it exceeds the CE cap. */
  validatedEsql?: string;
  esqlStatus?: EsqlStatus;
  /** Report severity when known, else SSE finding severity; omitted when neither exists. */
  severity?: string;
  /** Short packaging-built synopsis, mirroring the run's closure summary. */
  investigationSummary?: string;
  /** Explicit hit/clean flag so a consumer does not have to parse prose. */
  hasConfirmedHit: boolean;
}

export interface CoverageWriteResult {
  written: Array<{ kiId: string; subject: string }>;
  skipped: Array<{ kiId: string; subject: string; reason: CoverageSkipReason }>;
}

/** A mint payload before packaging has resolved the id it will be created under. */
export type UnresolvedMintPayload = Omit<PackageReportMintPayload, 'proposalId'>;

export interface DecidePackageReportResult {
  dismiss: boolean;
  proposals: UnresolvedMintPayload[];
  closureSummary: string;
}
