/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Query } from '@kbn/es-query';
import type { Observable } from 'rxjs';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type {
  AppDeepLinkId,
  NavigationTreeDefinition,
  SolutionId,
  SolutionNavigationDefinition,
  ProjectNavigationLinks,
} from '@kbn/core-chrome-browser';
import type { CloudSetup, CloudStart } from '@kbn/cloud-plugin/public';
import type { SpacesPluginSetup, SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { SecurityPluginStart } from '@kbn/security-plugin/public';
import type {
  TopNavMenuProps,
  TopNavMenuExtensionsRegistrySetup,
  createTopNav,
} from './top_nav_menu';
import type { RegisteredTopNavMenuData } from './top_nav_menu/top_nav_menu_data';
import type {
  HideItemByDefaultResult,
  RestoreItemHiddenByDefaultResult,
} from './navigation_customization';

export interface NavigationPublicSetup {
  /**
   * @deprecated Use AppMenu from "@kbn/core-chrome-app-menu" instead
   */
  registerMenuItem: TopNavMenuExtensionsRegistrySetup['register'];
}

export type SolutionNavigation = SolutionNavigationDefinition;
export type AddSolutionNavigationArg = SolutionNavigation;

export interface NavigationPublicStart {
  ui: {
    /**
     * @deprecated Use AppMenu from "@kbn/core-chrome-app-menu" instead
     */
    TopNavMenu: (props: TopNavMenuProps<Query>) => React.ReactElement;
    /**
     * @deprecated Use AppMenu from "@kbn/core-chrome-app-menu" instead
     */
    AggregateQueryTopNavMenu: (props: TopNavMenuProps<AggregateQuery>) => React.ReactElement;
    /**
     * @deprecated Use AppMenu from "@kbn/core-chrome-app-menu" instead
     */
    createTopNavWithCustomContext: (
      customUnifiedSearch?: UnifiedSearchPublicPluginStart,
      customExtensions?: RegisteredTopNavMenuData[]
    ) => ReturnType<typeof createTopNav>;
  };
  /** Add a solution navigation to the header nav switcher. */
  addSolutionNavigation: (solutionNavigationAgg: AddSolutionNavigationArg) => void;
  /** Flag to indicate if the solution navigation is enabled.*/
  isSolutionNavEnabled$: Observable<boolean>;
  /**
   * Registers a solution's navigation tree as the active project navigation source.
   * This is the single entry point into core's project navigation for serverless
   * solution plugins, guaranteeing that customization is seeded before the nav
   * source is registered.
   */
  initNavigation: <LinkId extends AppDeepLinkId = AppDeepLinkId>(
    id: SolutionId,
    navigationTree$: Observable<NavigationTreeDefinition<LinkId>>,
    /**
     * Id of the plugin that owns this navigation tree. When provided, Core attributes the tree's
     * `link` references to this plugin for the navigation-dependency enforcement test
     * (see https://github.com/elastic/kibana/issues/66682).
     */
    ownerPluginId?: string
  ) => void;
  /**
   * Attach supplementary lists to an existing project-nav deep link.
   * Plugins provide data; chrome renders it. One registration per target. The lists render in
   * primary and footer hover popovers and, for panel openers, the existing side panel. They do
   * not create a side panel or render in More.
   */
  registerNavigationLinks: (links: ProjectNavigationLinks) => void;
  /**
   * Moves a top-level nav item (by its `id`, or its `link` when it has no `id`) under More for
   * the current user, once per space, through their navigation customization.
   * Resolves `skipped` when it already ran for this item, when the user already moved or hid it,
   * for users without user storage, and when the active nav can't be customized (classic nav).
   * Rejects when saving fails; a later call retries.
   * The caller tells the user, for example with a toast linking to `openCustomizeNavigation`.
   */
  hideItemByDefault: (id: string) => Promise<HideItemByDefaultResult>;
  /**
   * Whether `hideItemByDefault` already ran for this item in this space, for this user. Lets a
   * caller skip its own costly checks before calling it again. Synchronous, no request.
   */
  isItemHiddenByDefault: (id: string) => boolean;
  /**
   * Undoes `hideItemByDefault` for an item once the reason to hide it is gone: shows it again if
   * `hideItemByDefault` hid it and the user hasn't brought it back, keeping the rest of their
   * customization, and forgets the item so a later `hideItemByDefault` runs again. An item the
   * user already brought back, or placed themselves, stays theirs: a later hide leaves it alone.
   * Resolves `skipped` when there was nothing to show again, and where the nav can't be customized.
   */
  restoreItemHiddenByDefault: (id: string) => Promise<RestoreItemHiddenByDefaultResult>;
  /**
   * Opens the "Customize navigation" modal, where users can show hidden items again.
   * Does nothing when the active nav can't be customized.
   */
  openCustomizeNavigation: () => void;
}

export interface NavigationPublicSetupDependencies {
  cloud?: CloudSetup;
  spaces?: SpacesPluginSetup;
}

export interface NavigationPublicStartDependencies {
  unifiedSearch: UnifiedSearchPublicPluginStart;
  cloud?: CloudStart;
  spaces?: SpacesPluginStart;
  security?: SecurityPluginStart;
}

export type SolutionType = 'es' | 'oblt' | 'security' | 'analytics';
