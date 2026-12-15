/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { IToasts, Toast } from '@kbn/core/public';
import type { AlertCountsError, ListResponse } from '@kbn/entity-inventory-plugin/common';
import { MISSING_ALERTS_TOAST_TEXT, MISSING_ALERTS_TOAST_TITLE } from '../translations';

/** The v2 count problems that leave alerts out of the shown counts; `unusable` never counts any. */
const MISSING_COUNTS_ERROR_KINDS: ReadonlySet<AlertCountsError['kind']> = new Set([
  'failed',
  'partial',
  'limitReached',
]);

/**
 * Whether the user should be told that some alerts may not be showing: the list has rows and its
 * alerting v2 counts failed, or are partial or limited. The combined counts already show a problem
 * of the classic counts alone in the callout above the table.
 */
export const hasMissingAlertCounts = ({ rows, alertCountsV2 }: ListResponse): boolean =>
  rows.length > 0 &&
  Array.isArray(alertCountsV2?.errors) &&
  alertCountsV2.errors.some(({ kind }) => MISSING_COUNTS_ERROR_KINDS.has(kind));

/** Reports whether the list of the section with id `sectionId` misses alert counts. */
export type OnMissingAlertCountsChange = (sectionId: string, isMissing: boolean) => void;

/**
 * One warning toast for the whole page while any of its sections misses alert counts, removed
 * when none does any more and when the page goes away. A section that reports the same problem
 * again, as after a refetch, does not show it again.
 */
export const useAlertCountsToast = (toasts: IToasts): OnMissingAlertCountsChange => {
  const sectionsMissingCounts = useRef(new Set<string>());
  const toast = useRef<Toast>();

  const dismiss = useCallback(() => {
    if (toast.current) {
      toasts.remove(toast.current);
      toast.current = undefined;
    }
  }, [toasts]);

  const onMissingAlertCountsChange = useCallback<OnMissingAlertCountsChange>(
    (sectionId, isMissing) => {
      const sections = sectionsMissingCounts.current;
      if (!isMissing) {
        // Never shows the toast: on unmount the page removes it before its sections report back.
        sections.delete(sectionId);
        if (sections.size === 0) {
          dismiss();
        }
        return;
      }
      sections.add(sectionId);
      if (!toast.current) {
        toast.current = toasts.addWarning({
          title: MISSING_ALERTS_TOAST_TITLE,
          text: MISSING_ALERTS_TOAST_TEXT,
        });
      }
    },
    [dismiss, toasts]
  );

  useEffect(() => dismiss, [dismiss]);

  return onMissingAlertCountsChange;
};
