/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { useUpdateComment } from '../../containers/use_update_comment';
import { useRefreshCaseViewPage } from '../case_view/use_on_refresh_case_view_page';
import { TestProviders } from '../../common/mock';
import { useLensDraftComment } from '../markdown_editor/plugins/lens/use_lens_draft_comment';
import { NEW_COMMENT_ID } from './constants';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/core-chrome-layout';
import { useUserActionsHandler } from './use_user_actions_handler';

jest.mock('../../common/lib/kibana');
jest.mock('../../common/navigation/hooks');
jest.mock('../case_view/use_on_refresh_case_view_page');
jest.mock('../markdown_editor/plugins/lens/use_lens_draft_comment');
jest.mock('../../containers/use_update_comment');

const useUpdateCommentMock = useUpdateComment as jest.Mock;
const useLensDraftCommentMock = useLensDraftComment as jest.Mock;
const patchComment = jest.fn();
const clearDraftComment = jest.fn();
const openLensModal = jest.fn();

const wrapper: FC<PropsWithChildren<unknown>> = ({ children }) => (
  <TestProviders>{children}</TestProviders>
);

describe('useUserActionsHandler', () => {
  beforeAll(() => {
    jest.useFakeTimers({ legacyFakeTimers: true });
    jest.spyOn(global, 'setTimeout');
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    useUpdateCommentMock.mockReturnValue({
      mutate: patchComment,
    });

    useLensDraftCommentMock.mockReturnValue({
      clearDraftComment,
      openLensModal,
      draftComment: null,
      hasIncomingLensState: false,
    });
  });

  it('should save a comment', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    act(() => {
      result.current.handleSaveComment({ id: 'test-id', version: 'test-version' }, 'a comment');
    });

    expect(patchComment).toHaveBeenCalledWith(
      {
        caseId: 'basic-case-id',
        commentId: 'test-id',
        commentUpdate: 'a comment',
        version: 'test-version',
      },
      { onSuccess: expect.anything(), onError: expect.anything() }
    );
  });

  it('should refresh the case case after updating', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    act(() => {
      result.current.handleUpdate();
    });

    expect(useRefreshCaseViewPage()).toHaveBeenCalled();
  });

  it('should handle markdown edit', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    act(() => {
      result.current.handleManageMarkdownEditId('test-id');
    });

    expect(clearDraftComment).toHaveBeenCalled();
    expect(result.current.manageMarkdownEditIds).toEqual(['test-id']);
  });

  it('should remove id from the markdown edit ids', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    act(() => {
      result.current.handleManageMarkdownEditId('test-id');
    });

    expect(result.current.manageMarkdownEditIds).toEqual(['test-id']);

    act(() => {
      result.current.handleManageMarkdownEditId('test-id');
    });

    expect(result.current.manageMarkdownEditIds).toEqual([]);
  });

  it('should outline a comment', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    act(() => {
      result.current.handleOutlineComment('test-id');
    });

    expect(result.current.selectedOutlineCommentId).toBe('test-id');

    act(() => {
      jest.runAllTimers();
    });

    expect(result.current.selectedOutlineCommentId).toBe('');
  });

  it('scrolls the page scroll container, not the window, to the outlined comment', async () => {
    const scrollContainer = document.createElement('div');
    scrollContainer.id = APP_MAIN_SCROLL_CONTAINER_ID;
    scrollContainer.scrollTo = jest.fn();
    scrollContainer.scrollTop = 50;
    jest.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
    const target = document.createElement('button');
    target.id = 'test-id-permLink';
    jest.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 900 } as DOMRect);
    scrollContainer.appendChild(target);
    document.body.appendChild(scrollContainer);
    const windowScrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const { result } = renderHook(() => useUserActionsHandler(), { wrapper });

    act(() => {
      result.current.handleOutlineComment('test-id');
    });

    // 900 - 100 + 50, less the 120px kept free above the comment.
    expect(scrollContainer.scrollTo).toHaveBeenCalledWith({ top: 730, behavior: 'smooth' });
    expect(windowScrollTo).not.toHaveBeenCalled();

    windowScrollTo.mockRestore();
    scrollContainer.remove();
  });

  it('scrolls a row the virtualized feed has not mounted into range before outlining it', async () => {
    // jsdom does not implement Element.scrollTo; without an app container the document scrolls.
    document.documentElement.scrollTo = jest.fn();
    const { result } = renderHook(() => useUserActionsHandler(), { wrapper });
    const scrollToActivity = jest.fn(() => true);
    result.current.scrollToActivityRef.current = scrollToActivity;

    act(() => {
      result.current.handleOutlineComment('far-away');
    });

    expect(scrollToActivity).toHaveBeenCalledWith('far-away');
    expect(result.current.selectedOutlineCommentId).toBe('');

    const link = document.createElement('button');
    link.id = 'far-away-permLink';
    document.body.appendChild(link);
    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(result.current.selectedOutlineCommentId).toBe('far-away');
    expect(document.documentElement.scrollTo).toHaveBeenCalledTimes(1);
    link.remove();
  });

  it('outlines straight away when the row is mounted or no virtualized feed can scroll to it', async () => {
    const { result } = renderHook(() => useUserActionsHandler(), { wrapper });
    result.current.scrollToActivityRef.current = jest.fn(() => false);

    act(() => {
      result.current.handleOutlineComment('anywhere');
    });

    expect(result.current.selectedOutlineCommentId).toBe('anywhere');
  });

  it('should quote', async () => {
    const addQuote = jest.fn();
    const { result } = renderHook(() => useUserActionsHandler(), {
      wrapper,
    });

    result.current.commentRefs.current[NEW_COMMENT_ID] = {
      addQuote,
      setComment: jest.fn(),
    };

    act(() => {
      result.current.handleManageQuote('my quote');
    });

    expect(addQuote).toHaveBeenCalledWith('my quote');
    expect(result.current.selectedOutlineCommentId).toBe('add-comment');
  });

  describe('loading comment ids', () => {
    it('should return an empty loadingCommentIds array on init', async () => {
      const { result } = renderHook(() => useUserActionsHandler(), {
        wrapper,
      });

      expect(result.current.loadingCommentIds).toEqual([]);
    });

    it('should update the loadingCommentIds when updating a comment', async () => {
      const { result } = renderHook(() => useUserActionsHandler(), {
        wrapper,
      });

      act(() => {
        result.current.handleSaveComment({ id: 'test-id', version: 'test-version' }, 'a comment');
      });

      expect(result.current.loadingCommentIds).toEqual(['test-id']);
    });

    it('should remove the comment id from the loadingCommentIds array on success', async () => {
      const { result } = renderHook(() => useUserActionsHandler(), {
        wrapper,
      });

      act(() => {
        result.current.handleSaveComment({ id: 'test-id', version: 'test-version' }, 'a comment');
      });

      expect(result.current.loadingCommentIds).toEqual(['test-id']);

      act(() => {
        patchComment.mock.calls[0][1].onSuccess();
      });

      expect(result.current.loadingCommentIds).toEqual([]);
    });

    it('should remove the comment id from the loadingCommentIds array on error', async () => {
      const { result } = renderHook(() => useUserActionsHandler(), {
        wrapper,
      });

      act(() => {
        result.current.handleSaveComment({ id: 'test-id', version: 'test-version' }, 'a comment');
      });

      expect(result.current.loadingCommentIds).toEqual(['test-id']);

      act(() => {
        patchComment.mock.calls[0][1].onError();
      });

      expect(result.current.loadingCommentIds).toEqual([]);
    });
  });
});
