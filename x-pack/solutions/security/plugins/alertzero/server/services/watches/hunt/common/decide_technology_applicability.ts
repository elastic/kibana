/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import type { DiscoveredDataset } from './discover_hunt_datasets';
import { normalizeVendorToken } from './match_hunt_datasets';
import type { ReportTechnologies } from './report_technologies';

/** Whether this environment holds data for the technology a report is about. */
export type TechnologyApplicability =
  | { outcome: 'applicable'; basis: string }
  | { outcome: 'unknown'; why: string }
  | { outcome: 'no_data'; technology: string; checked: string[] };

/** What the dataset-match model did, as far as the decision can tell. */
export type DatasetMatchAnswer =
  /** The model was never asked. */
  | 'not_called'
  /** The call failed, so there is no answer. */
  | 'failed'
  | 'matched'
  /** Answered and named no dataset at all. The only answer that supports a skip. */
  | 'named_nothing'
  /** Named a dataset the code dropped (not in the list, or below the confidence floor). */
  | 'named_unusable'
  /** Nothing was offered to choose from. */
  | 'no_datasets'
  /** The answer was empty and nothing recorded what that meant. */
  | 'unclear';

export interface TechnologyApplicabilityInput {
  report: {
    technologies: ReportTechnologies;
    categories: readonly string[];
    /** The report carries ATT&CK technique ids of its own. */
    hasTechniqueIds: boolean;
    /** This space already hunted the report. */
    huntedBefore: boolean;
  };
  trigger: 'manual' | 'scheduled';
  ioc: {
    /** Indices IOC Hunt hit. */
    hitIndexCount: number;
    /** Reasons of the gaps IOC Hunt and the input bounds recorded; any of them means a cut-short search. */
    gapReasons: readonly HuntIncompleteReason[];
  };
  environment: {
    scopeOk: boolean;
    crossProjectSearch: boolean;
    /** A universe entry or a resolved name lives on a remote cluster. */
    remoteEntry: boolean;
    /** Visible indices that are not data streams or their backing indices. */
    plainIndexCount: number;
    aliasCount: number;
    /** Names the scope dropped from the search. */
    droppedPatternCount: number;
    datasetCount: number;
    /** Discovered datasets that carry OT or IoT telemetry (`curatedOtDatasets`). */
    otDatasets: readonly string[];
  };
  /** Datasets the report's own vendor or product matched. */
  reportMatchCount: number;
  datasetMatch: DatasetMatchAnswer;
}

/** The categories that say a report describes adversary activity rather than a product advisory. */
const ADVERSARY_ACTIVITY_CATEGORIES: ReadonlySet<string> = new Set([
  'apt',
  'nation-state',
  'malware',
  'ransomware',
  'cybercrime',
  'phishing',
  'insider-threat',
  'data-breach',
]);

/** Discovery is uncapped but the model is offered at most this many datasets. */
const MAX_DATASETS_FOR_DECISION = 200;

/** Gap reasons that mean IOC Hunt did not search everything it had. */
const IOC_CUT_SHORT_REASONS: ReadonlySet<HuntIncompleteReason> = new Set([
  'search_partial',
  'index_unavailable',
  'input_truncated',
]);

/** Dataset vendor tokens of OT and IoT network monitoring products. Extend when a live run shows a miss. */
const OT_TELEMETRY_VENDORS: ReadonlySet<string> = new Set([
  'claroty',
  'clarotyctd',
  'clarotyxdome',
  'nozomi',
  'nozominetworks',
  'dragos',
  'armis',
]);

/** ICS protocol datasets of the Zeek integration. */
const OT_PROTOCOL_DATASETS: ReadonlySet<string> = new Set([
  'zeek.modbus',
  'zeek.dnp3',
  'zeek.s7comm',
  'zeek.bacnet',
  'zeek.enip',
  'zeek.iec104',
]);

/** The discovered datasets that carry OT or IoT telemetry, in discovery order. */
export const curatedOtDatasets = (datasets: readonly DiscoveredDataset[]): string[] =>
  datasets
    .filter(
      ({ dataset, vendor }) =>
        OT_PROTOCOL_DATASETS.has(dataset) || OT_TELEMETRY_VENDORS.has(normalizeVendorToken(vendor))
    )
    .map(({ dataset }) => dataset);

