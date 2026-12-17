/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import type {
  HuntBehaviorArticleContext,
  HuntCompleteness,
  HuntCoordinatorStatus,
  HuntForThreatResult,
  HuntIncompleteness,
  HuntIncompleteReason,
  HuntIoc,
} from '@kbn/alertzero-common';
import {
  completedSuccessfully,
  FINAL_WHEN_NOTHING_SEARCHABLE,
  huntCompletenessOf,
  retryableReasonsOf,
} from './common/completeness';
import { tier2AllowedIndices, unqualifiedExclusions } from './common/cps_scope';
import { resolveHuntScope } from './common/resolve_index_scope';
import { needsModelDatasetMatch, resolveTier2Targets } from './common/resolve_tier2_targets';
import type { Tier2Targets, Tier2TargetSource } from './common/resolve_tier2_targets';
import {
  countTechnologyDatasetMatches,
  curatedNetworkDatasets,
  curatedOtDatasets,
  decideTechnologyApplicability,
  isGenericDataset,
} from './common/decide_technology_applicability';
import { buildNoDataGapDetail } from './common/no_data_gap_detail';
import type { DatasetMatchAnswer } from './common/decide_technology_applicability';
import { generateRecommendations } from './common/build_recommendations';
import { selectHuntCallModel } from './common/select_hunt_call_model';
import { buildHuntHeadline, buildHuntNarrative } from './common/build_hunt_narrative';
import { unsearchedGaps } from './common/unsearched_patterns';
import { blockedScopeGuidance } from './common/blocked_scope_guidance';
import { isBlockedByPolicyOnly } from './common/partition_hunt_universe';
import type { HuntNarrativeContext } from './common/build_hunt_narrative';
import { isTier1SearchableIoc } from './tier1/attribute_hits';
import { loadReportHuntContext, MAX_HUNT_REPORT_TEXT_CHARS } from './common/load_report_context';
import type { ResolvedHuntScope } from './common/resolve_index_scope';
import type { HuntScopeReportContext } from './common/match_hunt_datasets';
import { SUMMARIZE_HIT_SOURCE_FIELDS, summarizeHit } from './common/summarize_hit';
import { huntForThreat, emptyHuntForThreatResult } from './tier1/hunt_for_threat';
import { tier1SearchedEnvironment } from './common/searched_environment';
import type { HuntBehaviorModels, HuntModels, HuntModelTier } from './types';
import {
  TIER2_MODEL_TIERS,
  describeModelTiers,
  unavailableModelTiers,
} from './common/hunt_model_tiers';
import type { HuntForThreatServiceResult } from './tier1/types';
import { huntBehavior } from './tier2/hunt_behavior';
import type { HuntBehaviorResult } from './tier2/types';
import { getPendingTechniqueIds } from './tier2/pending_technique_ids';
import { getSearchedTechniqueIds } from './tier2/searched_technique_ids';

export type HuntCoordinatorTier2SkipReason =
  /**
   * The report's enrichment has not finished, so there is nothing to hunt yet. The whole
   * hunt is skipped and the gap is retryable, so the report stays eligible for a later sweep.
   */
  | 'extraction_pending'
  | 'configured_never'
  | 'no_inference'
  | 'no_environment_hits'
  | 'no_report_text'
  /**
   * Every Tier 2 target signal came up empty: the report's vendor or product matched no
   * dataset, Tier 1 hit no index, no index in the universe carries process telemetry,
   * and the model found nothing (or had nothing to read). There is no index set for Tier 2 to
   * generate against. Deterministic for this run; not counted as lost coverage.
   */
  | 'no_tier2_targets'
  /**
   * The report is about a technology this environment holds no data for (see
   * `decideTechnologyApplicability`). Behavior Hunt was skipped on purpose, not for lack of a model
   * or a target. Deterministic for this run, and unlike `no_tier2_targets` it names a final gap, so
   * the report retires and packaging writes no coverage item for it.
   */
  | 'no_data_for_technology'
  /**
   * Tier 1 mapped no searchable term and, under `on_hits`, the run had nothing for Tier 2
   * either: no report text and no vendor or product from the report. A run that has any of
   * those is not gated here, because `on_hits` gates on Tier 1 having run clean and Tier 1
   * never ran; it proceeds to Tier 2 as an `always` run would.
   */
  | 'no_searchable_input'
  | 'report_not_found'
  | 'scope_blocked'
  | 'tier2_failed';

export interface HuntCoordinatorParams {
  report_id?: string;
  spaceId: string;
  /**
   * The hunt universe: the space's Security Solution default data view patterns,
   * exclusions included. Tier 1 searches this list minus unresolved local names; the caller reads
   * it from the
   * `securitySolution:defaultIndex` setting.
   */
  indexPatterns: string[];
  /** Default data view entries removed by policy (dot-prefixed names), echoed into the scope. */
  policySkippedPatterns?: string[];
  /** Cross-project search is on: unqualified patterns in the universe reach linked projects. */
  crossProjectSearch?: boolean;
  text?: string;
  iocs?: HuntIoc[];
  techniques?: string[];
  time_range?: { from: string; to: string };
  size?: number;
  max_assets?: number;
  llm_confidence_threshold?: number;
  tier2_when?: 'on_hits' | 'always' | 'never';
  max_tier2_sample_events?: number;
  trigger: 'manual' | 'scheduled';
  run_id: string;
}

export interface HuntCoordinatorTier1 extends HuntForThreatResult {
  tier: 1;
}

export interface HuntCoordinatorTier2 extends HuntBehaviorResult {
  tier: 2;
}

