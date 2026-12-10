/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { SEEN_IN_ELASTICSEARCH, type ServiceLocation } from '../../common/ownership';
import type { ObservationInput } from '../ownership/observe';
import type { OwnershipClient } from '../ownership/ownership_client';
import { describeScanError, type ScanProgress } from '../source_scan/scan_jobs';
import {
  DATA_SCAN_QUERY_TIMEOUT_MS,
  DATA_SCAN_TOTAL_TIMEOUT_MS,
  buildDependenciesSearch,
  buildLocationsSearch,
  buildServicesSearch,
  parseDependencies,
  parseLocations,
  parseServices,
  type DataDependency,
  type DataPlacement,
  type DataService,
} from './queries';

/**
 * The data scan: what the cluster's own telemetry says about the system, written as suggestions
 * like any other scan (Learned in "Data scan · 9 Dec"). Services become records seen in the data
 * ("known"), with where they run and what they call as observations; team labels become owner
 * suggestions. Runs as the person who started it, so it only reads what they may read.
 *
 * Bounded: three fixed searches (see queries.ts), each 20 s at most, 40 s together; whatever came
 * back by then is written and the scan says it is partial. No data at all is a finished scan with
 * a note, not a failure.
 */

/** Who the observations say saw it. */
export const DATA_SCAN_OBSERVER = 'Elasticsearch data';
export const NO_TELEMETRY_NOTE = 'No telemetry found in the last 24 hours.';
/** Observations written per call, so a stop lands between two batches. */
const WRITE_BATCH = 100;

export type DataScanEsClient = Pick<ElasticsearchClient, 'search'>;

/**
 * Runs one of the fixed searches (queries.ts) and returns the Elasticsearch response. The local
 * scan reads with the caller's client; a connector scan reads the remote cluster through the
 * connector (see connector_search.ts). Both share the builders and the parsing.
 */
export type DataScanSearch = (
  body: object,
  options: { requestTimeout: number; signal: AbortSignal }
) => Promise<unknown>;

/** The local cluster, as the person who started the scan. */
export const localDataScanSearch =
  (esClient: DataScanEsClient): DataScanSearch =>
  (body, { requestTimeout, signal }) => {
    // The bodies are fixed (queries.ts); the client's typed overloads add nothing here.
    const run = esClient.search as unknown as (
      params: object,
      options: { requestTimeout: number; maxRetries: number; signal: AbortSignal }
    ) => Promise<unknown>;
    return run.call(esClient, body, { requestTimeout, maxRetries: 0, signal });
  };

const ago = (iso: string | undefined, now: Date): string | undefined => {
  if (!iso) {
    return undefined;
  }
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60000));
  if (Number.isNaN(minutes)) {
    return undefined;
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
};

/** "namespace payments, cluster prod-eu, aws us-east-1 (3 hosts)" */
export const describeLocation = (location: ServiceLocation): string =>
  [
    location.namespace ? `namespace ${location.namespace}` : undefined,
    location.cluster ? `cluster ${location.cluster}` : undefined,
    location.provider || location.region
      ? [location.provider, location.region].filter(Boolean).join(' ')
      : undefined,
  ]
    .filter(Boolean)
    .join(', ') +
  (location.host_count
    ? ` (${location.host_count} host${location.host_count === 1 ? '' : 's'})`
    : '');

/** "payments-db (postgresql)", "api.stripe.com (external)" */
export const describeDependency = (dependency: DataDependency): string =>
  `${dependency.destination} (${dependency.subtype ?? dependency.kind})`;

/** A namespace that names a team: "payments-team", "team-checkout", "search_squad". */
const TEAM_NAMESPACE = /(^|[-_])(team|squad)([-_]|$)/i;
const teamOfNamespace = (namespace: string) =>
  namespace
    .replace(/(^|[-_])(team|squad)([-_]|$)/i, ' ')
    .replace(/[-_]+/g, ' ')
    .trim();

/** The service node ids a service calls, for the live map: a service in the data, or a dependency. */
export const dependsOnIds = (
  dependencies: readonly DataDependency[],
  serviceNames: ReadonlySet<string>
): string[] => [
  ...new Set(
    dependencies.map(({ destination }) => {
      const name = destination.toLowerCase();
      return serviceNames.has(name) ? `service:${name}` : `dependency:${name}`;
    })
  ),
];

interface Searched<T> {
  value?: T;
  error?: string;
}