const unknown = (why: string): TechnologyApplicability => ({ outcome: 'unknown', why });

/**
 * Decides whether this environment holds data for the technology the report is about. One
 * principle runs through it: only a positive conclusion skips. A signal that is missing, cut
 * short, failed or not fully visible gives `unknown`, and `unknown` hunts as today. Evidence that
 * the technology is here gives `applicable`. `no_data` needs every condition at once.
 *
 * Pure: no Elasticsearch, no model, nothing from the wire.
 */
export const decideTechnologyApplicability = (
  input: TechnologyApplicabilityInput
): TechnologyApplicability => {
  const { report, trigger, ioc, environment, reportMatchCount, datasetMatch } = input;
  const { technologies } = report;

  // 1. The report names only devices or appliances, and describes no adversary activity.
  if (technologies.status === 'not_assessed') {
    return unknown('the report was not assessed for the technology it is about');
  }
  if (technologies.status === 'none_named') {
    return unknown('the report names no specific technology');
  }
  if (!technologies.deviceOnly) {
    return unknown('the report names software, an operating system or a service, not only devices');
  }
  if (
    report.hasTechniqueIds ||
    report.categories.some((c) => ADVERSARY_ACTIVITY_CATEGORIES.has(c))
  ) {
    return unknown('the report describes adversary activity');
  }

  // 2. A manual run names the report and always hunts it.
  if (trigger === 'manual') return unknown('manual run');

  // 3. Only the report's first hunt in this space.
  if (report.huntedBefore) return unknown('this space already hunted the report');

  // 4. IOC Hunt searched everything it had and hit no index.
  if (ioc.hitIndexCount > 0) {
    return { outcome: 'applicable', basis: 'IOC Hunt hit an index in this environment' };
  }
  if (ioc.gapReasons.some((reason) => IOC_CUT_SHORT_REASONS.has(reason))) {
    return unknown('IOC Hunt did not search everything it had');
  }

  // 5. The environment was fully visible to discovery.
  if (!environment.scopeOk) return unknown('the index scope was not fully resolved');
  if (environment.crossProjectSearch) return unknown('cross-project search is on');
  if (environment.remoteEntry) return unknown('the data view reaches a remote cluster');
  if (environment.plainIndexCount > 0) return unknown('the data view includes plain indices');
  if (environment.aliasCount > 0) return unknown('the data view includes aliases');
  if (environment.droppedPatternCount > 0) {
    return unknown('part of the data view could not be searched');
  }
  if (environment.datasetCount < 1) return unknown('no dataset was discovered');
  if (environment.datasetCount > MAX_DATASETS_FOR_DECISION) {
    return unknown(`more than ${MAX_DATASETS_FOR_DECISION} datasets were discovered`);
  }

  // 6. No dataset matched the report's vendor or product.
  if (reportMatchCount > 0) {
    return { outcome: 'applicable', basis: "a dataset matched the report's vendor or product" };
  }

  // 7. No curated OT or IoT telemetry dataset is present.
  if (environment.otDatasets.length > 0) {
    return {
      outcome: 'applicable',
      basis: `OT or IoT telemetry is present (${environment.otDatasets.join(', ')})`,
    };
  }

  // 8. The model was asked which dataset the report is about and named none at all.
  switch (datasetMatch) {
    case 'matched':
      return { outcome: 'applicable', basis: 'the dataset-match model chose a dataset' };
    case 'named_nothing':
      break;
    case 'not_called':
      return unknown('the dataset-match model was not asked');
    case 'failed':
      return unknown('the dataset-match model call failed');
    case 'named_unusable':
      return unknown('the dataset-match model named a dataset that could not be used');
    case 'no_datasets':
      return unknown('the dataset-match model had no dataset to choose from');
    case 'unclear':
      return unknown('the dataset-match answer was empty and its meaning is unknown');
  }

  return {
    outcome: 'no_data',
    technology: technologies.label,
    checked: [
      'IOC Hunt found no match in any index',
      "no dataset matched the report's vendor or product",
      `none of the ${environment.datasetCount} ${
        environment.datasetCount === 1 ? 'dataset' : 'datasets'
      } in the default data view is OT or IoT telemetry`,
      'the dataset-match model named no dataset',
    ],
  };
};
