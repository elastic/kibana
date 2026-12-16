/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Location } from 'history';
import type { EuiSideNavItemType, IconType } from '@elastic/eui';
import type { Observable } from 'rxjs';
import type { AppId as DevToolsApp, DeepLinkId as DevToolsLink } from '@kbn/deeplinks-devtools';
import type {
  AppId as AnalyticsApp,
  DeepLinkId as AnalyticsDeepLink,
} from '@kbn/deeplinks-analytics';
import type { AppId as MlApp, DeepLinkId as MlLink } from '@kbn/deeplinks-ml';
import type {
  AppId as ManagementApp,
  DeepLinkId as ManagementLink,
} from '@kbn/deeplinks-management';
import type {
  DeepLinkId as SearchLink,
  EnterpriseSearchAnalyticsApp,
  EnterpriseSearchApp,
  EnterpriseSearchApplicationsApp,
  EnterpriseSearchContentApp,
} from '@kbn/deeplinks-search';
import type {
  AppId as ObservabilityApp,
  DeepLinkId as ObservabilityLink,
} from '@kbn/deeplinks-observability';
import type { AppId as SecurityApp, DeepLinkId as SecurityLink } from '@kbn/deeplinks-security';
import type { AppId as FleetApp, DeepLinkId as FleetLink } from '@kbn/deeplinks-fleet';
import type { AppId as SharedApp, DeepLinkId as SharedLink } from '@kbn/deeplinks-shared';
import type { VectordbApp, DeepLinkId as VectordbLink } from '@kbn/deeplinks-vectordb';
import type { DeepLinkId as AgentBuilderLink } from '@kbn/deeplinks-agent-builder';
import type { DeepLinkId as ContextEngineLink } from '@kbn/deeplinks-context-engine';
import type { AppId as WorkflowsApp, DeepLinkId as WorkflowsLink } from '@kbn/deeplinks-workflows';
import type { DeepLinkId as EvalsLink } from '@kbn/deeplinks-evals';
import type { KibanaProject } from '@kbn/projects-solutions-groups';
import type { BadgeType } from '@kbn/ui-side-navigation';

import type { ChromeNavLink } from './nav_links';

export type SolutionId = KibanaProject;

/** @public */
export type AppId =
  | DevToolsApp
  | AnalyticsApp
  | MlApp
  | ManagementApp
  | EnterpriseSearchApp
  | EnterpriseSearchContentApp
  | EnterpriseSearchApplicationsApp
  | EnterpriseSearchAnalyticsApp
  | ObservabilityApp
  | SecurityApp
  | FleetApp
  | SharedApp
  | VectordbApp
  | WorkflowsApp;

/** @public */
export type AppDeepLinkId =
  | AnalyticsDeepLink
  | DevToolsLink
  | MlLink
  | ManagementLink
  | SearchLink
  | ObservabilityLink
  | SecurityLink
  | FleetLink
  | SharedLink
  | VectordbLink
  | AgentBuilderLink
  | ContextEngineLink
  | WorkflowsLink
  | EvalsLink;

/** @public */
export type CloudLinkId =
  | 'userAndRoles'
  | 'performance'
  | 'billingAndSub'
  | 'deployment'
  | 'deployments'
  | 'projects'
  | 'searchPower';

export interface CloudURLs {
  baseUrl?: string;
  billingUrl?: string;
  deploymentsUrl?: string;
  deploymentUrl?: string;
  projectsUrl?: string;
  performanceUrl?: string;
  usersAndRolesUrl?: string;
  searchPowerUrl?: string;
}

export interface CloudLink {
  title: string;
  href: string;
}

export type CloudLinks = {
  [id in CloudLinkId]?: CloudLink;
};

export type SideNavNodeStatus = 'hidden' | 'visible';

export type RenderAs = 'panelOpener';

export type GetIsActiveFn = (params: {
  /** The current path name including the basePath + hash value but **without** any query params */
  pathNameSerialized: string;
  /** The history Location */
  location: Location;
  /** Utiliy function to prepend a path with the basePath */
  prepend: (path: string) => string;
}) => boolean;

