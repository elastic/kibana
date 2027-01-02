/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, act } from '@testing-library/react';
import { useInspector } from './use_inspector';
import type { Adapters } from '@kbn/inspector-plugin/common';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import type { OverlayRef } from '@kbn/core/public';
import { AggregateRequestAdapter } from '../utils/aggregate_request_adapter';
import { getDiscoverInternalStateMock } from '../../../__mocks__/discover_state.mock';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { internalStateActions } from '../state_management/redux';
import React from 'react';
import { DiscoverToolkitTestProvider } from '../../../__mocks__/test_provider';
import { createDiscoverServicesMock } from '../../../__mocks__/services';

describe('test useInspector', () => {
  test('does not throw before data state is initialized for the current tab', async () => {
    const services = createDiscoverServicesMock();
    const toolkit = getDiscoverInternalStateMock({ services });

    await toolkit.initializeTabs();

    expect(() =>
      renderHook(() => useInspector({ inspector: services.inspector }), {
        wrapper: ({ children }) => (
          <DiscoverToolkitTestProvider toolkit={toolkit}>{children}</DiscoverToolkitTestProvider>
        ),
      })
    ).not.toThrow();
  });

  test('inspector open function is executed, expanded doc is closed', async () => {
    const services = createDiscoverServicesMock();
    let adapters: Adapters | undefined;
    jest.spyOn(services.inspector, 'open').mockImplementation((localAdapters) => {
      adapters = localAdapters;
      return { close: jest.fn() } as unknown as OverlayRef;
    });
    const toolkit = getDiscoverInternalStateMock({ services });
    await toolkit.initializeTabs();
    await toolkit.initializeSingleTab({
      tabId: toolkit.getCurrentTab().id,
    });
    const { inspectorAdapters } = toolkit.getCurrentTabDataStateContainer();
    inspectorAdapters.requests.start('Table').ok({});
    inspectorAdapters.lensRequests = new RequestAdapter();
    inspectorAdapters.lensRequests.start('Visualization').ok({});
    inspectorAdapters.comparisonRequests.start('Pattern comparison').ok({});
    toolkit.internalState.dispatch(
      internalStateActions.setExpandedDoc({
        tabId: toolkit.getCurrentTab().id,
        expandedDoc: {} as unknown as DataTableRecord,
      })
    );
    const { result } = renderHook(
      () => {
        return useInspector({ inspector: services.inspector });
      },
      {
        wrapper: ({ children }) => (
          <DiscoverToolkitTestProvider toolkit={toolkit}>{children}</DiscoverToolkitTestProvider>
        ),
      }
    );
    await act(async () => {
      result.current();
    });

    expect(services.inspector.open).toHaveBeenCalled();
    expect(adapters?.requests).toBeInstanceOf(AggregateRequestAdapter);
    const requestNames = () => adapters?.requests?.getRequests().map(({ name }) => name);
    expect(requestNames()).toEqual(['Table', 'Visualization', 'Pattern comparison']);
    inspectorAdapters.comparisonRequests.reset();
    expect(requestNames()).toEqual(['Table', 'Visualization']);
    expect(toolkit.getCurrentTab().expandedDoc).toBe(undefined);
  });

  describe('the query of the editor', () => {
    const openInspector = async (
      query: { esql: string } | { query: string; language: string },
      draftQuery?: { esql: string }
    ) => {
      const services = createDiscoverServicesMock();
      const open = jest
        .spyOn(services.inspector, 'open')
        .mockReturnValue({ close: jest.fn() } as unknown as OverlayRef);
      const toolkit = getDiscoverInternalStateMock({ services });
      await toolkit.initializeTabs();
      await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: { query },
        })
      );
      if (draftQuery) {
        toolkit.internalState.dispatch(
          internalStateActions.setSearchDraftUiState({
            tabId: toolkit.getCurrentTab().id,
            searchDraftUiState: { query: draftQuery },
          })
        );
      }
      const { result } = renderHook(() => useInspector({ inspector: services.inspector }), {
        wrapper: ({ children }) => (
          <DiscoverToolkitTestProvider toolkit={toolkit}>{children}</DiscoverToolkitTestProvider>
        ),
      });

      await act(async () => {
        result.current();
      });
      return { open, tabId: toolkit.getCurrentTab().id };
    };

    test('is passed to the inspector views in ES|QL mode', async () => {
      const { open, tabId } = await openInspector({ esql: 'FROM logs | LIMIT 10' });

      // The tab names the editor, so the profile view shows shares on the editor of this tab only.
      expect(open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          options: { editorQuery: 'FROM logs | LIMIT 10', editorId: tabId },
        })
      );
    });

    test('is the edit in the editor that was not run yet, not the query that was run', async () => {
      const { open, tabId } = await openInspector(
        { esql: 'FROM logs | LIMIT 10' },
        { esql: 'FROM logs | LIMIT 10 | WHERE a > 1' }
      );

      expect(open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          options: { editorQuery: 'FROM logs | LIMIT 10 | WHERE a > 1', editorId: tabId },
        })
      );
    });

    test('keeps the same function to open the inspector while the editor is typed in, which reports the latest text', async () => {
      const services = createDiscoverServicesMock();
      const open = jest
        .spyOn(services.inspector, 'open')
        .mockReturnValue({ close: jest.fn() } as unknown as OverlayRef);
      const toolkit = getDiscoverInternalStateMock({ services });
      await toolkit.initializeTabs();
      await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });
      const draft = (esql: string) =>
        internalStateActions.setSearchDraftUiState({
          tabId: toolkit.getCurrentTab().id,
          searchDraftUiState: { query: { esql } },
        });
      toolkit.internalState.dispatch(draft('FROM logs'));
      const { result } = renderHook(() => useInspector({ inspector: services.inspector }), {
        wrapper: ({ children }) => (
          <DiscoverToolkitTestProvider toolkit={toolkit}>{children}</DiscoverToolkitTestProvider>
        ),
      });
      const firstOpen = result.current;

      await act(async () => {
        toolkit.internalState.dispatch(draft('FROM logs | LIMIT 5'));
      });
      await act(async () => {
        firstOpen();
      });

      expect(result.current).toBe(firstOpen);
      expect(open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          options: { editorQuery: 'FROM logs | LIMIT 5', editorId: toolkit.getCurrentTab().id },
        })
      );
    });

    test('is left out when the query is not ES|QL', async () => {
      const { open } = await openInspector({ query: 'response:200', language: 'kuery' });

      expect(open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ options: undefined })
      );
    });
  });
});
