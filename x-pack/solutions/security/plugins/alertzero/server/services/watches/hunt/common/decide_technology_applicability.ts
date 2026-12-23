/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import type { DiscoveredDataset } from './discover_hunt_datasets';
import {
  MAX_MODEL_DATASET_OPTIONS,
  matchDatasetsDeterministic,
  normalizeVendorToken,
} from './match_hunt_datasets';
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
  /** Answered empty, but the prompt carried only part of the report, so the rest was never assessed. */
  | 'input_truncated'
  /** Nothing was offered to choose from. */
  | 'no_datasets'
  /** The answer was empty and nothing recorded what that meant. */
  | 'unclear';

export interface TechnologyApplicabilityInput {
  report: {
    technologies: ReportTechnologies;
    categories: readonly string[];
    /** The run hunts ATT&CK technique ids (the report's own or the caller's), or what enrich found may be something an attacker did. */
    mayDescribeAttack: boolean;
    /** Characters of report text enrich read. */
    textLength: number;
    /** The report holds indicators no model has reviewed yet, which IOC Hunt does not search. */
    hasDeferredIocs: boolean;
    /** This space already hunted the report. */
    huntedBefore: boolean;
  };
  trigger: 'manual' | 'scheduled';
  /** The caller passed indicators, techniques or text of its own, so the run is not a plain sweep of the report. */
  callerSuppliedInputs: boolean;
  ioc: {
    /** Indices IOC Hunt hit. */
    hitIndexCount: number;
    /** IOC Hunt had an indicator to search and searched the environment. */
    searched: boolean;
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
    /** Visible data streams whose name discovery cannot read as `<type>-<dataset>-<namespace>`. */
    unparsedDataStreamCount: number;
    datasetCount: number;
    /** Discovered datasets that carry arbitrary logs, so the product behind them is not named (`isGenericDataset`). */
    genericDatasetCount: number;
    /** Discovered datasets that carry OT or IoT telemetry (`curatedOtDatasets`). */
    otDatasets: readonly string[];
    /** Discovered datasets that carry network telemetry (`curatedNetworkDatasets`). */
    networkDatasets: readonly string[];
  };
  /** Datasets the report's own vendor or product matched. */
  reportMatchCount: number;
  datasetMatch: DatasetMatchAnswer;
}

/**
 * The shortest report text that can skip. A shorter one is usually a summary of an article enrich
 * never saw, and models do answer `potential` for a short notice that only hints at an attack.
 */
export const MIN_SKIP_TEXT_CHARS = 1_000;

/**
 * The only categories a product advisory carries. A report skips only when it has categories and
 * every one is here, so a category added later, or none, never reads as "no adversary activity".
 */
