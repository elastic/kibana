/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  SEEN_IN_ELASTICSEARCH,
  aliasName,
  splitServices,
  type SeenInSource,
  type SeenSignal,
  type ServiceRecord,
} from '../../common/ownership';

/**
 * Services the data shows: `service.name` values in logs, traces and metrics over the last 7 days.
 * Read-only, run as the caller so it only sees what they may read. Nothing here writes.
 */

/** There is no shared setting for observability indices in this plugin, so the data stream defaults. */
export const SEEN_IN_DATA_INDICES = 'traces-*,logs-*,metrics-*';
// Rounded down to the hour so the query is the same for an hour and Elasticsearch may cache it.
export const SEEN_IN_DATA_WINDOW = 'now-7d/h';
const MAX_OBSERVED_SERVICES = 500;
const CACHE_TTL_MS = 5 * 60 * 1000;
/** On a cold cache, the longest a list waits for the aggregation before answering without it. */
const COLD_WAIT_MS = 3 * 1000;
/** The aggregation itself may run longer than a list waits: it keeps filling the cache. */
const SEARCH_TIMEOUT_MS = 60 * 1000;

export interface ObservedService {
  /** Lower-case, as ownership names are. */
  name: string;
  last_seen: string;
  signals: SeenSignal[];
}

interface MaxAgg {
  value?: number | null;
}
interface DatasetBucket {
  key: string | number;
  last_seen?: MaxAgg;
  index?: { buckets?: Array<{ key: string | number }> };
}
interface SignalBucket {
  key: string | number;
  last_seen?: MaxAgg;
  datasets?: { buckets?: DatasetBucket[] };
}
interface ServiceNameBucket {
  key: string | number;
  last_seen?: MaxAgg;
  signals?: { buckets?: SignalBucket[] };
}

/** Stands in for a missing `data_stream.type` / `data_stream.dataset` in the aggregation. */
const NO_TYPE = 'unknown';
const NO_DATASET = '';

export const buildSeenInDataSearch = () => ({
  index: SEEN_IN_DATA_INDICES,
  ignore_unavailable: true,
  allow_no_indices: true,
  size: 0,
  // Only the aggregation is read, so no hit count; and a size 0 search can use the shard request
  // cache, which a window rounded to the hour (see SEEN_IN_DATA_WINDOW) lets it do.
  track_total_hits: false,
  request_cache: true,
  query: { range: { '@timestamp': { gte: SEEN_IN_DATA_WINDOW } } },
  aggs: {
    services: {
      terms: { field: 'service.name', size: MAX_OBSERVED_SERVICES },
      aggs: {
        last_seen: { max: { field: '@timestamp' } },
        // Where: the signal (traces, logs, metrics) and the dataset in it, with the index to fall
        // back on for data that is not in a data stream.
        signals: {
          terms: { field: 'data_stream.type', missing: NO_TYPE, size: 5 },
          aggs: {
            last_seen: { max: { field: '@timestamp' } },
            datasets: {
              terms: { field: 'data_stream.dataset', missing: NO_DATASET, size: 5 },
              aggs: {
                last_seen: { max: { field: '@timestamp' } },
                index: { terms: { field: '_index', size: 1 } },
              },
            },
          },
        },
      },
    },
  },
});

const iso = (at: number) => new Date(at).toISOString();

const signalsOf = (buckets: SignalBucket[] = []): SeenSignal[] =>
  buckets
    .flatMap((bucket) => {
      const at = bucket.last_seen?.value;
      if (typeof at !== 'number') {
        return [];
      }
      const datasets = (bucket.datasets?.buckets ?? [])
        .flatMap((dataset) => {
          const when = dataset.last_seen?.value;
          const label = String(dataset.key) || String(dataset.index?.buckets?.[0]?.key ?? '');
          return typeof when === 'number' && label
            ? [{ dataset: label, last_seen: iso(when) }]
            : [];
        })
        .sort((a, b) => b.last_seen.localeCompare(a.last_seen));
      return [{ type: String(bucket.key), last_seen: iso(at), datasets }];
    })
    .sort((a, b) => b.last_seen.localeCompare(a.last_seen));

/** Joins the signals of names that are one service, keeping the latest time of each. */
export const mergeSignals = (lists: SeenSignal[][]): SeenSignal[] => {
  const byType = new Map<string, SeenSignal>();
  for (const signal of lists.flat()) {
    const have = byType.get(signal.type);
    if (!have) {
      byType.set(signal.type, { ...signal, datasets: [...signal.datasets] });
      continue;
    }
    have.last_seen = have.last_seen > signal.last_seen ? have.last_seen : signal.last_seen;
    for (const dataset of signal.datasets) {
      const same = have.datasets.find(({ dataset: name }) => name === dataset.dataset);
      if (!same) {
        have.datasets.push({ ...dataset });
      } else if (same.last_seen < dataset.last_seen) {
        same.last_seen = dataset.last_seen;
      }
    }
    have.datasets.sort((a, b) => b.last_seen.localeCompare(a.last_seen));
  }
  return [...byType.values()].sort((a, b) => b.last_seen.localeCompare(a.last_seen));
};

