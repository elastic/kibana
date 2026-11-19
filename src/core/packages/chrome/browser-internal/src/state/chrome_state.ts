/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import type { Observable } from 'rxjs';
import type { InternalApplicationStart } from '@kbn/core-application-browser-internal';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import type {
  ChromeBadge,
  ChromeBreadcrumb,
  ChromeBreadcrumbsAppendExtension,
  ChromeBreadcrumbsBadge,
  ChromeGlobalHelpExtensionMenuLink,
  ChromeHelpExtension,
  ChromeHelpMenuLink,
  ChromeAiButton,
  ChromeNewsfeedHandler,
  GlobalSearchConfig,
  ChromeNavLink,
  ChromeUserBanner,
  ChromeAppHeaderConfig,
} from '@kbn/core-chrome-browser';
import type { InlineAppHeaderState } from '@kbn/core-chrome-browser-internal-types';
import type { AppMenuConfig } from '@kbn/app-menu';

import {
  createState,
  createArrayState,
  createPersistedState,
  type State,
  type ArrayState,
} from './state_helpers';
import { createBreadcrumbsState } from './breadcrumbs_state';
import { createVisibilityState, type VisibilityState } from './visibility_state';
import { createChromeStyleState, type ChromeStyleState } from './chrome_style_state';

const IS_SIDENAV_COLLAPSED_KEY = 'core.chrome.isSideNavCollapsed';
const IS_SECONDARY_NAV_PINNED_KEY = 'core.chrome.isSecondaryNavPinned';
const INITIAL_SIDENAV_WIDTH = 0;

export interface ChromeState {
  /** Visibility management */
  visibility: VisibilityState;

  /** Chrome style */
  style: ChromeStyleState;

  /** Side navigation state */
  sideNav: {
    collapsed: State<boolean>;
    width: State<number>;
  };

  /** Secondary menu rendered in the application panel */
  secondaryNav: {
    pinned: State<boolean>;
    docked: State<boolean>;
    canDock: State<boolean>;
    appMenuCount: State<number>;
    dockTarget: State<HTMLElement | null>;
    headerToggle: State<ReactNode>;
  };

  /** Breadcrumbs state (includes legacy badge from setBadge()) */
  breadcrumbs: {
    classic: ArrayState<ChromeBreadcrumb>;
    appendExtensions: ArrayState<ChromeBreadcrumbsAppendExtension>;
    badges: ArrayState<ChromeBreadcrumbsBadge>;
    legacyBadge: State<ChromeBadge | undefined>;
    appendExtensionsWithBadges$: Observable<ChromeBreadcrumbsAppendExtension[]>;
  };

  /** UI elements */
  headerBanner: State<ChromeUserBanner | undefined>;
  globalFooter: State<ReactNode>;
  aiButton: State<ReadonlySet<ChromeAiButton>>;
  globalSearch: State<GlobalSearchConfig | undefined>;
  customNavLink: State<ChromeNavLink | undefined>;
  appMenu: State<AppMenuConfig | undefined>;
  contextSwitcher: State<ReactNode>;
  projectPicker: State<ReactNode>;
  subscriptionBadge: State<ReactNode>;
  inlineAppHeader: State<InlineAppHeaderState | undefined>;
  inlineAppHeaderOwnerId: number;
  inlineAppHeaderPortalTarget: State<HTMLElement | null>;
  appHeader: State<ChromeAppHeaderConfig | undefined>;
  userMenu: State<ReactNode>;

  /** Help system */
  help: {
    extension: State<ChromeHelpExtension | undefined>;
    supportUrl: State<string>;
    globalMenuLinks: ArrayState<ChromeGlobalHelpExtensionMenuLink>;
    menuLinks: State<ChromeHelpMenuLink[]>;
  };

  /** Feedback handler registered by the feedback plugin */
  feedbackHandler: State<(() => void) | undefined>;

  /** Newsfeed handler registered by the newsfeed plugin */
  newsfeedHandler: State<ChromeNewsfeedHandler | undefined>;
}