export const scanData = async ({
  esClient,
  search: runSearch = localDataScanSearch(esClient as DataScanEsClient),
  ownership,
  request,
  progress,
  logger,
  now = () => new Date(),
  totalTimeoutMs = DATA_SCAN_TOTAL_TIMEOUT_MS,
  queryTimeoutMs = DATA_SCAN_QUERY_TIMEOUT_MS,
  /**
   * Who the observations say saw it. Local scan keeps "Elasticsearch data"; a remote connector
   * scan uses that connector's name as the reporter. Evidence source stays the elasticsearch brand.
   */
  observer = DATA_SCAN_OBSERVER,
  /** Brand on evidence (`elasticsearch`); connector identity is stamped separately. */
  evidenceSource = SEEN_IN_ELASTICSEARCH,
  connectorId,
  connectorName,
}: {
  /** The local cluster's client; pass `search` instead to read through a connector. */
  esClient?: DataScanEsClient;
  search?: DataScanSearch;
  /** Already wrapped by scanOwnership: writes carry the scan and feed the map. */
  ownership: OwnershipClient;
  request: KibanaRequest;
  progress: ScanProgress;
  logger?: Pick<Logger, 'debug' | 'warn'>;
  now?: () => Date;
  totalTimeoutMs?: number;
  queryTimeoutMs?: number;
  observer?: string;
  evidenceSource?: string;
  connectorId?: string;
  connectorName?: string;
}): Promise<void> => {
  // One budget for the searches: the person's stop, or the overall limit, cancels them all.
  const budget = new AbortController();
  const onStop = () => budget.abort();
  progress.signal.addEventListener('abort', onStop, { once: true });
  const timer = setTimeout(() => budget.abort(), totalTimeoutMs);

  const search = async <T>(
    what: string,
    body: object,
    parse: (answer: never) => T
  ): Promise<Searched<T>> => {
    try {
      const answer = await runSearch(body, {
        requestTimeout: queryTimeoutMs,
        signal: budget.signal,
      });
      return { value: parse(answer as never) };
    } catch (error) {
      const reason = budget.signal.aborted ? 'it took too long' : describeScanError(error);
      logger?.debug(`Data scan could not read ${what}: ${reason}`);
      return { error: `Could not read ${what}: ${reason}`.slice(0, 200) };
    }
  };

  let found: [
    Searched<ReturnType<typeof parseServices>>,
    Searched<ReturnType<typeof parseLocations>>,
    Searched<ReturnType<typeof parseDependencies>>,
  ];
  try {
    found = await Promise.all([
      search('services', buildServicesSearch(), parseServices),
      search('where services run', buildLocationsSearch(), parseLocations),
      search('dependencies', buildDependenciesSearch(), parseDependencies),
    ]);
  } finally {
    clearTimeout(timer);
    progress.signal.removeEventListener('abort', onStop);
  }
  progress.signal.throwIfAborted();
  const [servicesRead, placesRead, dependenciesRead] = found;

  if (!servicesRead.value) {
    // Without the services there is nothing to hang the rest on.
    throw new Error(servicesRead.error ?? 'Could not read services.');
  }
  for (const failed of [placesRead, dependenciesRead]) {
    if (failed.error) {
      progress.note(failed.error);
      progress.markTruncated();
    }
  }
  if (
    servicesRead.value.truncated ||
    placesRead.value?.truncated ||
    dependenciesRead.value?.truncated
  ) {
    progress.markTruncated();
    progress.note('Only the busiest services, places and calls were read.');
  }

  const services = servicesRead.value.services;
  if (services.length === 0) {
    progress.note(NO_TELEMETRY_NOTE);
    progress.update({ services: 0, environments: 0, hosts: 0, dependencies: 0, owner_hints: 0 });
    return;
  }

  const names = new Set(services.map(({ name }) => name));
  const places = new Map<string, DataPlacement>(
    (placesRead.value?.placements ?? []).map((placement) => [placement.name, placement])
  );
  const calls = dependenciesRead.value?.dependencies ?? new Map<string, DataDependency[]>();
  const at = now();

  const connector = {
    ...(connectorId ? { connector_id: connectorId } : {}),
    ...(connectorName ? { connector_name: connectorName } : {}),
  };
  const inputs: ObservationInput[] = [];
  const ownerHints: ObservationInput[] = [];
  for (const service of services) {
    inputs.push(
      serviceInput(
        service,
        places.get(service.name),
        calls.get(service.name),
        names,
        at,
        observer,
        evidenceSource,
        connector
      )
    );
    ownerHints.push(
      ...ownerHintsOf(service, places.get(service.name), observer, evidenceSource, connector)
    );
  }

  let written = 0;
  for (let i = 0; i < inputs.length; i += WRITE_BATCH) {
    const batch = inputs.slice(i, i + WRITE_BATCH);
    await ownership.observeMany(request, batch);
    written += batch.length;
    progress.update({ services: written });
  }
  // What each service calls, for the map to draw lines (after the node exists).
  for (const service of services) {
    const dependencies = calls.get(service.name);
    if (dependencies?.length) {
      progress.feed({
        id: `service:${service.name}`,
        kind: 'service',
        name: service.name,
        depends_on: dependsOnIds(dependencies, names),
      });
    }
  }

  let hints = 0;
  for (let i = 0; i < ownerHints.length; i += WRITE_BATCH) {
    const results = await ownership.observeMany(request, ownerHints.slice(i, i + WRITE_BATCH));
    hints += results.filter(({ status }) => status === 'suggested').length;
  }

  progress.update({
    services: services.length,
    environments: new Set(services.flatMap(({ environments }) => environments)).size,
    hosts: [...places.values()].reduce((sum, { host_count: count }) => sum + count, 0),
    dependencies: new Set(
      [...calls.values()].flat().map(({ destination }) => destination.toLowerCase())
    ).size,
    owner_hints: hints,
  });
};

