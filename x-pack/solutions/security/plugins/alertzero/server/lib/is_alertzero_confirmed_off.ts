/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/server';
import { ALERTZERO_ENABLED_SETTING_ID } from '@kbn/alertzero-common';
import { stripVersionQualifier } from '@kbn/std';

/**
 * Whether a space's AlertZero setting is known to be off, for callers that act on "off" in a way
 * that does not undo itself. Throws when the saved settings cannot be read.
 *
 * Core's settings client answers the registered default, which is off, when Elasticsearch is
 * unavailable, and its cache can lag another node's save. So an "off" answer is confirmed against
 * the saved object. The client reads first because it applies `kibana.yml` overrides and, after an
 * upgrade, creates this version's settings object from the previous version's.
 */
export const makeIsAlertZeroConfirmedOff =
  (
    { savedObjects, uiSettings }: Pick<CoreStart, 'savedObjects' | 'uiSettings'>,
    kibanaVersion: string
  ) =>
  async (spaceId: string): Promise<boolean> => {
    const savedObjectsClient = savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId);
    const settings = uiSettings.asScopedToClient(savedObjectsClient);

    if (await settings.get<boolean>(ALERTZERO_ENABLED_SETTING_ID)) {
      return false;
    }
    if (settings.isOverridden(ALERTZERO_ENABLED_SETTING_ID)) {
      return true;
    }

    const { attributes } = await savedObjectsClient.get<Record<string, unknown>>(
      'config',
      stripVersionQualifier(kibanaVersion)
    );
    return attributes[ALERTZERO_ENABLED_SETTING_ID] !== true;
  };
