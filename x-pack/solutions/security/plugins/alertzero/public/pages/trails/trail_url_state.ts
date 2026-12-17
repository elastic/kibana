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
/** The alert pinned in an open trail (overrides `alert`), and `only=1` for "show only its path". */
export const TRAIL_PIN_PARAM = 'pin';
/**
 * The proposal an open trail was opened from (the queue's "View trail"). The trail is still looked
 * up through one of the proposal's alerts (`alert`), but that alert is only the lookup key: it pins
 * nothing, since a proposal covers several alerts.
 */
export const TRAIL_PROPOSAL_PARAM = 'proposal';
export const TRAIL_ONLY_PARAM = 'only';
const ONLY_PATH_VALUE = '1';

/** Ids are bounded like the server's `trailIdSchema`, so a hand-edited URL cannot grow a request. */
export const MAX_TRAIL_URL_ID_LENGTH = 128;

/** The server's last servable page: `page * perPage` stays inside Elasticsearch's result window. */
const MAX_TRAIL_URL_PAGE = 200;

/**
 * The URL params of the page of each run panel (true positive, false positive, other). The legacy
 * single `page` param is not read: an old shared URL still opens its trail, on the first pages.
 */
export const TRAIL_PAGE_PARAMS = {
  tpPage: 'tpPage',
  fpPage: 'fpPage',
  otherPage: 'otherPage',
} as const;

/** What the open flyout shows: the plain-language summary of the run, or its full graph. */
export type TrailView = 'summary' | 'graph';

const DEFAULT_TRAIL_VIEW: TrailView = 'summary';

export interface TrailUrlState {
  range: TrailRange;
  /** Batch execution id of the trail whose flyout is open. */
  trail?: string;
  /** Alert id whose trail is open; resolved to its batch by the server. */
  alert?: string;
  /**
   * Proposal the open trail was opened from. While it is present `alert` is only a lookup key and
   * does not pin; the trail is shown with the proposal's group first and no alert highlighted.
   */
  proposal?: string;
  /** Alert id pinned in the open trail; wins over `alert`, which is pinned by default. */
  pin?: string;
  /** Only the pinned alert's path is drawn. Always false without an effective pin. */
  onlyPath: boolean;
  /** Page of the True positive panel, 1-based. */
  tpPage: number;
  /** Page of the False positive panel, 1-based. */
  fpPage: number;
  /** Page of the Other panel, 1-based. */
  otherPage: number;
  view: TrailView;
}

/**
 * The alert the open trail is pinned to: `pin` when present, else the alert it was opened for. A
 * trail opened from a proposal pins nothing by default: its `alert` is only the lookup key.
 */
export const getEffectivePin = ({
  pin,
  alert,
  proposal,
}: Pick<TrailUrlState, 'pin' | 'alert' | 'proposal'>): string | undefined =>
  pin ?? (proposal === undefined ? alert : undefined);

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
  const isOpen = Boolean(trail || alert);
  // The pin and the proposal belong to an open trail, like the view: a stale one must not outlive it.
  const pin = isOpen ? toBoundedId(params.get(TRAIL_PIN_PARAM)) : undefined;
  const proposal = isOpen ? toBoundedId(params.get(TRAIL_PROPOSAL_PARAM)) : undefined;

  return {
    range: isTrailRange(rangeParam) ? rangeParam : DEFAULT_TRAIL_RANGE,
    ...(trail ? { trail } : {}),
    ...(alert ? { alert } : {}),
    ...(proposal ? { proposal } : {}),
    ...(pin ? { pin } : {}),
    // An effective pin implies an open trail, so a stale `only` is dropped with the pin.
    onlyPath:
      getEffectivePin({ pin, alert, proposal }) !== undefined &&
      params.get(TRAIL_ONLY_PARAM) === ONLY_PATH_VALUE,
    tpPage: toPage(params.get(TRAIL_PAGE_PARAMS.tpPage)),
    fpPage: toPage(params.get(TRAIL_PAGE_PARAMS.fpPage)),
    otherPage: toPage(params.get(TRAIL_PAGE_PARAMS.otherPage)),
    // The view belongs to an open trail: without one, a stale `view=graph` must not outlive it.
    view: isOpen && params.get(TRAIL_VIEW_PARAM) === 'graph' ? 'graph' : DEFAULT_TRAIL_VIEW,
  };
};

