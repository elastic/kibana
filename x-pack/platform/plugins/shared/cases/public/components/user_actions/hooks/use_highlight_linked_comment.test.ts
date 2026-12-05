/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useHighlightLinkedComment } from './use_highlight_linked_comment';
import { useCaseViewParams } from '../../../common/navigation';
import type { UserActivityComment } from '../types';

jest.mock('../../../common/navigation');

const useCaseViewParamsMock = useCaseViewParams as jest.Mock;

const rows = (...ids: string[]): UserActivityComment[] =>
  ids.map((activityId) => ({ username: 'elastic', activityId }));

const mountLink = (id: string, top = 500) => {
  const link = document.createElement('button');
  link.id = `${id}-permLink`;
  jest.spyOn(link, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect);
  document.body.appendChild(link);
  return link;
};

const settle = () =>
  act(() => {
    jest.advanceTimersByTime(1000);
  });

describe('useHighlightLinkedComment', () => {
  const handleOutlineComment = jest.fn();
  const onShowAll = jest.fn();
  const scrollToIndex = jest.fn();
  const defaultArgs = {
    handleOutlineComment,
    comments: rows('a', 'comment-1'),
    hasNextPage: false,
    onShowAll,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1', commentId: 'comment-1' });
  });

  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  it('outlines the linked activity when it is rendered', () => {
    mountLink('comment-1');
    renderHook(() => useHighlightLinkedComment(defaultArgs));
    settle();

    expect(handleOutlineComment).toHaveBeenCalledWith('comment-1');
    expect(onShowAll).not.toHaveBeenCalled();
  });

  it('does nothing without a linked comment', () => {
    useCaseViewParamsMock.mockReturnValue({ detailName: 'case-1' });

    renderHook(() => useHighlightLinkedComment(defaultArgs));

    expect(handleOutlineComment).not.toHaveBeenCalled();
    expect(onShowAll).not.toHaveBeenCalled();
  });

  it('only outlines once on re-renders', () => {
    mountLink('comment-1');
    const { rerender } = renderHook(() => useHighlightLinkedComment(defaultArgs));

    rerender();
    rerender();
    settle();

    expect(handleOutlineComment).toHaveBeenCalledTimes(1);
  });

  it('loads the whole feed when the linked activity is hidden, then outlines it once it arrives', () => {
    const { rerender } = renderHook((props) => useHighlightLinkedComment(props), {
      initialProps: { ...defaultArgs, comments: rows('a'), hasNextPage: true },
    });

    expect(onShowAll).toHaveBeenCalledWith(true);
    expect(handleOutlineComment).not.toHaveBeenCalled();

    mountLink('comment-1');
    rerender({ ...defaultArgs, comments: rows('a', 'b', 'comment-1'), hasNextPage: true });
    settle();

    expect(handleOutlineComment).toHaveBeenCalledWith('comment-1');
  });

  it('still outlines when the linked activity is not in the feed and nothing is left to load', () => {
    renderHook(() => useHighlightLinkedComment({ ...defaultArgs, comments: rows('a') }));

    expect(onShowAll).not.toHaveBeenCalled();
    expect(handleOutlineComment).toHaveBeenCalledWith('comment-1');
  });

  it('in a virtualized feed, scrolls to the row first and outlines it once it is mounted', () => {
    renderHook(() =>
      useHighlightLinkedComment({
        ...defaultArgs,
        comments: rows('a', 'b', 'comment-1'),
        scrollToIndex,
      })
    );

    expect(scrollToIndex).toHaveBeenCalledWith(2);
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(handleOutlineComment).not.toHaveBeenCalled();

    mountLink('comment-1');
    settle();

    expect(handleOutlineComment).toHaveBeenCalledTimes(1);
    expect(handleOutlineComment).toHaveBeenCalledWith('comment-1');
  });

  it('waits until rows above stop growing before outlining, so the scroll lands on the row', () => {
    let top = 500;
    const link = mountLink('comment-1');
    jest.spyOn(link, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect);

    renderHook(() => useHighlightLinkedComment(defaultArgs));
    for (let frame = 0; frame < 10; frame++) {
      top += 100;
      act(() => {
        jest.advanceTimersByTime(16);
      });
    }

    expect(handleOutlineComment).not.toHaveBeenCalled();

    settle();

    expect(handleOutlineComment).toHaveBeenCalledTimes(1);
  });
});
