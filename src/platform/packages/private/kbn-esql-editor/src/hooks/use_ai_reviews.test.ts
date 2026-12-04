/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { QuerySource } from '@kbn/esql-types';
import { useCommentToEsql, useGhostLineHint, useVisorNlToEsql } from '../comment_to_esql';
import { useSuggestFix } from '../suggest_fix/use_suggest_fix';
import type { PendingReviewActions } from './use_query_actions';
import { useAiReviews } from './use_ai_reviews';

jest.mock('../comment_to_esql', () => ({
  useCommentToEsql: jest.fn(),
  useGhostLineHint: jest.fn(),
  useVisorNlToEsql: jest.fn(),
}));
jest.mock('../suggest_fix/use_suggest_fix', () => ({ useSuggestFix: jest.fn() }));
jest.mock('../editor_ai.styles', () => ({ useEditorAiStyle: () => 'ai-style' }));

const mockUseCommentToEsql = useCommentToEsql as jest.Mock;
const mockUseGhostLineHint = useGhostLineHint as jest.Mock;
const mockUseSuggestFix = useSuggestFix as jest.Mock;
const mockUseVisorNlToEsql = useVisorNlToEsql as jest.Mock;

const mockReviews = () => {
  const comment = {
    generateFromComment: jest.fn(),
    isReviewActiveRef: { current: false },
    isGeneratingRef: { current: false },
    acceptReview: jest.fn(() => false),
    dismissReview: jest.fn(),
    cancelGeneration: jest.fn(),
  };
  const fix = { acceptReview: jest.fn(() => false), dismissReview: jest.fn() };
  const visor = {
    showVisorReview: jest.fn(),
    acceptReview: jest.fn(() => false),
    dismissReview: jest.fn(),
  };
  mockUseCommentToEsql.mockReturnValue(comment);
  mockUseGhostLineHint.mockReturnValue({
    ghostLineHintStyle: 'ghost-style',
    setupGhostLineHint: jest.fn(),
  });
  mockUseSuggestFix.mockReturnValue(fix);
  mockUseVisorNlToEsql.mockReturnValue(visor);
  return { comment, fix, visor };
};

const setup = (overrides: Partial<Parameters<typeof useAiReviews>[0]> = {}) => {
  const reviews = mockReviews();
  const onUpdateAndSubmitQuery = jest.fn();
  const onVisorNlResultReady = jest.fn();
  const pendingReviewRef: { current: PendingReviewActions } = {
    current: { accept: () => false, dismiss: () => {}, cancel: () => {} },
  };
  const params = {
    editorRef: { current: undefined },
    editorModel: { current: undefined },
    http: {},
    notifications: {},
    isNlToEsqlEnabled: true,
    onUpdateAndSubmitQuery,
    telemetryService: {},
    expandToFitContent: jest.fn(),
    previewPendingRef: { current: false },
    publishEditedQuery: jest.fn(),
    dismissAllReviews: jest.fn(),
    pendingReviewRef,
    onVisorNlResultReady,
    ...overrides,
  } as unknown as Parameters<typeof useAiReviews>[0];
  const hook = renderHook((props: Parameters<typeof useAiReviews>[0]) => useAiReviews(props), {
    initialProps: params,
  });
  return { ...reviews, ...hook, params, pendingReviewRef, onUpdateAndSubmitQuery };
};

