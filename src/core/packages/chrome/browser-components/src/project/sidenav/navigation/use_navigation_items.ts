/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { combineLatest, distinctUntilChanged, map, switchMap } from 'rxjs';
import type { SolutionId } from '@kbn/core-chrome-browser';
import { useObservable } from '@kbn/use-observable';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import { useBasePath } from '../../../shared/chrome_hooks';
import type { NavigationItems } from './to_navigation_items';
import { toNavigationItems } from './to_navigation_items';
import { joinNavigationContent, resolveLinksContent } from './resolve_navigation_content';
import { PanelStateManager } from './panel_state_manager';

export const useNavigationItems = (): (NavigationItems & { solutionId: SolutionId }) | null => {
  const chrome = useChromeService();
  const basePath = useBasePath();

  const items$ = useMemo(() => {
    const panelStateManager = new PanelStateManager(basePath.get());
    const navigation$ = chrome.project.getNavigation$();
    const registeredLinks$ = chrome.project.getRegisteredNavigationLinks$();

    const tree$ = navigation$.pipe(
      map(({ navigationTree }) => navigationTree),
      distinctUntilChanged()
    );

    const navigationItems$ = navigation$.pipe(
      map((nav) => ({
        tree: nav.navigationTree,
        solutionId: nav.solutionId,
        items: toNavigationItems(
          nav.navigationTree,
          nav.activeNodes,
          nav.overflowItemIds,
          panelStateManager
        ),
      }))
    );

    const resolvedLinks$ = combineLatest([
      tree$,
      registeredLinks$.pipe(distinctUntilChanged()),
    ]).pipe(
      switchMap(([tree, registrations]) =>
        resolveLinksContent(tree, registrations).pipe(map((resolved) => ({ tree, resolved })))
      )
    );

    return joinNavigationContent(navigationItems$, resolvedLinks$);
  }, [chrome, basePath]);

  return useObservable(items$, null);
};
