/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IToasts } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { TailSamplingPolicyState } from '@kbn/apm-api-shared';

/**
 * Shows the toast for a save that returned HTTP 200. The save can still have failed to
 * reach the collector, so the toast follows `policyState`, not the HTTP status.
 */
export function notifySaveResult({
  toasts,
  policyState,
  successMessage,
  failedMessage,
}: {
  toasts: Pick<IToasts, 'addSuccess' | 'addInfo' | 'addWarning'>;
  policyState: TailSamplingPolicyState | undefined;
  // Shown when the change was applied.
  successMessage: string;
  // Shown when the change was saved but could not be applied. Says what may still be running.
  failedMessage: string;
}) {
  if (policyState === 'synced') {
    toasts.addSuccess(successMessage);
    return;
  }

  if (policyState === 'failed') {
    toasts.addWarning({
      title: i18n.translate('xpack.apm.tailBasedSampling.notify.failedTitle', {
        defaultMessage: 'Saved, but the change could not be applied',
      }),
      text: failedMessage,
    });
    return;
  }

  // 'pending', or a state this Kibana doesn't know yet.
  toasts.addInfo(
    i18n.translate('xpack.apm.tailBasedSampling.notify.pending', {
      defaultMessage: 'Saved. The change is being applied.',
    })
  );
}
