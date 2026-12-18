/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Step } from '@kbn/workflows';
import type { ModelSession } from './on_device_model';
import { tagStepBatch } from './on_device_model';
import { getRuleBasedTag } from './rule_based_tags';
import type { StepDescriptor } from './step_descriptor';
import type { StringCache } from './tag_cache';
import { createStringCache, TAG_CACHE_KEY } from './tag_cache';
import type { TagId } from './tag_taxonomy';
import { isTagId } from './tag_taxonomy';

const BATCH_SIZE = 20;
const STATE_PUSH_INTERVAL_MS = 1000;

export interface TaggingStats {
  /** Distinct step contents in the workflow. */
  readonly total: number;
  /** How many of them the model has tagged, in this session or an earlier one. */
  readonly modelTagged: number;
  readonly isTagging: boolean;
  /** The model errored while tagging: the rest of the steps keep their rule-based tags. */
  readonly failed: boolean;
}

interface UseSemanticTagsParams {
  readonly descriptors: readonly StepDescriptor[];
  readonly session: ModelSession | undefined;
  readonly enqueue: <T>(task: () => Promise<T>) => Promise<T>;
}

/**
 * The tag of each step: the model's once it has answered, the rule-based one until then. The
 * answers are cached by step content, so a reload or an edit elsewhere never asks again.
 */
export const useSemanticTags = ({
  descriptors,
  session,
  enqueue,
}: UseSemanticTagsParams): { tagOf: (step: Step) => TagId; stats: TaggingStats } => {
  const [cache] = useState<StringCache>(() => createStringCache(TAG_CACHE_KEY));
  const [modelTags, setModelTags] = useState<ReadonlyMap<string, TagId>>(new Map());
  const [isTagging, setIsTagging] = useState(false);
  const [failed, setFailed] = useState(false);

  const keyByName = useMemo(
    () => new Map(descriptors.map(({ stepName, key }) => [stepName, key])),
    [descriptors]
  );

  const tagOf = useCallback(
    (step: Step): TagId => {
      const key = keyByName.get(step.name);
      if (key === undefined) return getRuleBasedTag(step);
      const cached = modelTags.get(key) ?? cache.get(key);
      return isTagId(cached) ? cached : getRuleBasedTag(step);
    },
    [keyByName, modelTags, cache]
  );

  // Only the model writes to the cache, so an entry there is a model tag.
  const { total, modelTagged } = useMemo(() => {
    const keys = new Set(descriptors.map(({ key }) => key));
    let tagged = 0;
    keys.forEach((key) => {
      if (modelTags.has(key) || cache.get(key)) tagged += 1;
    });
    return { total: keys.size, modelTagged: tagged };
  }, [descriptors, modelTags, cache]);

  // Each distinct step content the model has not answered for yet, in document order. Read when
  // the steps change, not when the model answers, so a running batch is not restarted by its own answers.
  const pending = useMemo(() => {
    const seen = new Set<string>();
    return descriptors.filter(({ key }) => {
      if (cache.get(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [descriptors, cache]);
  const pendingKey = useMemo(() => pending.map(({ key }) => key).join(), [pending]);
  // The run below restarts on a change of *which* steps are pending, not on every edit.
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  useEffect(() => {
    if (!session || !pendingKey) return;
    const queue = pendingRef.current;
    const controller = new AbortController();
    const { signal } = controller;
    const answered = new Map<string, TagId>();
    let lastPush = 0;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    setIsTagging(true);
    setFailed(false);

    const push = () => {
      pushTimer = undefined;
      lastPush = Date.now();
      setModelTags((previous) => new Map([...previous, ...answered]));
    };

    (async () => {
      for (let start = 0; start < queue.length && !signal.aborted; start += BATCH_SIZE) {
        const batch = queue.slice(start, start + BATCH_SIZE);
        try {
          const tags = await enqueue(() => tagStepBatch(session, batch, signal));
          tags.forEach((tag, key) => {
            cache.set(key, tag);
            answered.set(key, tag);
          });
          cache.persist();
        } catch {
          // Aborted, or the model failed: the rule-based tags stay, and a later edit retries.
          if (!signal.aborted) {
            setFailed(true);
            setIsTagging(false);
          }
          return;
        }
        if (signal.aborted) return;
        const wait = STATE_PUSH_INTERVAL_MS - (Date.now() - lastPush);
        if (wait <= 0) push();
        else if (pushTimer === undefined) pushTimer = setTimeout(push, wait);
      }
      if (!signal.aborted) {
        if (pushTimer !== undefined) clearTimeout(pushTimer);
        push();
        setIsTagging(false);
      }
    })();

    return () => {
      controller.abort();
      if (pushTimer !== undefined) clearTimeout(pushTimer);
    };
  }, [session, pendingKey, enqueue, cache]);

  return { tagOf, stats: { total, modelTagged, isTagging, failed } };
};
