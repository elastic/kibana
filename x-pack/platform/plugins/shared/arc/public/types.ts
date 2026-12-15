/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType, ReactNode } from 'react';
import type { Observable } from 'rxjs';
import type { AppDeepLink, ScopedHistory } from '@kbn/core-application-browser';
import type { ChromeBreadcrumb } from '@kbn/core-chrome-browser';

/** What Arc passes to the mount function of an app it hosts. */
export interface ArcHostedAppMountParameters {
  /** Element inside Arc's frame to render into. */
  element: HTMLElement;
  /** History scoped to the hosted app's path under Arc. */
  history: ScopedHistory;
  /** Id of the Kibana app the pages render in. The hosted app builds its links from it. */
  appId: string;
  /** Path of the hosted app inside that Kibana app, for example `/context`. */
  basePath: string;
  /** Sets the breadcrumbs below Arc's root crumb. The hosted app passes its own trail. */
  setBreadcrumbs: (breadcrumbs: ChromeBreadcrumb[]) => void;
}

export type ArcHostedAppUnmount = () => void;

/** An app whose pages render inside Arc's frame, under `/app/arc/{id}`. */
export interface ArcHostedAppRegistration {
  /** Path segment under Arc. It cannot be a segment the resident app routes itself. */
  id: string;
  title: string;
  /** EUI icon shown beside the title in the sidebar's nav list. */
  icon?: string;
  /** Extra terms that find the app in global search. */
  keywords?: string[];
  /**
   * Whether the current user can open the app right now. Arc's route, nav item and search
   * entry follow it, so the hosted app keeps ownership of its own access rule.
   */
  isAvailable$: Observable<boolean>;
  mount: (
    params: ArcHostedAppMountParameters
  ) => ArcHostedAppUnmount | Promise<ArcHostedAppUnmount>;
}

/** A hosted app's entry in the sidebar's nav list. */
export interface ArcNavItem {
  id: string;
  label: string;
  /** Path inside the Arc app, for example `/context`. */
  path: string;
  icon?: string;
}

/** A nav item of the resident app. Arc draws it above the hosted apps' items. */
export interface ArcResidentNavItem extends ArcNavItem {
  /** Whether the item is active on a path. Without it, Arc matches the path prefix. */
  isActive?: (pathname: string) => boolean;
}

export interface ArcResidentSidebarSectionProps {
  isCollapsed: boolean;
}

/** What the resident app hands Arc to render in Arc's own React tree. */
export interface ArcResidentAppComponents {
  /** Rendered around Arc's frame, inside Arc's router. Holds what the sidebar and the pages share. */
  Provider: ComponentType<{ children: ReactNode }>;
  /** Top of the sidebar, beside Arc's collapse toggle. Not shown while collapsed. */
  SidebarHeader?: ComponentType;
  /** Below Arc's nav list. It stays mounted while the sidebar is collapsed. */
  SidebarSection: ComponentType<ArcResidentSidebarSectionProps>;
  navItems: readonly ArcResidentNavItem[];
  /** Rendered in the page area for every path no hosted app owns, the root included. */
  Routes: ComponentType;
  /** Called after Arc has unmounted. */
  dispose: () => void;
}

/** The app whose state lives as long as Arc is open and whose pages own the root path. */
export interface ArcResidentAppRegistration {
  id: string;
  /** Top-level path segments the app routes itself, so a hosted app cannot take one. */
  pathSegments: readonly string[];
  /**
   * Whether the current user can use the app. When they cannot, Arc does not load it: the frame
   * shows the nav list alone and the root path opens the first hosted app.
   */
  isAvailable$: Observable<boolean>;
  /** The app's entries in global search. */
  deepLinks$?: Observable<AppDeepLink[]>;
  load: (params: { history: ScopedHistory }) => Promise<ArcResidentAppComponents>;
}

/** Read side of the hosted apps registry. */
export interface ArcHostedAppsSource {
  getApps: () => readonly ArcHostedAppRegistration[];
  getApps$: () => Observable<readonly ArcHostedAppRegistration[]>;
  getAvailableApps$: () => Observable<readonly ArcHostedAppRegistration[]>;
}

export type ArcPluginSetup = Record<string, never>;

export interface ArcPluginStart {
  /** Registers the one app that renders in Arc's own tree. Call it from `start`. */
  registerResidentApp: (registration: ArcResidentAppRegistration) => void;
  /** Registers an app Arc mounts under its own path segment. Call it from `start`. */
  registerHostedApp: (registration: ArcHostedAppRegistration) => void;
}
