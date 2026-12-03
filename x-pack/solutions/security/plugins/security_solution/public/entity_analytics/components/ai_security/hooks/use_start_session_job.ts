/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { AI_AGENT_SESSIONS_RUN_URL } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { AI_AGENTS_QUERY_KEYS } from '../constants';

/**
 * Starts the session job for the space when the setting is on and no summary has been written yet:
 * the run route reads the whole window once and schedules the recurring task with the signed-in
 * user's API key. It is the nearest the PoC gets to "starts when the setting is turned on". Nothing
 * on the server hears about an advanced setting changing, and the task needs a user's key, so the
 * first page open after the switch is what starts it.
 */
export const useStartSessionJob = ({
  enabled,
  missing,
}: {
  enabled: boolean;
  missing: boolean;
}) => {
  const { http } = useKibana().services;
  const queryClient = useQueryClient();
  const started = useRef(false);
  useEffect(() => {
    if (!enabled || !missing || started.current) return;
    started.current = true;
    http
      .post(AI_AGENT_SESSIONS_RUN_URL, {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify({}),
      })
      .then(() => {
        queryClient.invalidateQueries([AI_AGENTS_QUERY_KEYS.sessionList]);
        queryClient.invalidateQueries([AI_AGENTS_QUERY_KEYS.sessionAlerts]);
      })
      // The route needs the Entity Analytics privilege. Without it the page keeps saying there is nothing yet.
      .catch(() => {});
  }, [enabled, missing, http, queryClient]);
};
