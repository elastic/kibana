/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firstValueFrom } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import type { EmbeddableEditorBreadcrumb } from '@kbn/embeddable-plugin/public';
import type { VisualizationsStart } from '@kbn/visualizations-plugin/public';
import { VISUALIZE_APP_NAME } from '@kbn/visualizations-common';

export const showNewVisModalFromDashboard = async (
  { application, notifications }: CoreStart,
  visualizations: VisualizationsStart,
  getBreadcrumbs: (appId: string) => EmbeddableEditorBreadcrumb[]
): Promise<(() => void) | undefined> => {
  try {
    const currentApp = await firstValueFrom(application.currentAppId$);
    return visualizations.showNewVisModal({
      outsideVisualizeApp: currentApp !== VISUALIZE_APP_NAME,
      embeddableState: currentApp
        ? { originatingApp: currentApp, breadcrumbs: getBreadcrumbs(currentApp) }
        : undefined,
    });
  } catch (error) {
    notifications.toasts.addError(error, {
      title: i18n.translate('visualizationListing.visualizeListingCreateErrorTitle', {
        defaultMessage: 'Error opening new visualization modal',
      }),
    });
  }
};
