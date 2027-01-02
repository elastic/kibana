/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type React from 'react';
import { useCallback, useMemo } from 'react';
import type { ListImperativeAPI } from 'react-virtualized';
import type { TraceWaterfallItem } from './use_trace_waterfall';

export function useScrollToOrigin({
  contextSpanId,
  visibleList,
  listRef,
  scrollToOriginRef,
  setIsContextSpanVisible,
}: {
  contextSpanId?: string;
  visibleList: TraceWaterfallItem[];
  listRef: React.RefObject<ListImperativeAPI>;
  scrollToOriginRef: React.MutableRefObject<() => void>;
  setIsContextSpanVisible: (visible: boolean) => void;
}) {
  const contextSpanIndex = useMemo(() => {
    if (!contextSpanId) return undefined;
    const idx = visibleList.findIndex((item) => item.id === contextSpanId);
    return idx >= 0 ? idx : undefined;
  }, [contextSpanId, visibleList]);

  scrollToOriginRef.current = () => {
    if (contextSpanIndex !== undefined) {
      listRef.current?.scrollToRow({ index: contextSpanIndex, align: 'center' });
    }
  };

  const onScrolled = useCallback(
    ({ startIndex, stopIndex }: { startIndex: number; stopIndex: number }) => {
      if (contextSpanIndex !== undefined) {
        setIsContextSpanVisible(startIndex <= contextSpanIndex && contextSpanIndex <= stopIndex);
      }
    },
    [contextSpanIndex, setIsContextSpanVisible]
  );

  return { onScrolled };
}
