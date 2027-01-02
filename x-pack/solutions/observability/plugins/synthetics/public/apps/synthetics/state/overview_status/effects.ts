/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { put, select, takeLatest } from 'redux-saga/effects';
import { uniq } from 'lodash';
import type { MonitorOverviewPageState } from '..';
import type { RequestCancellationManager } from '../request_cancellation_manager';
import { selectOverviewPageState } from '../overview/selectors';
import { fetchEffectFactory } from '../utils/fetch_effect';
import {
  appendOverviewStatusAction,
  cancelAppendOverviewStatusAction,
  cancelOverviewStatusAction,
  fetchOverviewStatusAction,
  fetchStaleStatusAction,
  quietFetchOverviewStatusAction,
} from './actions';
import { fetchOverviewStatus, fetchStaleStatus } from './api';
import { selectOverviewStatusReducer } from './selectors';
import { getNextWindowRefreshPage } from './window_refresh';

export function* fetchOverviewStatusEffect(
  requestCancellationManager?: RequestCancellationManager
) {
  let requestSignal: AbortSignal | undefined;
  const fetchStatus = requestCancellationManager
    ? (request: Parameters<typeof fetchOverviewStatus>[0]) => {
        requestSignal = requestCancellationManager.signal;
        return fetchOverviewStatus(request, requestSignal);
      }
    : fetchOverviewStatus;

  yield takeLatest(
    [fetchOverviewStatusAction.get, quietFetchOverviewStatusAction.get],
    fetchEffectFactory(
      fetchStatus,
      fetchOverviewStatusAction.success,
      fetchOverviewStatusAction.fail,
      undefined,
      undefined,
      () => Boolean(requestSignal?.aborted),
      () => cancelOverviewStatusAction()
    ) as ReturnType<typeof fetchEffectFactory>
  );
}

/**
 * Runs on its own effect (not the shared `takeLatest` above) so an append page
 * request and a full replace/refresh never cancel each other — both land and
 * are reconciled by the reducer (append merges, replace overwrites).
 */
export function* appendOverviewStatusEffect(
  requestCancellationManager?: RequestCancellationManager
) {
  let requestSignal: AbortSignal | undefined;
  const fetchStatus = requestCancellationManager
    ? (request: Parameters<typeof fetchOverviewStatus>[0]) => {
        requestSignal = requestCancellationManager.signal;
        return fetchOverviewStatus(request, requestSignal);
      }
    : fetchOverviewStatus;

  yield takeLatest(
    appendOverviewStatusAction.get,
    fetchEffectFactory(
      fetchStatus,
      appendOverviewStatusAction.success,
      appendOverviewStatusAction.fail,
      undefined,
      undefined,
      () => Boolean(requestSignal?.aborted),
      () => cancelAppendOverviewStatusAction()
    ) as ReturnType<typeof fetchEffectFactory>
  );
}

export function* fetchStaleStatusEffect(requestCancellationManager?: RequestCancellationManager) {
  let requestSignal: AbortSignal | undefined;
  const fetchStatus = requestCancellationManager
    ? (request: Parameters<typeof fetchStaleStatus>[0]) => {
        requestSignal = requestCancellationManager.signal;
        return fetchStaleStatus(request, requestSignal);
      }
    : fetchStaleStatus;

  yield takeLatest(
    fetchStaleStatusAction.get,
    fetchEffectFactory(
      fetchStatus,
      fetchStaleStatusAction.success,
      fetchStaleStatusAction.fail,
      undefined,
      undefined,
      () => Boolean(requestSignal?.aborted)
    ) as ReturnType<typeof fetchEffectFactory>
  );
}

/**
 * Worker that, given a completed overview status load, probes any `pending`
 * monitors for a last-known run *before* the window so genuinely stale monitors
 * (those that stopped reporting before the window started) can be promoted from
 * `pending` to `stale`. It only fires for the windowed overview — without a date
 * range there's no "before the window" to look back at.
 */
export function* augmentStaleStatusWorker(
  action:
    | ReturnType<typeof fetchOverviewStatusAction.success>
    | ReturnType<typeof appendOverviewStatusAction.success>
) {
  const status = action.payload;
  // The server already checked the prior window before slicing this page.
  if (status?.page != null && status.perPage != null) {
    return;
  }

  const pendingConfigs = status?.pendingConfigs ?? {};
  const monitorQueryIds = uniq(
    Object.values(pendingConfigs).map((config) => config.monitorQueryId)
  ).filter(Boolean);
  if (monitorQueryIds.length === 0) {
    return;
  }

  const pageState: MonitorOverviewPageState = yield select(selectOverviewPageState);
  if (!pageState?.dateRangeStart || !pageState?.dateRangeEnd) {
    return;
  }

  yield put(fetchStaleStatusAction.get({ pageState, monitorQueryIds }));
}

/**
 * After each overview status load, run {@link augmentStaleStatusWorker}. Kept off
 * the main overview request so the page renders fast — the stale promotion lands
 * as a follow-up update once the supplementary lookup resolves.
 */
export function* augmentStaleStatusEffect() {
  yield takeLatest(
    [fetchOverviewStatusAction.success, appendOverviewStatusAction.success],
    augmentStaleStatusWorker
  );
}

/**
 * After a clamped card-window refresh or a grouped full-set fill, fetch the
 * remaining pages one at a time (the route `perPage` max cannot cover the
 * whole result in one request).
 */
export function* refreshRemainingCardWindowWorker(
  action:
    | ReturnType<typeof fetchOverviewStatusAction.success>
    | ReturnType<typeof appendOverviewStatusAction.success>
) {
  const overviewStatus: ReturnType<typeof selectOverviewStatusReducer> = yield select(
    selectOverviewStatusReducer
  );
  const target = overviewStatus.refreshThrough ?? overviewStatus.fillThrough;
  if (target == null || overviewStatus.fillAllInFlight) {
    return;
  }
  const incoming = action.payload;
  const next = getNextWindowRefreshPage(incoming.page, incoming.perPage, target);
  if (!next) {
    return;
  }
  const pageState: MonitorOverviewPageState = yield select(selectOverviewPageState);
  yield put(
    appendOverviewStatusAction.get({
      pageState: { ...pageState, page: next.page, perPage: next.perPage },
      scopeStatusByLocation: overviewStatus.lastRequest?.scopeStatusByLocation,
      statusFilter: overviewStatus.lastRequest?.statusFilter,
      silent: true,
      ...(overviewStatus.fillThrough != null ? { fillAll: true } : {}),
    })
  );
}

export function* refreshRemainingCardWindowEffect() {
  yield takeLatest(
    [fetchOverviewStatusAction.success, appendOverviewStatusAction.success],
    refreshRemainingCardWindowWorker
  );
}
