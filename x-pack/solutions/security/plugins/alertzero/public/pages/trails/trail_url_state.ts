/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_RANGES } from '@kbn/alertzero-common';
import type { TrailRange } from '@kbn/alertzero-common';

export const DEFAULT_TRAIL_RANGE: TrailRange = '24h';

/** Names of the URL params the trail flyout uses, on the Trails page and on the home page. */
export const TRAIL_ALERT_PARAM = 'alert';
export const TRAIL_VIEW_PARAM = 'view';

/** Ids are bounded like the server's `trailIdSchema`, so a hand-edited URL cannot grow a request. */
export const MAX_TRAIL_URL_ID_LENGTH = 128;

/** The server's last servable page: `page * perPage` stays inside Elasticsearch's result window. */
const MAX_TRAIL_URL_PAGE = 200;

/** What the open flyout shows: the plain-language summary of the run, or its full graph. */
export type TrailView = 'summary' | 'graph';

const DEFAULT_TRAIL_VIEW: TrailView = 'summary';

export interface TrailUrlState {
  range: TrailRange;
  /** Batch execution id of the trail whose flyout is open. */
  trail?: string;
  /** Alert id whose trail is open; resolved to its batch by the server. */
  alert?: string;
  page: number;
  view: TrailView;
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
  const alert = toBoundedId(params.get(TRAIL_ALERT_PARAM));

  return {
    range: isTrailRange(rangeParam) ? rangeParam : DEFAULT_TRAIL_RANGE,
    ...(trail ? { trail } : {}),
    ...(alert ? { alert } : {}),
    page: toPage(params.get('page')),
    // The view belongs to an open trail: without one, a stale `view=graph` must not outlive it.
    view:
      (trail || alert) && params.get(TRAIL_VIEW_PARAM) === 'graph' ? 'graph' : DEFAULT_TRAIL_VIEW,
  };
};

/**
 * The query string for a Trails page state, without the leading `?` and empty for the defaults.
 * Keys come out as range, page, trail, alert, view.
 * `view` is written only for the graph and only while a trail or an alert is open.
 */
export const buildTrailUrlSearch = ({
  range = DEFAULT_TRAIL_RANGE,
  trail,
  alert,
  page = 1,
  view = DEFAULT_TRAIL_VIEW,
}: {
  range?: TrailRange;
  trail?: string;
  alert?: string;
  page?: number;
  view?: TrailView;
}): string => {
  const params = new URLSearchParams();
  const boundedTrail = toBoundedId(trail);
  const boundedAlert = toBoundedId(alert);

  if (range !== DEFAULT_TRAIL_RANGE) params.set('range', range);
  if (page !== 1) params.set('page', String(page));
  if (boundedTrail) params.set('trail', boundedTrail);
  if (boundedAlert) params.set(TRAIL_ALERT_PARAM, boundedAlert);
  if (view === 'graph' && (boundedTrail || boundedAlert)) params.set(TRAIL_VIEW_PARAM, view);

  return params.toString();
};
