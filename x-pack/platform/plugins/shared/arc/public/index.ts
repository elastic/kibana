/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ArcPlugin } from './plugin';

export type {
  ArcHostedAppMountParameters,
  ArcHostedAppRegistration,
  ArcHostedAppUnmount,
  ArcNavItem,
  ArcPluginSetup,
  ArcPluginStart,
  ArcResidentAppComponents,
  ArcResidentAppRegistration,
  ArcResidentNavItem,
  ArcResidentSidebarSectionProps,
} from './types';

export const plugin = (): ArcPlugin => new ArcPlugin();
