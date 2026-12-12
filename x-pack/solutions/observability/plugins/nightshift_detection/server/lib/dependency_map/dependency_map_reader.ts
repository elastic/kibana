/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TopologySnapshotReader } from '@kbn/significant-events-plugin/server';
import { timeoutSignal } from '@kbn/std';
import type { ActivityRecord } from '../../../common/activity';
import { MINUTE_MS } from '../../../common/time';
import type {
  DependencyCoverage,
  DependencyEdge,
  DependencyEdges,
  DependencyGraph,
  DependencyPartialReason,
  IDependencyMap,
} from '../../../common/dependency_map';
import type { ActivityLog } from '../activity/activity_log';
import type { Sources } from '../engine/tokens';
import { getErrorMessage } from '../errors/get_error_message';
import { DEPENDENCY_MAP_SETTINGS } from './constants';
import type { CacheEntry, CachedMap, DependencyMapCache } from './dependency_map_cache';
import { buildKiEdges } from './ki_edges';
import { getNeighborhood } from './reached_edges';
import { getEdgelessServices, isInTopology } from './service_nodes';

export interface DependencyMapReaderDeps {
  spaceId: string;
  cache: DependencyMapCache;
  sources: Sources;
  topology: TopologySnapshotReader;
  activityLog: ActivityLog;
  logger: Logger;
  now?: () => number;
}

interface RefreshOutcome {
  map?: CachedMap;
  unlisted?: boolean;
}

/** Rejects when `signal` fires first, so a call that cannot be aborted stops waiting. */
const withSignal = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('the refresh deadline passed'));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });

