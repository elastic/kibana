/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers, SavedObjectsUtils } from '@kbn/core/server';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import type { WorkflowFormAttributes } from './form_saved_object';
import type { WorkflowFormRef } from './form_secret';
import type { WorkflowFormDto } from './types';
import { WorkflowFormNotFoundError } from './workflow_form_not_found_error';

export const namespaceOf = (spaceId: string): string | undefined =>
  SavedObjectsUtils.namespaceStringToId(spaceId);

/** A form is online when it is enabled, has an access level, and Kibana has an encryption key. */
export const isFormOnline = (
  attributes: Pick<WorkflowFormAttributes, 'access' | 'enabled'>,
  canEncrypt: boolean
): boolean => canEncrypt && attributes.enabled && attributes.access != null;

/** Reads a form of the space by its saved object id, or returns `undefined` when it does not exist. */
export const getFormOrUndefined = async (
  client: SavedObjectsClientContract,
  spaceId: string,
  formObjectId: string
): Promise<SavedObject<WorkflowFormAttributes> | undefined> => {
  try {
    return await client.get<WorkflowFormAttributes>(WORKFLOW_FORM_SAVED_OBJECT_TYPE, formObjectId, {
      namespace: namespaceOf(spaceId),
    });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};

export const toFormDto = (
  {
    attributes,
    created_at: createdAt,
    created_by: createdBy,
    updated_at: updatedAt,
    updated_by: updatedBy,
  }: Pick<
    SavedObject<WorkflowFormAttributes>,
    'attributes' | 'created_at' | 'created_by' | 'updated_at' | 'updated_by'
  >,
  canEncrypt: boolean
): WorkflowFormDto => {
  const { workflowId, formId, access, enabled } = attributes;
  return {
    workflowId,
    formId,
    access,
    enabled,
    online: isFormOnline(attributes, canEncrypt),
    createdAt,
    createdBy,
    updatedAt,
    updatedBy,
  };
};

/** Maps a saved object not-found error to a form not-found error. */
export const toFormError = (error: unknown, ref: WorkflowFormRef): unknown =>
  error instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(error)
    ? new WorkflowFormNotFoundError(ref.formId, ref.workflowId)
    : error;
