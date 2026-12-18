/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject } from 'rxjs';
import { render, screen, act } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { QueryHistoryItem } from '../history_local_storage';
import type { EsqlStarredQueriesService, StarredQueryItem } from './esql_starred_queries_service';
import { QueryList } from './query_list';

const listItems: QueryHistoryItem[] = [
  { queryString: 'FROM logs | LIMIT 10', timeRan: '2026-01-01T00:00:00Z', status: 'success' },
];

const createService = () => {
  const queries$ = new BehaviorSubject<StarredQueryItem[]>([]);
  const discardModalVisibility$ = new BehaviorSubject(false);
  const service = {
    queries$,
    discardModalVisibility$,
    renderStarredButton: jest.fn(() => null),
    checkIfQueryIsStarred: jest.fn(() => false),
    onDiscardModalClose: jest.fn(async () => {}),
  } as unknown as EsqlStarredQueriesService;
  return { service, queries$, discardModalVisibility$ };
};

const renderList = (starredQueriesService?: EsqlStarredQueriesService) => {
  const element = (service?: EsqlStarredQueriesService) => (
    <KibanaContextProvider services={{ core: coreMock.createStart(), usageCollection: {} }}>
      <QueryList
        containerCSS={{}}
        containerWidth={1024}
        height={200}
        listItems={listItems}
        onUpdateAndSubmit={jest.fn()}
        starredQueriesService={service}
      />
    </KibanaContextProvider>
  );
  const rendered = render(element(starredQueriesService));
  return {
    ...rendered,
    rerenderWith: (service?: EsqlStarredQueriesService) => rendered.rerender(element(service)),
  };
};

describe('QueryList', () => {
  it('lists the queries', () => {
    renderList();

    expect(screen.getByText('FROM logs | LIMIT 10')).toBeInTheDocument();
  });

  describe('the discard starred query modal', () => {
    // The modal is loaded lazily, so it shows a moment after the service asks for it.
    it('is shown while the starred queries service asks for it, and hidden after', async () => {
      const { service, discardModalVisibility$ } = createService();
      renderList(service);
      expect(
        screen.queryByTestId('esqlEditor-discard-starred-query-cancel-btn')
      ).not.toBeInTheDocument();

      act(() => discardModalVisibility$.next(true));
      expect(
        await screen.findByTestId('esqlEditor-discard-starred-query-cancel-btn')
      ).toBeInTheDocument();

      act(() => discardModalVisibility$.next(false));
      expect(
        screen.queryByTestId('esqlEditor-discard-starred-query-cancel-btn')
      ).not.toBeInTheDocument();
    });

    it('keeps one subscription to the service, however often the list renders', () => {
      const { service, discardModalVisibility$ } = createService();
      const { rerenderWith } = renderList(service);
      const subscribersAfterMount = discardModalVisibility$.observers.length;

      rerenderWith(service);
      rerenderWith(service);
      rerenderWith(service);

      expect(subscribersAfterMount).toBe(1);
      expect(discardModalVisibility$.observers).toHaveLength(subscribersAfterMount);
    });

    it('stops listening to the service when the list goes away', () => {
      const { service, discardModalVisibility$, queries$ } = createService();
      const { unmount } = renderList(service);

      unmount();

      expect(discardModalVisibility$.observers).toHaveLength(0);
      expect(queries$.observers).toHaveLength(0);
    });

    it('listens to the new service when the service changes', () => {
      const first = createService();
      const second = createService();
      const { rerenderWith } = renderList(first.service);

      rerenderWith(second.service);

      expect(first.discardModalVisibility$.observers).toHaveLength(0);
      expect(second.discardModalVisibility$.observers).toHaveLength(1);
    });
  });
});
