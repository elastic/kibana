/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { AppHeader } from './src';
export {
  AppHeaderView,
  AppHeaderLoading,
  AppHeaderLoadingView,
  ChromeAppHeaderRegistration,
  useChromeAppHeaderRegistration,
  SuppressChromeBackButton,
  SecondaryAppHeaderScope,
  AppSideMenu,
} from './src';
export type { AppSideMenuProps } from './src';
export {
  APP_HEADER_TEST_SUBJECTS,
  APP_MENU_TEST_SUBJECTS,
  getAppMenuItemTestSubj,
  getAppMenuActionButtonTestSubj,
} from './src';
export type { AppHeaderViewProps, AppHeaderConfig, ChromeAppHeaderConfig } from './src';
export type {
  AppHeaderProps,
  AppHeaderLoadingProps,
  AppHeaderLoadingMenu,
  AppHeaderBack,
  AppHeaderBadge,
  AppHeaderBadgeItem,
  AppHeaderTab,
  AppHeaderTabAction,
  AppHeaderTabActions,
  AppHeaderTabBadge,
  AppHeaderTabIconBadge,
  AppHeaderDescription,
  AppHeaderEditableTitle,
  AppHeaderFavoriteAction,
  AppHeaderFavoriteStatus,
  AppHeaderShareAction,
  /**
   * @internal Experimental. Dashboard edit Enhance only. Do not use from other apps.
   * Not a stable App Header contract.
   */
  AppHeaderExperimentalDashboardAiAction,
  AppHeaderMetadataButtonItem,
  AppHeaderMetadataHealthItem,
  AppHeaderMetadataItem,
  AppHeaderMetadataItems,
  AppHeaderMetadataTextItem,
  AppHeaderMenu,
  AppHeaderSpacing,
  AppHeaderTitle,
  AppHeaderTitleSaveResult,
} from './src';