/** The coordinator's structured outcome, before the Investigation narrative is derived from it. */
export interface HuntCoordinatorCoreResult {
  status: HuntCoordinatorStatus;
  report_id?: string;
  run_id: string;
  /**
   * What Tier 1 searched: the hunt universe, exclusions included; dot-prefixed names are never
   * included.
   * Empty when the scope was blocked, when resolution failed, or when the run stopped
   * before a scope existed.
   */
  index_patterns: string[];
  /**
   * What Tier 2 was allowed to read, target, and count as a hit, chosen after the report
   * was read and Tier 1 ran: the union of the datasets the report's vendor or product
   * matched, the indices Tier 1 hit, and `actionable_indices`, plus the model's matches
   * when the first two found nothing. Empty when the scope was blocked, resolution
   * failed, or no signal named a target.
   */
  tier2_targets: string[];
  /** The signals that contributed to `tier2_targets`. Empty when `tier2_targets` is. */
  tier2_target_sources: Tier2TargetSource[];
  /**
   * The datasets the report itself points at (its vendor or product match, or the model's
   * match), without Tier 1 hit indices or the process-bearing streams in `tier2_targets`.
   * Hunt packaging names these as the data a detection would query when a run has no hit
   * events to name. Empty when neither signal matched.
   */
  report_intent_targets: string[];
  /**
   * Streams and indices in the universe whose mapping carries `process.entity_id` or
   * `process.pid`: where a hit can become a Defend response action. A mapping says a host
   * can report process telemetry, not that it is enrolled; packaging decides that.
   */
  actionable_indices: string[];
  tier1: HuntCoordinatorTier1;
  tier2?: HuntCoordinatorTier2;
  tier2_skipped_reason?: HuntCoordinatorTier2SkipReason;
  /**
   * Why Tier 2 was skipped when the reason alone is ambiguous. Set only when `no_inference` means
   * the dataset-match model call failed on a model that was selected, not that none was configured.
   */
  tier2_skip_detail?: string;
  /**
   * Tiers whose consumers had no model on this run, in tier order; absent when every
   * consumer resolved. A Cyber domain model covers the consumers it is selected for, so a
   * missing Efficient tier is not listed when that model ran dataset matching and
   * recommendations. A missing Frontier model is what makes Tier 2 report `no_inference`,
   * including when a template-required Cyber model cannot run ES|QL generation.
   */
  unavailable_model_tiers?: HuntModelTier[];
  message: string;
  next_step: string;
  /**
   * True when Tier 1 confirmed a hit in the searched universe or any Tier 2 behavior
   * executed with a hit in its targets. Callers that gate SSE emit / packaging
   * on the hit bar must read this field, not `tier1.has_confirmed_hit` alone.
   */
  has_confirmed_hit: boolean;
  /**
   * Whether the run covered what it was asked to. Read this, not
   * `completed_successfully`, when recording a hunt outcome: the difference between
   * `complete` and `incomplete_final` is the difference between "the environment is
   * clean" and "we could not look". `tier1.incomplete` and `tier2.incomplete` say
   * which gaps produced it.
   */
  completeness: HuntCompleteness;
  /**
   * Whether this run is done with the report and it can be retired: true when
   * nothing a later sweep would cover is missing. Derived from `completeness`,
   * false only for `incomplete_retryable`. True for `incomplete_final` too, because
   * a deterministic gap recurs identically every run, so keeping the report eligible
   * re-spends the run forever without covering more. A caller that writes "clean"
   * off this flag alone records a clean environment for a run that could not search
   * it; that is what `completeness` is for.
   */
  completed_successfully: boolean;
  /**
   * The distinct reasons of the gaps that kept this run `incomplete_retryable`, from the
   * coordinator and both tiers, judged as `completeness` judged them. The caller recording the
   * outcome reads these rather than reclassifying every gap by name, since a reason can be final
   * in this run's context. Empty when the run is not retryable; absent on paths that record nothing.
   */
  retryable_reasons?: HuntIncompleteReason[];
  /**
   * The coordinator's own coverage gaps — input this run had to truncate, and a Tier 2
   * that was requested but could not run, or had nothing to run against. Not a copy of
   * `tier1.incomplete` / `tier2.incomplete`, which the caller already has; this is the
   * part of `completeness` that would otherwise reach the caller only as an enum (or,
   * on the `tier1Only` paths, not even that). Absent or empty means the coordinator
   * itself found nothing to report here.
   */
  incomplete?: HuntIncompleteness[];
  /**
   * Report IOCs excluded as ineligible (adjudicated out, deferred, or a non-routable
   * `ip` / `cidr`) and not searched by this run. Present only when
   * the run used the report's IOC list (not a caller-supplied override) and at least one
   * searchable IOC was ineligible. This is not an `incomplete` gap: the run is complete,
   * it chose not to search those values.
   */
  excluded_report_iocs?: { count: number };
  /**
   * The techniques Tier 2 searched on this run, which the caller records so a later run on
   * the same report spends its generation budget on the ones still unsearched. Absent when
   * Tier 2 did not run.
   */
  searched_technique_ids?: string[];
  /**
   * The techniques Tier 2 could not search on this run but a later one still should (the ones a
   * retryable gap names). The caller records them so the next run keeps them as pending even if
   * its own extraction no longer returns them. Absent when Tier 2 did not run, which tells the
   * caller to leave what is already recorded alone; empty when nothing is pending.
   */
  pending_technique_ids?: string[];
  /**
   * Whether this run was a manual replay of the whole report: Tier 1 and Tier 2 ran on the report's
   * own indicators and text, without skipping anything an earlier run searched. The caller reads it to let this run's result
   * replace an earlier finding, which a run that skipped techniques (or never reached Tier 2)
   * cannot do. Absent when Tier 2 did not run.
   */
  replayed_whole_report?: boolean;
  /**
   * Up to 8 analyst next-step lines for a confirmed hit, grounded to this run's own SSE-visible
   * entities. Absent when there is no confirmed hit or the run stopped before Tier 2.
   */
  recommendations?: string[];
}

export interface HuntCoordinatorResult extends HuntCoordinatorCoreResult {
  /** One clause for the run conclusion message: outcome plus what each tier did. */
  headline: string;
  /**
   * The full hunt results narrative the hunt child writes to the Investigation:
   * what was hunted, where and when, what each tier found, and why a tier did
   * not run. Deterministic markdown, derived from the fields above.
   */
  narrative: string;
}

const DEFAULT_TIER2_SAMPLE_EVENTS = 5;
/** Matches the OpenAPI `HuntBehaviorArticleContext.matched_indices` maxItems; `per_index` can carry far more buckets. */
const MAX_MATCHED_INDICES = 50;

/**
 * Elasticsearch clients the coordinator needs. Telemetry, alerts, and ES|QL run
 * as the calling user so their index privileges apply; the reports index is a
 * plugin-owned hidden index that Kibana feature privileges do not grant ES
 * access to, so it is read with the internal user and scoped by `space_id`.
 */
export interface HuntCoordinatorClients {
  esClient: ElasticsearchClient;
  reportsEsClient: ElasticsearchClient;
  mitreDataClient?: MitreAttackDataClient;
}

const clampHuntReportText = (value: string | undefined): string | undefined => {
  if (value === undefined || value.length === 0) return undefined;
  return value.length > MAX_HUNT_REPORT_TEXT_CHARS
    ? value.slice(0, MAX_HUNT_REPORT_TEXT_CHARS)
    : value;
};

/**
 * When Tier 1 finds nothing, Tier 2 still needs index patterns and sample field
 * names so the LLM can emit grounded ES|QL (independent-hit path). Pull a small
 * recent sample from the Tier 2 targets inside the hunt window.
 */
const sampleTier2TargetEvents = async ({
  esClient,
  targets,
  window,
  maxSamples,
  logger,
}: {
  esClient: ElasticsearchClient;
  targets: string[];
  window: { from: string; to: string };
  maxSamples: number;
  logger: Logger;
}): Promise<string[]> => {
  if (targets.length === 0 || maxSamples <= 0) return [];
  try {
    const response = await esClient.search({
      index: targets,
      size: maxSamples,
      ignore_unavailable: true,
      allow_no_indices: true,
      query: {
        bool: {
          filter: [
            {
              range: {
                '@timestamp': {
                  gte: window.from,
                  // Exclusive `to`, matching `IndexScopeWindow` and both tiers.
                  lt: window.to,
                },
              },
            },
          ],
        },
      },
      sort: [{ '@timestamp': { order: 'desc' as const } }],
      // Only what the digest reads. These documents are never returned to the
      // caller, so a full `_source` would move whole log events across the wire
      // for `summarizeHit` to throw nearly all of away, once per sample.
      _source: [...SUMMARIZE_HIT_SOURCE_FIELDS],
    });
    // Envelope keys last so a document with its own top-level `id`/`index`
    // field cannot clobber the hit's `_id`/`_index`.
    return (response.hits.hits ?? []).map((hit) =>
      summarizeHit({
        index: String(hit._index ?? ''),
        id: String(hit._id ?? ''),
        source: (hit._source ?? {}) as Record<string, unknown>,
      })
    );
  } catch (err) {
    logger.warn(
      `hunt_coordinator: could not sample Behavior Hunt targets for grounding — ${
        (err as Error).message
      }`
    );
    return [];
  }
};

