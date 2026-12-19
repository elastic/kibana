/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, act } from '@testing-library/react';
import { QuerySource } from '@kbn/esql-types';
import type { monaco } from '@kbn/code-editor';
import { getToggleCommentLines, useQueryActions } from './use_query_actions';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import type { ESQLEditorProps } from '../types';

const createMockEditorRef = (value = 'FROM logs') => {
  const ref: React.MutableRefObject<Partial<monaco.editor.IStandaloneCodeEditor> | undefined> = {
    current: {
      getValue: jest.fn().mockReturnValue(value),
      getSelection: jest.fn().mockReturnValue(null),
      getLayoutInfo: jest.fn().mockReturnValue({ contentWidth: 800 }),
      getOption: jest.fn().mockReturnValue({ typicalHalfwidthCharacterWidth: 8 }),
      executeEdits: jest.fn(),
    },
  };
  return ref as React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
};

const createMockEditorModelRef = () => {
  const ref: React.MutableRefObject<Partial<monaco.editor.ITextModel> | undefined> = {
    current: {
      getLineContent: jest.fn().mockReturnValue(''),
    },
  };
  return ref as React.MutableRefObject<monaco.editor.ITextModel | undefined>;
};

const createMockTelemetryService = () =>
  ({
    trackQuerySubmitted: jest.fn(),
    trackQueryHistoryClicked: jest.fn(),
  }) as unknown as ESQLEditorTelemetryService;

const defaultParams = () => ({
  editorRef: createMockEditorRef(),
  editorModel: createMockEditorModelRef(),
  isLoading: false,
  allowQueryCancellation: false,
  measuredEditorWidth: 800,
  onTextLangQuerySubmit: jest
    .fn()
    .mockResolvedValue(undefined) as unknown as ESQLEditorProps['onTextLangQuerySubmit'],
  onQueryUpdate: jest.fn(),
  telemetryService: createMockTelemetryService(),
  pendingReviewRef: {
    current: { accept: jest.fn(() => false), dismiss: jest.fn(), cancel: jest.fn() },
  },
});

