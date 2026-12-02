/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_TRAIL_URL_ID_LENGTH, buildTrailUrlSearch } from './trail_url_state';

/**
 * The first alert a proposal's action input names, or `undefined` when it names none the Trails
 * page could open: `alertIds` missing or not an array, or a first id that is not a non-empty
 * string within the URL id bound.
 */
export const getFirstAlertId = (actionInput: unknown): string | undefined => {
  if (typeof actionInput !== 'object' || actionInput === null) {
    return undefined;
  }
  const { alertIds } = actionInput as { alertIds?: unknown };
  if (!Array.isArray(alertIds)) {
    return undefined;
  }
  const [first] = alertIds;
  return typeof first === 'string' && first.length > 0 && first.length <= MAX_TRAIL_URL_ID_LENGTH
    ? first
    : undefined;
};

/**
 * The app-relative path of the Trails page with the trail of the given alert open. With
 * `proposalId` the trail is opened from that proposal: the alert is only the lookup key and pins
 * nothing, since a proposal covers several alerts.
 */
export const buildTrailPath = (
  alertId: string,
  { proposalId }: { proposalId?: string } = {}
): string => `/trails?${buildTrailUrlSearch({ alert: alertId, proposal: proposalId })}`;
