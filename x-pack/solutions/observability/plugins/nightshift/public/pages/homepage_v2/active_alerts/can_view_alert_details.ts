/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServices } from '../../../hooks/use_kibana';
import type { ActiveAlert } from './use_active_alerts';

/** The services the Universal alert details flyout needs on top of core, all present. */
export type AlertDetailsServices = StartServices &
  Required<Pick<StartServices, 'expressions' | 'spaces' | 'unifiedDocViewer'>>;

export const hasUniversalAlertDetailsServices = (
  services: StartServices
): services is AlertDetailsServices =>
  Boolean(services.expressions && services.spaces && services.unifiedDocViewer);

/**
 * Whether the alert opens in the details flyout. A classic alert only needs `http`; a Universal
 * one needs the plugins above, which a deployment may not start. Lives apart from the flyout so a
 * row can ask without loading the flyout.
 */
export const canViewAlertDetails = (
  { family }: Pick<ActiveAlert, 'family'>,
  services: StartServices
): boolean => family === 'classic' || hasUniversalAlertDetailsServices(services);
