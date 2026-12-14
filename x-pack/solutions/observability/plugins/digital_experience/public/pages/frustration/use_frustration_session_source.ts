/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import type { SessionsStatus } from '../../../common/sessions';
import { isWithinSessionsRetention } from '../../../common/sessions';
import { useSessionsStatus } from '../../application/sessions_status_provider';
import { useIndices } from '../../hooks/use_indices';
import type { FrustrationSessionSource } from './utils/frustration_esql';

/**
 * The summaries only once they hold every session of the range: not before sessions are set up,
 * while the first build runs oldest first, when the task is behind (its checkpoint can be before
 * the whole range), can't keep them current or was turned off, or for a range that starts before
 * the oldest kept sessions.
 */
export const sessionSourceOf = (
  status: SessionsStatus | undefined,
  rangeStart: number,
  now: number = Date.now()
): FrustrationSessionSource =>
  status?.installed &&
  !status.rebuilding &&
  status.health === 'healthy' &&
  isWithinSessionsRetention(rangeStart, status.retentionDays, now)
    ? 'summaries'
    : 'events';

/**
 * Where the per-session panels read sessions; `undefined` until the sessions status is known. It is
 * resolved once per `scope` (time range, environment, refresh), as another source remounts the
 * dashboard: a status that changes while the page is open waits for the next one. The status is of
 * this cluster's summaries task alone, so it only authorizes the summaries while only this cluster
 * is searched: each remote cluster or project has its own progress and retention, and the events
 * of all of them are read.
 */
export const useFrustrationSessionSource = (
  rangeStart: number,
  scope: string
): FrustrationSessionSource | undefined => {
  const { status, error } = useSessionsStatus();
  const { indices, isLoading: isLoadingIndices } = useIndices();
  const searchesBeyondThisCluster =
    indices.remoteClusters.length > 0 || indices.isCrossProjectSearch === true;
  const resolved = useRef<{ scope: string; source: FrustrationSessionSource }>();
  const resolve = (): FrustrationSessionSource | undefined => {
    if (isLoadingIndices) {
      return undefined;
    }
    if (searchesBeyondThisCluster) {
      return 'events';
    }
    return status ? sessionSourceOf(status, rangeStart) : error ? 'events' : undefined;
  };
  const current = resolve();
  if (current && resolved.current?.scope !== scope) {
    resolved.current = { scope, source: current };
  }
  return resolved.current?.source;
};
