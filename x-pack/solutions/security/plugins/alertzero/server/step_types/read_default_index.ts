/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, IUiSettingsClient, KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SECURITY_SOLUTION_DEFAULT_INDEX_ID } from '@kbn/management-settings-ids';
import { stripVersionQualifier } from '@kbn/std';

/** Whether core's schema check for the setting accepts `value`. An error from it is not accepted. */
const isAccepted = async (
  uiSettings: Pick<IUiSettingsClient, 'validate'>,
  value: unknown
): Promise<boolean> => {
  try {
    return (await uiSettings.validate(SECURITY_SOLUTION_DEFAULT_INDEX_ID, value)).valid;
  } catch {
    return false;
  }
};

export interface DefaultIndexRead {
  /**
   * The setting's value for the space. Core's settings client reports it from a cache shared by
   * requests, which another Kibana node's save can leave stale, so when a fresh read of the saved
   * settings disagrees the fresh value is used if core's own schema check accepts it, and the
   * registered default for a reset. `undefined` when the fresh value is not accepted, so no stale or
   * ignored list is searched: it could read clusters the space has since excluded.
   */
  value: unknown;
  /**
   * False when `value` may not be what the space saved: the saved settings could not be read, or
   * the saved value could not be validated. Remote clusters the space names may then be missing
   * from the search, which is not the same as a data view that names none.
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
 *   value: it was stale, it failed the schema, or its read failed. A reset or absent saved value
 *   is the registered default, and a saved value that core's `uiSettings.validate` accepts is used
 *   as read. That is the registered schema, with or without the validations flag, the check core
 *   applies when it reads saved values. A saved value it does not accept is what the client
 *   ignored, so the client's value is dropped, the search stays local, and the read is reported
 *   unreadable.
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
    if (uiSettings.isOverridden(SECURITY_SOLUTION_DEFAULT_INDEX_ID))
      return { value, readable: true };

    try {
      const { attributes } = await savedObjectsClient.get<Record<string, unknown>>(
        'config',
        stripVersionQualifier(kibanaVersion)
      );
      const saved = attributes?.[SECURITY_SOLUTION_DEFAULT_INDEX_ID];
      // A reset setting is stored as `null`, and an unset one is absent: both are the default.
      const isReset = saved === undefined || saved === null;
      const expected = isReset
        ? uiSettings.getRegistered()[SECURITY_SOLUTION_DEFAULT_INDEX_ID]?.value
        : saved;
      if (JSON.stringify(expected) === JSON.stringify(value)) return { value, readable: true };
      // The client's value is stale, or it ignored the saved one. The saved value is the current
      // one, so it is used when it validates, and so is the default for a reset.
      if (isReset || (await isAccepted(uiSettings, saved)))
        return { value: expected, readable: true };
      return { value: undefined, readable: false };
    } catch (error) {
      return { value, readable: SavedObjectsErrorHelpers.isNotFoundError(error) };
    }
  };
