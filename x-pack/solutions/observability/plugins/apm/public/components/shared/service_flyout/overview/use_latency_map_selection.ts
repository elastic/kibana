/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import type { TransactionsSelection } from '@kbn/apm-ui-shared';
import {
  NS_PER_US,
  clipSelectionToRange,
  isSelectionInRange,
} from '../../../app/top_traces_overview/latency_map/latency_map_query';

export interface ServiceFlyoutMapSelection {
  selection?: LatencyMapSelection;
  failedOnly: boolean;
  setSelection: (selection: LatencyMapSelection | undefined) => void;
  setFailedOnly: (failedOnly: boolean) => void;
  clear: () => void;
  /** The window of the selection the range covers, as the sections read it; the range without one. */
  window: { start: string; end: string };
  /** What narrows the transactions besides the window. Undefined when nothing does. */
  transactionsSelection?: TransactionsSelection;
}

/**
 * The window of a selection for sections that read their end as inclusive: it ends before
 * the selection's last millisecond, as a column of the map does, unless it ends with the range.
 */
const getSelectionWindow = (
  selection: LatencyMapSelection,
  end: string
): ServiceFlyoutMapSelection['window'] => ({
  start: selection.from,
  end: selection.to === end ? end : new Date(Date.parse(selection.to) - 1).toISOString(),
});

/**
 * The latency map's selection and errors filter in the service flyout, which its sections
 * follow. A selection the time range has moved away from is dropped, and one the range
 * covers in part is cut to that part.
 */
export const useLatencyMapSelection = ({
  start,
  end,
}: {
  start: string;
  end: string;
}): ServiceFlyoutMapSelection => {
  const [selection, setSelection] = useState<LatencyMapSelection | undefined>();
  const [failedOnly, setFailedOnly] = useState(false);

  const activeSelection = useMemo(
    () =>
      selection && isSelectionInRange(selection, { start, end })
        ? clipSelectionToRange(selection, { start, end })
        : undefined,
    [selection, start, end]
  );
  if (selection && !activeSelection) {
    setSelection(undefined);
  }

  const clear = useCallback(() => {
    setSelection(undefined);
    setFailedOnly(false);
  }, []);

  return useMemo(() => {
    const failed = failedOnly || Boolean(activeSelection?.failedOnly);
    const failedPart = failed ? { failedOnly: true } : {};
    return {
      selection: activeSelection,
      failedOnly,
      setSelection,
      setFailedOnly,
      clear,
      window: activeSelection ? getSelectionWindow(activeSelection, end) : { start, end },
      transactionsSelection: activeSelection
        ? {
            minDuration: activeSelection.minDuration / NS_PER_US,
            maxDuration: activeSelection.maxDuration / NS_PER_US,
            ...failedPart,
          }
        : failed
          ? failedPart
          : undefined,
    };
  }, [activeSelection, failedOnly, clear, start, end]);
};