const buildArticleContext = (
  tier1: HuntForThreatServiceResult,
  maxSamples: number,
  grounding?: { targets: string[]; sampleEvents: string[] }
): HuntBehaviorArticleContext | undefined => {
  if (tier1.status === 'environment_hits_found') {
    const context: HuntBehaviorArticleContext = {};
    const hosts = tier1.affected_assets.hosts.map((h) => h.name).filter((n) => n.length > 0);
    const users = tier1.affected_assets.users.map((u) => u.name).filter((n) => n.length > 0);
    if (hosts.length > 0) context.affected_hosts = hosts;
    if (users.length > 0) context.affected_users = users;
    // Every searched index confirms, so the indices Tier 1 hit steer Tier 2 generation.
    const matchedIndices = tier1.per_index
      .map((entry) => entry.index)
      .slice(0, MAX_MATCHED_INDICES);
    if (matchedIndices.length > 0) {
      context.matched_indices = matchedIndices;
    }
    // Prefer digests computed from full `_source` in Tier 1; slim wire hits
    // no longer carry nested event/host/user fields for re-summarization.
    if (tier1.sample_event_summaries && tier1.sample_event_summaries.length > 0) {
      context.sample_events = tier1.sample_event_summaries.slice(0, maxSamples);
    }
    if (tier1.time_range) context.time_range = tier1.time_range;
    return Object.keys(context).length === 0 ? undefined : context;
  }

  // Independent Tier 2: no Tier 1 hits, but still ground generation on the
  // Tier 2 target patterns and a recent sample inside the hunt window.
  if (!grounding) return undefined;
  const context: HuntBehaviorArticleContext = {};
  if (grounding.targets.length > 0) {
    context.matched_indices = grounding.targets;
  }
  if (grounding.sampleEvents.length > 0) {
    context.sample_events = grounding.sampleEvents;
  }
  if (tier1.time_range) context.time_range = tier1.time_range;
  return Object.keys(context).length === 0 ? undefined : context;
};

/**
 * Whether Tier 2 sits this run out before any target is chosen, and why. Checked in order:
 *
 * 1. `never` always wins: `configured_never`.
 * 2. Tier 1 searched no indicator and matched nothing (a technique-id lookup on alert fields
 *    does not count, see `tier1SearchedEnvironment`): `always` runs Tier 2;
 *    `on_hits` runs it too when the run has Tier 2 input (report text, or a vendor or
 *    product from the report), because `on_hits` means "skip Tier 2 when Tier 1 ran
 *    clean" and Tier 1 never ran, so there is nothing to gate on. A real KEV report
 *    carries no IOCs and no techniques, only a vulnerability and text; without this rule
 *    it retired after a run that issued no query. Only a run with nothing for Tier 2
 *    either returns `no_searchable_input`.
 * 3. `on_hits` with no confirmed hit: `no_environment_hits`.
 *
 * `no_tier2_targets` is decided later, once the targets exist: it needs Tier 1's hits and,
 * as a fallback, the model, and neither belongs in a run that is skipped here.
 */
const decideTier2Skip = ({
  tier2When,
  tier1,
  hasTier2Input,
}: {
  tier2When: 'on_hits' | 'always' | 'never';
  tier1: HuntForThreatResult;
  /** True when the run has report text, or a vendor or product from the report context. */
  hasTier2Input: boolean;
}): HuntCoordinatorTier2SkipReason | null => {
  if (tier2When === 'never') return 'configured_never';
  if (!tier1SearchedEnvironment(tier1)) {
    if (tier2When === 'always' || hasTier2Input) return null;
    return 'no_searchable_input';
  }
  // Gate on the confirmed hit bar, not merely `environment_hits_found`: a match outside
  // the window never sets it and must not burn a Tier 2 run.
  if (tier2When === 'on_hits' && !tier1.has_confirmed_hit) {
    return 'no_environment_hits';
  }
  return null;
};

/**
 * Skip reasons that mean Tier 2 was asked for and could not run, as opposed to not
 * being asked for at all. `configured_never`, `no_searchable_input`,
 * `no_environment_hits` and `no_tier2_targets` are the caller's own gating, or a
 * deterministic absence, being honoured — reporting those
 * as lost coverage would make every deliberate Tier-1-only run look incomplete.
 *
 * All three here are transient. A connector can be configured and a failing one can
 * recover; report text can arrive from a later ingest, and the alternative —
 * retiring a report whose text simply had not been written yet — is the silent
 * permanent miss settled decision #7 rules out for a missing required index. So the
 * report stays in the candidate pool and a later sweep covers it.
 */
const TIER2_REQUESTED_BUT_UNAVAILABLE: ReadonlySet<HuntCoordinatorTier2SkipReason> = new Set([
  'no_inference',
  'no_report_text',
  'tier2_failed',
]);

/**
 * Coverage the coordinator can see and neither tier can, keyed on what actually
 * matters: whether any query reached the environment, and whether the run covered
 * both halves of what it was asked to.
 *
 * Keying this on *which tier sat out* is the mistake worth not repeating. Tier 1
 * reports zero hits whether it searched and found nothing or mapped nothing to search
 * for, and Tier 2 reports no behaviors whether it proposed none or executed none — so
 * a run where nothing queried Elasticsearch is indistinguishable from a clean
 * environment unless the coordinator says otherwise, and a caller writing hunt
 * evidence retires the report either way.
 */
const coordinatorGaps = ({
  tier1,
  tier2Executed,
  skipReason,
  skipDetail,
  skipGapDetail,
}: {
  tier1: HuntForThreatResult;
  tier2Executed: boolean;
  skipReason?: HuntCoordinatorTier2SkipReason;
  skipDetail?: string;
  /** The gap's own detail for a skip that is a gap in itself (`no_data_for_technology`). */
  skipGapDetail?: string;
}): HuntIncompleteness[] => {
  const gaps: HuntIncompleteness[] = [];

  if (skipReason === 'no_data_for_technology') {
    gaps.push({
      reason: 'no_data_for_technology',
      detail: skipGapDetail ?? 'This environment has no data for the technology.',
    });
  }

  if (skipReason && TIER2_REQUESTED_BUT_UNAVAILABLE.has(skipReason)) {
    gaps.push({
      reason: 'generation_failed',
      detail:
        `Behavior Hunt was requested but could not run (${skipReason}${
          skipDetail ? `: ${skipDetail}` : ''
        }), so this report's behavioral techniques were never hunted. IOC Hunt's result covers its ` +
        `IOCs only.`,
    });
  }

  if (!tier1SearchedEnvironment(tier1) && !tier2Executed) {
    gaps.push({
      reason: 'nothing_searched',
      detail:
        `IOC Hunt searched no indicator from this report and Behavior Hunt executed no query. A ` +
        `lookup of the report's technique ids on alert fields is not counted as a search. The ` +
        `absence of hits says nothing about whether the environment is clean.`,
    });
  }

  return gaps;
};

/**
 * The result for a `report_id` run that stopped before any search: nothing about the
 * report could be hunted, so every search-shaped field is empty. Only the reason and the
 * completeness differ between callers.
 */
