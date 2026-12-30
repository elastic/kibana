/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ApplicationStart,
  HttpStart,
  IUiSettingsClient,
  NotificationsStart,
  UserProfileService,
} from '@kbn/core/public';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { UnifiedDocViewerStart } from '@kbn/unified-doc-viewer-plugin/public';
import type { ComponentType } from 'react';
import type { AlertSubjectSnapshot } from '../../../common/subjects/subject';
import { isUniversalAlertSnapshot } from '../../../common/subjects/subject';
import type { AlertFlyoutProps, ViaFlyoutProps } from '../../types';

/** The services a subject row reads. Every entry is optional: without one the row degrades. */
export interface SubjectServices {
  /** Locators that resolve a subject's details page; without it a subject keeps its own link. */
  share?: Pick<SharePluginStart, 'url'>;
  http?: HttpStart;
  application?: ApplicationStart;
  uiSettings?: IUiSettingsClient;
  userProfile?: UserProfileService;
  notifications?: NotificationsStart;
  charts?: ChartsPluginStart;
  data?: DataPublicPluginStart;
  dataViews?: DataViewsPublicPluginStart;
  expressions?: ExpressionsStart;
  spaces?: SpacesPluginStart;
  unifiedDocViewer?: UnifiedDocViewerStart;
  /**
   * The flyout a solution registered for the alerts of a `source`, if any. A getter, because the
   * solution registers after this plugin starts.
   */
  getAlertFlyout?: (
    source?: string,
    snapshot?: AlertSubjectSnapshot
  ) => ComponentType<AlertFlyoutProps> | undefined;
  /** The flyout a solution registered for the page a locator opens, if any. */
  getViaFlyout?: (locatorId: string) => ComponentType<ViaFlyoutProps> | undefined;
}

/** The services the alerting v2 episode flyout requires, all present. */
export type EpisodeFlyoutServices = SubjectServices &
  Required<
    Pick<
      SubjectServices,
      | 'http'
      | 'application'
      | 'uiSettings'
      | 'userProfile'
      | 'notifications'
      | 'charts'
      | 'data'
      | 'dataViews'
      | 'expressions'
      | 'spaces'
      | 'unifiedDocViewer'
    >
  >;

export type SubjectFlyoutServices = SubjectServices;

/**
 * Whether the episode flyout can render: it takes eleven services, and a deployment that does not
 * start one of them (for example `spaces`) keeps the plain link instead.
 */
export const hasEpisodeFlyoutServices = (
  services: SubjectServices
): services is EpisodeFlyoutServices =>
  Boolean(
    services.http &&
    services.application &&
    services.uiSettings &&
    services.userProfile &&
    services.notifications &&
    services.charts &&
    services.data &&
    services.dataViews &&
    services.expressions &&
    services.spaces &&
    services.unifiedDocViewer
  );

/**
 * Whether an alert subject can open a flyout instead of navigating: an alerting v2 alert needs
 * the episode flyout's services, a classic alert only needs `http`. Lives here, not next to the
 * flyout, so a row can ask without loading the flyout's bundle.
 */
export const canOpenSubjectFlyout = (
  services: SubjectServices,
  source?: string,
  snapshot?: AlertSubjectSnapshot
): boolean => {
  if (services.getAlertFlyout?.(source, snapshot)) {
    return true;
  }
  return isUniversalAlertSnapshot({ source })
    ? hasEpisodeFlyoutServices(services)
    : services.http !== undefined;
};
