/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { CoreStart, Toast } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useSetInvestigationStatus } from '@kbn/agentic-investigations-plugin/public';
import type { InvestigationRow } from './to_investigation_row';
import { TOASTS } from './translations';

/** How long the toast, and with it the chance to undo, stays. */
export const CLOSE_UNDO_TOAST_LIFETIME_MS = 6000;

export type ClosedInvestigation = Pick<InvestigationRow, 'id' | 'title'>;

export interface UseCloseUndoToastOptions {
  /** Called after an undo reopened what it could, to refresh what the page shows. */
  onUndone: () => Promise<unknown> | void;
}

/**
 * Reports closed investigations in one success toast with an Undo button, which sets them back to
 * open through the status API. One investigation is named; several are counted.
 */
export const useCloseUndoToast = ({
  onUndone,
}: UseCloseUndoToastOptions): ((closed: readonly ClosedInvestigation[]) => void) => {
  const {
    services: {
      notifications: { toasts },
    },
  } = useKibana<CoreStart>();
  const { mutateAsync: setStatus } = useSetInvestigationStatus();

  return useCallback(
    (closed: readonly ClosedInvestigation[]) => {
      if (closed.length === 0) {
        return;
      }

      const shown: { toast?: Toast } = {};
      const undo = async () => {
        if (shown.toast) {
          toasts.remove(shown.toast);
        }
        const results = await Promise.allSettled(
          closed.map(({ id }) => setStatus({ investigationId: id, body: { status: 'open' } }))
        );
        const failedCount = results.filter(({ status }) => status === 'rejected').length;
        if (failedCount > 0) {
          toasts.addDanger(TOASTS.undoCloseError(failedCount));
        } else {
          toasts.addSuccess(TOASTS.undoCloseSuccess(closed.length));
        }
        await onUndone();
      };

      shown.toast = toasts.addSuccess({
        title:
          closed.length === 1 ? TOASTS.closed(closed[0].title) : TOASTS.closedMany(closed.length),
        actionProps: {
          primary: {
            onClick: () => void undo(),
            children: TOASTS.undo,
            'data-test-subj': 'alertzeroInvestigationsUndoClose',
          },
        },
        toastLifeTimeMs: CLOSE_UNDO_TOAST_LIFETIME_MS,
        'data-test-subj': 'alertzeroInvestigationsClosedToast',
      });
    },
    [onUndone, setStatus, toasts]
  );
};