describe('useQueryActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns all expected properties', () => {
    const { result } = renderHook(() => useQueryActions(defaultParams()));

    expect(result.current).toHaveProperty('onQuerySubmit');
    expect(result.current).toHaveProperty('onUpdateAndSubmitQuery');
    expect(result.current).toHaveProperty('onPrettifyQuery');
    expect(result.current).toHaveProperty('onCommentLine');
    expect(result.current).toHaveProperty('queryRunButtonProperties');
    expect(result.current).toHaveProperty('isQueryLoading');
  });

  describe('onQuerySubmit', () => {
    it('submits the query and tracks telemetry', () => {
      const params = defaultParams();
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onQuerySubmit(QuerySource.MANUAL);
      });

      expect(params.telemetryService.trackQuerySubmitted).toHaveBeenCalledWith({
        source: QuerySource.MANUAL,
        query: 'FROM logs',
      });
      expect(params.onTextLangQuerySubmit).toHaveBeenCalledWith(
        { esql: 'FROM logs' },
        expect.any(AbortController)
      );
    });

    it('does not track telemetry when editor value is empty', () => {
      const params = defaultParams();
      params.editorRef = createMockEditorRef('');
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onQuerySubmit(QuerySource.MANUAL);
      });

      expect(params.telemetryService.trackQuerySubmitted).not.toHaveBeenCalled();
      expect(params.onTextLangQuerySubmit).toHaveBeenCalled();
    });

    it('aborts when query is loading and cancellation is allowed', () => {
      const params = defaultParams();
      params.isLoading = true;
      params.allowQueryCancellation = true;
      const { result } = renderHook(() => useQueryActions(params));

      // isQueryLoading starts true, isLoading is true, allowQueryCancellation is true
      act(() => {
        result.current.onQuerySubmit(QuerySource.MANUAL);
      });

      // Should have cancelled, not submitted
      expect(params.onTextLangQuerySubmit).not.toHaveBeenCalled();
      expect(params.pendingReviewRef.current.accept).not.toHaveBeenCalled();
      expect(result.current.isQueryLoading).toBe(false);
    });

    it('accepts a pending AI review instead of submitting when run manually', () => {
      const params = defaultParams();
      params.pendingReviewRef.current.accept.mockReturnValue(true);
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onQuerySubmit(QuerySource.MANUAL);
      });

      expect(params.pendingReviewRef.current.accept).toHaveBeenCalledTimes(1);
      expect(params.onTextLangQuerySubmit).not.toHaveBeenCalled();
      expect(params.telemetryService.trackQuerySubmitted).not.toHaveBeenCalled();
    });

    it('submits the editor value when a pending review declines to accept', () => {
      const params = defaultParams();
      params.editorRef = createMockEditorRef('FROM traces-*');
      params.pendingReviewRef.current.accept.mockReturnValue(false);
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onQuerySubmit(QuerySource.MANUAL);
      });

      expect(params.pendingReviewRef.current.accept).toHaveBeenCalledTimes(1);
      expect(params.onTextLangQuerySubmit).toHaveBeenCalledWith(
        { esql: 'FROM traces-*' },
        expect.any(AbortController)
      );
      expect(params.telemetryService.trackQuerySubmitted).toHaveBeenCalledWith({
        source: QuerySource.MANUAL,
        query: 'FROM traces-*',
      });
    });

    it('does not consult the pending AI review for other query sources', () => {
      const params = defaultParams();
      params.pendingReviewRef.current.accept.mockReturnValue(true);
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onQuerySubmit(QuerySource.HISTORY);
      });

      expect(params.pendingReviewRef.current.accept).not.toHaveBeenCalled();
      expect(params.onTextLangQuerySubmit).toHaveBeenCalled();
    });
  });

  describe('onUpdateAndSubmitQuery', () => {
    it('dismisses a pending AI review, updates the query, then submits', () => {
      jest.useFakeTimers();
      const params = defaultParams();
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onUpdateAndSubmitQuery('FROM new_index', QuerySource.HISTORY);
      });

      expect(params.pendingReviewRef.current.dismiss).toHaveBeenCalledTimes(1);
      expect(params.pendingReviewRef.current.cancel).toHaveBeenCalledTimes(1);
      expect(params.onQueryUpdate).toHaveBeenCalledWith('FROM new_index');
      expect(params.telemetryService.trackQueryHistoryClicked).toHaveBeenCalledWith(false);

      act(() => {
        jest.runAllTimers();
      });

      expect(params.onTextLangQuerySubmit).toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('tracks starred query source', () => {
      jest.useFakeTimers();
      const params = defaultParams();
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onUpdateAndSubmitQuery('FROM starred', QuerySource.STARRED);
      });

      expect(params.telemetryService.trackQueryHistoryClicked).toHaveBeenCalledWith(true);
      jest.useRealTimers();
    });
  });

  describe('onPrettifyQuery', () => {
    it('dismisses a pending AI review before formatting the query', () => {
      const params = defaultParams();
      const { result } = renderHook(() => useQueryActions(params));

      act(() => {
        result.current.onPrettifyQuery();
      });

      expect(params.pendingReviewRef.current.dismiss).toHaveBeenCalledTimes(1);
      const dismissOrder = (params.pendingReviewRef.current.dismiss as jest.Mock).mock
        .invocationCallOrder[0];
      const readOrder = (params.editorRef.current?.getValue as jest.Mock).mock
        .invocationCallOrder[0];
      expect(dismissOrder).toBeLessThan(readOrder);
    });
  });

  describe('queryRunButtonProperties', () => {
    it('shows Search label by default', () => {
      const { result } = renderHook(() => useQueryActions(defaultParams()));
      expect(result.current.queryRunButtonProperties.label).toBe('Search');
      expect(result.current.queryRunButtonProperties.color).toBe('primary');
    });

    it('shows Cancel label when loading with cancellation enabled', () => {
      const params = defaultParams();
      params.isLoading = true;
      params.allowQueryCancellation = true;
      const { result } = renderHook(() => useQueryActions(params));

      expect(result.current.queryRunButtonProperties.label).toBe('Cancel');
      expect(result.current.queryRunButtonProperties.color).toBe('text');
    });
  });

  describe('isQueryLoading', () => {
    it('resets to false when isLoading becomes false', () => {
      const params = defaultParams();
      params.isLoading = true;
      const { result, rerender } = renderHook((p) => useQueryActions(p), {
        initialProps: params,
      });

      expect(result.current.isQueryLoading).toBe(true);

      rerender({ ...params, isLoading: false });

      expect(result.current.isQueryLoading).toBe(false);
    });
  });
});

describe('getToggleCommentLines', function () {
  it('should comment all lines when none are commented', function () {
    const lines = ['FROM logs-*', '| WHERE host.name == "server1"', '| LIMIT 10'];
    expect(getToggleCommentLines(lines)).toEqual([
      '//FROM logs-*',
      '//| WHERE host.name == "server1"',
      '//| LIMIT 10',
    ]);
  });

  it('should uncomment all lines when all are commented', function () {
    const lines = ['//FROM logs-*', '//| WHERE host.name == "server1"', '//| LIMIT 10'];
    expect(getToggleCommentLines(lines)).toEqual([
      'FROM logs-*',
      '| WHERE host.name == "server1"',
      '| LIMIT 10',
    ]);
  });

  it('should comment all lines when selection has a mix of commented and uncommented', function () {
    const lines = ['//| WHERE host.name == "server1"', '| LIMIT 10'];
    expect(getToggleCommentLines(lines)).toEqual([
      '//| WHERE host.name == "server1"',
      '//| LIMIT 10',
    ]);
  });

  it('should comment the single uncommented line', function () {
    expect(getToggleCommentLines(['| LIMIT 10'])).toEqual(['//| LIMIT 10']);
  });

  it('should uncomment the single commented line', function () {
    expect(getToggleCommentLines(['//| LIMIT 10'])).toEqual(['| LIMIT 10']);
  });
});
