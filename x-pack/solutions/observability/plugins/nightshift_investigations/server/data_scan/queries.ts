/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceLocation } from '../../common/ownership';

/**
 * The data scan's fixed aggregations, and what they are read back as. No model and no free-form
 * query: three searches over the last 24 hours, each bounded in size and time.
 *
 * 1. services: `service.name` with its environments, latest version, language, last seen and the
 *    data streams that carry it.
 * 2. where they run: per service the hosts, Kubernetes clusters and namespaces, cloud regions, and
 *    any team label (an owner hint).
 * 3. dependencies (traces only): per service the destinations it calls, with the span type.
 *
 * ECS and OpenTelemetry name the same thing differently (`kubernetes.namespace` and
 * `k8s.namespace.name`), so both are asked for; a field that is not there is simply empty.
 */

/**
 * Where the data scan looks: the same local patterns as "seen in data". A list, so remote patterns
 * (`*:traces-*`) can be added later.
 */
export const DATA_SCAN_INDEX_PATTERNS: readonly string[] = ['traces-*', 'logs-*', 'metrics-*'];
/** Where calls between services are: spans. */
export const DATA_SCAN_TRACE_PATTERNS: readonly string[] = ['traces-*'];
/** Rounded down to the hour so the same scan within an hour may hit the request cache. */
export const DATA_SCAN_WINDOW = 'now-24h';
/** The longest one search may take. */
export const DATA_SCAN_QUERY_TIMEOUT_MS = 20 * 1000;
/** The longest the searches may take together: past it, the scan writes what it has. */
export const DATA_SCAN_TOTAL_TIMEOUT_MS = 40 * 1000;
/** Services read at most (the busiest first). */
export const DATA_SCAN_MAX_SERVICES = 500;
/** Per service: environments, hosts, locations, destinations read at most. */
export const DATA_SCAN_MAX_PER_SERVICE = 10;

/** Fields that may name a service's team: an owner hint, never more than a suggestion. */
export const OWNER_LABEL_FIELDS: readonly string[] = [
  'labels.team',
  'labels.owner',
  'service.owner',
  'kubernetes.labels.team',
  'k8s.labels.team',
  'labels.team_name',
  'labels.squad',
  'labels.owner_team',
  'kubernetes.namespace_labels.team',
  'kubernetes.deployment.labels.team',
  'resource.attributes.team',
  'resource.attributes.owner',
  'attributes.team',
];

/** Fields that name what a span calls, the APM ones first. */
export const DESTINATION_FIELDS: readonly string[] = [
  'span.destination.service.resource',
  'service.target.name',
  'destination.service.resource',
  'peer.service',
];

const NAMESPACE_FIELDS = { ecs: 'kubernetes.namespace', otel: 'k8s.namespace.name' } as const;
const CLUSTER_FIELDS = { ecs: 'orchestrator.cluster.name', otel: 'k8s.cluster.name' } as const;

const base = (patterns: readonly string[]) => ({
  index: patterns.join(','),
  ignore_unavailable: true,
  allow_no_indices: true,
  size: 0,
  track_total_hits: false,
  request_cache: true,
  timeout: `${DATA_SCAN_QUERY_TIMEOUT_MS / 1000}s`,
  query: { range: { '@timestamp': { gte: DATA_SCAN_WINDOW } } },
});

const terms = (field: string, size = DATA_SCAN_MAX_PER_SERVICE) => ({ terms: { field, size } });

const services = (aggs: Record<string, unknown>) => ({
  services: { terms: { field: 'service.name', size: DATA_SCAN_MAX_SERVICES }, aggs },
});

const place = {
  region: terms('cloud.region', 1),
  provider: terms('cloud.provider', 1),
  hosts: { cardinality: { field: 'host.name' } },
};

export const buildServicesSearch = () => ({
  ...base(DATA_SCAN_INDEX_PATTERNS),
  aggs: services({
    last_seen: { max: { field: '@timestamp' } },
    environments: terms('service.environment'),
    // The version seen last, not the most common one.
    versions: {
      terms: { field: 'service.version', size: 1, order: { latest: 'desc' } },
      aggs: { latest: { max: { field: '@timestamp' } } },
    },
    sdk_language: terms('telemetry.sdk.language', 1),
    apm_language: terms('service.language.name', 1),
    signals: {
      terms: { field: 'data_stream.type', size: 3 },
      aggs: { datasets: terms('data_stream.dataset', 5) },
    },
  }),
});

