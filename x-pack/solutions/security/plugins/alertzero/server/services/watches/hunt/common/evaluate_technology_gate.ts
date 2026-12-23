/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import { huntForThreat } from '../tier1/hunt_for_threat';
import { isTier1SearchableIoc } from '../tier1/attribute_hits';
import type { HuntForThreatServiceResult } from '../tier1/types';
import type { HuntModels } from '../types';
import {
  countTechnologyDatasetMatches,
  curatedNetworkDatasets,
  curatedOtDatasets,
  decideTechnologyApplicability,
  decideTechnologyApplicabilityPreSearch,
  isGenericDataset,
} from './decide_technology_applicability';
import type {
  DatasetMatchAnswer,
  TechnologyApplicability,
  TechnologyApplicabilityInput,
  TechnologyApplicabilityPreSearchInput,
} from './decide_technology_applicability';
import type { HuntScopeReportContext } from './match_hunt_datasets';
import { loadReportHuntContext } from './load_report_context';
import type { ReportHuntContext } from './load_report_context';
import { resolveHuntScope } from './resolve_index_scope';
import type { ResolvedHuntScope } from './resolve_index_scope';
import { resolveTier2Targets } from './resolve_tier2_targets';
import type { Tier2Targets } from './resolve_tier2_targets';
import { selectHuntCallModel } from './select_hunt_call_model';
import { tier1SearchedEnvironment } from './searched_environment';
import { clampHuntReportText, decideTier2Skip } from './tier2_gating';
import { unsearchedGaps } from './unsearched_patterns';

export interface PreSearchGateParams {
  reportContext: Pick<
    ReportHuntContext,
    | 'technologies'
    | 'categories'
    | 'text'
    | 'has_technique_behaviors'
    | 'adversary_activity'
    | 'has_deferred_iocs'
    | 'hunted_before'
  > | null;
  /** The technique ids the run hunts: the report's own, or the caller's. */
  techniques: readonly string[];
  trigger: 'manual' | 'scheduled';
  callerSuppliedInputs: boolean;
  crossProjectSearch: boolean;
  scope: Pick<ResolvedHuntScope, 'status' | 'visibility' | 'discovered' | 'report_matches'>;
  /** Patterns the scope could not resolve or search. */
  scopeGapCount: number;
}

/**
 * Whether the report may describe something an attacker did: always, unless enrich answered that it
 * only describes what a flaw could allow. A missing answer says nothing either way, and smaller
 * models leave it out on reports of real attacks too. A technique id counts whatever the answer.
 */
const mayDescribeAttack = (
  reportContext: PreSearchGateParams['reportContext'],
  techniques: readonly string[]
): boolean =>
  techniques.length > 0 ||
  reportContext?.adversary_activity !== 'potential' ||
  reportContext.has_technique_behaviors;

/** What the technology decision reads before IOC Hunt or the model run. */
export const buildPreSearchGateInput = ({
  reportContext,
  techniques,
  trigger,
  callerSuppliedInputs,
  crossProjectSearch,
  scope,
  scopeGapCount,
}: PreSearchGateParams): TechnologyApplicabilityPreSearchInput => {
  const technologies = reportContext?.technologies ?? { status: 'not_assessed' as const };
  const { visibility, discovered } = scope;
  return {
    report: {
      technologies,
      categories: reportContext?.categories ?? [],
      mayDescribeAttack: mayDescribeAttack(reportContext, techniques),
      textLength: reportContext?.text?.trim().length ?? 0,
      hasDeferredIocs: reportContext?.has_deferred_iocs ?? false,
      // A report without a loaded context has no history to read, which is not "never hunted".
      huntedBefore: reportContext?.hunted_before ?? true,
    },
    trigger,
    callerSuppliedInputs,
    environment: {
      scopeOk: scope.status === 'ok' && visibility !== undefined,
      crossProjectSearch,
      remoteEntry: visibility?.remote_entry ?? true,
      plainIndexCount: visibility?.plain_index_count ?? 0,
      aliasCount: visibility?.alias_count ?? 0,
      droppedPatternCount: scopeGapCount,
      unparsedDataStreamCount: visibility?.unparsed_data_stream_count ?? 0,
      datasetCount: discovered.length,
      genericDatasetCount: discovered.filter(isGenericDataset).length,
      otDatasets: curatedOtDatasets(discovered),
      networkDatasets: curatedNetworkDatasets(discovered),
    },
    reportMatchCount:
      scope.report_matches.length + countTechnologyDatasetMatches(technologies, discovered),
  };
};

/** What IOC Hunt found and whether it searched everything, in the terms the decision reads. */
export const buildIocGateInput = (
  tier1: HuntForThreatServiceResult,
  inputGapReasons: readonly HuntIncompleteReason[]
): TechnologyApplicabilityInput['ioc'] => ({
  hitIndexCount: Math.max(tier1.per_index.length, tier1.has_confirmed_hit ? 1 : 0),
  searched: tier1SearchedEnvironment(tier1),
  gapReasons: [...(tier1.incomplete ?? []).map(({ reason }) => reason), ...inputGapReasons],
});

/** What the dataset-match model did on this run, in the terms the applicability decision reads. */
export const datasetMatchAnswerOf = ({
  dataset_match: match,
  empty_answer: emptyAnswer,
}: Pick<Tier2Targets, 'dataset_match' | 'empty_answer'>): DatasetMatchAnswer => {
  if (match === undefined) return 'not_called';
  if (match.status === 'failed' || match.status === 'matched') return match.status;
  return emptyAnswer ?? 'unclear';
};

