/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_RANGES } from '@kbn/alertzero-common';
import type { TrailRange } from '@kbn/alertzero-common';

export const DEFAULT_TRAIL_RANGE: TrailRange = '24h';

/** Ids are bounded like the server's `trailIdSchema`, so a hand-edited URL cannot grow a request. */
export const MAX_TRAIL_URL_ID_LENGTH = 128;

/** The server's last servable page: `page * perPage` stays inside Elasticsearch's result window. */
const MAX_TRAIL_URL_PAGE = 200;

export interface TrailUrlState {
  range: TrailRange;
  /** Batch execution id of the trail whose flyout is open. */
  trail?: string;
  /** Alert id whose trail is open; resolved to its batch by the server. */
  alert?: string;
  page: number;
}

const isTrailRange = (value: string | null): value is TrailRange =>
  TRAIL_RANGES.some((range) => range === value);

const toBoundedId = (value: string | null | undefined): string | undefined =>
  value && value.length <= MAX_TRAIL_URL_ID_LENGTH ? value : undefined;

const toPage = (value: string | null): number => {
  if (value === null || !/^\d+$/.test(value)) {
    return 1;
  }
  const page = Number(value);
  return page >= 1 && page <= MAX_TRAIL_URL_PAGE ? page : 1;
};

/** Reads the Trails page state from a location search, with or without the leading `?`. */
export const parseTrailUrlState = (search: string): TrailUrlState => {
  const params = new URLSearchParams(search);
  const rangeParam = params.get('range');
  const trail = toBoundedId(params.get('trail'));
  const alert = toBoundedId(params.get('alert'));

  return {
    range: isTrailRange(rangeParam) ? rangeParam : DEFAULT_TRAIL_RANGE,
    ...(trail ? { trail } : {}),
    ...(alert ? { alert } : {}),
    page: toPage(params.get('page')),
  };
};

/**
 * The query string for a Trails page state, without the leading `?` and empty for the defaults.
 * Keys come out as range, page, trail, alert.
 */
export const buildTrailUrlSearch = ({
  range = DEFAULT_TRAIL_RANGE,
  trail,
  alert,
  page = 1,
}: {
  range?: TrailRange;
  trail?: string;
  alert?: string;
  page?: number;
}): string => {
  const params = new URLSearchParams();
  const boundedTrail = toBoundedId(trail);
  const boundedAlert = toBoundedId(alert);

  if (range !== DEFAULT_TRAIL_RANGE) params.set('range', range);
  if (page !== 1) params.set('page', String(page));
  if (boundedTrail) params.set('trail', boundedTrail);
  if (boundedAlert) params.set('alert', boundedAlert);

  return params.toString();
};
