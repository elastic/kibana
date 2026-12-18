/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import type { HuntForThreatServiceResult } from '../tier1/types';
import {
  countTechnologyDatasetMatches,
  curatedNetworkDatasets,
  curatedOtDatasets,
  isGenericDataset,
} from './decide_technology_applicability';
import type {
  DatasetMatchAnswer,
  TechnologyApplicabilityInput,
  TechnologyApplicabilityPreSearchInput,
} from './decide_technology_applicability';
import type { ReportHuntContext } from './load_report_context';
import type { ResolvedHuntScope } from './resolve_index_scope';
import type { Tier2Targets } from './resolve_tier2_targets';
import { tier1SearchedEnvironment } from './searched_environment';

export interface PreSearchGateParams {
  reportContext: Pick<
    ReportHuntContext,
    'technologies' | 'categories' | 'has_technique_behaviors' | 'hunted_before'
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
      hasTechniqueIds: techniques.length > 0 || (reportContext?.has_technique_behaviors ?? false),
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