export const buildLocationsSearch = () => ({
  ...base(DATA_SCAN_INDEX_PATTERNS),
  aggs: services({
    hosts: { cardinality: { field: 'host.name' } },
    ecs_clusters: {
      ...terms(CLUSTER_FIELDS.ecs),
      aggs: { namespaces: { ...terms(NAMESPACE_FIELDS.ecs), aggs: place }, ...place },
    },
    otel_clusters: {
      ...terms(CLUSTER_FIELDS.otel),
      aggs: { namespaces: { ...terms(NAMESPACE_FIELDS.otel), aggs: place }, ...place },
    },
    ecs_namespaces: { ...terms(NAMESPACE_FIELDS.ecs), aggs: place },
    otel_namespaces: { ...terms(NAMESPACE_FIELDS.otel), aggs: place },
    regions: { ...terms('cloud.region'), aggs: { provider: place.provider, hosts: place.hosts } },
    ...Object.fromEntries(OWNER_LABEL_FIELDS.map((field, i) => [`owner_${i}`, terms(field, 3)])),
  }),
});

export const buildDependenciesSearch = () => ({
  ...base(DATA_SCAN_TRACE_PATTERNS),
  aggs: services(
    Object.fromEntries(
      DESTINATION_FIELDS.map((field, i) => [
        `dest_${i}`,
        {
          ...terms(field),
          aggs: {
            span_type: terms('span.type', 1),
            span_subtype: terms('span.subtype', 1),
            target_type: terms('service.target.type', 1),
          },
        },
      ])
    )
  ),
});

// -------------------------------------------------------------------------------------------------
// Reading the answers. Every part may be missing: a field nobody sends is an empty list.
// -------------------------------------------------------------------------------------------------

interface Bucket {
  key: string | number;
  doc_count?: number;
  [agg: string]: unknown;
}
interface TermsAgg {
  buckets?: Bucket[];
  sum_other_doc_count?: number;
}
interface SearchAnswer {
  aggregations?: Record<string, unknown>;
  timed_out?: boolean;
  _shards?: { failed?: number };
}

const bucketsOf = (agg: unknown): Bucket[] => {
  const buckets = (agg as TermsAgg | undefined)?.buckets;
  return Array.isArray(buckets) ? buckets : [];
};
const keysOf = (agg: unknown): string[] =>
  bucketsOf(agg)
    .map(({ key }) => String(key).trim())
    .filter(Boolean);
const firstKey = (agg: unknown): string | undefined => keysOf(agg)[0];
const numberOf = (agg: unknown): number | undefined => {
  const value = (agg as { value?: number | null } | undefined)?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};
const isoOf = (agg: unknown): string | undefined => {
  const value = numberOf(agg);
  return value === undefined ? undefined : new Date(value).toISOString();
};

/** The services buckets of an answer, lower-case names, and whether more were left out. */
const serviceBuckets = (answer: SearchAnswer | undefined) => {
  const agg = answer?.aggregations?.services as TermsAgg | undefined;
  return {
    buckets: bucketsOf(agg)
      .map((bucket): Bucket & { name: string } => ({
        ...bucket,
        name: String(bucket.key).trim().toLowerCase(),
      }))
      .filter(({ name }) => name.length > 0),
    truncated:
      (agg?.sum_other_doc_count ?? 0) > 0 ||
      answer?.timed_out === true ||
      (answer?._shards?.failed ?? 0) > 0,
  };
};

export interface DataService {
  /** Lower-case, as ownership names are. */
  name: string;
  environments: string[];
  version?: string;
  language?: string;
  last_seen?: string;
  /** "traces: apm.app.checkout" per signal and dataset, the busiest first. */
  datasets: Array<{ type: string; dataset: string }>;
}

export const parseServices = (answer: SearchAnswer | undefined) => {
  const { buckets, truncated } = serviceBuckets(answer);
  const found: DataService[] = buckets.map((bucket) => ({
    name: bucket.name,
    environments: keysOf(bucket.environments),
    ...(firstKey(bucket.versions) ? { version: firstKey(bucket.versions) } : {}),
    ...(firstKey(bucket.sdk_language) || firstKey(bucket.apm_language)
      ? { language: (firstKey(bucket.sdk_language) ?? firstKey(bucket.apm_language))! }
      : {}),
    ...(isoOf(bucket.last_seen) ? { last_seen: isoOf(bucket.last_seen) } : {}),
    datasets: bucketsOf(bucket.signals).flatMap((signal) =>
      keysOf(signal.datasets).map((dataset) => ({ type: String(signal.key), dataset }))
    ),
  }));
  return { services: found, truncated };
};

export interface DataPlacement {
  name: string;
  locations: ServiceLocation[];
  /** Distinct `host.name` values. */
  host_count: number;
  /** Team labels seen on it: `{ field: 'labels.team', value: 'payments' }`. */
  owner_labels: Array<{ field: string; value: string }>;
  /** Kubernetes namespaces it runs in, for the namespace-shaped owner hint. */
  namespaces: string[];
}

const placeOf = (bucket: Bucket): Omit<ServiceLocation, 'cluster' | 'namespace'> => {
  const region = firstKey(bucket.region);
  const provider = firstKey(bucket.provider);
  const hosts = numberOf(bucket.hosts);
  return {
    ...(region ? { region } : {}),
    ...(provider ? { provider } : {}),
    ...(hosts ? { host_count: hosts } : {}),
  };
};

