/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { renderHook } from '@testing-library/react';
import { useQueryState } from './use_query_state';

const renderUseQueryState = (initialEntry: Parameters<typeof createMemoryHistory>[0]) => {
  const history = createMemoryHistory(initialEntry);
  const replaceSpy = jest.spyOn(history, 'replace');
  const wrapper: React.FC<React.PropsWithChildren<{}>> = ({ children }) => (
    <Router history={history}>{children}</Router>
  );
  const result = renderHook(() => useQueryState<string>('flyout'), { wrapper });
  return { history, replaceSpy, ...result };
};

describe('useQueryState', () => {
  it('does not rewrite the location on mount when the param is absent', () => {
    const { history, replaceSpy } = renderUseQueryState({
      initialEntries: [
        {
          pathname: '/agents/a/conversations/new',
          state: { initialMessage: 'hello' },
        },
      ],
    });

    expect(replaceSpy).not.toHaveBeenCalled();
    expect(history.location.state).toEqual({ initialMessage: 'hello' });
  });

  it('removes an empty param on mount, keeping path and state', () => {
    const { history } = renderUseQueryState({
      initialEntries: [
        {
          pathname: '/agents/a/conversations/new',
          search: '?flyout=&other=1',
          state: { initialMessage: 'hello' },
        },
      ],
    });

    expect(history.location.pathname).toBe('/agents/a/conversations/new');
    expect(history.location.search).toBe('?other=1');
    expect(history.location.state).toEqual({ initialMessage: 'hello' });
  });
});
