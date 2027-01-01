/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useHighlightLinkedComment } from './use_highlight_linked_comment';
import { useCaseViewParams } from '../../../common/navigation';

jest.mock('../../../common/navigation');

const useCaseViewParamsMock = useCaseViewParams as jest.Mock;

describe('useHighlightLinkedComment', () => {
  const handleOutlineComment = jest.fn();
  const onShowAllActivities = jest.fn();
  const defaultArgs = {
    comments: [{ actionId: 'action-1-0', linkId: 'comment-1', username: 'elastic' }],
    hasHiddenActivities: false,
    handleOutlineComment,
    onShowAllActivities,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls handleOutlineComment when commentId is present', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1', commentId: 'comment-1' });

    renderHook(() => useHighlightLinkedComment(defaultArgs));

    expect(handleOutlineComment).toHaveBeenCalledWith('comment-1');
    expect(onShowAllActivities).not.toHaveBeenCalled();
  });

  it('does not call handleOutlineComment when commentId is absent', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1' });

    renderHook(() => useHighlightLinkedComment({ ...defaultArgs, hasHiddenActivities: true }));

    expect(handleOutlineComment).not.toHaveBeenCalled();
    expect(onShowAllActivities).not.toHaveBeenCalled();
  });

  it('only calls handleOutlineComment once on re-renders', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1', commentId: 'comment-1' });

    const { rerender } = renderHook(() => useHighlightLinkedComment(defaultArgs));

    rerender();
    rerender();

    expect(handleOutlineComment).toHaveBeenCalledTimes(1);
  });

  it('loads all activities when the linked comment is hidden, then outlines it', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1', commentId: 'comment-2' });

    const { rerender } = renderHook((args) => useHighlightLinkedComment(args), {
      initialProps: { ...defaultArgs, hasHiddenActivities: true },
    });

    expect(onShowAllActivities).toHaveBeenCalledTimes(1);
    expect(handleOutlineComment).not.toHaveBeenCalled();

    rerender({
      ...defaultArgs,
      hasHiddenActivities: true,
      comments: [
        ...defaultArgs.comments,
        { actionId: 'action-2-0', linkId: 'comment-2', username: 'elastic' },
      ],
    });

    expect(handleOutlineComment).toHaveBeenCalledWith('comment-2');
    expect(onShowAllActivities).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the linked comment does not exist and nothing is hidden', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1', commentId: 'missing' });

    renderHook(() => useHighlightLinkedComment(defaultArgs));

    expect(handleOutlineComment).not.toHaveBeenCalled();
    expect(onShowAllActivities).not.toHaveBeenCalled();
  });
});
