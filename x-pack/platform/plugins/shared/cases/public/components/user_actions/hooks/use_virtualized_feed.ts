/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Range } from '@tanstack/react-virtual';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { getScrollContainer } from '@kbn/core-chrome-layout';
import type { UserActivityComment } from '../types';
import { getScrollContainerTop } from '../helpers';

/** Up to this many rows the feed renders every row, as it always has. */
export const MAX_ROWS_WITHOUT_VIRTUALIZATION = 100;
const ESTIMATED_ROW_HEIGHT = 120;
const OVERSCAN = 5;
const ROW_INDEX_ATTRIBUTE = 'data-activity-index';

const estimateRowSize = () => ESTIMATED_ROW_HEIGHT;

export const getActivityKey = (
  { activityId }: Pick<UserActivityComment, 'activityId'>,
  index: number
) => activityId ?? `activity-${index}`;

/**
 * Virtualizes long feeds against the page's scroll container. The comment editor and comments being
 * edited always stay mounted: an unmounted editor loses its draft, focus and quotes added to it.
 */
export const useVirtualizedFeed = ({
  comments,
  gap,
  editingActivityIds,
}: {
  comments: UserActivityComment[];
  gap: number;
  editingActivityIds: string[];
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const isVirtualized = comments.length > MAX_ROWS_WITHOUT_VIRTUALIZATION;

  const pinnedIndexes = useMemo(
    () =>
      comments.flatMap(({ className, activityId }, index) =>
        className === 'isEdit' || (activityId != null && editingActivityIds.includes(activityId))
          ? [index]
          : []
      ),
    [comments, editingActivityIds]
  );

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const missing = pinnedIndexes.filter((index) => !indexes.includes(index));
      return missing.length === 0 ? indexes : [...indexes, ...missing].sort((a, b) => a - b);
    },
    [pinnedIndexes]
  );

  const getItemKey = useCallback(
    (index: number) => getActivityKey(comments[index], index),
    [comments]
  );

  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>({
    enabled: isVirtualized,
    count: comments.length,
    getScrollElement: getScrollContainer,
    estimateSize: estimateRowSize,
    overscan: OVERSCAN,
    gap,
    scrollMargin,
    getItemKey,
    rangeExtractor,
    indexAttribute: ROW_INDEX_ATTRIBUTE,
  });

  // The feed starts below the case header and description, and their height changes.
  const syncScrollMargin = useCallback(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const scrollElement = getScrollContainer();
    const margin = Math.round(
      list.getBoundingClientRect().top -
        getScrollContainerTop(scrollElement) +
        scrollElement.scrollTop
    );
    setScrollMargin((previous) => (previous === margin ? previous : margin));
  }, []);

  // EuiComment does not forward a ref, so rows are found by their index attribute and measured.
  useLayoutEffect(() => {
    if (!isVirtualized) {
      return;
    }
    syncScrollMargin();
    virtualizer.measureElement(null);
    listRef.current
      ?.querySelectorAll<HTMLElement>(`[${ROW_INDEX_ATTRIBUTE}]`)
      .forEach(virtualizer.measureElement);
  });

  useEffect(() => {
    if (!isVirtualized) {
      return;
    }
    window.addEventListener('scroll', syncScrollMargin, { capture: true, passive: true });
    window.addEventListener('resize', syncScrollMargin);
    return () => {
      window.removeEventListener('scroll', syncScrollMargin, { capture: true });
      window.removeEventListener('resize', syncScrollMargin);
    };
  }, [isVirtualized, syncScrollMargin]);

  return { listRef, isVirtualized, virtualizer, scrollMargin };
};