export interface ChromeStateDeps {
  application: InternalApplicationStart;
  docLinks: DocLinksStart;
}

/** Creates all chrome state in one place */
export function createChromeState({ application, docLinks }: ChromeStateDeps): ChromeState {
  // Create headerBanner first (needed by body classes)
  const headerBanner = createState<ChromeUserBanner | undefined>(undefined);

  // Visibility
  const visibility = createVisibilityState({ application });

  // Style
  const style = createChromeStyleState();

  // Side Nav
  const sideNavCollapsed = createPersistedState(IS_SIDENAV_COLLAPSED_KEY, false);
  const sideNavWidth = createState<number>(INITIAL_SIDENAV_WIDTH);
  const secondaryNavPinned = createPersistedState(IS_SECONDARY_NAV_PINNED_KEY, true);
  const secondaryNavDocked = createState<boolean>(false);
  const secondaryNavHeaderToggle = createState<ReactNode>(null);

  // Breadcrumbs (legacyBadge powers setBadge() -> breadcrumbs badge pipeline)
  const {
    breadcrumbs,
    breadcrumbsAppendExtensions,
    breadcrumbsBadges,
    legacyBadge,
    breadcrumbsAppendExtensionsWithBadges$,
  } = createBreadcrumbsState();

  // UI Elements (per-app reset handled in setupAppChangeHandler)
  const appMenu = createState<AppMenuConfig | undefined>(undefined);

  // UI Elements (not reset on app change)
  const globalFooter = createState<ReactNode>(null);
  const aiButton = createState<ReadonlySet<ChromeAiButton>>(new Set());
  const globalSearch = createState<GlobalSearchConfig | undefined>(undefined);
  const customNavLink = createState<ChromeNavLink | undefined>(undefined);
  const contextSwitcher = createState<ReactNode>(null);
  const projectPicker = createState<ReactNode>(null);
  const subscriptionBadge = createState<ReactNode>(null);
  const inlineAppHeader = createState<InlineAppHeaderState | undefined>(undefined);
  const appHeader = createState<ChromeAppHeaderConfig | undefined>(undefined);
  const userMenu = createState<ReactNode>(null);

  // Help System
  const helpExtension = createState<ChromeHelpExtension | undefined>(undefined);
  const helpSupportUrl = createState<string>(docLinks.links.kibana.askElastic);
  const globalHelpMenuLinks = createArrayState<ChromeGlobalHelpExtensionMenuLink>();
  const helpMenuLinks = createState<ChromeHelpMenuLink[]>([]);

  // Feedback
  const feedbackHandler = createState<(() => void) | undefined>(undefined);

  // Newsfeed
  const newsfeedHandler = createState<ChromeNewsfeedHandler | undefined>(undefined);

  return {
    visibility,
    style,
    sideNav: {
      collapsed: sideNavCollapsed,
      width: sideNavWidth,
    },
    secondaryNav: {
      pinned: secondaryNavPinned,
      docked: secondaryNavDocked,
      canDock: createState<boolean>(false),
      appMenuCount: createState<number>(0),
      dockTarget: createState<HTMLElement | null>(null),
      headerToggle: secondaryNavHeaderToggle,
    },
    breadcrumbs: {
      classic: breadcrumbs,
      appendExtensions: breadcrumbsAppendExtensions,
      badges: breadcrumbsBadges,
      legacyBadge,
      appendExtensionsWithBadges$: breadcrumbsAppendExtensionsWithBadges$,
    },
    headerBanner,
    globalFooter,
    aiButton,
    globalSearch,
    customNavLink,
    appMenu,
    inlineAppHeader,
    inlineAppHeaderOwnerId: 0,
    inlineAppHeaderPortalTarget: createState<HTMLElement | null>(null),
    appHeader,
    help: {
      extension: helpExtension,
      supportUrl: helpSupportUrl,
      globalMenuLinks: globalHelpMenuLinks,
      menuLinks: helpMenuLinks,
    },
    contextSwitcher,
    projectPicker,
    subscriptionBadge,
    userMenu,
    feedbackHandler,
    newsfeedHandler,
  };
}
