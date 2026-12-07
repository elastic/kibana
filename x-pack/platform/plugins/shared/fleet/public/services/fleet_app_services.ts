/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FleetConfigType } from '../../common/types';
import type { FleetStartServices } from '../plugin';
import type { UIExtensionsStorage } from '../types';

export interface FleetAppServices {
  readonly startServices: FleetStartServices;
  readonly config: FleetConfigType;
  readonly kibanaVersion: string;
  readonly extensions: UIExtensionsStorage;
}

let appServices: FleetAppServices | undefined;

/**
 * Holds Fleet's start services, set in the plugin's `start()`.
 *
 * `FleetStartServices` is core plus all of Fleet's start dependencies, so a plugin that embeds
 * Fleet UI could not assemble it without declaring every one of them. Fleet keeps its own copy
 * here and `EmbeddedIntegrationsProvider` reads it, so hosts never have to.
 */
export const setFleetAppServices = (services: FleetAppServices): void => {
  appServices = services;
};

/** Returns Fleet's start services; throws if called before the plugin has started. */
export const getFleetAppServices = (): FleetAppServices => {
  if (!appServices) {
    throw new Error('Fleet app services are not available before the Fleet plugin has started');
  }
  return appServices;
};
