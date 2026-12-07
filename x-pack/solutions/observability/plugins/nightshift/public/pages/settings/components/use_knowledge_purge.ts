/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import {
  KNOWLEDGE_PURGE_CONFIRMATION,
  KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES,
  type KnowledgePurgePreview,
  type KnowledgePurgeResult,
  type KnowledgePurgeStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { getFormattedError } from '../../../common/errors';
import { isHttpConflictError, isHttpNotFoundError } from '../../../common/http_error';

const purgeKeys = {
  preview: (since: string) => ['nightshift', 'knowledge', 'purge', 'preview', since] as const,
};

/** Undefined when `nightshift_investigations` is not installed; the section stays hidden. */
export const usePurgeClient = () =>
  useKibana().services.nightshiftInvestigations?.investigationsClient;

/** Counts what a purge at `since` would delete. Disabled until the operator picks a cutoff. */
export const usePurgePreview = (since: string | undefined) => {
  const client = usePurgeClient();

  return useQuery<KnowledgePurgePreview, Error>({
    queryKey: purgeKeys.preview(since ?? ''),
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/knowledge/purge/preview', {
        signal: signal ?? null,
        params: { query: { since: since! } },
      }) as Promise<KnowledgePurgePreview>,
    enabled: client !== undefined && since !== undefined,
    // The stores keep changing while the operator reads the preview, so never serve a cached count.
    cacheTime: 0,
    staleTime: 0,
  });
};

const PURGE_POLL_INTERVAL_MS = 2000;
/** A proxy blip on one poll must not report a purge that is still running as failed. */
const MAX_CONSECUTIVE_POLL_FAILURES = 5;

/**
 * The server's task timeout plus headroom for the time the task may wait in the queue before it
 * starts, since the timeout only starts counting then.
 */
const PURGE_FOLLOW_TIMEOUT_MS = (KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES + 15) * 60 * 1000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

/**
 * The purge runs server-side; this follows it to the end and resolves with its result. Aborting
 * stops the polling only, never the purge.
 */
export const followKnowledgePurge = async ({
  since,
  start,
  getStatus,
  signal,
  pollIntervalMs = PURGE_POLL_INTERVAL_MS,
  timeoutMs = PURGE_FOLLOW_TIMEOUT_MS,
}: {
  /** The cutoff this purge was started with; unknown when following a purge another page started. */
  since: string | undefined;
  start: () => Promise<KnowledgePurgeStatus>;
  getStatus: () => Promise<KnowledgePurgeStatus>;
  signal?: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
}): Promise<KnowledgePurgeResult> => {
  const deadline = Date.now() + timeoutMs;
  let status = await start();
  let failedPolls = 0;

  while (status.status === 'running') {
    await wait(pollIntervalMs);
    signal?.throwIfAborted();
    if (Date.now() > deadline) {
      throw new Error(
        i18n.translate('xpack.nightshift.settings.purge.followTimeoutError', {
          defaultMessage:
            'Stopped waiting for the purge to finish. Preview the cutoff again to see what is left.',
        })
      );
    }
    try {
      status = await getStatus();
      // Aborted while the poll was in flight: a newer follower reports the result instead.
      signal?.throwIfAborted();
      failedPolls = 0;
    } catch (error) {
      if (isAbortError(error)) throw error;
      // The purge was running a moment ago, so a missing status means its task was dropped (it
      // timed out or was lost) and the server kept no record of how far it got.
      if (isHttpNotFoundError(error)) {
        throw new Error(
          i18n.translate('xpack.nightshift.settings.purge.stoppedError', {
            defaultMessage:
              'The purge stopped before it finished. Some knowledge may already have been deleted: preview the cutoff again and purge what is left.',
          })
        );
      }
      failedPolls++;
      if (failedPolls >= MAX_CONSECUTIVE_POLL_FAILURES) throw error;
    }
  }

  if (status.status === 'failed') throw new Error(status.error);
  // The status route answers with the latest purge of the space, which another operator may have
  // started in the gap between two polls. A different cutoff means the result is not ours. This
  // covers a completed result only: a failed status carries no cutoff to compare.
  if (since !== undefined && status.result.since !== since) {
    throw new Error(
      i18n.translate('xpack.nightshift.settings.purge.resultMismatchError', {
        defaultMessage:
          'Another purge with a different cutoff finished in this space, so this result is not yours. Your own purge may also have finished. Preview the cutoff again to see what is left.',
      })
    );
  }
  return status.result;
};