const locationKey = (location: ServiceLocation) =>
  [location.cluster, location.namespace, location.region, location.provider].join('|');

const locationsOf = (bucket: Bucket): ServiceLocation[] => {
  const out: ServiceLocation[] = [];
  for (const clusters of [bucket.ecs_clusters, bucket.otel_clusters]) {
    for (const cluster of bucketsOf(clusters)) {
      const namespaces = bucketsOf(cluster.namespaces);
      if (namespaces.length === 0) {
        out.push({ cluster: String(cluster.key), ...placeOf(cluster) });
      }
      for (const namespace of namespaces) {
        out.push({
          cluster: String(cluster.key),
          namespace: String(namespace.key),
          ...placeOf(namespace),
        });
      }
    }
  }
  if (out.length === 0) {
    for (const namespaces of [bucket.ecs_namespaces, bucket.otel_namespaces]) {
      for (const namespace of bucketsOf(namespaces)) {
        out.push({ namespace: String(namespace.key), ...placeOf(namespace) });
      }
    }
  }
  if (out.length === 0) {
    for (const region of bucketsOf(bucket.regions)) {
      out.push({ region: String(region.key), ...placeOf({ ...region, region: undefined }) });
    }
  }
  const seen = new Set<string>();
  return out
    .filter((location) => {
      const key = locationKey(location);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, DATA_SCAN_MAX_PER_SERVICE);
};

export const parseLocations = (answer: SearchAnswer | undefined) => {
  const { buckets, truncated } = serviceBuckets(answer);
  const placements: DataPlacement[] = buckets.map((bucket) => ({
    name: bucket.name,
    locations: locationsOf(bucket),
    host_count: numberOf(bucket.hosts) ?? 0,
    owner_labels: OWNER_LABEL_FIELDS.flatMap((field, i) =>
      keysOf(bucket[`owner_${i}`]).map((value) => ({ field, value }))
    ),
    namespaces: [
      ...new Set([
        ...keysOf(bucket.ecs_namespaces),
        ...keysOf(bucket.otel_namespaces),
        ...bucketsOf(bucket.ecs_clusters).flatMap((c) => keysOf(c.namespaces)),
        ...bucketsOf(bucket.otel_clusters).flatMap((c) => keysOf(c.namespaces)),
      ]),
    ],
  }));
  return { placements, truncated };
};

export type DependencyKind = 'database' | 'messaging' | 'external' | 'service' | 'other';

export interface DataDependency {
  /** What it calls, as the span names it: `postgresql/payments-db`, `api.stripe.com:443`. */
  destination: string;
  kind: DependencyKind;
  /** `postgresql`, `kafka`, `http`: what the span says it is. */
  subtype?: string;
  calls: number;
}

const kindOf = (type?: string, subtype?: string, targetType?: string): DependencyKind => {
  const words = [type, subtype, targetType].filter(Boolean).join(' ').toLowerCase();
  if (
    /\b(db|database|postgres\w*|mysql|redis|mongo\w*|elasticsearch|cassandra|sql\w*)\b/.test(words)
  ) {
    return 'database';
  }
  if (/\b(messaging|kafka|rabbitmq|sqs|sns|jms|pubsub|nats|amqp)\b/.test(words)) {
    return 'messaging';
  }
  if (/\b(external|http|https|grpc)\b/.test(words)) {
    return 'external';
  }
  return 'other';
};

export const parseDependencies = (answer: SearchAnswer | undefined) => {
  const { buckets, truncated } = serviceBuckets(answer);
  const byService = new Map<string, DataDependency[]>();
  for (const bucket of buckets) {
    const merged = new Map<string, DataDependency>();
    DESTINATION_FIELDS.forEach((_, i) => {
      for (const dest of bucketsOf(bucket[`dest_${i}`])) {
        const destination = String(dest.key).trim();
        if (!destination || destination.toLowerCase() === bucket.name) {
          continue;
        }
        const type = firstKey(dest.span_type);
        const subtype = firstKey(dest.span_subtype) ?? firstKey(dest.target_type);
        const known = merged.get(destination.toLowerCase());
        if (known) {
          known.calls += dest.doc_count ?? 0;
          continue;
        }
        merged.set(destination.toLowerCase(), {
          destination,
          kind: kindOf(type, subtype, firstKey(dest.target_type)),
          ...(subtype ? { subtype } : {}),
          calls: dest.doc_count ?? 0,
        });
      }
    });
    const top = [...merged.values()]
      .sort((a, b) => b.calls - a.calls)
      .slice(0, DATA_SCAN_MAX_PER_SERVICE);
    if (top.length > 0) {
      byService.set(bucket.name, top);
    }
  }
  return { dependencies: byService, truncated };
};
