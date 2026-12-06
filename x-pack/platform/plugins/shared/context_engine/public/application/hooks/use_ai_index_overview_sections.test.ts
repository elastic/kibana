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
  agentConnection: { status: 'off', isNewlyConnected: false } as const,
};

describe('useAiIndexOverviewSections', () => {
  it('shows the no docs Overview for a new AI index', () => {
    const { result } = renderHook(() => useAiIndexOverviewSections(baseParams));

    expect(result.current).toEqual({
      hideEditControls: false,
      showNoDocsOverview: true,
      showOnboardingPanel: false,
      showAutomationsPanel: false,
    });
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

  describe('with memory on', () => {
    it('keeps the connect panel until an agent connects, also with knowledge documents', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          hasKnowledgeIndicators: true,
          agentConnection: { status: 'not_connected', isNewlyConnected: false },
        })
      );

      expect(result.current.showOnboardingPanel).toBe(true);
    });

    it('keeps the connect panel right after the agent connects', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          hasKnowledgeIndicators: true,
          agentConnection: { status: 'connected', isNewlyConnected: true },
        })
      );

      expect(result.current.showOnboardingPanel).toBe(true);
    });

    it('hides the connect panel when an agent was connected before the page opened', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          hasKnowledgeIndicators: true,
          agentConnection: { status: 'connected', isNewlyConnected: false },
        })
      );

      expect(result.current.showOnboardingPanel).toBe(false);
    });

    it('hides the connect panel while the memory check loads, so it does not pop in later', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          hasKnowledgeIndicators: true,
          agentConnection: { status: 'loading', isNewlyConnected: false },
        })
      );

      expect(result.current.showOnboardingPanel).toBe(false);
    });

    it('hides the connect panel when the memory check failed', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          hasKnowledgeIndicators: true,
          agentConnection: { status: 'unknown', isNewlyConnected: false },
        })
      );

      expect(result.current.showOnboardingPanel).toBe(false);
    });

    it('leaves the connect panel to the no docs Overview when the AI index is empty', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          agentConnection: { status: 'not_connected', isNewlyConnected: false },
        })
      );

      expect(result.current.showNoDocsOverview).toBe(true);
      expect(result.current.showOnboardingPanel).toBe(false);
    });

    it('shows the full Overview without the connect panel when an agent is connected and the AI index is empty', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          agentConnection: { status: 'connected', isNewlyConnected: false },
        })
      );

      expect(result.current.showNoDocsOverview).toBe(false);
      expect(result.current.showOnboardingPanel).toBe(false);
    });

    it('moves to the full Overview with the connected panel when the agent connects on an empty AI index', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          agentConnection: { status: 'connected', isNewlyConnected: true },
        })
      );

      expect(result.current.showNoDocsOverview).toBe(false);
      expect(result.current.showOnboardingPanel).toBe(true);
    });

    it('keeps the no docs Overview while the memory check loads on an empty AI index', () => {
      const { result } = renderHook(() =>
        useAiIndexOverviewSections({
          ...baseParams,
          agentConnection: { status: 'loading', isNewlyConnected: false },
        })
      );

      expect(result.current.showNoDocsOverview).toBe(true);
    });
  });
});
