/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core-http-browser';
import {
  fetchInvestigationAvailability,
  startEpisodeInvestigation,
} from '../apis/start_episode_investigation';

export type StartInvestigationStatus = 'idle' | 'starting' | 'started' | 'failed';

export interface UseStartEpisodeInvestigationResult {
  /** False until the availability check passes: hosts leave the action out until then. */
  isAvailable: boolean;
  status: StartInvestigationStatus;
  start: () => void;
}

/**
 * Starts an investigation for alert episodes. Plain state rather than react-query, because the
 * annotation popover renders outside any query client. Pass `enabled: false` to skip the
 * availability check, for hosts that do not offer the action.
 */
export const useStartEpisodeInvestigation = ({
  http,
  episodeIds,
  enabled = true,
}: {
  http: HttpStart;
  episodeIds: string[];
  enabled?: boolean;
}): UseStartEpisodeInvestigationResult => {
  const [isAvailable, setIsAvailable] = useState(false);
  const [status, setStatus] = useState<StartInvestigationStatus>('idle');
  const episodeIdsKey = episodeIds.join(',');

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let isCurrent = true;
    fetchInvestigationAvailability(http).then(
      (available) => isCurrent && setIsAvailable(available)
    );
    return () => {
      isCurrent = false;
    };
  }, [http, enabled]);

  // A different episode starts over: the earlier start says nothing about it.
  useEffect(() => {
    setStatus('idle');
  }, [episodeIdsKey]);

  const start = useCallback(() => {
    setStatus('starting');
    startEpisodeInvestigation({ http, episodeIds: episodeIdsKey.split(',') })
      .then(() => setStatus('started'))
      .catch(() => setStatus('failed'));
  }, [http, episodeIdsKey]);

  return { isAvailable: enabled && isAvailable, status, start };
};