const ADVISORY_CATEGORIES: ReadonlySet<string> = new Set([
  'vulnerability',
  'iot-ot',
  'iot',
  'ot-ics',
  'general',
  'government-policy',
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

/** Dataset vendor tokens of network sensors and flow records, which see the traffic of a network appliance. */
const NETWORK_TELEMETRY_VENDORS: ReadonlySet<string> = new Set([
  'zeek',
  'suricata',
  'snort',
  'corelight',
  'networktraffic',
  'netflow',
]);

/**
 * Dataset vendor tokens that name a log format, a transport or nothing at all rather than a
 * product, so any vendor's logs can sit behind them: CEF (`cef.log`), the custom API input
 * (`cel.cel`), Syslog Router and Amazon Data Firehose. Most other custom inputs default to
 * `<input>.generic`, which `isGenericDataset` already reads by name.
 */
const GENERIC_DATASET_VENDORS: ReadonlySet<string> = new Set([
  'generic',
  'log',
  'logs',
  'cef',
  'cel',
  'syslogrouter',
  'awsfirehose',
]);

/** A dataset is its ICS protocol dataset, or a namespace that leaked into its name (`zeek.modbus-prod`). */
const isOtProtocolDataset = (dataset: string): boolean =>
  [...OT_PROTOCOL_DATASETS].some((name) => dataset === name || dataset.startsWith(`${name}-`));

/** The discovered datasets that carry OT or IoT telemetry, in discovery order. */
export const curatedOtDatasets = (datasets: readonly DiscoveredDataset[]): string[] =>
  datasets
    .filter(
      ({ dataset, vendor }) =>
        isOtProtocolDataset(dataset) || OT_TELEMETRY_VENDORS.has(normalizeVendorToken(vendor))
    )
    .map(({ dataset }) => dataset);

/** The discovered datasets that carry network telemetry, OT protocol datasets excluded. */
export const curatedNetworkDatasets = (datasets: readonly DiscoveredDataset[]): string[] =>
  datasets
    .filter(
      ({ dataset, vendor }) =>
        !isOtProtocolDataset(dataset) && NETWORK_TELEMETRY_VENDORS.has(normalizeVendorToken(vendor))
    )
    .map(({ dataset }) => dataset);

/**
 * A dataset of arbitrary logs (custom logs, UDP, TCP, filestream, CEF): its name does not say which
 * product wrote them, so an appliance's syslog can sit in one.
 */
export const isGenericDataset = ({ dataset, vendor }: DiscoveredDataset): boolean =>
  // Fleet integration datasets are `package.stream`. A name without a dot is one a user chose for
  // a custom logs or filestream input, which can carry any product's logs.
  !dataset.includes('.') ||
  // `generic` as a dataset or its last segment, with or without a namespace that leaked into the
  // name (`udp.generic-prod`).
  /(^|\.)generic(-|$)/.test(dataset) ||
  GENERIC_DATASET_VENDORS.has(normalizeVendorToken(vendor));

/** How many datasets the report's technologies match by vendor or product. */
export const countTechnologyDatasetMatches = (
  technologies: ReportTechnologies,
  datasets: DiscoveredDataset[]
): number =>
  technologies.status === 'named'
    ? technologies.entries.reduce(
        (count, { vendor, product }) =>
          count + matchDatasetsDeterministic({ datasets, vendor, product }).length,
        0
      )
    : 0;

/** A conclusion that ends the decision without a skip: hunt as today. */
type Settled = Exclude<TechnologyApplicability, { outcome: 'no_data' }>;

const unknown = (why: string): Settled => ({ outcome: 'unknown', why });

type NamedTechnologies = Extract<ReportTechnologies, { status: 'named' }>;

/** What the decision needs before any search ran: everything except IOC Hunt and the model answer. */
export type TechnologyApplicabilityPreSearchInput = Omit<
  TechnologyApplicabilityInput,
  'ioc' | 'datasetMatch'
>;

/** Steps 1 to 3: the report, the trigger and the history. Returns what it names when nothing here settles it. */
const readReportConditions = ({
  report,
  trigger,
  callerSuppliedInputs,
}: TechnologyApplicabilityPreSearchInput): Settled | { named: NamedTechnologies } => {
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
    report.mayDescribeAttack ||
    report.categories.length === 0 ||
    !report.categories.every((category) => ADVISORY_CATEGORIES.has(category))
  ) {
    return unknown('the report may describe adversary activity');
  }
  if (report.textLength < MIN_SKIP_TEXT_CHARS) {
    return unknown('the report text is too short to rule out adversary activity');
  }
  if (report.hasDeferredIocs) {
    return unknown('the report has indicators no model has reviewed yet');
  }

  // 2. A manual run names the report and always hunts it, and so does a run with inputs of its own.
  if (trigger === 'manual') return unknown('manual run');
  if (callerSuppliedInputs) return unknown('the caller supplied inputs of its own');

  // 3. Only the report's first hunt in this space.
  if (report.huntedBefore) return unknown('this space already hunted the report');

  return { named: technologies };
};

/** Step 5: the environment was fully visible to discovery. */
const readEnvironmentConditions = ({
  environment,
}: TechnologyApplicabilityPreSearchInput): Settled | undefined => {
  if (!environment.scopeOk) return unknown('the index scope was not fully resolved');
  if (environment.crossProjectSearch) return unknown('cross-project search is on');
  if (environment.remoteEntry) return unknown('the data view reaches a remote cluster');
  if (environment.plainIndexCount > 0) return unknown('the data view includes plain indices');
  if (environment.aliasCount > 0) return unknown('the data view includes aliases');
  if (environment.droppedPatternCount > 0) {
    return unknown('part of the data view could not be searched');
  }
  if (environment.unparsedDataStreamCount > 0) {
    return unknown('the data view includes data streams discovery cannot name a dataset for');
  }
  if (environment.datasetCount < 1) return unknown('no dataset was discovered');
  if (environment.datasetCount > MAX_MODEL_DATASET_OPTIONS) {
    return unknown(`more than ${MAX_MODEL_DATASET_OPTIONS} datasets were discovered`);
  }
  if (environment.genericDatasetCount > 0) {
    return unknown('the data view includes generic log datasets that do not name their product');
  }
  return undefined;
};

/** Steps 6 and 7: a dataset matched the report, or OT, IoT or network telemetry is present. */
const readTelemetryConditions = (
  { environment, reportMatchCount }: TechnologyApplicabilityPreSearchInput,
  technologies: NamedTechnologies
): Settled | undefined => {
  // 6. No dataset matched the report's vendor or product.
  if (reportMatchCount > 0) {
    return { outcome: 'applicable', basis: "a dataset matched the report's vendor or product" };
  }

  // 7. No curated OT or IoT telemetry dataset is present, nor network telemetry for an appliance.
  if (environment.otDatasets.length > 0) {
    return {
      outcome: 'applicable',
      basis: `OT or IoT telemetry is present (${environment.otDatasets.join(', ')})`,
    };
  }
  if (technologies.hasNetworkAppliance && environment.networkDatasets.length > 0) {
    return {
      outcome: 'applicable',
      basis: `network telemetry is present (${environment.networkDatasets.join(', ')})`,
    };
  }
  return undefined;
};

/**
 * What the report, the trigger and the environment already settle, before IOC Hunt or the model
 * run. `search_needed` means only a search can still end in `no_data`, so a caller that pays for
 * the search asks this first. Every other outcome is one the full decision reaches too, or one it
 * would have replaced with `applicable` after an IOC hit, so none of them can skip.
 */
export const decideTechnologyApplicabilityPreSearch = (
  input: TechnologyApplicabilityPreSearchInput
): Settled | { outcome: 'search_needed' } => {
  const report = readReportConditions(input);
  if ('outcome' in report) return report;
  return (
    readEnvironmentConditions(input) ??
    readTelemetryConditions(input, report.named) ?? { outcome: 'search_needed' }
  );
};

/** Decides whether the environment holds data for the report's technology; only a positive "no data" skips, and anything unclear hunts as today. */
export const decideTechnologyApplicability = (
  input: TechnologyApplicabilityInput
): TechnologyApplicability => {
  const { ioc, environment, datasetMatch } = input;

  const report = readReportConditions(input);
  if ('outcome' in report) return report;
  const technologies = report.named;

  // 4. IOC Hunt searched everything it had and hit no index.
  if (ioc.hitIndexCount > 0) {
    return { outcome: 'applicable', basis: 'IOC Hunt hit an index in this environment' };
  }
  if (ioc.gapReasons.length > 0) return unknown('IOC Hunt did not search everything it had');

  const settled = readEnvironmentConditions(input) ?? readTelemetryConditions(input, technologies);
  if (settled) return settled;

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
    case 'input_truncated':
      return unknown('the dataset-match model saw only part of the report');
    case 'no_datasets':
      return unknown('the dataset-match model had no dataset to choose from');
    case 'unclear':
      return unknown('the dataset-match answer was empty and its meaning is unknown');
  }

  return {
    outcome: 'no_data',
    technology: technologies.label,
    checked: [
      ioc.searched
        ? 'IOC Hunt found no match in any index'
        : 'the report had no indicator for IOC Hunt to search',
      "no dataset matched the report's vendor or product",
      `none of the ${environment.datasetCount} ${
        environment.datasetCount === 1 ? 'dataset' : 'datasets'
      } in the default data view is ${
        technologies.hasNetworkAppliance ? 'OT, IoT or network' : 'OT or IoT'
      } telemetry`,
      'the dataset-match model named no dataset',
    ],
  };
};