/** The terms buckets as names and the time each was last seen. Names are lower-cased and merged. */
export const mapObservedServices = (response: {
  aggregations?: { services?: { buckets?: ServiceNameBucket[] } };
}): ObservedService[] => {
  const latest = new Map<string, { at: number; signals: SeenSignal[][] }>();
  for (const bucket of response.aggregations?.services?.buckets ?? []) {
    const [name] = splitServices(String(bucket.key));
    const at = bucket.last_seen?.value;
    if (name && typeof at === 'number') {
      const have = latest.get(name) ?? { at: 0, signals: [] };
      latest.set(name, {
        at: Math.max(have.at, at),
        signals: [...have.signals, signalsOf(bucket.signals?.buckets)],
      });
    }
  }
  return [...latest].map(([name, { at, signals }]) => ({
    name,
    last_seen: iso(at),
    signals: mergeSignals(signals),
  }));
};

const seenInElasticsearch = (last_seen: string, signals: SeenSignal[]): SeenInSource[] => [
  {
    source: SEEN_IN_ELASTICSEARCH,
    detail: signals.map(({ type }) => type).join(', ') || undefined,
    last_seen,
  },
];

/**
 * Adds `seen_in_data` (and `seen_in`) to the records whose name or telemetry names are in the data
 * (any case). Names only the data shows are not invented here — a data scan records them as
 * discovered services so every Nightshift surface lists the same ownership set.
 */
export const mergeSeenInData = (
  records: ServiceRecord[],
  observed: ObservedService[]
): ServiceRecord[] => {
  const byName = new Map(observed.map((entry) => [entry.name, entry]));
  const merged = records.map((record) => {
    const names = [
      ...new Set([
        ...splitServices(record.name),
        ...splitServices(record.telemetry_names),
        ...splitServices((record.aliases ?? []).map(aliasName)),
      ]),
    ].filter((name) => byName.has(name));
    if (names.length === 0) {
      return record;
    }
    const seen = names.map((name) => byName.get(name)!);
    const last_seen = seen.map((entry) => entry.last_seen).sort()[seen.length - 1];
    const signals = mergeSignals(seen.map((entry) => entry.signals));
    return {
      ...record,
      seen_in_data: { last_seen, signals },
      seen_in: seenInElasticsearch(last_seen, signals),
    };
  });
  return merged.sort((a, b) => a.name.localeCompare(b.name));
};

/** Same text the data scan writes, so a service seen first by a list reads like a scanned one. */
const SEEN_BY_LIST_OBSERVER = 'Elasticsearch data';

/**
 * The observations that create a service record for each telemetry name no record knows yet.
 * `records` must be the unfiltered list (a status or team filter would make known names look new).
 * Create-only: names that match a record (by name, telemetry name or alias) are left alone, so a
 * list never bumps `last_seen_at` or rewrites anything.
 */
export const unmatchedSeenServiceInputs = (
  records: ServiceRecord[],
  observed: ObservedService[]
): Array<{
  entity: 'service';
  name: string;
  source: string;
  evidence_source: string;
  evidence: string;
  summary: string;
}> => {
  const known = new Set(
    records.flatMap((record) => [
      ...splitServices(record.name),
      ...splitServices(record.telemetry_names),
      ...splitServices((record.aliases ?? []).map(aliasName)),
    ])
  );
  return observed
    .filter(({ name }) => !known.has(name))
    .map(({ name, signals }) => {
      const types = signals.map(({ type }) => type).join(', ');
      const summary = `Seen in ${types || 'the data'}`;
      return {
        entity: 'service' as const,
        name,
        source: SEEN_BY_LIST_OBSERVER,
        evidence_source: SEEN_IN_ELASTICSEARCH,
        evidence: `${summary}. Read from service.name over the last 7 days.`,
        summary,
      };
    });
};

/**
 * Looks the names up for a user in a space. The cache is per user so nobody sees names only
 * someone else may read. Stale while revalidate: a value older than the ttl is still returned at
 * once and refreshed in the background (one refresh per user and space). With nothing cached, a
 * caller waits at most a few seconds and then gets no names while the lookup keeps running and
 * fills the cache. Fails soft: no names, a debug line.
 */
export const createSeenInDataLookup = ({
  logger,
  now = Date.now,
  ttlMs = CACHE_TTL_MS,
  coldWaitMs = COLD_WAIT_MS,
}: {
  logger: Pick<Logger, 'debug'>;
  now?: () => number;
  ttlMs?: number;
  coldWaitMs?: number;
}) => {
  const cache = new Map<string, { at: number; observed: ObservedService[] }>();
  const inFlight = new Map<string, Promise<ObservedService[] | undefined>>();

  const refresh = (key: string, esClient: ElasticsearchClient) => {
    const running = inFlight.get(key);
    if (running) {
      return running;
    }
    const started = (async () => {
      try {
        const response = await esClient.search(buildSeenInDataSearch(), {
          requestTimeout: SEARCH_TIMEOUT_MS,
        });
        const observed = mapObservedServices(response as never);
        cache.set(key, { at: now(), observed });
        return observed;
      } catch (error) {
        logger.debug(`Could not look up service.name in the data: ${(error as Error).message}`);
        return undefined;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, started);
    return started;
  };

  return async (
    spaceId: string,
    userId: string,
    esClient: ElasticsearchClient
  ): Promise<ObservedService[]> => {
    const key = `${spaceId}\u0000${userId}`;
    const cached = cache.get(key);
    if (cached) {
      if (now() - cached.at >= ttlMs) {
        void refresh(key, esClient);
      }
      return cached.observed;
    }
    const lookup = refresh(key, esClient);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), coldWaitMs);
    });
    try {
      return (await Promise.race([lookup, gaveUp])) ?? [];
    } finally {
      clearTimeout(timer);
    }
  };
};
