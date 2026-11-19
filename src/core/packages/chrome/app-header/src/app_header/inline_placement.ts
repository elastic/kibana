/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AppHeaderSpacing } from '@kbn/ui-app-header';
import { useInlineAppHeaderPortalTarget, useSecondaryNavHeaderToggle } from './hooks';
import { useAppSideMenuPlacement } from './app_side_menu';

interface InlinePlacement {
  /** Overrides for a header rendered in a top bar above a docked menu, which pins it. */
  overrides?: { sticky: false; spacing: AppHeaderSpacing };
  place: (header: ReactElement) => ReactElement;
}

/**
 * Renders an inline header in place, or in the top bar above a docked menu.
 */
export const useInlinePlacement = (spacing?: AppHeaderSpacing): InlinePlacement => {
  const sideMenu = useAppSideMenuPlacement();
  const chromeTarget = useInlineAppHeaderPortalTarget();
  const target = sideMenu?.portalTarget !== undefined ? sideMenu.portalTarget : chromeTarget;

  if (!target) {
    return { place: (header) => header };
  }

  return {
    overrides: { sticky: false, spacing: spacing === 'compact' ? 'compact' : 'standard' },
    place: (header) => createPortal(header, target),
  };
};

/** The control before the header title: an `AppSideMenu` toggle, or Chrome's menu toggle. */
export const useHeaderLeading = (): ReactNode => {
  const sideMenu = useAppSideMenuPlacement();
  const chromeToggle = useSecondaryNavHeaderToggle();
  return sideMenu ? sideMenu.leading : chromeToggle;
};