const buildSkippedReportResult = ({
  reportId,
  runId,
  timeRange,
  reason,
  message,
  nextStep,
  gap,
}: {
  reportId: string;
  runId: string;
  timeRange: HuntCoordinatorParams['time_range'];
  reason: HuntCoordinatorTier2SkipReason;
  message: string;
  nextStep: string;
  gap?: HuntIncompleteness;
}): HuntCoordinatorCoreResult => {
  return {
    status: 'tier1_only',
    report_id: reportId,
    run_id: runId,
    index_patterns: [],
    tier2_targets: [],
    tier2_target_sources: [],
    report_intent_targets: [],
    actionable_indices: [],
    tier1: {
      tier: 1,
      ...emptyHuntForThreatResult(
        'no_searchable_terms',
        [],
        [],
        timeRange ?? { from: 'now-24h', to: 'now' },
        message
      ),
    },
    tier2_skipped_reason: reason,
    message,
    next_step: nextStep,
    has_confirmed_hit: false,
    // Nothing about this run says whether the environment is clean, and a later run can
    // differ: the report may be indexed, enrichment may finish, the scope may resolve.
    // The report has to stay eligible.
    completeness: 'incomplete_retryable',
    completed_successfully: false,
    ...(gap ? { incomplete: [gap] } : {}),
  };
};

/** What the dataset-match model did on this run, in the terms the applicability decision reads. */
const datasetMatchAnswerOf = ({
  dataset_match: match,
  empty_answer: emptyAnswer,
}: Tier2Targets): DatasetMatchAnswer => {
  if (match === undefined) return 'not_called';
  if (match.status === 'failed' || match.status === 'matched') return match.status;
  return emptyAnswer ?? 'unclear';
};

