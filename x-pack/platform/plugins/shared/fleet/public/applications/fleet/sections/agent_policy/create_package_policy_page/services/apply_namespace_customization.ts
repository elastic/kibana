/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { NotificationsStart } from '@kbn/core/public';

import { updateNamespaceCustomization } from '../../../../../../services/namespace_customization';

export async function applyNamespaceCustomizationChange(
  pkgName: string,
  pkgVersion: string,
  namespace: string | undefined,
  desiredEnabled: boolean,
  installedEnabledFor: string[],
  notifications: NotificationsStart,
  packageTitle: string
): Promise<void> {
  const result = await updateNamespaceCustomization({
    pkgName,
    pkgVersion,
    enabledFor: installedEnabledFor,
    namespace,
    enabled: desiredEnabled,
  });

  if (result.status === 'unchanged') {
    return;
  }

  if (result.status === 'failed') {
    notifications.toasts.addError(result.error, {
      title: i18n.translate('xpack.fleet.packagePolicy.namespaceCustomizationApplyErrorTitle', {
        defaultMessage: 'Could not update namespace index templates for {title}',
        values: { title: packageTitle },
      }),
    });
    return;
  }

  notifications.toasts.addSuccess({
    title: i18n.translate('xpack.fleet.packagePolicy.namespaceCustomizationApplySuccessTitle', {
      defaultMessage: 'Namespace index templates updated',
    }),
    text: i18n.translate('xpack.fleet.packagePolicy.namespaceCustomizationApplySuccessText', {
      defaultMessage: 'Applying changes to namespace index templates for {title}.',
      values: { title: packageTitle },
    }),
  });
}