const serviceInput = (
  service: DataService,
  placement: DataPlacement | undefined,
  dependencies: readonly DataDependency[] | undefined,
  serviceNames: ReadonlySet<string>,
  now: Date,
  observer: string = DATA_SCAN_OBSERVER,
  evidenceSource: string = SEEN_IN_ELASTICSEARCH,
  connector: Pick<ObservationInput, 'connector_id' | 'connector_name'> = {}
): ObservationInput => {
  const streams = [...new Set(service.datasets.map(({ type, dataset }) => `${type}-${dataset}*`))];
  const seen = `Seen in ${streams.slice(0, 3).join(', ') || 'the data'}${
    ago(service.last_seen, now) ? ` · last seen ${ago(service.last_seen, now)}` : ''
  }`;
  const observations: Array<{ field: string; value: string; summary?: string }> = [
    { field: 'seen_in', value: streams.join(', ') || 'the data', summary: seen },
  ];
  if (service.environments.length > 0) {
    observations.push({
      field: 'environments',
      value: service.environments.join(', '),
      summary: `Environments: ${service.environments.join(', ')}`,
    });
  }
  if (service.version) {
    observations.push({
      field: 'version',
      value: service.version,
      summary: `Latest version: ${service.version}`,
    });
  }
  if (service.language) {
    observations.push({
      field: 'language',
      value: service.language,
      summary: `Language: ${service.language}`,
    });
  }
  const locations = placement?.locations ?? [];
  if (locations.length > 0) {
    const runsIn = locations.slice(0, 3).map(describeLocation).join('; ');
    observations.push({ field: 'runs_in', value: runsIn, summary: `Runs in: ${runsIn}` });
  }
  if (dependencies?.length) {
    const described = dependencies.map((dependency) =>
      serviceNames.has(dependency.destination.toLowerCase())
        ? `${dependency.destination} (service)`
        : describeDependency(dependency)
    );
    observations.push({
      field: 'calls',
      value: described.join(', '),
      summary: `Calls: ${described.slice(0, 4).join(', ')}`,
    });
  }
  return {
    entity: 'service',
    name: service.name,
    source: observer,
    evidence_source: evidenceSource,
    ...connector,
    evidence: `${seen}. Read from service.name over the last 24 hours.`,
    summary: seen,
    facts: { locations, observations },
  };
};

/** Team labels on a service, or a namespace named after a team: owner suggestions, never more. */
const ownerHintsOf = (
  service: DataService,
  placement: DataPlacement | undefined,
  observer: string = DATA_SCAN_OBSERVER,
  evidenceSource: string = SEEN_IN_ELASTICSEARCH,
  connector: Pick<ObservationInput, 'connector_id' | 'connector_name'> = {}
): ObservationInput[] => {
  if (!placement) {
    return [];
  }
  const hints = new Map<string, string>();
  for (const { field, value } of placement.owner_labels) {
    if (!hints.has(value.toLowerCase())) {
      hints.set(value.toLowerCase(), `${field}=${value} on service.name ${service.name}`);
    }
  }
  if (hints.size === 0) {
    for (const namespace of placement.namespaces) {
      const team = TEAM_NAMESPACE.test(namespace) ? teamOfNamespace(namespace) : '';
      if (team && !hints.has(team.toLowerCase())) {
        hints.set(team.toLowerCase(), `${service.name} runs in Kubernetes namespace ${namespace}`);
      }
    }
  }
  return [...hints.entries()].slice(0, 3).map(([team, why]) => ({
    entity: 'service' as const,
    name: service.name,
    field: 'owner',
    value: team,
    source: observer,
    evidence_source: evidenceSource,
    ...connector,
    evidence: `Owner hint from the data: ${why}.`,
    summary: `Owner hint: ${team} (${why})`.slice(0, 120),
  }));
};
