/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Boom from '@hapi/boom';
import { asCodeIdSchema } from '@kbn/as-code-shared-schemas';
import type { SavedObject, SavedObjectsUpdateResponse } from '@kbn/core-saved-objects-api-server';
import type { SavedObjectAccessControl } from '@kbn/core-saved-objects-common';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { ZodError } from '@kbn/zod';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { DASHBOARD_SAVED_OBJECT_TYPE } from '../../../common/constants';
import type { DashboardSavedObjectAttributes } from '../../dashboard_saved_object';
import type { CreateOptions, DashboardCreateResponseBody } from '../create';
import { create } from '../create';
import type { getDashboardStateSchema } from '../dashboard_state_schemas';
import { getDashboardCRUResponseBody } from '../get_cru_response_body';
import { transformDashboardIn } from '../transforms';
import type { DashboardRequestServices, Operation } from '../types';
import type { DashboardUpdateResponseBody } from './types';
import {
  addToHistory,
  getHistorySnapshot,
  getNextHistorySequence,
  hasContentChanged,
} from '../../change_history/utils';

export interface UpdateOptions extends Omit<CreateOptions, 'id'> {
  /** Sequence number of the history version this update restores */
  restoredFrom?: number;
}

/** Thrown before any write when the dashboard to upsert does not exist and its ID is not a valid "as code" ID. */
export class InvalidDashboardIdError extends Error {
  public readonly zodError: ZodError;

  constructor(zodError: ZodError) {
    super(zodError.message);
    this.name = 'InvalidDashboardIdError';
    this.zodError = zodError;
  }
}

/**
 * Upserts a dashboard by id — creates it if it doesn't exist, or updates it if it does.
 *
 * @remarks
 * This cannot use a simple `client.update({ upsert })` because the Saved Objects `update` API
 * does not accept `accessControl` options. To explicitly set `accessControl` on a new document,
 * or to change the access mode of an existing document, we must use `create()` and
 * `changeAccessMode()` respectively.
 *
 */
export async function update(
  services: DashboardRequestServices,
  strictValidationSchema: ReturnType<typeof getDashboardStateSchema>,
  id: string,
  updateBody: DashboardState,
  { serverTiming, spaceId, isDashboardAppRequest = false, restoredFrom }: UpdateOptions = {}
): Promise<{
  body: DashboardCreateResponseBody | DashboardUpdateResponseBody;
  operation: Operation;
}> {
  const { access_control: accessControl, ...restOfBody } = updateBody;
  const { attributes: soAttributes, references: soReferences } = transformDashboardIn(
    restOfBody,
    isDashboardAppRequest,
    serverTiming
  );

  const supportsAccessControl = services.savedObjects.typeRegistry.supportsAccessControl(
    DASHBOARD_SAVED_OBJECT_TYPE
  );

  if (accessControl?.access_mode && !supportsAccessControl) {
    throw Boom.badRequest('Dashboard does not support access control.');
  }

  let existingAccessMode: SavedObjectAccessControl['accessMode'] | undefined;

  // Determine whether the document already exists.
  let existing: SavedObject<DashboardSavedObjectAttributes> | undefined;
  try {
    existing = await services.savedObjects.client.get<DashboardSavedObjectAttributes>(
      DASHBOARD_SAVED_OBJECT_TYPE,
      id
    );
    existingAccessMode = existing.accessControl?.accessMode;
  } catch (e) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(e)) {
      throw e;
    }
  }
  // Create path
  if (!existing) {
    const idResult = asCodeIdSchema.safeParse(id);
    if (!idResult.success) {
      throw new InvalidDashboardIdError(idResult.error);
    }

    const body = await create(services, strictValidationSchema, updateBody, {
      id,
      serverTiming,
      spaceId,
      isDashboardAppRequest,
    });
    return { body, operation: 'create' };
  }

  // Update path (existing document)
  const desiredAccessMode = accessControl?.access_mode;
  const currentAccessMode = existingAccessMode ?? 'default';
  const shouldChangeAccessMode =
    desiredAccessMode !== undefined && desiredAccessMode !== currentAccessMode;

  let expectedVersion = existing.version;
  if (shouldChangeAccessMode) {
    // passing the version makes the change fail with a conflict if another save landed since `existing` was read
    const changeAccessModeResponse = await services.savedObjects.client.changeAccessMode(
      [{ type: DASHBOARD_SAVED_OBJECT_TYPE, id, version: existing.version }],
      {
        accessMode: desiredAccessMode,
      }
    );

    const [changeResult] = changeAccessModeResponse.objects;
    if (changeResult?.error) {
      throw changeResult.error;
    }

    /**
     * `changeAccessMode` updates the same saved object and advances its version, so the version
     * read earlier is stale; update the expected version
     */
    if (!changeResult?.version) {
      throw new Error('Unexpected error: changeAccessMode did not return an updated version.');
    }
    expectedVersion = changeResult.version;
  }

  // Unchanged content creates no new version. The sequence is stored with the update, so the version
  // check below rejects a concurrent save instead of letting it reuse the sequence.
  const currentSequence = existing.attributes.historySequence;
  const hasChanged = hasContentChanged(existing, {
    attributes: soAttributes,
    references: soReferences,
  });
  const newSequence = hasChanged
    ? await getNextHistorySequence({ spaceId, dashboardId: id, currentSequence })
    : undefined;
  // attributes are fully replaced, so the stored sequence must be carried over
  const updatedSequence = newSequence ?? currentSequence;

  let savedObject: SavedObjectsUpdateResponse<DashboardSavedObjectAttributes>;
  try {
    savedObject = await services.savedObjects.client.update<DashboardSavedObjectAttributes>(
      DASHBOARD_SAVED_OBJECT_TYPE,
      id,
      {
        ...soAttributes,
        ...(updatedSequence !== undefined && { historySequence: updatedSequence }),
      },
      {
        references: soReferences,
        /** perform a "full" update instead, where the provided attributes will fully replace the existing ones */
        mergeAttributes: false,
        /** optimistic concurrency control: throws a 409 if the document changed since `expectedVersion` was read */
        version: expectedVersion,
      }
    );
    const snapshot = await getHistorySnapshot({
      dashboardId: id,
      attributes: soAttributes,
      references: soReferences,
      strictValidationSchema,
    });
    if (snapshot && newSequence !== undefined) {
      const previousSnapshot = await getHistorySnapshot({
        dashboardId: id,
        attributes: existing.attributes,
        references: existing.references,
        strictValidationSchema,
      });
      await addToHistory({
        user: services.security.authc.getCurrentUser(),
        dashboardId: id,
        snapshot,
        previousSnapshot,
        spaceId,
        sequence: newSequence,
        timestamp: savedObject.updated_at ?? new Date(Date.now()).toISOString(),
        restoredFrom,
      });
    }
  } catch (e) {
    // if update failed, let's attempt to roll back the access mode change if we changed it
    if (shouldChangeAccessMode) {
      try {
        await services.savedObjects.client.changeAccessMode(
          [{ type: DASHBOARD_SAVED_OBJECT_TYPE, id }],
          {
            accessMode: currentAccessMode,
          }
        );
      } catch {
        // best-effort rollback only
      }
    }
    throw e;
  }

  const updated = await services.savedObjects.client.get<DashboardSavedObjectAttributes>(
    DASHBOARD_SAVED_OBJECT_TYPE,
    savedObject.id
  );

  return {
    body: await getDashboardCRUResponseBody(
      updated,
      'update',
      strictValidationSchema,
      isDashboardAppRequest,
      serverTiming
    ),
    operation: 'update',
  };
}
