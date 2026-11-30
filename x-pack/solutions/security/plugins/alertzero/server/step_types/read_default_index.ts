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
  /**
   * The setting's value for the space, as core's settings client reports it. `undefined` when a
   * fresh read of the saved settings contradicts it, so the value cannot be trusted at all: core
   * answers from a cache shared by requests, which another Kibana node's save can leave stale, and
   * ignores a saved value that fails the setting's schema. Searching those patterns could read
   * clusters the space has since excluded.
   */
  value: unknown;
  /**
   * False when `value` may not be what the space saved: the saved settings could not be read, or
   * the value could not be verified. Remote clusters the space names may then be missing from the
   * search, which is not the same as a data view that names none.
   */
  readable: boolean;
}

/**
 * Reads `securitySolution:defaultIndex` for the space of `request`, as the request's user, and says
 * whether `value` can be trusted to be what the space saved.
 *
 * The value always comes from core's settings client. It applies `kibana.yml` overrides, ignores a
 * saved value that fails the registered schema, and on the first read after an upgrade creates the
 * space's settings object from the previous version's, so reading the saved object directly would
 * find it missing. But the client also answers the built-in defaults, without throwing, when the
 * settings saved object returns 403 or Elasticsearch is unavailable, which looks like a data view
 * that names no remote cluster.
 *
 * So the saved object is read once more, after the client has read it, and kept honest:
 * - An error other than not-found is an unreadable read; the client's value is kept, since nothing
 *   contradicts it.
 * - A saved value that differs from the one the client reported, or no saved value while the client
 *   reported something other than the registered default, means the client did not use the saved
 *   value: it was stale, it failed the schema, or its read failed. The client's value is then
 *   dropped, so the search stays local, and the read is reported unreadable.
 * - A missing settings object is the defaults, or the previous version's settings that the client
 *   read but could not write into a new object, which a read-only identity cannot create. The
 *   client's value is kept as a complete read.
 * A value set in `kibana.yml` needs no saved read.
 *
 * The saved object has the Kibana version, without its qualifier, as its id, the way core names it:
 * a snapshot build `9.7.0-SNAPSHOT` reads `9.7.0`.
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
    const value = await uiSettings.get<unknown>(SECURITY_SOLUTION_DEFAULT_INDEX_ID);
    if (uiSettings.isOverridden(SECURITY_SOLUTION_DEFAULT_INDEX_ID)) return { value, readable: true };

    try {
      const { attributes } = await savedObjectsClient.get<Record<string, unknown>>(
        'config',
        stripVersionQualifier(kibanaVersion)
      );
      const saved = attributes?.[SECURITY_SOLUTION_DEFAULT_INDEX_ID];
      // A reset setting is stored as `null`, and an unset one is absent: both are the default.
      const expected =
        saved === undefined || saved === null
          ? uiSettings.getRegistered()[SECURITY_SOLUTION_DEFAULT_INDEX_ID]?.value
          : saved;
      return JSON.stringify(expected) === JSON.stringify(value)
        ? { value, readable: true }
        : { value: undefined, readable: false };
    } catch (error) {
      return { value, readable: SavedObjectsErrorHelpers.isNotFoundError(error) };
    }
  };