/** Shared node fields used across navigation definition roles. */
interface NodeDefinitionCommon<LinkId extends AppDeepLinkId, Id extends string> {
  /** Optional id, if not passed a "link" must be provided. */
  id?: Id;
  /** Optional title. If not provided and a "link" is provided the title will be the Deep link title */
  title?: string;
  /** App id or deeplink id */
  link?: LinkId;
  /** Cloud link id */
  cloudLink?: CloudLinkId;
  /**
   * Optional icon for the navigation node. Note: not all navigation depth will render the icon
   */
  icon?: IconType;
  /**
   * href for absolute links only. Internal links should use "link".
   */
  href?: string;
  /**
   * Optional status to indicate if the breadcrumb should be hidden when this node is active.
   * @default 'visible'
   */
  breadcrumbStatus?: 'hidden' | 'visible';
  /**
   * Optional status to indicate if the node should be hidden in the side nav (but still present in the navigation tree).
   * @default 'visible'
   */
  sideNavStatus?: SideNavNodeStatus;
  /**
   * Optional function to get the active state. This function is called whenever the location changes.
   */
  getIsActive?: GetIsActiveFn;
  /**
   * (optional) The type of badge shown next to the item (e.g. `beta`, `techPreview`, `new`).
   */
  badgeType?: BadgeType;

  /**
   * (optional) Right-aligned notification count for the side-nav item
   * (e.g. resources with active alerts). 10,000 renders as `10k`; above as `10k+`.
   */
  notificationCount?: number;

  /**
   * (optional) Absolute href opened when the notification badge is clicked.
   */
  notificationHref?: string;

  /**
   * (optional) Right-aligned inventoried resource count (hollow badge), shown
   * beside {@link notificationCount} when both are set.
   */
  inventoryCount?: number;

  /**
   * (optional) Of {@link notificationCount}, how many resources have an active
   * alert inside a maintenance window. The side nav keeps the danger badge and
   * adds a bell-off mark plus hover copy.
   */
  maintenanceCount?: number;

  /**
   * (optional) When this node is a side-nav section, skip the horizontal rule
   * drawn under it. Defaults to showing the rule.
   */
  sideNavDivider?: boolean;
}

interface ChromeNavigationNodeCommon extends Omit<
  NodeDefinitionCommon<AppDeepLinkId, string>,
  'link' | 'cloudLink'
> {
  id: string;
  /** Path in the tree of the node */
  path: string;
}

/** @public */
/**
 * Chrome project navigation node. This is the tree definition stored in the Chrome service
 * that is generated based on the NodeDefinition below.
 * Some of the process that occurs between the 2 are:
 * - "link" prop get converted to existing ChromNavLink
 * - "path" is added to each node based on where it is located in the tree
 * - "isActive" state is set for each node if its URL matches the current location
 */
export interface ChromeProjectNavigationNode extends ChromeNavigationNodeCommon {
  /**
   * When `panelOpener`, this node opens a secondary panel instead of navigating.
   */
  renderAs?: RenderAs;
  /** App id or deeplink id */
  deepLink?: ChromeNavLink;
  /**
   * Optional children of the navigation node. Once a node has "children" defined it is
   * considered a "group" node.
   */
  children?: Array<ChromeProjectNavigationNode>;
  /**
   * Flag to indicate if the node is an "external" cloud link
   */
  isExternalLink?: boolean;
}

/**
 * @deprecated Project breadcrumb overrides remain only for compatibility fallback back navigation.
 * Declare hierarchy in the project navigation tree and pass explicit `back` configuration to
 * `AppHeader` from `@kbn/app-header`.
 * @public
 */
export interface ChromeSetProjectBreadcrumbsParams {
  absolute: boolean;
}

/** Standard nav node used outside panel-opener section lists. */
export type StandardNodeDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
  ChildrenId extends string = Id,
> = NodeDefinitionCommon<LinkId, Id> & {
  renderAs?: never;
  children?: Array<
    | StandardNodeDefinition<LinkId, ChildrenId, ChildrenId>
    | (NodeDefinitionCommon<LinkId, Id> & {
        renderAs: 'panelOpener';
        children?: Array<StandardNodeDefinition<LinkId, ChildrenId>>;
      })
  >;
};

/** Allowed only under `panelOpener.children`. */
export type PanelOpenerChildDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
> = StandardNodeDefinition<LinkId, Id, Id>;

export type RootNodePanelOpenerDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
  ChildrenId extends string = Id,
> = NodeDefinitionCommon<LinkId, Id> & {
  renderAs: 'panelOpener';
  children?: Array<PanelOpenerChildDefinition<LinkId, ChildrenId>>;
};

/** Root-level node: body/footer items. */
export type RootNodeDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
  ChildrenId extends string = Id,
> =
  | StandardNodeDefinition<LinkId, Id, ChildrenId>
  | RootNodePanelOpenerDefinition<LinkId, Id, ChildrenId>;

/**
 * @public
 *
 * A root navigation node definition with its unique id, title, path in the tree and optional
 * deep link and children.
 * This definition serves to build the full ChromeProjectNavigation.navigationTree, converting
 * "link" to "deepLink" and adding the "path" property for each node.
 */
