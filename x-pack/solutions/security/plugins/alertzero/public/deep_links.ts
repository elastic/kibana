/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppDeepLink, Capabilities } from '@kbn/core/public';
import { SecurityPageName } from '@kbn/deeplinks-security';
// Page-load critical: this module is reachable synchronously from `plugin.ts`, so it must not import
// from `pages/**`. Every title it needs lives in the chrome translations module for that reason.
import * as i18n from './components/app_chrome/translations';
import { HUNT_LIBRARY_PATH } from './pages/hunt_library/paths';

/**
 * Deep links for Security solution nav, Classic nav + global search (Discover + Dashboards are owned elsewhere).
 *
 * Ids are `SecurityPageName` values so the solution navigation can reference the same registry the
 * rest of Security uses, via `alertZeroLink()`.
 *
 * @param capabilities Optional Kibana capabilities object. When absent (e.g. at setup time before
 * capabilities are resolved) all links are included. When present, links guarded by a specific
 * capability are omitted when that capability is false. The escalations link requires
 * `capabilities.agenticInvestigations.showEscalations`.
 */
export const getAlertZeroDeepLinks = (capabilities?: Capabilities): AppDeepLink[] => {
  const showEscalations =
    capabilities === undefined || capabilities.agenticInvestigations?.showEscalations !== false;

  return [
    {
      // The Classic nav highlights a link only when its id is the current app id, so the app link
      // would stay highlighted on every AlertZero page. Like Security's own entries, the Classic nav
      // lists AlertZero's pages as deep links instead. The app link covers the other surfaces.
      id: SecurityPageName.alertZeroHome,
      title: i18n.BRAND_TITLE,
      path: '/',
      // Above every Security entry in the Classic nav (1–13), followed by Escalations and Watches.
      order: -3,
      visibleIn: ['classicSideNav'],
    },
    ...(showEscalations
      ? [
          {
            id: SecurityPageName.alertZeroEscalations,
            title: i18n.NAV_ESCALATIONS,
            path: '/escalations',
            order: -2,
            visibleIn: [
              'globalSearch',
              'classicSideNav',
              'projectSideNav',
            ] as AppDeepLink['visibleIn'],
          },
        ]
      : []),
    {
      id: SecurityPageName.alertZeroWatches,
      title: i18n.NAV_WATCHES,
      path: '/watches',
      order: -1,
      visibleIn: ['globalSearch', 'classicSideNav', 'projectSideNav'],
    },
    {
      id: SecurityPageName.alertZeroHuntLibrary,
      title: i18n.NAV_HUNT_LIBRARY,
      path: HUNT_LIBRARY_PATH,
      // Reachable from the Watches subnav; searchable, but not its own sidebar entry.
      visibleIn: ['globalSearch'],
    },
  ];
};
