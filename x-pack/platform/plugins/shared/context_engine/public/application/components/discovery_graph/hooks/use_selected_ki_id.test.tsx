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
import { useSelectedKiId } from './use_selected_ki_id';

const AI_INDEX_ID = 'test-ai';

const graphDocPath = (kiId: string): string =>
  `/ai_index/${AI_INDEX_ID}/knowledge_documents?doc=${encodeURIComponent(kiId)}&mode=graph`;

const graphPathWithoutDoc = (): string => `/ai_index/${AI_INDEX_ID}/knowledge_documents?mode=graph`;

const renderSelectedKiId = (initialPath: string) => {
  const history = createMemoryHistory({ initialEntries: [initialPath] });
  const { result } = renderHook(() => useSelectedKiId(), {
    wrapper: ({ children }) => <Router history={history}>{children}</Router>,
  });
  return { history, result };
};

describe('useSelectedKiId', () => {
  it('initializes from the doc query param', () => {
    const { result } = renderSelectedKiId(graphDocPath('ki-a'));

    expect(result.current.selectedKiId).toBe('ki-a');
  });

  it('is undefined without a doc query param', () => {
    const { result } = renderSelectedKiId(graphPathWithoutDoc());

    expect(result.current.selectedKiId).toBeUndefined();
  });

  it('setSelectedKiId updates state and replaces the URL with doc and graph mode', () => {
    const { history, result } = renderSelectedKiId(graphDocPath('ki-a'));

    act(() => {
      result.current.setSelectedKiId('ki-b');
    });

    expect(result.current.selectedKiId).toBe('ki-b');
    expect(history.length).toBe(1);
    expect(history.action).toBe('REPLACE');
    expect(history.location.pathname).toBe(`/ai_index/${AI_INDEX_ID}/knowledge_documents`);
    expect(history.location.search).toBe('?doc=ki-b&mode=graph');
  });

  it('setSelectedKiId(undefined) clears state and leaves only graph mode in the URL', () => {
    const { history, result } = renderSelectedKiId(graphDocPath('ki-a'));

    act(() => {
      result.current.setSelectedKiId(undefined);
    });

    expect(result.current.selectedKiId).toBeUndefined();
    expect(history.length).toBe(1);
    expect(history.location.search).toBe('?mode=graph');
    expect(history.location.pathname).toBe(`/ai_index/${AI_INDEX_ID}/knowledge_documents`);
  });

  it('does not follow a later URL change', () => {
    const { history, result } = renderSelectedKiId(graphDocPath('ki-a'));

    act(() => {
      history.push(graphDocPath('ki-other'));
    });

    expect(result.current.selectedKiId).toBe('ki-a');
  });
});
