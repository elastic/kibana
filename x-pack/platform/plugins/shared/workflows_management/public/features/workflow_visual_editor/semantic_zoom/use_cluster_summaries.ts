/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SemanticCluster } from './apply_semantic_clusters';
import { hashString } from './hash_string';
import type { ModelSession } from './on_device_model';
import { summarizeSteps } from './on_device_model';
import type { StepDescriptor } from './step_descriptor';
import type { StringCache } from './tag_cache';
import { createStringCache, SUMMARY_CACHE_KEY } from './tag_cache';

const MAX_STEPS_IN_PROMPT = 12;
const MAX_NAMES_SHOWN = 3;

const readable = (name: string): string => name.replace(/[_\-.]+/g, ' ').trim();

/** What a card says until the model has written a sentence for it. The card shows its own step count. */
export const getFallbackDescription = ({ memberNames }: SemanticCluster): string =>
  `${memberNames.slice(0, MAX_NAMES_SHOWN).map(readable).join(', ')}${
    memberNames.length > MAX_NAMES_SHOWN ? ', …' : ''
  }`;

export interface SummaryStats {
  /** Cards at the current level. */
  readonly total: number;
  /** How many of them have a sentence the model wrote. */
  readonly summarized: number;
  /** The model errored while writing: the rest keep their list of step names. */
  readonly failed: boolean;
}

interface UseClusterSummariesParams {
  readonly clusters: readonly SemanticCluster[];
  readonly descriptors: readonly StepDescriptor[];
  readonly session: ModelSession | undefined;
  readonly enqueue: <T>(task: () => Promise<T>) => Promise<T>;
}

/**
 * One model-written sentence per cluster, cached by the content of its members. Clusters
 * without one yet get a plain description, so a card never waits on the model.
 */
export const useClusterSummaries = ({
  clusters,
  descriptors,
  session,
  enqueue,
}: UseClusterSummariesParams): {
  describeCluster: (cluster: SemanticCluster) => string;
  stats: SummaryStats;
} => {
  const [cache] = useState<StringCache>(() => createStringCache(SUMMARY_CACHE_KEY));
  const [answered, setAnswered] = useState<ReadonlyMap<string, string>>(new Map());
  const [failed, setFailed] = useState(false);

  const descriptorByName = useMemo(
    () => new Map(descriptors.map((descriptor) => [descriptor.stepName, descriptor])),
    [descriptors]
  );

  const summaryKeyOf = useCallback(
    (cluster: SemanticCluster): string =>
      hashString(
        cluster.memberNames.map((name) => descriptorByName.get(name)?.key ?? name).join('\u0000')
      ),
    [descriptorByName]
  );

  const describeCluster = useCallback(
    (cluster: SemanticCluster): string => {
      const key = summaryKeyOf(cluster);
      return answered.get(key) ?? cache.get(key) ?? getFallbackDescription(cluster);
    },
    [summaryKeyOf, answered, cache]
  );

  const summarized = useMemo(
    () =>
      clusters.filter((cluster) => {
        const key = summaryKeyOf(cluster);
        return answered.has(key) || Boolean(cache.get(key));
      }).length,
    [clusters, summaryKeyOf, answered, cache]
  );

  const pending = useMemo(
    () => clusters.filter((cluster) => !cache.get(summaryKeyOf(cluster))),
    [clusters, summaryKeyOf, cache]
  );
  const pendingKey = useMemo(() => pending.map(({ id }) => id).join(), [pending]);
  const pendingRef = useRef({ pending, summaryKeyOf, descriptorByName });
  useEffect(() => {
    pendingRef.current = { pending, summaryKeyOf, descriptorByName };
  }, [pending, summaryKeyOf, descriptorByName]);

  useEffect(() => {
    if (!session || !pendingKey) return;
    const { pending: queue, summaryKeyOf: keyOf, descriptorByName: byName } = pendingRef.current;
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);

    (async () => {
      for (const cluster of queue) {
        if (signal.aborted) return;
        const texts = cluster.memberNames
          .slice(0, MAX_STEPS_IN_PROMPT)
          .map((name) => byName.get(name)?.text ?? readable(name));
        try {
          const summary = await enqueue(() => summarizeSteps(session, texts, signal));
          if (signal.aborted) return;
          if (summary) {
            const key = keyOf(cluster);
            cache.set(key, summary);
            cache.persist();
            setAnswered((previous) => new Map(previous).set(key, summary));
          }
        } catch {
          if (!signal.aborted) setFailed(true);
          return;
        }
      }
    })();

    return () => controller.abort();
  }, [session, pendingKey, enqueue, cache]);

  return { describeCluster, stats: { total: clusters.length, summarized, failed } };
};
