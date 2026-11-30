/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SECURITY_SOLUTION_DEFAULT_INDEX_ID } from '@kbn/management-settings-ids';
import { stripVersionQualifier } from '@kbn/std';

export interface DefaultIndexRead {
  /** The setting's value for the space. The built-in default when the saved settings were unreadable. */
  value: unknown;
  /**
   * False when the space's saved settings could not be read. Core's settings client answers a 403
   * or an unavailable Elasticsearch with the built-in defaults, so `value` then looks like a data
   * view that names no remote cluster, which it may not.
   */
  readable: boolean;
}

/**
 * Reads `securitySolution:defaultIndex` for the space of `request`, as the request's user, and says
 * whether the saved settings could be read.
 *
 * `uiSettings.get` returns the built-in defaults instead of throwing when the settings saved object
 * answers 403 or Elasticsearch is unavailable, so it cannot tell a failed read from an unset value.
 * The saved object is read here directly, with its errors kept, and the value and `readable` both
 * come from that one read: a value from one read and a flag from another could disagree after a
 * transient failure. A value the saved object does not hold, or no saved settings for the space, is
 * the registered default, which is a complete read. A value set in `kibana.yml` needs no saved read.
 *
 * The settings saved object has the Kibana version, without its qualifier, as its id, the way core
 * names it: a snapshot build `9.7.0-SNAPSHOT` reads `9.7.0`. Reading the wrong id would be a
 * not-found, which this helper takes for an unset value.
 *
 * `CoreStart` is read through a getter because step definitions register during `setup` while the
 * scoped clients only exist after `start`; the getter throws before then.
 */
export const makeReadDefaultIndex =
  (getCoreStart: () => CoreStart, kibanaVersion: string) =>
  async (request: KibanaRequest): Promise<DefaultIndexRead> => {
    const coreStart = getCoreStart();
    const savedObjectsClient = coreStart.savedObjects.getScopedClient(request);
    const uiSettings = coreStart.uiSettings.asScopedToClient(savedObjectsClient);
    if (uiSettings.isOverridden(SECURITY_SOLUTION_DEFAULT_INDEX_ID)) {
      return {
        value: await uiSettings.get<unknown>(SECURITY_SOLUTION_DEFAULT_INDEX_ID),
        readable: true,
      };
    }
    const registeredDefault =
      uiSettings.getRegistered()[SECURITY_SOLUTION_DEFAULT_INDEX_ID]?.value;

    try {
      const { attributes } = await savedObjectsClient.get<Record<string, unknown>>(
        'config',
        stripVersionQualifier(kibanaVersion)
      );
      // A reset setting is stored as `null`, and an unset one is absent: both are the default.
      return {
        value: attributes?.[SECURITY_SOLUTION_DEFAULT_INDEX_ID] ?? registeredDefault,
        readable: true,
      };
    } catch (error) {
      return { value: registeredDefault, readable: SavedObjectsErrorHelpers.isNotFoundError(error) };
    }
  };
