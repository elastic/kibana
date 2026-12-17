/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { useKiViewMode } from './use_ki_view_mode';

const renderViewMode = (path: string) => {
  const history = createMemoryHistory({ initialEntries: [path] });
  const { result } = renderHook(() => useKiViewMode(), {
    wrapper: ({ children }) => <Router history={history}>{children}</Router>,
  });
  return { history, result };
};

describe('useKiViewMode', () => {
  it('is the list without the mode param', () => {
    const { result } = renderViewMode('/ai_index/a/knowledge_documents');
    expect(result.current.viewMode).toBe('list');
  });

  it('is the graph with mode=graph', () => {
    const { result } = renderViewMode('/ai_index/a/knowledge_documents?mode=graph');
    expect(result.current.viewMode).toBe('graph');
  });

  it('falls back to the list for an unknown mode', () => {
    const { result } = renderViewMode('/ai_index/a/knowledge_documents?mode=other');
    expect(result.current.viewMode).toBe('list');
  });

  it('pushes the graph mode and drops the selected document', () => {
    const { history, result } = renderViewMode('/ai_index/a/knowledge_documents/idx?doc=x');

    act(() => result.current.setViewMode('graph'));

    expect(history.length).toBe(2);
    expect(history.action).toBe('PUSH');
    expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents/idx');
    expect(history.location.search).toBe('?mode=graph');
    expect(result.current.viewMode).toBe('graph');
  });

  it('pushes a query without the mode when switching back to the list', () => {
    const { history, result } = renderViewMode('/ai_index/a/knowledge_documents?mode=graph');

    act(() => result.current.setViewMode('list'));

    expect(history.length).toBe(2);
    expect(history.location.pathname).toBe('/ai_index/a/knowledge_documents');
    expect(history.location.search).toBe('');
    expect(result.current.viewMode).toBe('list');
  });
});
