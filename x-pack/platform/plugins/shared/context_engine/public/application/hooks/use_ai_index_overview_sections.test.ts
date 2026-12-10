/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { useAiIndexOverviewSections } from './use_ai_index_overview_sections';

const baseIndex: GetAiIndexResponse = {
  id: 'my-ai-index',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const baseParams = {
  aiIndex: baseIndex,
  isLoading: false,
  hasKnowledgeIndicators: false,
  isKnowledgeIndicatorsLoading: false,
};

describe('useAiIndexOverviewSections', () => {
  it('shows the no docs Overview for a new AI index', () => {
    const { result } = renderHook(() => useAiIndexOverviewSections(baseParams));

    expect(result.current).toEqual({
      hideEditControls: false,
      showNoDocsOverview: true,
      showOnboardingPanel: false,
      showAutomationsPanel: false,
      showSpendPanel: false,
    });
  });

  it('keeps the spend panel when only removed automations have spend', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, hasRetainedSpend: true })
    );

    expect(result.current.showAutomationsPanel).toBe(false);
    expect(result.current.showSpendPanel).toBe(true);
  });

  it('shows automations and keeps the no docs Overview until knowledge indicators exist', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({
        ...baseParams,
        aiIndex: { ...baseIndex, sources: [{ type: 'esql', value: 'FROM logs-*' }] },
      })
    );

    expect(result.current.showAutomationsPanel).toBe(true);
    expect(result.current.showNoDocsOverview).toBe(true);
  });

  it('keeps automations and the no docs Overview when only automations are configured', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({
        ...baseParams,
        aiIndex: {
          ...baseIndex,
          sources: [],
          automations: [{ type: 'workflow', value: 'wf-1' }],
        },
      })
    );

    expect(result.current.showAutomationsPanel).toBe(true);
    expect(result.current.showNoDocsOverview).toBe(true);
  });

  it('shows the full Overview when knowledge indicators exist', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, hasKnowledgeIndicators: true })
    );

    expect(result.current.showNoDocsOverview).toBe(false);
  });

  it('shows the full Overview while the knowledge indicators summary is still loading', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, isKnowledgeIndicatorsLoading: true })
    );

    expect(result.current.showNoDocsOverview).toBe(false);
  });

  it('bypasses setup locks for managed AI indexes', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, aiIndex: { ...baseIndex, managed: true } })
    );

    expect(result.current).toEqual({
      hideEditControls: true,
      showNoDocsOverview: false,
      showOnboardingPanel: false,
      showAutomationsPanel: true,
      showSpendPanel: true,
    });
  });

  it('shows real panels and the full Overview while loading to avoid locked-state flash', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, aiIndex: undefined, isLoading: true })
    );

    expect(result.current.showAutomationsPanel).toBe(true);
    expect(result.current.showNoDocsOverview).toBe(false);
    expect(result.current.hideEditControls).toBe(true);
  });

  it('shows the connect panel on the full Overview', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, hasKnowledgeIndicators: true })
    );

    expect(result.current.showOnboardingPanel).toBe(true);
  });

  it('shows the connect panel while the knowledge indicators summary is still loading', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, isKnowledgeIndicatorsLoading: true })
    );

    expect(result.current.showOnboardingPanel).toBe(true);
  });

  it('hides the connect panel while the AI index loads', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({ ...baseParams, aiIndex: undefined, isLoading: true })
    );

    expect(result.current.showOnboardingPanel).toBe(false);
  });

  it('hides the connect panel for a managed AI index with knowledge documents', () => {
    const { result } = renderHook(() =>
      useAiIndexOverviewSections({
        ...baseParams,
        aiIndex: { ...baseIndex, managed: true },
        hasKnowledgeIndicators: true,
      })
    );

    expect(result.current.showOnboardingPanel).toBe(false);
  });
});
