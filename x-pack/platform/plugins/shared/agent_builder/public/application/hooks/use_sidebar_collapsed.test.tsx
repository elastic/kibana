/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import type { MemoryHistory } from 'history';
import { useStripSidebarCollapsedHint } from './use_sidebar_collapsed';

const renderStripHint = (history: MemoryHistory) =>
  renderHook(() => useStripSidebarCollapsedHint(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <Router history={history}>{children}</Router>
    ),
  });

describe('useStripSidebarCollapsedHint', () => {
  it('leaves the URL alone when the param is absent', () => {
    const history = createMemoryHistory({ initialEntries: ['/conversations/1?foo=bar'] });
    const { key } = history.location;

    renderStripHint(history);

    expect(history.location.key).toBe(key);
    expect(history.location.search).toBe('?foo=bar');
  });

  it('removes only the param and keeps pathname, hash, state and other params', () => {
    const history = createMemoryHistory({
      initialEntries: [
        {
          pathname: '/conversations/1',
          search: '?openConversationDetails=true&sidebarCollapsed=true',
          hash: '#section',
          state: { from: 'test' },
        },
      ],
    });

    renderStripHint(history);

    expect(history.location).toEqual(
      expect.objectContaining({
        pathname: '/conversations/1',
        search: '?openConversationDetails=true',
        hash: '#section',
        state: { from: 'test' },
      })
    );
  });

  it('removes the param on in-app navigation', () => {
    const history = createMemoryHistory({ initialEntries: ['/conversations/1'] });
    renderStripHint(history);

    act(() => history.push('/conversations/2?openConversationDetails=true&sidebarCollapsed=true'));

    expect(history.location.pathname).toBe('/conversations/2');
    expect(history.location.search).toBe('?openConversationDetails=true');
  });
});
