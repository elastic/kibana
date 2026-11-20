/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  AppDeepLinkId,
  ChromeProjectNavigationNode,
  NavigationTreeDefinitionUI,
  ProjectNavigationLinkItem,
  ProjectNavigationLinkList,
  ProjectNavigationLinks,
  SolutionId,
} from '@kbn/core-chrome-browser';
import type { MenuItem, SecondaryMenuItem } from '@kbn/ui-side-navigation/types';
import { catchError, combineLatest, map, of, startWith, type Observable } from 'rxjs';
import type { NavigationItems } from './to_navigation_items';

interface ResolvedLinkList {
  id: string;
  title: string;
  items: SecondaryMenuItem[];
  emptyState?: ProjectNavigationLinkList['emptyState'];
}

export interface ResolvedLinksPlacement {
  nodeId: string;
  lists: ResolvedLinkList[];
}

export interface NavigationItemsSnapshot {
  tree: NavigationTreeDefinitionUI;
  solutionId: SolutionId;
  items: NavigationItems;
}

export interface ResolvedLinksSnapshot {
  tree: NavigationTreeDefinitionUI;
  resolved: readonly ResolvedLinksPlacement[];
}

const toSecondaryMenuItem = (
  listId: string,
  item: ProjectNavigationLinkItem
): SecondaryMenuItem => ({
  id: `${listId}:${item.id}`,
  href: item.href,
  label: item.label,
  badgeType: item.badgeType,
  isExternal: item.isExternal,
  iconType: item.iconType,
  action: item.action,
});

const walkNodes = (
  nodes: ChromeProjectNavigationNode[] | undefined,
  visit: (node: ChromeProjectNavigationNode, panelOpener?: ChromeProjectNavigationNode) => void,
  panelOpener?: ChromeProjectNavigationNode
): void => {
  for (const node of nodes ?? []) {
    visit(node, panelOpener);
    walkNodes(node.children, visit, node.renderAs === 'panelOpener' ? node : panelOpener);
  }
};

/** Ids of the items that show `target`: the node itself, or the panel opener it sits under. */
const findMatchingNodeIds = (tree: NavigationTreeDefinitionUI, target: AppDeepLinkId): string[] => {
  const ids = new Set<string>();
  walkNodes([...tree.body, ...(tree.footer ?? [])], (node, panelOpener) => {
    if (node.deepLink?.id === target) {
      ids.add(panelOpener?.id ?? node.id);
    }
  });
  return [...ids];
};

const resolveList = (list: ProjectNavigationLinkList): Observable<ResolvedLinkList> =>
  list.items$.pipe(
    startWith([] as readonly ProjectNavigationLinkItem[]),
    catchError(() => of([] as readonly ProjectNavigationLinkItem[])),
    map((items) => ({
      id: list.id,
      title: list.title,
      items: items.map((item) => toSecondaryMenuItem(list.id, item)),
      emptyState: list.emptyState,
    }))
  );

const resolvePlacement = (
  registration: ProjectNavigationLinks,
  nodeId: string
): Observable<ResolvedLinksPlacement> => {
  if (registration.lists.length === 0) {
    return of({ nodeId, lists: [] });
  }

  return combineLatest(registration.lists.map(resolveList)).pipe(
    map((lists) => ({
      nodeId,
      lists: lists.filter((list) => list.items.length > 0 || Boolean(list.emptyState)),
    }))
  );
};

export const resolveLinksContent = (
  tree: NavigationTreeDefinitionUI,
  registrations: readonly ProjectNavigationLinks[]
): Observable<readonly ResolvedLinksPlacement[]> => {
  if (!tree?.body) {
    return of([]);
  }
  const placements = registrations.flatMap((registration) =>
    findMatchingNodeIds(tree, registration.target).map((nodeId) => ({ registration, nodeId }))
  );

  if (placements.length === 0) {
    return of([]);
  }

  return combineLatest(
    placements.map(({ registration, nodeId }) => resolvePlacement(registration, nodeId))
  ).pipe(map((resolved) => resolved.filter((placement) => placement.lists.length > 0)));
};

export const attachSupplementarySections = (
  navigationItems: NavigationItems,
  resolved: readonly ResolvedLinksPlacement[]
): NavigationItems => {
  if (resolved.length === 0) {
    return navigationItems;
  }

  const byNodeId = new Map<string, ResolvedLinksPlacement>();
  for (const placement of resolved) {
    byNodeId.set(placement.nodeId, placement);
  }

  const attach = (item: MenuItem): MenuItem => {
    const placement = byNodeId.get(item.id);
    if (!placement) {
      return item;
    }

    const resolvedSections = placement.lists.map((list) => ({
      id: list.id,
      label: list.title,
      items: list.items,
      isPaginated: true,
      emptyState: list.emptyState,
    }));

    // Keep supplementary content separate from structural sections so it can appear
    // in the popover and side panel without appearing in More.
    return {
      ...item,
      supplementarySections: resolvedSections,
    };
  };

  return {
    ...navigationItems,
    navItems: {
      primaryItems: navigationItems.navItems.primaryItems.map(attach),
      // More retains structural sections only. Supplementary sections are not rendered there.
      overflowItems: navigationItems.navItems.overflowItems,
      footerItems: navigationItems.navItems.footerItems.map(attach),
    },
  };
};

/**
 * Attach resolved lists onto already-converted menu items.
 * Same tree → attach. Different tree (stale placements while resolve restarts) → no lists.
 */
export const joinNavigationContent = (
  navigationItems$: Observable<NavigationItemsSnapshot>,
  resolvedLinks$: Observable<ResolvedLinksSnapshot>
): Observable<NavigationItems & { solutionId: SolutionId }> =>
  combineLatest([navigationItems$, resolvedLinks$]).pipe(
    map(([nav, links]) => ({
      ...attachSupplementarySections(nav.items, nav.tree === links.tree ? links.resolved : []),
      solutionId: nav.solutionId,
    }))
  );
