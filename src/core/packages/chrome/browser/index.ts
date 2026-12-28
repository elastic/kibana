/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type {
  ChromeBreadcrumbsAppendExtension,
  ChromeBreadcrumb,
  ChromeSetBreadcrumbsParams,
} from './src/breadcrumb';
export type {
  AppHeaderBack,
  AppHeaderBadge,
  AppHeaderBadgeItem,
  AppHeaderConfig,
  ChromeAppHeaderConfig,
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
  AppHeaderStatusColor,
  AppHeaderStatusSummary,
  AppHeaderStatusSummaryItem,
  AppHeaderSpacing,
  AppHeaderTab,
  AppHeaderTabAction,
  AppHeaderTabActions,
  AppHeaderTabBadge,
  AppHeaderTabIconBadge,
  AppHeaderTitle,
  AppHeaderTitleSaveResult,
} from './src/app_header';
export type { ChromeAiButton, ChromeControls, GlobalSearchConfig } from './src/controls';
export type { ChromeHelp, ChromeNewsfeedHandler } from './src/help';
export type { ChromeSetup, ChromeStart } from './src/contracts';
export type { ChromeDocTitle } from './src/doc_title';
export type {
  ChromeHelpExtension,
  ChromeHelpExtensionLinkBase,
  ChromeHelpExtensionMenuLink,
  ChromeHelpExtensionMenuCustomLink,
  ChromeHelpExtensionMenuDocumentationLink,
  ChromeGlobalHelpExtensionMenuLink,
  ChromeHelpMenuLink,
} from './src/help_extension';
export type { ChromeNavLinks, ChromeNavLink } from './src/nav_links';
export type {
  ChromeRecentlyAccessed,
  ChromeRecentlyAccessedHistoryItem,
} from './src/recently_accessed';
export type {
  ChromeBadge,
  ChromeBreadcrumbsBadge,
  ChromeUserBanner,
  ChromeStyle,
} from './src/types';

export type {
  ChromeProjectNavigationNode,
  RootNodePanelOpenerDefinition,
  PanelOpenerChildDefinition,
  StandardNodeDefinition,
  RootNodeDefinition,
  AppDeepLinkId,
  AppId,
  SolutionId,
  CloudLinkId,
  CloudLink,
  CloudLinks,
  CloudURLs,
  SideNavNodeStatus,
  SideNavigationSection,
  ChromeSetProjectBreadcrumbsParams,
  NodeDefinition,
  RenderAs as NodeRenderAs,
  NavigationTreeDefinition,
  NavigationTreeDefinitionUI,
  SolutionNavigationDefinition,
  SolutionNavigationDefinitions,
  NavigationCustomization,
  NavigationCustomizationMove,
  EuiSideNavItemTypeEnhanced,
  RenderAs,
  ProjectNavigationLinkItem,
  ProjectNavigationLinkList,
  ProjectNavigationLinks,
} from './src/project_navigation';

export type {
  SidebarApp,
  SidebarAppConfig,
  SidebarAppDefinition,
  SidebarSetup,
  SidebarStart,
} from './src/sidebar';
