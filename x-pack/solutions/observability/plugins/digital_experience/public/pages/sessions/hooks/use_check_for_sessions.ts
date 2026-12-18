/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import { useApiClient } from '../../../hooks/use_api_client';

/** How long after a run started on request the status is read again: it takes a few seconds. */
export const RUN_FOLLOW_UP_MS = 3_000;

/**
 * A check for the first sessions of an application: asks for the summaries to run now rather than
 * at the task's next interval, and reads the status, which says whether a run wrote sessions. A run
 * that started is done in a few seconds, so the status is read once more then rather than at the
 * next check, which may be half a minute away. Best effort: the task runs on its interval anyway.
 */
export const useCheckForSessions = (onRefreshStatus: () => void): (() => void) => {
  const apiClient = useApiClient();
  const followUp = useRef<ReturnType<typeof setTimeout>>();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(followUp.current);
    };
  }, []);

  return useCallback(() => {
    apiClient
      .fetch('POST /internal/digital_experience/sessions/run', {})
      .then(({ started }) => {
        // A run answered after the tab was left has no one to read its status.
        if (started && mounted.current) {
          clearTimeout(followUp.current);
          followUp.current = setTimeout(onRefreshStatus, RUN_FOLLOW_UP_MS);
        }
      })
      .catch(() => undefined);
    onRefreshStatus();
  }, [apiClient, onRefreshStatus]);
};
