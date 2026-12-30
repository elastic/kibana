/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IToasts } from '@kbn/core-notifications-browser';
import { i18n } from '@kbn/i18n';

interface AddPackDeactivatedToastParams {
  requestedEnabled: boolean | undefined;
  responseEnabled: boolean | undefined;
  packName: string;
  toasts: IToasts;
}

/** Warns when a save asked for an enabled pack but the server stored it disabled because it has no policies. */
export const addPackDeactivatedToast = ({
  requestedEnabled,
  responseEnabled,
  packName,
  toasts,
}: AddPackDeactivatedToastParams): void => {
  if (!requestedEnabled || responseEnabled !== false) {
    return;
  }

  toasts.addWarning({
    title: i18n.translate('xpack.osquery.pack.deactivatedNoPoliciesToast.title', {
      defaultMessage: 'Pack "{packName}" was deactivated',
      values: { packName },
    }),
    text: i18n.translate('xpack.osquery.pack.deactivatedNoPoliciesToast.text', {
      defaultMessage:
        'A pack needs at least one agent policy to be active. Assign a policy and enable it again from the packs list.',
    }),
  });
};