const huntCoordinatorCore = async (
  { esClient, reportsEsClient, mitreDataClient }: HuntCoordinatorClients,
  models: HuntModels,
  logger: Logger,
  params: HuntCoordinatorParams,
  narrativeContext: HuntNarrativeContext
): Promise<HuntCoordinatorCoreResult> => {
  const {
    report_id: reportId,
    spaceId,
    iocs: callerIocs,
    techniques: callerTechniques,
    time_range: timeRange,
    size,
    max_assets: maxAssets,
    llm_confidence_threshold: llmThreshold,
    tier2_when: tier2When = 'always',
    max_tier2_sample_events: maxSamples = DEFAULT_TIER2_SAMPLE_EVENTS,
    text: callerText,
    run_id,
    indexPatterns,
    policySkippedPatterns,
    crossProjectSearch = false,
    trigger,
  } = params;

  // A report-driven run (the Worker's child passes only `report_id`) hunts the
  // report's own IOCs and techniques and hands its text to Tier 2. Anything the
  // caller supplies explicitly wins over what the report carries, but the report
  // is always loaded when a `report_id` is named: the run's evidence is written
  // back to that report, so its visibility in this space is checked even when
  // the caller supplied every input itself.
  const reportContext =
    reportId !== undefined
      ? await loadReportHuntContext({ esClient: reportsEsClient, spaceId, reportId })
      : null;
  if (reportId !== undefined && reportContext === null) {
    return buildSkippedReportResult({
      reportId,
      runId: run_id,
      timeRange,
      reason: 'report_not_found',
      message: `Report ${reportId} was not found in space ${spaceId}.`,
      nextStep:
        'A report_id run requires the report to be visible in this space. Pass a report id that exists here, or omit report_id and pass iocs/techniques/text for an ad hoc hunt.',
    });
  }
  if (reportContext?.title) narrativeContext.reportTitle = reportContext.title;
  // Even when the caller supplied explicit inputs: a report_id run writes its evidence
  // and Investigation state to that report, so an unenriched report is never hunted
  // (or retired) until enrichment finishes.
  if (reportId !== undefined && reportContext?.extraction_pending === true) {
    return buildSkippedReportResult({
      reportId,
      runId: run_id,
      timeRange,
      reason: 'extraction_pending',
      message: `Report ${reportId} has not been enriched yet.`,
      nextStep:
        'Wait for the threat intel extraction workflow to finish enriching this report, then re-run the hunt.',
      gap: {
        reason: 'extraction_pending',
        detail:
          'This report has not been enriched yet, so neither IOC Hunt nor Behavior Hunt ran against it. It is not marked as hunted, so a later sweep can pick it up once enrichment finishes.',
      },
    });
  }
  // An omitted array falls back to the report; an explicitly empty one is a
  // choice and wins, as the contract above says caller input does. Testing length
  // instead conflated the two, so `iocs: []` — a run meant to hunt techniques
  // alone — still searched the report's IOCs and could confirm a hit on them.
  const iocs = callerIocs ?? reportContext?.iocs ?? [];
  const techniques = callerTechniques ?? reportContext?.techniques ?? [];
  // Caller-supplied IOCs replace the report's list, so the report's ineligible-IOC exclusions
  // are not coverage this run chose to skip (same gating as `truncated` below).
  const excludedIocs = callerIocs === undefined ? reportContext?.excluded_iocs : undefined;
  // Clamp after merge: request schema bounds caller `text`, but report-loaded
  // `content.body_text` has no such bound and must not exceed the Tier 2 contract.
  const text = clampHuntReportText(callerText ?? reportContext?.text);

  // What the loader had to drop from the report, counted only where this run actually
  // used the report's value: a caller-supplied array replaces the report's, so what was
  // dropped from the report is not coverage this run lost. Deterministic — the same
  // report truncates the same way every sweep — so it retires the report rather than
  // re-hunting the same prefix forever, but it retires saying what it never looked at.
  const truncated = reportContext?.truncated;
  const lostSearchTerms = [
    ...(truncated?.iocs && callerIocs === undefined
      ? [
          ...(truncated.iocs.dropped > 0
            ? [`${truncated.iocs.dropped} IOC(s) beyond the first ${truncated.iocs.kept}`]
            : []),
          ...(truncated.iocs.oversized
            ? [`${truncated.iocs.oversized} IOC value(s) too long for a hunt to search for`]
            : []),
        ]
      : []),
    ...(truncated?.techniques && callerTechniques === undefined
      ? [
          `${truncated.techniques.dropped} technique(s) beyond the first ${truncated.techniques.kept}`,
        ]
      : []),
  ];
  const lostReportText =
    truncated?.text && callerText === undefined
      ? [
          `${truncated.text.dropped} character(s) of report text beyond the first ${truncated.text.kept}`,
        ]
      : [];

  /**
   * What the input bounds cost this run. Dropped IOCs and techniques always cost it something:
   * Tier 1 searches them directly. Dropped text only does on a run that read the text, and Tier 2
   * is its only reader — reporting it on a Tier 1 only run said the run had not searched something
   * it was never going to search either way, which makes a skipped Tier 2 look like lost coverage.
   */
  const inputGaps = (readReportText: boolean): HuntIncompleteness[] => {
    const lost = [...lostSearchTerms, ...(readReportText ? lostReportText : [])];
    return lost.length > 0
      ? [
          {
            reason: 'input_truncated',
            detail:
              `This report carries more than a hunt accepts, so only a prefix of it was hunted: ` +
              `${lost.join(', ')} were never searched.`,
          },
        ]
      : [];
  };

  // Stage 1: the hunt universe (the caller's default data view patterns), the datasets
  // the report's vendor or product matched inside it, and where an action could land.
  // The report context is only handed over when there is a report to match against, so
  // a bare call with neither a report nor caller inputs matches nothing deterministic.
  const hasReportContext =
    reportId !== undefined ||
    callerText !== undefined ||
    callerIocs !== undefined ||
    callerTechniques !== undefined;
  const scopeReport: HuntScopeReportContext | undefined = hasReportContext
    ? {
        vendor: reportContext?.vendor,
        product: reportContext?.product,
        text,
        // Only IOCs Tier 1 can actually query: an IOC Tier 1 will drop (a hash of no
        // known length) is no evidence of what the report is about.
        iocs: iocs.filter(isTier1SearchableIoc),
        techniques,
      }
    : undefined;
  let scope: ResolvedHuntScope;
  try {
    scope = await resolveHuntScope({
      esClient,
      spaceId,
      indexPatterns,
      policySkippedPatterns,
      crossProjectSearch,
      report: scopeReport,
      logger,
    });
  } catch (err) {
    logger.warn(`hunt_coordinator: scope resolution failed — ${(err as Error).message}`);
    narrativeContext.scopeResolutionFailed = true;
    // Return a degraded result rather than hard-failing.
    const emptyTier1: HuntCoordinatorTier1 = {
      tier: 1,
      ...emptyHuntForThreatResult(
        'no_searchable_terms',
        [],
        [],
        timeRange ?? { from: 'now-24h', to: 'now' },
        `Index scope resolution failed: ${(err as Error).message}`
      ),
    };
    return {
      status: 'tier1_only',
      report_id: reportId,
      run_id,
      index_patterns: [],
      tier2_targets: [],
      tier2_target_sources: [],
      report_intent_targets: [],
      actionable_indices: [],
      tier1: emptyTier1,
      // Not the `on_hits` gate: with no scope there is no allowlist for Tier 2 to
      // generate and execute against, so Tier 2 cannot run even when the run has report
      // text. The run fails as retryable below, so the report stays eligible and is not
      // retired without a query.
      tier2_skipped_reason: 'no_searchable_input',
      message: `Scope resolution failed: ${(err as Error).message}`,
      next_step:
        "Check Elasticsearch connectivity and the calling user's index privileges, then retry.",
      has_confirmed_hit: false,
      // Nothing about this run says whether the environment is clean, and a later run
      // can differ: the report may be indexed, the scope may resolve, the index may
      // come back. The report has to stay eligible.
      completeness: 'incomplete_retryable',
      completed_successfully: false,
      ...(excludedIocs ? { excluded_report_iocs: { count: excludedIocs.count } } : {}),
    };
  }

  // A blocked scope is a failed run, never a clean one: nothing in the universe is
  // visible to this hunt, so there is nothing to search and the caller must not write
  // hunt evidence.
  if (scope.status === 'blocked') {
    const { message, nextStep } = blockedScopeGuidance(scope, indexPatterns);
    narrativeContext.blockedByPolicyOnly = isBlockedByPolicyOnly(scope);
    return {
      status: 'blocked',
      report_id: reportId,
      run_id,
      // The wire contract says empty when blocked, whatever the scope carried: nothing
      // was hunted, so nothing is reported as hunted.
      index_patterns: [],
      tier2_targets: [],
      tier2_target_sources: [],
      report_intent_targets: [],
      actionable_indices: [],
      tier1: {
        tier: 1,
        ...emptyHuntForThreatResult(
          'scope_blocked',
          iocs,
          techniques,
          timeRange ?? scope.window,
          message
        ),
      },
      tier2_skipped_reason: 'scope_blocked',
      message,
      next_step: nextStep,
      has_confirmed_hit: false,
      // Nothing about this run says whether the environment is clean, and a later run
      // can differ: the report may be indexed, the scope may resolve, the index may
      // come back. The report has to stay eligible.
      completeness: 'incomplete_retryable',
      completed_successfully: false,
    };
  }

  // Names the scope dropped from the search: the run never looked there, so it is not a clean
  // search, and the same data view reproduces it. One final gap carries them.
  const scopeGaps = unsearchedGaps(scope, indexPatterns);
  // No `message` below names the dropped index on its own. The hunt child quotes `message` as
  // the gap that retired the report, so the scope gap goes on it, as a sentence of its own.
  const withScopeGap = (message: string): string => {
    if (scopeGaps.length === 0) return message;
    return `${/[.!?]$/.test(message) ? message : `${message}.`} ${scopeGaps[0].detail}`;
  };

  const tier1Raw = await huntForThreat(esClient, {
    scope: {
      search_patterns: scope.index_patterns,
      window: scope.window,
      row_limit: scope.row_limit,
    },
    iocs,
    techniques,
    time_range: timeRange,
    size,
    maxAssets,
  });

  // Drop internal grounding digests from the wire tier1 payload.
  const { sample_event_summaries: _summaries, ...tier1Wire } = tier1Raw;
  const tier1: HuntCoordinatorTier1 = { ...tier1Wire, tier: 1 };

  // Everything known before a tier reported: what the report lost to the input bounds
  // applies to every return below, whether or not Tier 2 ran.
  const runGaps = (readReportText: boolean) => [
    ...inputGaps(readReportText),
    ...scopeGaps,
    ...(tier1Raw.incomplete ?? []),
  ];

  // Report text, or the vendor or product the report names, is what Tier 2 can work
  // from when Tier 1 had nothing to search; a run with any of them is not gated on a
  // Tier 1 that never ran.
  const hasTier2Input = Boolean(text || reportContext?.vendor || reportContext?.product);
  const gatedSkipReason = decideTier2Skip({ tier2When, tier1: tier1Raw, hasTier2Input });

  // Stage 2: what Tier 2 may read, chosen now that the report was read and Tier 1 ran.
  // The model is a fallback inside it and spends tokens, so a run that Tier 2 will not
  // reach gets the deterministic targets only; they still describe the run.
  // The one place a hunt workload is mapped to a tier (see `HuntModels` for the reasoning).
  // A saved Cyber domain model replaces the tier for extraction, dataset matching, and
  // recommendations. ES|QL generation keeps Frontier when that model requires a prompt template.
  // `unavailable_model_tiers` follows this selection: a tier is listed only when one of its
  // consumers was left without a model.
  const extractionModel = selectHuntCallModel({
    tierModel: models.frontier,
    cyberModel: models.cyber,
  });
  const esqlModel = selectHuntCallModel({
    tierModel: models.frontier,
    cyberModel: models.cyber,
    messagesOnly: true,
  });
  const tier2Models: HuntBehaviorModels | undefined =
    extractionModel && esqlModel ? { extraction: extractionModel, esql: esqlModel } : undefined;
  const tier2Reachable = gatedSkipReason === null && tier2Models !== undefined && Boolean(text);
  // Dataset matching: a selection task from a list, so the efficient tier unless a
  // cyber-domain model is saved. Resolved once so the empty-target guard below keys
  // on the model the call actually used.
  const datasetMatchModel = tier2Reachable
    ? selectHuntCallModel({ tierModel: models.efficient, cyberModel: models.cyber })
    : undefined;
  const targets = await resolveTier2Targets({
    scope,
    tier1: tier1Raw,
    report: scopeReport,
    model: datasetMatchModel,
    messagesFallback: models.efficient,
    crossProjectSearch,
    logger,
  });

  /**
   * Every return that stops before Tier 2 produces a result. Completeness is computed
   * here rather than passed in: Tier 1's own gaps — partial shards, an index
   * that went away between scope resolution and the search — apply just as much on a
   * run where Tier 2 was skipped, and the hardcoded `true` these paths used before
   * silently discarded them.
   */
  const tier1Only = ({
    reason,
    message,
    nextStep,
    skipDetail,
    skipGapDetail,
    surfaceSkipDetail = false,
    // True only where Tier 2 was handed the report text before this run gave up on it.
    readReportText = false,
  }: {
    reason: HuntCoordinatorTier2SkipReason;
    message: string;
    nextStep: string;
    skipDetail?: string;
    skipGapDetail?: string;
    /** Carries `skipDetail` onto the result so the narrative can tell why `no_inference` happened. */
    surfaceSkipDetail?: boolean;
    readReportText?: boolean;
  }): HuntCoordinatorCoreResult => {
    // Tier 2 never ran on any of these paths, so nothing it could have executed
    // counts towards coverage.
    const skipGaps = coordinatorGaps({
      tier1: tier1Raw,
      tier2Executed: false,
      skipReason: reason,
      skipDetail,
      skipGapDetail,
    });
    const runAndSkipGaps = [...runGaps(readReportText), ...skipGaps];
    const completeness = huntCompletenessOf(runAndSkipGaps);
    // The coordinator's own gaps, not a copy of `tier1.incomplete` (which the caller
    // already has): on this path it's the only place `nothing_searched` and a
    // requested-but-unavailable Tier 2 reach the wire at all, since `next_step` here
    // is a fixed string rather than one assembled from the gaps.
    const coordinatorOwnGaps = [...inputGaps(readReportText), ...scopeGaps, ...skipGaps];
    return {
      status: 'tier1_only',
      report_id: reportId,
      run_id,
      index_patterns: scope.index_patterns,
      tier2_targets: targets.tier2_targets,
      tier2_target_sources: targets.tier2_target_sources,
      report_intent_targets: targets.report_intent_targets,
      actionable_indices: scope.actionable_indices,
      tier1,
      tier2_skipped_reason: reason,
      ...(surfaceSkipDetail && skipDetail ? { tier2_skip_detail: skipDetail } : {}),
      message: withScopeGap(message),
      next_step: nextStep,
      has_confirmed_hit: tier1Raw.has_confirmed_hit,
      completeness,
      completed_successfully: completedSuccessfully(completeness),
      retryable_reasons: retryableReasonsOf(runAndSkipGaps),
      ...(coordinatorOwnGaps.length > 0 ? { incomplete: coordinatorOwnGaps } : {}),
      ...(excludedIocs ? { excluded_report_iocs: { count: excludedIocs.count } } : {}),
    };
  };

  if (gatedSkipReason) {
    return tier1Only({
      reason: gatedSkipReason,
      message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (${gatedSkipReason}).`,
      nextStep:
        gatedSkipReason === 'no_searchable_input'
          ? 'IOC Hunt searched no indicator, and this run has no report text, vendor, or product for Behavior Hunt. Provide report text (or vendor/product) and re-run.'
          : tier1Raw.status === 'environment_hits_found'
            ? 'IOC Hunt matched. Re-run with tier2_when: "always" for behavioral rule proposals.'
            : tier1SearchedEnvironment(tier1Raw)
              ? 'No environment matches. Consider widening time_range.'
              : 'IOC Hunt searched no indicator, so widening time_range will not change the result. Re-run with tier2_when: "always" to hunt the report\'s behaviors.',
    });
  }

  if (!tier2Models) {
    const missingTiers = describeModelTiers(unavailableModelTiers(models, TIER2_MODEL_TIERS));
    return tier1Only({
      reason: 'no_inference',
      message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (no model available for the ${missingTiers}).`,
      nextStep: `Behavior Hunt needs a model for the ${missingTiers}. Create a GenAI connector if there is none, then pick it for the tier in Stack Management → Feature Settings.`,
    });
  }

  if (!text) {
    // There is no text on this path, so there is no dropped text either.
    const skipGaps = coordinatorGaps({
      tier1: tier1Raw,
      tier2Executed: false,
      skipReason: 'no_report_text',
    });
    const noTextGaps = [...runGaps(false), ...skipGaps];
    const completeness = huntCompletenessOf(noTextGaps);
    const coordinatorOwnGaps = [...inputGaps(false), ...scopeGaps, ...skipGaps];
    return {
      status: 'tier2_only_skipped',
      report_id: reportId,
      run_id,
      index_patterns: scope.index_patterns,
      tier2_targets: targets.tier2_targets,
      tier2_target_sources: targets.tier2_target_sources,
      report_intent_targets: targets.report_intent_targets,
      actionable_indices: scope.actionable_indices,
      tier1,
      tier2_skipped_reason: 'no_report_text',
      message: withScopeGap(
        `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (no report text).`
      ),
      next_step:
        'Behavior Hunt needs report text. Pass `text` explicitly or use a `report_id` whose `content.body_text` has been ingested.',
      has_confirmed_hit: tier1Raw.has_confirmed_hit,
      completeness,
      completed_successfully: completedSuccessfully(completeness),
      retryable_reasons: retryableReasonsOf(noTextGaps),
      ...(coordinatorOwnGaps.length > 0 ? { incomplete: coordinatorOwnGaps } : {}),
      ...(excludedIocs ? { excluded_report_iocs: { count: excludedIocs.count } } : {}),
    };
  }

  // Whether this environment holds data for the technology the report is about. Every input is
  // already computed, and a report that gets no Behavior Hunt saves its model spend. Only a
  // positive "no data" skips; anything unclear hunts as today.
  const technologies = reportContext?.technologies ?? { status: 'not_assessed' as const };
  const applicability = decideTechnologyApplicability({
    report: {
      technologies,
      categories: reportContext?.categories ?? [],
      hasTechniqueIds: techniques.length > 0 || (reportContext?.has_technique_behaviors ?? false),
      // A report without a loaded context has no history to read, which is not "never hunted".
      huntedBefore: reportContext?.hunted_before ?? true,
    },
    trigger,
    callerSuppliedInputs:
      callerText !== undefined || callerIocs !== undefined || callerTechniques !== undefined,
    ioc: {
      hitIndexCount: Math.max(tier1Raw.per_index.length, tier1Raw.has_confirmed_hit ? 1 : 0),
      searched: tier1SearchedEnvironment(tier1Raw),
      gapReasons: [...(tier1Raw.incomplete ?? []), ...inputGaps(true)].map(({ reason }) => reason),
    },
    environment: {
      scopeOk: scope.status === 'ok' && scope.visibility !== undefined,
      crossProjectSearch,
      remoteEntry: scope.visibility?.remote_entry ?? true,
      plainIndexCount: scope.visibility?.plain_index_count ?? 0,
      aliasCount: scope.visibility?.alias_count ?? 0,
      droppedPatternCount: scopeGaps.length,
      unparsedDataStreamCount: scope.visibility?.unparsed_data_stream_count ?? 0,
      datasetCount: scope.discovered.length,
      genericDatasetCount: scope.discovered.filter(isGenericDataset).length,
      otDatasets: curatedOtDatasets(scope.discovered),
      networkDatasets: curatedNetworkDatasets(scope.discovered),
    },
    reportMatchCount:
      scope.report_matches.length + countTechnologyDatasetMatches(technologies, scope.discovered),
    datasetMatch: datasetMatchAnswerOf(targets),
  });
  if (reportId !== undefined && technologies.status === 'named') {
    logger.info(
      `hunt_coordinator: technology applicability for report ${reportId} (${technologies.label}): ${
        applicability.outcome
      } - ${
        applicability.outcome === 'applicable'
          ? applicability.basis
          : applicability.outcome === 'unknown'
            ? applicability.why
            : applicability.checked.join('; ')
      }`
    );
  }
  if (applicability.outcome === 'no_data') {
    const { technology, checked } = applicability;
    return tier1Only({
      reason: 'no_data_for_technology',
      message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (no data for this technology in this environment: ${technology}).`,
      nextStep: `This environment has no data for the technology the report is about (${technology}), so Behavior Hunt was skipped and the report is retired. To hunt it, onboard its logs, then run a hunt on this report.`,
      skipDetail: technology,
      skipGapDetail: buildNoDataGapDetail(technology, checked),
      surfaceSkipDetail: true,
    });
  }

  // Nothing to point Tier 2 at is not a failure to run it: every signal came up empty,
  // and a later run over the same data finds the same. `always` does not override it,
  // because a query with no allowed index could only be refused at the source gate.
  //
  // That only holds when every signal was consulted. Choosing a dataset by model is the last
  // one, and without a model for that call it never ran, so "no targets" says nothing
  // about this report and a run with the model restored may find some. The call uses the
  // Efficient tier unless a Cyber domain model is saved. Either one counts: a saved Cyber
  // model that found nothing is `no_tier2_targets`, not a missing Efficient tier. A call
  // that never ran stays retryable, and is not a report to retire.
  //
  // The same holds for a call that ran and failed: no answer is not an empty answer, so it stays
  // retryable too. Only a call that answered and found nothing retires the report.
  if (targets.tier2_targets.length === 0) {
    if (targets.dataset_match?.status === 'failed') {
      const failure = targets.dataset_match.message ?? 'the model call failed';
      return tier1Only({
        reason: 'no_inference',
        message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (the dataset-match model call failed: ${failure}).`,
        nextStep:
          'Behavior Hunt could not choose where to hunt because the dataset-match model call failed. Check the connector for the model that tier uses; the next sweep retries.',
        skipDetail: failure,
        surfaceSkipDetail: true,
      });
    }
    if (
      !datasetMatchModel &&
      needsModelDatasetMatch({ scope, tier1: tier1Raw, report: scopeReport })
    ) {
      const missingTier = describeModelTiers(['efficient']);
      return tier1Only({
        reason: 'no_inference',
        message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (no model available for the ${missingTier} to choose where to hunt).`,
        nextStep: `Behavior Hunt could not choose where to hunt because the ${missingTier} has no model. Create a GenAI connector if there is none, then pick it for the tier in Stack Management → Feature Settings.`,
      });
    }
    return tier1Only({
      reason: 'no_tier2_targets',
      message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt skipped (no_tier2_targets).`,
      nextStep:
        "The report matched no dataset, IOC Hunt hit no index, and no index in the default data view carries process telemetry, so Behavior Hunt had no safe target. Install an integration for the report's vendor to hunt its behaviors.",
    });
  }

  let articleContext = buildArticleContext(tier1Raw, maxSamples);
  if (!articleContext && tier1Raw.time_range !== undefined) {
    const sampleEvents = await sampleTier2TargetEvents({
      esClient,
      targets: targets.tier2_targets,
      window: tier1Raw.time_range,
      maxSamples,
      logger,
    });
    articleContext = buildArticleContext(tier1Raw, maxSamples, {
      targets: targets.tier2_targets,
      sampleEvents,
    });
  }
  // The ledger continues the scheduled sweep over the report's own text. A manual run replays the
  // whole report (candidate selection lifts the hunt-once gate for it), and caller-supplied text is
  // a different search, so neither skips what an earlier run searched or carries its pending ids.
  const continuation =
    trigger === 'scheduled' && callerText === undefined && reportContext
      ? reportContext
      : undefined;
  let tier2Raw: HuntBehaviorResult;
  try {
    tier2Raw = await huntBehavior(
      tier2Models,
      logger,
      {
        text,
        report_id: reportId,
        llm_confidence_threshold: llmThreshold,
        iocs: iocs.map((ioc) => ({ type: ioc.type, value: ioc.value })),
        ...(excludedIocs && excludedIocs.values.length > 0
          ? { excluded_iocs: excludedIocs.values }
          : {}),
        article_context: articleContext,
        window: tier1Raw.time_range,
        size,
        row_limit: scope.row_limit,
        // Every reader downstream (the allowlist, the schema probe, the publish/execute
        // gates, the hit bar) treats this as the set Tier 2 may read.
        allowed_indices: tier2AllowedIndices({
          targets: targets.tier2_targets,
          universe: scope.index_patterns,
          crossProjectSearch,
        }),
        cross_project_search: crossProjectSearch,
        ...(crossProjectSearch
          ? { excluded_indices: unqualifiedExclusions(scope.index_patterns) }
          : {}),
        ...(continuation
          ? {
              already_searched_technique_ids: continuation.already_searched_technique_ids,
              pending_technique_ids: continuation.pending_technique_ids,
            }
          : {}),
      },
      esClient,
      mitreDataClient
    );
  } catch (err) {
    logger.warn(`hunt_coordinator: tier2 huntBehavior failed — ${(err as Error).message}`);
    return tier1Only({
      reason: 'tier2_failed',
      message: `IOC Hunt: ${tier1Raw.status}. Behavior Hunt failed: ${(err as Error).message}`,
      nextStep: 'Behavior Hunt LLM call failed. Check connector configuration and retry.',
      skipDetail: (err as Error).message,
      // Tier 2 had the text and failed on it, so the prefix it read is what it failed on.
      readReportText: true,
    });
  }

  const tier2: HuntCoordinatorTier2 = { ...tier2Raw, tier: 2 };
  const hasConfirmedHit = tier1Raw.has_confirmed_hit || tier2Raw.has_hit;
  const tier2Gaps = tier2Raw.incomplete ?? [];
  // Tier 2 ran, which is not the same as Tier 2 having searched: extraction can return
  // no candidate at all, and a proposed behavior whose query never executed queried
  // nothing either. Both leave `behaviors` empty of executions, so this is what decides
  // whether anything reached the environment on a run where Tier 1 mapped nothing.
  // An absent `execution` is a behavior that never reached execute, which queried
  // exactly as much as one that executed and returned nothing: nothing.
  const tier2Executed = tier2Raw.behaviors.some(({ execution }) => execution?.executed === true);
  const ownGaps = coordinatorGaps({ tier1: tier1Raw, tier2Executed });
  const gaps = [...runGaps(true), ...tier2Gaps, ...ownGaps];
  // The coordinator's own gaps, not a copy of `tier1.incomplete` / `tier2.incomplete`
  // (the caller already has both of those).
  const coordinatorOwnGaps = [...inputGaps(true), ...scopeGaps, ...ownGaps];
  // Both tiers ran, so `completed_successfully` is no longer a hardcoded `true`: it
  // follows the gaps each tier reported. A deterministic gap still retires the report,
  // because re-running reproduces it exactly and would re-spend the generation budget
  // on the same techniques forever — but it retires as `incomplete_final`, so a caller
  // writing hunt evidence can tell a searched-and-clean environment from one this run
  // never reached.
  //
  // When Tier 1 mapped nothing (`no_searchable_terms`), the report handed Tier 2 no
  // indicators, and no Tier 2 query grounded either, short-prose KEV bodies fail the
  // grounding gate the same way every sweep. Leaving that retryable turned every
  // IOC-less KEV entry into a Tier 2 call per sweep that never retired (seen live).
  // Unsearchable indicators still count: `assertEsqlGroundedInReport` accepts them as
  // literals even when Tier 1 could not search them, so require `iocs.length === 0`.
  // Techniques-only stays outside this cut (`no_environment_hits`, not
  // `no_searchable_terms`), and if even one behavior grounded and executed the remaining
  // ungrounded ones keep their retry.
  const nothingGroundable =
    tier1Raw.status === 'no_searchable_terms' && iocs.length === 0 && !tier2Executed;
  // Extraction did not run only when the managed ATT&CK catalog was missing or disabled, which leaves
  // one report-level gap (no technique_id); per-technique catalog gaps mean it ran. Then the recorded
  // pending list is neither consumed nor replaced.
  const extractionRan = !tier2Gaps.some(
    ({ reason, technique_id: techniqueId }) =>
      !techniqueId && (reason === 'catalog_unavailable' || reason === 'catalog_disabled')
  );
  // A technique an earlier run left pending gets exactly one more run. When this run's extraction
  // did not return it, nothing can search it (only extracted techniques are searched), so it is
  // given up on: its gap is still reported, but it no longer keeps the report eligible, and it is
  // not carried forward again. Without this bound the gap is re-emitted every sweep until the
  // publish-date window closes, re-running Tier 1 and an extraction call each time.
  // A technique the extraction did return counts as named even if it did not survive validation:
  // its own gap (a refused quote, a failed query) keeps its retry. Only the `generation_budget`
  // gap that `pendingGaps` adds for a technique nothing named is the one given up on.
  const namedTechniqueIds = new Set([
    ...tier2Raw.behaviors.map(({ technique_id: techniqueId }) => techniqueId),
    ...tier2Gaps
      .filter(({ reason }) => reason !== 'generation_budget')
      .map(({ technique_id: techniqueId }) => techniqueId),
  ]);
  const droppedTechniqueIds = new Set(
    extractionRan
      ? (continuation?.pending_technique_ids ?? []).filter(
          (techniqueId) => !namedTechniqueIds.has(techniqueId)
        )
      : []
  );
  const completenessContext = {
    ...(nothingGroundable ? { treatAsFinal: FINAL_WHEN_NOTHING_SEARCHABLE } : {}),
    finalTechniqueIds: droppedTechniqueIds,
  };
  const completeness = huntCompletenessOf(gaps, completenessContext);

  const coreResult: HuntCoordinatorCoreResult = {
    status: 'tier1_and_tier2',
    report_id: reportId,
    run_id,
    index_patterns: scope.index_patterns,
    tier2_targets: targets.tier2_targets,
    tier2_target_sources: targets.tier2_target_sources,
    report_intent_targets: targets.report_intent_targets,
    actionable_indices: scope.actionable_indices,
    tier1,
    tier2,
    message: withScopeGap(
      `IOC Hunt: ${tier1Raw.status}. Behavior Hunt: ${tier2Raw.status} ` +
        `(${tier2Raw.behaviors.length} proposed` +
        `${gaps.length > 0 ? `, ${gaps.length} coverage gap(s)` : ''}).`
    ),
    next_step:
      tier2Raw.status === 'behaviors_proposed'
        ? gaps.length > 0
          ? `Behaviors proposed, but ${gaps.length} part(s) of this hunt did not run: ` +
            `${gaps.map(({ detail }) => detail).join(' ')}`
          : hasConfirmedHit
            ? 'Behaviors proposed; at least one tier confirmed an environment hit.'
            : 'Behaviors proposed for Investigation staging.'
        : 'No behavioral candidates survived catalog validation.',
    has_confirmed_hit: hasConfirmedHit,
    completeness,
    completed_successfully: completedSuccessfully(completeness),
    retryable_reasons: retryableReasonsOf(gaps, completenessContext),
    ...(coordinatorOwnGaps.length > 0 ? { incomplete: coordinatorOwnGaps } : {}),
    ...(excludedIocs ? { excluded_report_iocs: { count: excludedIocs.count } } : {}),
    searched_technique_ids: getSearchedTechniqueIds(tier2Raw),
    // Left out when extraction did not run: an absent list keeps what the report recorded, while
    // an empty one would erase the techniques an earlier run still owes.
    ...(extractionRan
      ? {
          pending_technique_ids: getPendingTechniqueIds(
            tier2Raw,
            nothingGroundable ? { treatAsFinal: FINAL_WHEN_NOTHING_SEARCHABLE } : {}
          ).filter((techniqueId) => !droppedTechniqueIds.has(techniqueId)),
        }
      : {}),
    replayed_whole_report:
      trigger === 'manual' &&
      callerText === undefined &&
      callerIocs === undefined &&
      callerTechniques === undefined,
  };

  if (!hasConfirmedHit) {
    return coreResult;
  }

  const recommendationContext = [
    narrativeContext.reportTitle ? `Report: ${narrativeContext.reportTitle}` : undefined,
    ...tier2Raw.behaviors.map((b) => `${b.technique_id} ${b.technique_name}: ${b.evidence_quote}`),
    tier1Raw.affected_assets.hosts.length > 0
      ? `Hosts: ${tier1Raw.affected_assets.hosts.map((h) => h.name).join(', ')}`
      : undefined,
    tier1Raw.affected_assets.users.length > 0
      ? `Users: ${tier1Raw.affected_assets.users.map((u) => u.name).join(', ')}`
      : undefined,
    tier1Raw.affected_assets.services.length > 0
      ? `Services: ${tier1Raw.affected_assets.services.map((s) => s.name).join(', ')}`
      : undefined,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');

  const recommendations = await generateRecommendations({
    // A few short grounded lines with a deterministic floor, so the efficient tier
    // unless a cyber-domain model is saved. The efficient model takes the call when
    // the gateway rejects the cyber model's template.
    model: selectHuntCallModel({ tierModel: models.efficient, cyberModel: models.cyber }),
    messagesFallback: models.efficient,
    logger,
    result: coreResult,
    context: recommendationContext,
  });

  return { ...coreResult, recommendations };
};

/**
 * Runs the two-tier hunt and derives the Investigation narrative from the
 * structured outcome, so every caller (the hunt child, the standalone route)
 * gets the same deterministic story for the same result.
 */
export const huntCoordinator = async (
  clients: HuntCoordinatorClients,
  models: HuntModels,
  logger: Logger,
  params: HuntCoordinatorParams
): Promise<HuntCoordinatorResult> => {
  const narrativeContext: HuntNarrativeContext = {};
  const coreResult = await huntCoordinatorCore(clients, models, logger, params, narrativeContext);
  const unavailable = unavailableModelTiers(models);
  const core: HuntCoordinatorCoreResult =
    unavailable.length > 0 ? { ...coreResult, unavailable_model_tiers: unavailable } : coreResult;
  return {
    ...core,
    headline: buildHuntHeadline(core, narrativeContext),
    narrative: buildHuntNarrative(core, narrativeContext),
  };
};