/**
 * The query string for a Trails page state, without the leading `?` and empty for the defaults.
 * Keys come out as range, tpPage, fpPage, otherPage, trail, alert, proposal, pin, only, view.
 * `view` is written only for the graph, and `proposal`, `pin` and `only` only while a trail or an
 * alert is open (`only` also needs an effective pin).
 */
export const buildTrailUrlSearch = ({
  range = DEFAULT_TRAIL_RANGE,
  trail,
  alert,
  proposal,
  pin,
  onlyPath = false,
  tpPage = 1,
  fpPage = 1,
  otherPage = 1,
  view = DEFAULT_TRAIL_VIEW,
}: {
  range?: TrailRange;
  trail?: string;
  alert?: string;
  proposal?: string;
  pin?: string;
  onlyPath?: boolean;
  tpPage?: number;
  fpPage?: number;
  otherPage?: number;
  view?: TrailView;
}): string => {
  const params = new URLSearchParams();
  const boundedTrail = toBoundedId(trail);
  const boundedAlert = toBoundedId(alert);
  const isOpen = Boolean(boundedTrail || boundedAlert);
  const boundedPin = isOpen ? toBoundedId(pin) : undefined;
  const boundedProposal = isOpen ? toBoundedId(proposal) : undefined;

  if (range !== DEFAULT_TRAIL_RANGE) params.set('range', range);
  if (tpPage !== 1) params.set(TRAIL_PAGE_PARAMS.tpPage, String(tpPage));
  if (fpPage !== 1) params.set(TRAIL_PAGE_PARAMS.fpPage, String(fpPage));
  if (otherPage !== 1) params.set(TRAIL_PAGE_PARAMS.otherPage, String(otherPage));
  if (boundedTrail) params.set('trail', boundedTrail);
  if (boundedAlert) params.set(TRAIL_ALERT_PARAM, boundedAlert);
  if (boundedProposal) params.set(TRAIL_PROPOSAL_PARAM, boundedProposal);
  if (boundedPin) params.set(TRAIL_PIN_PARAM, boundedPin);
  if (
    onlyPath &&
    getEffectivePin({ pin: boundedPin, alert: boundedAlert, proposal: boundedProposal })
  ) {
    params.set(TRAIL_ONLY_PARAM, ONLY_PATH_VALUE);
  }
  if (view === 'graph' && isOpen) params.set(TRAIL_VIEW_PARAM, view);

  return params.toString();
};

type PinUrlState = Pick<TrailUrlState, 'trail' | 'alert' | 'proposal' | 'pin' | 'onlyPath'>;

/**
 * The trail, alert, pin and only of the URL after the analyst pins `alertId`, or unpins with
 * `undefined`. `resolvedBatchId` is the run the open trail resolved to, so an `alert=` trail keeps
 * showing the same run once it leaves `alert=`: unpinning goes to `trail=<run>`, pinning another
 * alert to `trail=<run>&pin=<id>`. On a `trail=` trail pinning sets `pin` and unpinning removes it.
 * Unpinning also resets `only`; moving the pin keeps it.
 * A trail opened from a proposal leaves it on any pin change: the analyst chose an alert, so the
 * proposal's lookup key goes with `alert` and the URL becomes `trail=<run>&pin=<id>`.
 */
export const getPinUrlState = (
  {
    trail,
    alert,
    proposal,
    onlyPath,
  }: Pick<TrailUrlState, 'trail' | 'alert' | 'proposal' | 'pin' | 'onlyPath'>,
  resolvedBatchId: string,
  alertId: string | undefined
): PinUrlState => {
  if (alertId === undefined) {
    return {
      trail: trail ?? resolvedBatchId,
      alert: undefined,
      proposal: undefined,
      pin: undefined,
      onlyPath: false,
    };
  }
  return {
    trail: trail ?? resolvedBatchId,
    // A run opened with its alert keeps it (the server's focus hint); an alert-only trail leaves
    // `alert`, and so does a trail opened from a proposal.
    alert: trail === undefined || proposal !== undefined ? undefined : alert,
    proposal: undefined,
    pin: alertId,
    onlyPath,
  };
};
