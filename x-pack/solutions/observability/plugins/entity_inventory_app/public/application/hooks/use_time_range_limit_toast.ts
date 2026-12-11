/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { IToasts, Toast } from '@kbn/core/public';
import type { TimeRange } from '@kbn/es-query';
import { checkTimeRange } from '../utils/check_time_range';
import { TIME_RANGE_NOT_ALLOWED_TOAST_TITLE } from '../translations';

interface LimitToast {
  rangeKey: string;
  toast: Toast;
}

interface UseTimeRangeLimitToastParams {
  toasts: IToasts;
  maxDays: number;
  resetKey?: string;
}

export const useTimeRangeLimitToast = ({
  toasts,
  maxDays,
  resetKey,
}: UseTimeRangeLimitToastParams) => {
  const current = useRef<LimitToast>();

  const dismiss = useCallback(() => {
    if (current.current) {
      toasts.remove(current.current.toast);
      current.current = undefined;
    }
  }, [toasts]);

  const onRangeChange = useCallback(
    (range: TimeRange) => {
      if (checkTimeRange(range, maxDays) !== 'not_allowed') {
        dismiss();
        return;
      }

      const rangeKey = `${range.from}|${range.to}`;
      if (current.current?.rangeKey === rangeKey) {
        return;
      }

      dismiss();
      current.current = {
        rangeKey,
        toast: toasts.addWarning({ title: TIME_RANGE_NOT_ALLOWED_TOAST_TITLE }),
      };
    },
    [dismiss, maxDays, toasts]
  );

  useEffect(() => dismiss, [dismiss, resetKey]);

  return { onRangeChange, dismiss };
};
