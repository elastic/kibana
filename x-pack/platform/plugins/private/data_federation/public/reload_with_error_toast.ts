/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToastsStart } from '@kbn/core/public';

import { getFlyoutSaveErrorMessage } from './get_flyout_save_error_message';

/** Reloads a list, showing a danger toast with the given title instead of rejecting when it fails. */
export const reloadWithErrorToast = async (
  reload: () => Promise<void>,
  toasts: ToastsStart,
  errorTitle: string
): Promise<void> => {
  try {
    await reload();
  } catch (error) {
    toasts.addDanger({ title: errorTitle, text: getFlyoutSaveErrorMessage(error) });
  }
};
