/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';

export interface AppSideMenuPlacement {
  /** Where inline headers render: an element, `null` for in place, `undefined` to defer to Chrome. */
  portalTarget?: HTMLElement | null;
  /** Rendered before the header title while the menu is not docked. */
  leading?: ReactNode;
}

export const AppSideMenuContext = createContext<AppSideMenuPlacement | undefined>(undefined);

export const useAppSideMenuPlacement = (): AppSideMenuPlacement | undefined =>
  useContext(AppSideMenuContext);
