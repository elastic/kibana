/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * G0 seam spike (R5): can a WebMCP query tool follow one invocation through
 * the data-state container without a per-invocation id on `DataMsg`?
 *
 * Candidate seam: the container creates a fresh `AbortController` per fetch
 * and exposes it through `getAbortController()`. These tests pin what that
 * seam does and does not give us, so the query tool's design rests on
 * measured behaviour rather than a reading of the source.
 */

import { waitFor } from '@testing-library/react';
import { createResolvedMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import {
  getDiscoverStateMock,
  initializeDataStateInDiscoverStateMock,
} from '../__mocks__/discover_state.mock';
import { createDiscoverServicesMock } from '../__mocks__/services';
import { internalStateActions } from '../application/main/state_management/redux';
import { fetchEsql } from '../application/main/data_fetching/fetch_esql';
import { FetchStatus } from '../application/types';

jest.mock('../application/main/data_fetching/fetch_esql', () => ({
  fetchEsql: jest.fn(),
}));
jest.mock('@kbn/ebt-tools', () => ({ reportPerformanceMetricEvent: jest.fn() }));

const mockFetchEsql = jest.mocked(fetchEsql);

interface Deferred {
  resolve: (value: { records: never[] }) => void;
  signal: AbortSignal | undefined;
}

const setup = async () => {
  const services = createDiscoverServicesMock();
  services.data.query.timefilter.timefilter.getTime = jest.fn(() => ({
    from: '2021-05-01T20:00:00Z',
    to: '2021-05-02T20:00:00Z',
  }));
  const stateContainer = getDiscoverStateMock({ isTimeBased: true, services });
  const { esqlSource } = await createResolvedMockEsqlSource([], [], '@timestamp', 'FROM seam');
  stateContainer.internalState.dispatch(
    stateContainer.injectCurrentTab(internalStateActions.setDataSource)({ dataSource: esqlSource })
  );
  stateContainer.internalState.dispatch(
    stateContainer.injectCurrentTab(internalStateActions.updateAppState)({
      appState: { query: { esql: 'FROM seam' } },
    })
  );
  const dataState = initializeDataStateInDiscoverStateMock(stateContainer, services);
  dataState.subscribe();

  const pending: Deferred[] = [];
  mockFetchEsql.mockImplementation(
    (params) =>
      new Promise((resolve) => {
        pending.push({ resolve, signal: params.abortSignal });
      })
  );
  const mainStatuses: FetchStatus[] = [];
  dataState.data$.main$.subscribe((msg) => mainStatuses.push(msg.fetchStatus));

  return { stateContainer, dataState, pending, mainStatuses };
};

describe('data-state seam for a WebMCP query tool', () => {
  beforeEach(() => jest.clearAllMocks());

  it('creates the per-fetch AbortController asynchronously, not at the dispatch boundary', async () => {
    const { dataState } = await setup();
    expect(dataState.getAbortController()).toBeUndefined();

    void dataState.fetch();
    // Synchronously after dispatch the controller for THIS fetch does not exist yet.
    const atDispatch = dataState.getAbortController();
    await waitFor(() => expect(dataState.getAbortController()).toBeDefined());
    const settled = dataState.getAbortController();

    expect(atDispatch).toBeUndefined();
    expect(settled).toBeInstanceOf(AbortController);
  });

  it('hands the controller signal to the ES|QL request, so cancel() reaches the backend call', async () => {
    const { dataState, pending } = await setup();
    void dataState.fetch();
    await waitFor(() => expect(pending).toHaveLength(1));

    const controller = dataState.getAbortController();
    expect(pending[0].signal).toBe(controller.signal);

    dataState.cancel();
    expect(controller.signal.aborted).toBe(true);
    expect(pending[0].signal?.aborted).toBe(true);
  });

  it('replaces the controller on a second fetch; identity change detects replacement', async () => {
    const { dataState, pending } = await setup();
    void dataState.fetch();
    await waitFor(() => expect(pending).toHaveLength(1));
    const first = dataState.getAbortController();

    void dataState.fetch();
    await waitFor(() => expect(pending).toHaveLength(2));
    const second = dataState.getAbortController();

    expect(second).not.toBe(first);
    // A new fetch aborts the superseded request's controller.
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
  });

  it('a superseded request completing still drives main$ to COMPLETE, so a waiter must key on controller identity', async () => {
    const { dataState, pending, mainStatuses } = await setup();
    void dataState.fetch();
    await waitFor(() => expect(pending).toHaveLength(1));
    const first = dataState.getAbortController();

    void dataState.fetch();
    await waitFor(() => expect(pending).toHaveLength(2));
    const second = dataState.getAbortController();

    // Resolve the superseded (already aborted) request first, with the live one still pending.
    pending[0].resolve({ records: [] });
    await waitFor(() =>
      expect(dataState.data$.main$.getValue().fetchStatus).toBe(FetchStatus.COMPLETE)
    );
    // Hazard: main$ reports COMPLETE although the live request has not finished.
    // "Wait for the next COMPLETE" would therefore report the wrong result.
    expect(dataState.getAbortController()).toBe(second);
    expect(mainStatuses).toEqual([FetchStatus.LOADING, FetchStatus.COMPLETE]);

    // The live request completing emits nothing new (status already COMPLETE).
    pending[1].resolve({ records: [] });
    await new Promise((r) => setTimeout(r, 20));
    expect(mainStatuses).toEqual([FetchStatus.LOADING, FetchStatus.COMPLETE]);
    expect(second).not.toBe(first);
  });
});