/** Whether the report's loader dropped any search term or text, which the coordinator reports as an `input_truncated` gap. */
export const lostReportInput = (truncated: ReportHuntContext['truncated']): boolean =>
  Boolean(
    (truncated?.iocs && (truncated.iocs.dropped > 0 || truncated.iocs.oversized)) ||
    (truncated?.techniques && truncated.techniques.dropped > 0) ||
    (truncated?.text && truncated.text.dropped > 0)
  );

export interface TechnologyGateDeps {
  /** Runs as the calling user, like the coordinator's, so unreadable indices read as gaps. */
  esClient: ElasticsearchClient;
  /** The internal user, for the hidden reports index. */
  reportsEsClient: ElasticsearchClient;
  models: HuntModels;
  logger: Logger;
  spaceId: string;
  indexPatterns: string[];
  policySkippedPatterns?: string[];
  crossProjectSearch: boolean;
}

export interface TechnologyGateParams {
  reportId: string;
  trigger: 'manual' | 'scheduled';
  tier2When: 'on_hits' | 'always' | 'never';
}

const unknown = (why: string): TechnologyApplicability => ({ outcome: 'unknown', why });

/** Thrown to unwind the pipeline when the caller's deadline passes. */
const stopIfAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw new Error('the technology gate deadline passed');
};

/**
 * Decides whether the environment holds data for a report's technology, reading what the hunt
 * coordinator reads. Only a positive `no_data` skips; failures, missing inputs and a passed
 * deadline are `unknown`. Cheap conditions settle it before any search or model call.
 */
export const evaluateTechnologyGate = async (
  deps: TechnologyGateDeps,
  { reportId, trigger, tier2When }: TechnologyGateParams,
  { signal }: { signal: AbortSignal }
): Promise<TechnologyApplicability> => {
  const { esClient, reportsEsClient, models, logger, spaceId, indexPatterns, crossProjectSearch } =
    deps;
  if (trigger === 'manual') return unknown('manual run');
  try {
    const reportContext = await loadReportHuntContext({
      esClient: reportsEsClient,
      spaceId,
      reportId,
    });
    stopIfAborted(signal);
    if (reportContext === null) return unknown('the report was not found in this space');
    if (reportContext.extraction_pending) return unknown('the report has not been enriched yet');
    if (reportContext.technologies.status !== 'named') {
      return unknown('the report names no specific technology');
    }
    if (reportContext.has_deferred_iocs) {
      return unknown('the report has indicators no model has reviewed yet');
    }

    const { iocs, techniques, truncated } = reportContext;
    const text = clampHuntReportText(reportContext.text);
    const searchableIocs = iocs.filter(isTier1SearchableIoc);
    const scopeReport: HuntScopeReportContext = {
      vendor: reportContext.vendor,
      product: reportContext.product,
      text,
      iocs: searchableIocs,
      techniques,
    };
    const scope = await resolveHuntScope({
      esClient,
      spaceId,
      indexPatterns,
      policySkippedPatterns: deps.policySkippedPatterns,
      crossProjectSearch,
      report: scopeReport,
      logger,
    });
    stopIfAborted(signal);
    if (scope.status === 'blocked') return unknown('the index scope was blocked');

    const scopeGaps = unsearchedGaps(scope, indexPatterns);
    const preSearchInput = buildPreSearchGateInput({
      reportContext,
      techniques,
      trigger,
      callerSuppliedInputs: false,
      crossProjectSearch,
      scope,
      scopeGapCount: scopeGaps.length,
    });
    const preSearch = decideTechnologyApplicabilityPreSearch(preSearchInput);
    if (preSearch.outcome !== 'search_needed') return preSearch;

    const tier1 = await huntForThreat(esClient, {
      scope: {
        search_patterns: scope.index_patterns,
        window: scope.window,
        row_limit: scope.row_limit,
      },
      iocs,
      techniques,
      signal,
    });
    stopIfAborted(signal);

    const hasTier2Input = Boolean(text || reportContext.vendor || reportContext.product);
    const gatedSkipReason = decideTier2Skip({ tier2When, tier1, hasTier2Input });
    const extractionModel = selectHuntCallModel({
      tierModel: models.frontier,
      cyberModel: models.cyber,
    });
    const esqlModel = selectHuntCallModel({
      tierModel: models.frontier,
      cyberModel: models.cyber,
      messagesOnly: true,
    });
    const tier2Reachable =
      gatedSkipReason === null &&
      extractionModel !== undefined &&
      esqlModel !== undefined &&
      Boolean(text);
    const datasetMatchModel = tier2Reachable
      ? selectHuntCallModel({ tierModel: models.efficient, cyberModel: models.cyber })
      : undefined;
    const targets = await resolveTier2Targets({
      scope,
      tier1,
      report: scopeReport,
      model: datasetMatchModel,
      messagesFallback: models.efficient,
      crossProjectSearch,
      logger,
      signal,
    });
    stopIfAborted(signal);

    const inputGapReasons: HuntIncompleteReason[] = lostReportInput(truncated)
      ? ['input_truncated']
      : [];
    const decision = decideTechnologyApplicability({
      ...preSearchInput,
      ioc: buildIocGateInput(tier1, inputGapReasons),
      datasetMatch: datasetMatchAnswerOf(targets),
    });
    if (decision.outcome !== 'no_data') return decision;

    return {
      ...decision,
      checked: [
        ...decision.checked,
        `${scope.index_patterns.length} index pattern(s) over ${scope.window.from} to ${scope.window.to}, ${searchableIocs.length} searchable indicator(s)`,
      ],
    };
  } catch (err) {
    logger.debug(`technology gate: could not decide, hunting as usual: ${(err as Error).message}`);
    return unknown('the decision could not be completed');
  }
};
