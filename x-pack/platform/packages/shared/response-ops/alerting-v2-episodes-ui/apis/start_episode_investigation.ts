/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';

const INVESTIGATIONS_API_PATH = '/internal/nightshift/investigations';
const INVESTIGATIONS_AVAILABILITY_API_PATH = `${INVESTIGATIONS_API_PATH}/availability`;

/**
 * Whether the current user can start investigations here. False when the Nightshift plugin is not
 * installed (the route is missing) or when the call fails, so callers can hide the action.
 */
export const fetchInvestigationAvailability = async (http: HttpStart): Promise<boolean> => {
  try {
    const { available } = await http.get<{ available: boolean }>(
      INVESTIGATIONS_AVAILABILITY_API_PATH
    );
    return available === true;
  } catch {
    return false;
  }
};

/**
 * Starts an investigation with the given alert episodes as its subjects, or continues the open one
 * that already holds the first. The server accepts up to 20 ids. Returns the investigation id.
 */
export const startEpisodeInvestigation = async ({
  http,
  episodeIds,
}: {
  http: HttpStart;
  episodeIds: string[];
}): Promise<string> => {
  const { investigation_id: investigationId } = await http.post<{ investigation_id: string }>(
    INVESTIGATIONS_API_PATH,
    { body: JSON.stringify({ subject: { type: 'alert', ids: episodeIds } }) }
  );
  return investigationId;
};