/** Settles when `promise` does or after `ms`; never rejects and never aborts `promise`. */
const waitUpTo = async (promise: Promise<unknown>, ms: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/** Serves a source's map from cache, refreshing in the background; concurrent callers share one refresh. */
export class DependencyMapReader implements IDependencyMap {
  constructor(private readonly deps: DependencyMapReaderDeps) {}

  edgesOf({ service, sourceId }: { service: string; sourceId: string }): Promise<DependencyEdges> {
    return this.answer({
      service,
      sourceId,
      select: (edges) =>
        edges.filter(({ source, target }) => source === service || target === service),
    });
  }

  async neighborhoodOf({
    service,
    sourceId,
    depth,
  }: {
    service: string;
    sourceId: string;
    depth: number;
  }): Promise<DependencyGraph> {
    const { max_graph_depth: maxDepth, max_graph_edges: maxEdges } = DEPENDENCY_MAP_SETTINGS;
    // A model may send any depth: clamp it (Infinity is the maximum, NaN is 0).
    const hops = Number.isNaN(depth) ? 0 : Math.min(Math.max(Math.trunc(depth), 0), maxDepth);
    const { edges, ...rest } = await this.answer({
      service,
      sourceId,
      select: (mapEdges) => getNeighborhood({ edges: mapEdges, service, depth: hops }),
    });
    const omitted = edges.length - maxEdges;
    return {
      root: service,
      edges: omitted > 0 ? edges.slice(0, maxEdges) : edges,
      ...(omitted > 0 ? { omitted_edges: omitted } : {}),
      ...rest,
    };
  }

  private async answer<E extends DependencyEdge>({
    service,
    sourceId,
    select,
  }: {
    service: string;
    sourceId: string;
    select: (edges: DependencyEdge[]) => E[];
  }): Promise<{
    edges: E[];
    coverage: DependencyCoverage;
    reason?: DependencyPartialReason;
    in_topology?: boolean;
  }> {
    const { cache, spaceId } = this.deps;
    const now = this.now();
    let entry = cache.get(spaceId, sourceId);

    if (!entry || (now >= entry.freshUntil && !entry.refreshing)) {
      entry = this.startRefresh(sourceId, entry);
    }

    // The source list uses the caller's account request, which expires with its scope: wait for it here.
    // One deadline covers both waits. Neither promise rejects: `listing` swallows errors, `refreshing` catches them.
    const { listing, refreshing, map: servedMap } = entry;
    const hasUsableMap = this.isUsable(servedMap);
    const pending = (async () => {
      await listing;
      if (!hasUsableMap) {
        await refreshing;
      }
    })();
    await waitUpTo(pending, DEPENDENCY_MAP_SETTINGS.first_read_wait_seconds * 1000);

    if (this.deps.cache.get(spaceId, sourceId)?.unlisted) {
      return { edges: [], coverage: 'unavailable' };
    }

    // A caller that had a usable map is served it, so waiting on the list does not decide which map it gets.
    const { map: cachedMap } = hasUsableMap
      ? entry
      : (this.deps.cache.get(spaceId, sourceId) ?? entry);
    const map = this.isUsable(cachedMap) ? cachedMap : undefined;
    if (!map) {
      return { edges: [], coverage: 'unavailable' };
    }
    const inTopology = isInTopology({ service, services: map.services });
    return {
      edges: select(map.edges),
      coverage: map.coverage,
      ...(map.reason ? { reason: map.reason } : {}),
      ...(inTopology === undefined ? {} : { in_topology: inTopology }),
    };
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** A map older than `max_stale_minutes` is never served, even when no refresh has settled since. */
  private isUsable(map: CachedMap | undefined): map is CachedMap {
    return (
      map !== undefined &&
      this.now() - map.observedAt < DEPENDENCY_MAP_SETTINGS.max_stale_minutes * MINUTE_MS
    );
  }

  private startRefresh(sourceId: string, previous: CacheEntry | undefined): CacheEntry {
    const { cache, spaceId, logger } = this.deps;
    const entry: CacheEntry = { ...(previous ?? { freshUntil: 0 }) };
    entry.refreshing = this.refresh(sourceId, entry)
      .then((outcome) => this.settle(sourceId, outcome))
      .catch((error: unknown) => {
        logger.error(
          `Dependency map of source ${sourceId} could not be stored: ${getErrorMessage(error)}`
        );
        // Clear only `refreshing`, so a backoff stamp `settle` wrote before throwing is kept.
        cache.set(spaceId, sourceId, {
          ...(cache.get(spaceId, sourceId) ?? entry),
          refreshing: undefined,
        });
      });
    cache.set(spaceId, sourceId, entry);
    return entry;
  }

  private settle(sourceId: string, outcome: RefreshOutcome): void {
    const { cache, spaceId } = this.deps;
    const now = this.now();
    if (outcome.unlisted) {
      cache.set(spaceId, sourceId, {
        freshUntil: now + DEPENDENCY_MAP_SETTINGS.retry_after_minutes * MINUTE_MS,
        unlisted: true,
      });
      return;
    }
    const previous = cache.get(spaceId, sourceId);
    const complete = outcome.map?.coverage === 'complete';
    const failures = complete ? 0 : (previous?.failures ?? 0) + 1;
    const waitMinutes = complete
      ? DEPENDENCY_MAP_SETTINGS.refresh_minutes
      : Math.min(
          DEPENDENCY_MAP_SETTINGS.retry_after_minutes * 2 ** (failures - 1),
          DEPENDENCY_MAP_SETTINGS.refresh_minutes
        );
    cache.set(spaceId, sourceId, {
      map: complete ? outcome.map : this.mapToServe(previous?.map, outcome.map, now),
      failures,
      freshUntil: now + waitMinutes * MINUTE_MS,
    });
  }

  /** After a non-complete refresh, keeps a recent complete map as `partial`/`stale` so its edges are not lost. */
  private mapToServe(
    previous: CachedMap | undefined,
    latest: CachedMap | undefined,
    now: number
  ): CachedMap | undefined {
    const isRecent = (at: number | undefined) =>
      at !== undefined && now - at < DEPENDENCY_MAP_SETTINGS.max_stale_minutes * MINUTE_MS;
    if (previous && isRecent(previous.completeAt)) {
      return { ...previous, coverage: 'partial', reason: 'stale' };
    }
    if (latest) {
      return latest;
    }
    return previous && isRecent(previous.observedAt) ? previous : undefined;
  }

  private async refresh(sourceId: string, entry: CacheEntry): Promise<RefreshOutcome> {
    const { spaceId, sources, topology, cache, logger } = this.deps;
    const deadline = timeoutSignal(DEPENDENCY_MAP_SETTINGS.refresh_deadline_seconds * 1000);
    const notes: string[] = [];
    try {
      // Published before the first await, so `answer` can hold its caller's scope open for it.
      const listing = withSignal(sources.list({ enabledOnly: true }), deadline);
      // A failed list is `refresh`'s to handle: the copy callers wait on never rejects.
      entry.listing = listing.then(
        () => undefined,
        () => undefined
      );
      const listed = await listing;
      cache.evictUnlisted({
        spaceId,
        listedSourceIds: new Set(listed.map(({ id }) => id)),
        now: this.now(),
      });
      if (!listed.some(({ id }) => id === sourceId)) {
        if (!cache.get(spaceId, sourceId)?.unlisted) {
          notes.push(`source ${sourceId}: not an enabled source of the space, no map`);
          this.record({ notes });
        }
        // Marked now, not only in `settle`, which runs after `answer` has stopped waiting on the list.
        cache.set(spaceId, sourceId, {
          freshUntil: this.now() + DEPENDENCY_MAP_SETTINGS.retry_after_minutes * MINUTE_MS,
          unlisted: true,
        });
        return { unlisted: true };
      }

      const snapshot = await withSignal(topology.get([sourceId]), deadline);
      const {
        edges: kiEdges,
        services,
        truncated,
        skippedDependencies,
        noServiceNodes,
        emptyTopology,
      } = buildKiEdges({ topology: snapshot });
      const findings: Array<{ found: boolean; reason?: DependencyPartialReason; note: string }> = [
        {
          found: truncated,
          reason: 'truncated',
          note: `source ${sourceId}: the service topology was cut, some edges may be missing`,
        },
        {
          found: emptyTopology,
          reason: 'no_topology',
          note: `source ${sourceId}: the topology has no node yet, so no edge is known`,
        },
        {
          found: noServiceNodes,
          reason: 'no_service_nodes',
          note: `source ${sourceId}: the topology has dependencies but no node of the subtype service, so no edge could be built`,
        },
        {
          found: skippedDependencies > 0 && !noServiceNodes,
          note: `source ${sourceId}: dependencies skipped because an end is unmatched or not a service: ${skippedDependencies}`,
        },
      ];
      const found = findings.filter((finding) => finding.found);
      notes.push(...found.map(({ note }) => note));
      const reason = found.find((finding) => finding.reason)?.reason;
      const observedAt = this.now();
      const serviceSet = new Set(services);
      const edgeless = getEdgelessServices({ services: serviceSet, edges: kiEdges });
      // Unchanged edgeless names are not noted again at every refresh.
      const previous = cache.get(spaceId, sourceId)?.map;
      const previousEdgeless = previous
        ? getEdgelessServices({ services: previous.services, edges: previous.edges })
        : [];
      if (edgeless.length > 0 && edgeless.join() !== previousEdgeless.join()) {
        const { max_note_services: limit } = DEPENDENCY_MAP_SETTINGS;
        const names = edgeless.slice(0, limit).join(', ');
        const more = edgeless.length > limit ? `, +${edgeless.length - limit} more` : '';
        notes.push(
          `source ${sourceId}: services with no edge in the KI topology: ${edgeless.length} of ${serviceSet.size} (${names}${more})`
        );
      }
      const map: CachedMap = {
        edges: kiEdges.map((edge) => ({ ...edge, observed_at: observedAt })),
        services: serviceSet,
        coverage: reason ? 'partial' : 'complete',
        ...(reason ? { reason } : { completeAt: observedAt }),
        observedAt,
      };
      this.record({ notes, map });
      return { map };
    } catch (error) {
      logger.error(
        `Dependency map of source ${sourceId} could not be read: ${getErrorMessage(error)}`
      );
      notes.push(`source ${sourceId}: the refresh stopped (${getErrorMessage(error)})`);
      this.record({ notes });
      return {};
    } finally {
      deadline.dispose();
    }
  }

  // Flush at once: a background refresh can end after the run that started it has flushed.
  private record({ notes, map }: { notes: string[]; map?: CachedMap }): void {
    const { activityLog } = this.deps;
    const record: ActivityRecord = {
      step: 'join',
      action: 'dependency_map',
      message: map
        ? `read the service dependency map: ${map.edges.length} edge(s), ${map.coverage}`
        : 'read the service dependency map: no map',
      count: map?.edges.length ?? 0,
      ...(notes.length > 0 ? { notes } : {}),
    };
    activityLog.record(record);
    void activityLog.flush();
  }
}