describe('useAiReviews', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('the pending review', () => {
    it('is not accepted when no review is pending', () => {
      const { pendingReviewRef, comment, fix, visor } = setup();

      expect(pendingReviewRef.current.accept()).toBe(false);
      expect(comment.acceptReview).toHaveBeenCalled();
      expect(fix.acceptReview).toHaveBeenCalled();
      expect(visor.acceptReview).toHaveBeenCalled();
    });

    it('is accepted from the first review that was pending, and no other', () => {
      const { pendingReviewRef, comment, fix, visor } = setup();
      fix.acceptReview.mockReturnValue(true);

      expect(pendingReviewRef.current.accept()).toBe(true);
      expect(comment.acceptReview).toHaveBeenCalledTimes(1);
      expect(fix.acceptReview).toHaveBeenCalledTimes(1);
      expect(visor.acceptReview).not.toHaveBeenCalled();
    });

    it('does not look at the other reviews once the comment review is accepted', () => {
      const { pendingReviewRef, comment, fix, visor } = setup();
      comment.acceptReview.mockReturnValue(true);

      expect(pendingReviewRef.current.accept()).toBe(true);
      expect(fix.acceptReview).not.toHaveBeenCalled();
      expect(visor.acceptReview).not.toHaveBeenCalled();
    });

    it('dismisses all three reviews', () => {
      const { pendingReviewRef, comment, fix, visor } = setup();

      pendingReviewRef.current.dismiss();

      expect(comment.dismissReview).toHaveBeenCalledTimes(1);
      expect(fix.dismissReview).toHaveBeenCalledTimes(1);
      expect(visor.dismissReview).toHaveBeenCalledTimes(1);
    });

    it('cancels the running comment generation', () => {
      const { pendingReviewRef, comment } = setup();

      expect(pendingReviewRef.current.cancel).toBe(comment.cancelGeneration);
    });
  });

  describe('running the accepted query', () => {
    it('reports accepting a generated comment or a fix as a manual run', () => {
      const { onUpdateAndSubmitQuery } = setup();

      mockUseCommentToEsql.mock.calls[0][0].onSubmit('FROM a');
      mockUseSuggestFix.mock.calls[0][0].onSubmit('FROM b');

      expect(onUpdateAndSubmitQuery).toHaveBeenNthCalledWith(1, 'FROM a', QuerySource.MANUAL);
      expect(onUpdateAndSubmitQuery).toHaveBeenNthCalledWith(2, 'FROM b', QuerySource.MANUAL);
    });

    it('reports accepting the visor result as a quick search run', () => {
      const { onUpdateAndSubmitQuery } = setup();

      mockUseVisorNlToEsql.mock.calls[0][0].onSubmit('FROM c');

      expect(onUpdateAndSubmitQuery).toHaveBeenCalledWith('FROM c', QuerySource.QUICK_SEARCH_NL);
    });
  });

  describe('shared state', () => {
    it('lets the comment review clear the ghost hint that the ghost hint hook owns', () => {
      setup();

      const { clearGhostHintRef } = mockUseCommentToEsql.mock.calls[0][0];
      expect(clearGhostHintRef).toBeDefined();
      expect(mockUseGhostLineHint.mock.calls[0][0].clearGhostHintRef).toBe(clearGhostHintRef);
    });

    it('tells the ghost hint when a review is open or a generation is running', () => {
      const { comment } = setup();

      const ghostParams = mockUseGhostLineHint.mock.calls[0][0];
      expect(ghostParams.isReviewActiveRef).toBe(comment.isReviewActiveRef);
      expect(ghostParams.isGeneratingRef).toBe(comment.isGeneratingRef);
    });

    it('gives every review the same preview flag and the same way to dismiss the others', () => {
      const { params } = setup();

      for (const mock of [mockUseCommentToEsql, mockUseSuggestFix, mockUseVisorNlToEsql]) {
        expect(mock.mock.calls[0][0].previewPendingRef).toBe(params.previewPendingRef);
        expect(mock.mock.calls[0][0].dismissAllReviews).toBe(params.dismissAllReviews);
        expect(mock.mock.calls[0][0].publishQuery).toBe(params.publishEditedQuery);
        expect(mock.mock.calls[0][0].onAfterInsert).toBe(params.expandToFitContent);
      }
    });

    it('turns the AI flows off together when natural language to ES|QL is not enabled', () => {
      setup({ isNlToEsqlEnabled: false });

      for (const mock of [mockUseCommentToEsql, mockUseSuggestFix, mockUseGhostLineHint]) {
        expect(mock.mock.calls[0][0].isEnabled).toBe(false);
      }
    });
  });

  describe('generateFromComment', () => {
    it('keeps its identity while always calling the latest one', () => {
      const { result, rerender, params, comment } = setup();
      const first = result.current.generateFromComment;

      const latest = jest.fn();
      mockUseCommentToEsql.mockReturnValue({ ...comment, generateFromComment: latest });
      rerender(params);

      expect(result.current.generateFromComment).toBe(first);
      result.current.generateFromComment();
      expect(latest).toHaveBeenCalledTimes(1);
      expect(comment.generateFromComment).not.toHaveBeenCalled();
    });
  });

  describe('the visor result', () => {
    it('is passed on to the consumer, once', () => {
      const { params, visor, rerender } = setup();

      expect(params.onVisorNlResultReady).toHaveBeenCalledTimes(1);
      expect(params.onVisorNlResultReady).toHaveBeenCalledWith(visor.showVisorReview);

      rerender(params);
      expect(params.onVisorNlResultReady).toHaveBeenCalledTimes(1);
    });

    it('is optional for the consumer', () => {
      expect(() => setup({ onVisorNlResultReady: undefined })).not.toThrow();
    });
  });

  it('returns the styles and the visor review to render', () => {
    const { result, visor } = setup();

    expect(result.current).toEqual(
      expect.objectContaining({
        ghostLineHintStyle: 'ghost-style',
        editorAiStyle: 'ai-style',
        showVisorReview: visor.showVisorReview,
        setupGhostLineHint: expect.any(Function),
      })
    );
  });
});
