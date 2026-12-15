/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import type { ISearchStart } from '@kbn/data-plugin/public';
import { createFindAlerts } from './find_alerts';

const rawResponse = { hits: { hits: [{ _id: 'alert-1' }] } };

const setup = () => {
  const response$ = new Subject<unknown>();
  const search = jest.fn().mockReturnValue(response$);
  const findAlerts = createFindAlerts({ search } as unknown as ISearchStart);
  return { findAlerts, response$, search };
};

describe('createFindAlerts', () => {
  it('searches the given alert ids with paging, sort and the abort signal', () => {
    const { findAlerts, search } = setup();
    const signal = new AbortController().signal;
    const sort = [{ '@timestamp': 'desc' as const }];

    findAlerts({ alertIds: ['a', 'b'], from: 10, size: 5, sort, index: 'alerts-*', signal });

    expect(search).toHaveBeenCalledWith(
      {
        params: {
          index: 'alerts-*',
          body: {
            query: { ids: { values: ['a', 'b'] } },
            from: 10,
            size: 5,
            sort,
            fields: ['*'],
            _source: false,
          },
        },
      },
      { abortSignal: signal }
    );
  });

  it('omits the index when none is given', () => {
    const { findAlerts, search } = setup();

    findAlerts({ alertIds: ['a'], from: 0, size: 5 });

    expect(search.mock.calls[0][0].params).not.toHaveProperty('index');
  });

  it('ignores partial responses and resolves with the raw response of the final one', async () => {
    const { findAlerts, response$ } = setup();

    const promise = findAlerts({ alertIds: ['a'], from: 0, size: 5 });
    response$.next({ isRunning: true, isPartial: true, rawResponse: { partial: true } });
    response$.next({ isRunning: false, isPartial: false, rawResponse });

    await expect(promise).resolves.toBe(rawResponse);
    // The subscription is closed once the final response arrives.
    expect(response$.observed).toBe(false);
  });

  it('rejects with a generic error when the search fails', async () => {
    const { findAlerts, response$ } = setup();

    const promise = findAlerts({ alertIds: ['a'], from: 0, size: 5 });
    response$.error(new Error('shard failure'));

    await expect(promise).rejects.toThrow('Error while loading alerts');
  });
});