export const usePurgeKnowledge = () => {
  const client = usePurgeClient();
  const { notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const followRef = useRef<AbortController | undefined>(undefined);

  // The purge keeps running server-side; leaving the page only stops this tab from following it.
  useEffect(() => () => followRef.current?.abort(), []);

  const mutation = useMutation<
    { result: KnowledgePurgeResult; isFollowed: boolean },
    Error,
    { since?: string }
  >({
    // Without a `since` the purge was started elsewhere, so this only follows it.
    mutationFn: async ({ since }) => {
      // One follower at a time, so a second purge started here never leaves the first polling.
      followRef.current?.abort();
      const controller = new AbortController();
      followRef.current = controller;
      const getStatus = () =>
        client!.fetch('GET /internal/nightshift/knowledge/purge/status', {
          signal: null,
        }) as Promise<KnowledgePurgeStatus>;
      // A purge this click did not start has a cutoff that is not the one on screen.
      const follow = async (followedSince: string | undefined, started: KnowledgePurgeStatus) => ({
        result: await followKnowledgePurge({
          since: followedSince,
          signal: controller.signal,
          start: async () => started,
          getStatus,
        }),
        isFollowed: followedSince === undefined,
      });

      if (since === undefined) return follow(undefined, await getStatus());

      let started: KnowledgePurgeStatus;
      try {
        started = (await client!.fetch('POST /internal/nightshift/knowledge/purge', {
          signal: null,
          params: { body: { since, confirm: KNOWLEDGE_PURGE_CONFIRMATION } },
        })) as KnowledgePurgeStatus;
      } catch (error) {
        if (!isHttpConflictError(error)) throw error;
        // A purge is already running, so this is not a failure: follow the one that is.
        notifications.toasts.addInfo({
          title: i18n.translate('xpack.nightshift.settings.purge.alreadyRunningToastTitle', {
            defaultMessage: 'A purge is already running',
          }),
          text: i18n.translate('xpack.nightshift.settings.purge.alreadyRunningToastText', {
            defaultMessage: 'Following the purge that is already running in this space.',
          }),
        });
        return follow(undefined, await getStatus());
      }
      return follow(since, started);
    },
    onSuccess: ({ result, isFollowed }) => {
      queryClient.invalidateQueries({ queryKey: ['nightshift'] });
      const deleted = result.deleted;
      const summary = i18n.translate('xpack.nightshift.settings.purge.successToastText', {
        defaultMessage:
          'Deleted {memory, plural, one {# memory page} other {# memory pages}}, {wiki, plural, one {# Wiki page} other {# Wiki pages}}, {trees, plural, one {# decision tree document} other {# decision tree documents}} and {investigations, plural, one {# investigation} other {# investigations}}.',
        values: {
          memory: deleted.memory_pages,
          wiki: deleted.wiki_pages,
          trees: deleted.decision_trees,
          investigations: deleted.investigations,
        },
      });

      if (result.failures.length > 0) {
        notifications.toasts.addWarning({
          title: i18n.translate('xpack.nightshift.settings.purge.partialToastTitle', {
            defaultMessage: 'Purged with errors',
          }),
          text: i18n.translate('xpack.nightshift.settings.purge.partialToastText', {
            defaultMessage: '{summary} {failedScopes} failed.',
            values: {
              summary,
              failedScopes: result.failures.map(({ scope }) => scope).join(', '),
            },
          }),
        });
        return;
      }

      notifications.toasts.addSuccess({
        title: isFollowed
          ? i18n.translate('xpack.nightshift.settings.purge.followedSuccessToastTitle', {
              defaultMessage: 'The purge that was already running finished',
            })
          : i18n.translate('xpack.nightshift.settings.purge.successToastTitle', {
              defaultMessage: 'Purged everything learned since the cutoff',
            }),
        text: summary,
      });
    },
    onError: (error) => {
      // This follower was stopped on purpose (the page closed or a newer purge replaced it).
      if (isAbortError(error)) return;
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.nightshift.settings.purge.errorToastTitle', {
          defaultMessage: 'Failed to purge',
        }),
        text: getFormattedError(error).message,
      });
    },
  });

  const { mutate } = mutation;
  // A purge keeps running after a reload, so pick it up again instead of showing an idle section.
  useEffect(() => {
    if (!client) return;
    let isCancelled = false;
    (
      client.fetch('GET /internal/nightshift/knowledge/purge/status', {
        signal: null,
      }) as Promise<KnowledgePurgeStatus>
    )
      .then((status) => {
        if (!isCancelled && status.status === 'running') mutate({});
      })
      // A 404 means there is no recent purge, which is the usual case; any other failure only
      // means this page does not follow a purge it could not see.
      .catch(() => undefined);
    return () => {
      isCancelled = true;
    };
  }, [client, mutate]);

  return mutation;
};