export type NodeDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
  ChildrenId extends string = Id,
> = RootNodeDefinition<LinkId, Id, ChildrenId>;

/**
 * @public
 *
 * Definition for the complete navigation tree, including body and footer
 */
export interface NavigationTreeDefinition<
  LinkId extends AppDeepLinkId = AppDeepLinkId,
  Id extends string = string,
  ChildrenId extends string = Id,
> {
  /**
   * Main content of the navigation.
   * */
  body: Array<RootNodeDefinition<LinkId, Id, ChildrenId>>;
  /**
   * Footer content of the navigation
   * */
  footer?: Array<RootNodeDefinition<LinkId, Id, ChildrenId>>;
}

export type SideNavigationSection = keyof NavigationTreeDefinition;

/**
 * @public
 *
 * Definition for the complete navigation tree, including body and footer
 * that is used by the UI to render the navigation.
 * This interface is the result of parsing the definition above (validating, replacing "link" props
 * with their corresponding "deepLink"...)
 */
export interface NavigationTreeDefinitionUI {
  id: SolutionId;
  body: Array<ChromeProjectNavigationNode>;
  footer?: Array<ChromeProjectNavigationNode>;
}

/** Chrome-owned popover row. Not a re-export of SecondaryMenuItem. */
export interface ProjectNavigationLinkItem {
  id: string;
  href: string;
  label: string;
  badgeType?: BadgeType;
  isExternal?: boolean;
}

/** One titled supplementary list registered against a navigation target. */
export interface ProjectNavigationLinkList {
  /** Unique within the registration. Rendered ids are `${id}:${item.id}`. */
  id: string;
  title: string;
  items$: Observable<readonly ProjectNavigationLinkItem[]>;
}

/**
 * Everything one feature contributes to an existing deep link's supplementary navigation. One per
 * target. Chrome attaches the lists to primary and footer items, where they render in the hover
 * popover and in an existing side panel, but not in More.
 */
export interface ProjectNavigationLinks {
  id: string;
  target: AppDeepLinkId;
  lists: readonly ProjectNavigationLinkList[];
}

/**
 * @public
 *
 * Definition for a solution navigation in stateful Kibana.
 *
 * This definition is used to register a solution navigation in the Chrome service
 * for the side navigation evolution to align with the Serverless UX.
 */

export interface SolutionNavigationDefinition<LinkId extends AppDeepLinkId = AppDeepLinkId> {
  /** Unique id for the solution navigation. */
  id: SolutionId;
  /** Title for the solution navigation. */
  title: string;
  /** The navigation tree definition */
  navigationTree$: Observable<NavigationTreeDefinition<LinkId>>;
  /** Optional icon for the solution navigation to render in the select dropdown. */
  icon?: IconType;
  /**
   * Id of the plugin that owns this navigation tree. When provided, Core (in development builds)
   * attributes the tree's `link` references to this plugin so implicit navigation dependencies can
   * be cross-checked against the plugin's manifest (see https://github.com/elastic/kibana/issues/66682).
   */
  ownerPluginId?: string;
}

export type SolutionNavigationDefinitions = {
  [id in SolutionId]?: SolutionNavigationDefinition;
};

/**
 * Temporary helper interface while we have to maintain both the legacy side navigation
 * and the new "solution view" one. The legacy uses EuiSideNavItemType and its properties are not fully compatible
 * with the NodeDefinition. Solution teams declare their "classic" navigation using the EuiSideNavItemType.
 * Converting those to the `NodeDefinition` require some additional props.
 */
export type EuiSideNavItemTypeEnhanced<T = unknown> = Omit<EuiSideNavItemType<T>, 'items'> & {
  items?: Array<EuiSideNavItemTypeEnhanced<unknown>>;
  iconToString?: string;
  nameToString?: string;
};

/** A single user-specified move: place item `id` directly after item `afterId` (or at position 0 if `afterId` is null). */
export interface NavigationCustomizationMove {
  id: string;
  afterId: string | null;
}

/**
 * Customization configuration for navigation items, stored as a delta from the default order.
 * Resilient to nav items being added, removed, or reordered by default across releases.
 */
export interface NavigationCustomization {
  /**
   * User-specified moves applied sequentially on top of the default order.
   * Only items the user explicitly moved are recorded.
   * Moves operate on the full item list (including hidden items).
   */
  moves: NavigationCustomizationMove[];
  /** IDs of items to hide from the main navigation (moved to overflow menu). */
  hidden: AppDeepLinkId[];
}
