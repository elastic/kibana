/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { waitFor } from '@testing-library/react';
import { QueryClient, QueryObserver } from '@kbn/react-query';
import {
  ATTRIBUTE_VALUES_QUERY_KEY,
  ATTRIBUTE_VALUES_STALE_TIME_MS,
  refetchExpiredAttributeValues,
} from './attribute_values_cache';

describe('refetchExpiredAttributeValues', () => {
  let queryClient: QueryClient;
  const unsubscribes: Array<() => void> = [];

  const observe = (queryFn: jest.Mock) => {
    const observer = new QueryObserver(queryClient, {
      queryKey: [...ATTRIBUTE_VALUES_QUERY_KEY, { attribute: 'os.type' }],
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => {});
    unsubscribes.push(unsubscribe);
    return { observer, unsubscribe };
  };

  const afterTheBuffer = () => {
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + ATTRIBUTE_VALUES_STALE_TIME_MS + 1);
  };

  beforeEach(() => {
    queryClient = new QueryClient({
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
  });

  afterEach(() => {
    unsubscribes.splice(0).forEach((unsubscribe) => unsubscribe());
    jest.restoreAllMocks();
    queryClient.clear();
  });

  it('does not load the values again within the buffer', async () => {
    const queryFn = jest.fn().mockResolvedValue(['linux']);
    const { observer } = observe(queryFn);
    await waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));

    await refetchExpiredAttributeValues(queryClient);

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('loads the values again after the buffer', async () => {
    const queryFn = jest.fn().mockResolvedValue(['linux']);
    const { observer } = observe(queryFn);
    await waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));

    afterTheBuffer();
    await refetchExpiredAttributeValues(queryClient);

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('does not load the values of a query that nothing is using', async () => {
    const queryFn = jest.fn().mockResolvedValue(['linux']);
    const { observer, unsubscribe } = observe(queryFn);
    await waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    unsubscribe();

    afterTheBuffer();
    await refetchExpiredAttributeValues(queryClient);

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('loads again the list and its search when both are shown and old', async () => {
    const listQueryFn = jest.fn().mockResolvedValue(['linux', 'windows']);
    const searchQueryFn = jest.fn().mockResolvedValue(['linux']);
    const list = new QueryObserver(queryClient, {
      queryKey: [...ATTRIBUTE_VALUES_QUERY_KEY, { attribute: 'os.type', search: '' }],
      queryFn: listQueryFn,
    });
    const search = new QueryObserver(queryClient, {
      queryKey: [...ATTRIBUTE_VALUES_QUERY_KEY, { attribute: 'os.type', search: 'lin' }],
      queryFn: searchQueryFn,
    });
    unsubscribes.push(
      list.subscribe(() => {}),
      search.subscribe(() => {})
    );
    await waitFor(() => expect(list.getCurrentResult().isSuccess).toBe(true));
    await waitFor(() => expect(search.getCurrentResult().isSuccess).toBe(true));

    afterTheBuffer();
    await refetchExpiredAttributeValues(queryClient);

    expect(listQueryFn).toHaveBeenCalledTimes(2);
    expect(searchQueryFn).toHaveBeenCalledTimes(2);
  });

  it('does not load again a search that is not shown, as its observer is disabled', async () => {
    const searchQueryFn = jest.fn().mockResolvedValue(['linux']);
    const search = new QueryObserver(queryClient, {
      queryKey: [...ATTRIBUTE_VALUES_QUERY_KEY, { attribute: 'os.type', search: 'lin' }],
      queryFn: searchQueryFn,
      enabled: false,
    });
    unsubscribes.push(search.subscribe(() => {}));
    await queryClient.prefetchQuery({
      queryKey: [...ATTRIBUTE_VALUES_QUERY_KEY, { attribute: 'os.type', search: 'lin' }],
      queryFn: searchQueryFn,
    });

    afterTheBuffer();
    await refetchExpiredAttributeValues(queryClient);

    expect(searchQueryFn).toHaveBeenCalledTimes(1);
  });

  it('does not touch queries that are not attribute values', async () => {
    const otherQueryFn = jest.fn().mockResolvedValue('other');
    const other = new QueryObserver(queryClient, {
      queryKey: ['somethingElse'],
      queryFn: otherQueryFn,
    });
    unsubscribes.push(other.subscribe(() => {}));
    await waitFor(() => expect(other.getCurrentResult().isSuccess).toBe(true));

    afterTheBuffer();
    await refetchExpiredAttributeValues(queryClient);

    expect(otherQueryFn).toHaveBeenCalledTimes(1);
  });

  it('does not restart a request that is still loading', async () => {
    const queryFn = jest.fn().mockImplementation(() => new Promise(() => {}));
    observe(queryFn);
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    const [{ signal }] = queryFn.mock.calls[0];

    void refetchExpiredAttributeValues(queryClient);
    await Promise.resolve();

    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(false);
  });
});
