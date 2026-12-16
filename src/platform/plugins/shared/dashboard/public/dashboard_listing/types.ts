/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PropsWithChildren, ReactNode } from 'react';
import type { ViewMode } from '@kbn/presentation-publishing';
import type { EmbeddableEditorBreadcrumb } from '@kbn/embeddable-plugin/public';
import type { AppDeepLinkLocations } from '@kbn/core/public';
import type { AppMenuPopoverItem } from '@kbn/core-chrome-app-menu-components';

/** Tab interface with optional deep link and create action support. */
export interface DashboardListingTab {
  id: string;
  title: string;
  load: (context: {
    getBreadcrumbs: (appId: string) => EmbeddableEditorBreadcrumb[];
  }) => Promise<ReactNode>;
  pageDataTestSubject?: string;
  deepLink?: {
    title: string;
    visibleIn?: AppDeepLinkLocations[];
  };
  createAction?: {
    order: AppMenuPopoverItem['order'];
    label: AppMenuPopoverItem['label'];
    iconType: AppMenuPopoverItem['iconType'];
    create: (path: string) => void | Promise<void>;
  };
}

export type DashboardListingProps = PropsWithChildren<{
  disableCreateDashboardButton?: boolean;
  initialFilter?: string;
  useSessionStorageIntegration?: boolean;
  goToDashboard: (dashboardId?: string, viewMode?: ViewMode) => void;
  getDashboardUrl: (dashboardId: string, usesTimeRestore: boolean) => string;
  urlStateEnabled?: boolean;
  getTabs?: () => DashboardListingTab[];
}>;
