/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 as uuidv5 } from 'uuid';
import { schema } from '@kbn/config-schema';
import type { TypeOf } from '@kbn/config-schema';
import type {
  SavedObjectsClientContract,
  SavedObjectsServiceSetup,
  SavedObjectsUpdateOptions,
  SavedObjectsUpdateResponse,
} from '@kbn/core/server';
import type { EncryptedSavedObjectsPluginSetup } from '@kbn/encrypted-saved-objects-plugin/server';
import type { WorkflowFormRef } from './form_secret';

export const WORKFLOW_FORM_SAVED_OBJECT_TYPE = 'workflow-form';

/** The access levels a form supports. Others (login, public) come later. */
export const WORKFLOW_FORM_ACCESS_LEVELS = ['secret_link'] as const;
export type WorkflowFormAccessLevel = (typeof WORKFLOW_FORM_ACCESS_LEVELS)[number];

const ID_MAX_LENGTH = 255;
const SECRET_HASH_HEX_LENGTH = 64;
const CREATED_AT_MAX_LENGTH = 64;
// The schema sees the stored value: the ESO ciphertext of a 43-character secret.
const ENCRYPTED_SECRET_MAX_LENGTH = 1024;

export const workflowFormAccessSchema = schema.object({
  level: schema.oneOf([schema.literal(WORKFLOW_FORM_ACCESS_LEVELS[0])]),
});

const workflowFormSchemaV1 = schema.object({
  workflowId: schema.string({ maxLength: ID_MAX_LENGTH }),
  formId: schema.string({ maxLength: ID_MAX_LENGTH }),
  secret: schema.string({ maxLength: ENCRYPTED_SECRET_MAX_LENGTH }),
  secretHash: schema.string({
    minLength: SECRET_HASH_HEX_LENGTH,
    maxLength: SECRET_HASH_HEX_LENGTH,
  }),
  access: schema.nullable(workflowFormAccessSchema),
  enabled: schema.boolean(),
  workflowCreatedAt: schema.string({ maxLength: CREATED_AT_MAX_LENGTH }),
});

export type WorkflowFormAccess = TypeOf<typeof workflowFormAccessSchema>;

/**
 * One form of one workflow. `secret` is the URL credential. It is encrypted, so an
 * authorized user can copy the link again. `secretHash` lets the public route check a
 * URL without a decrypt. A form without `access` is offline.
 */
export interface WorkflowFormAttributes {
  workflowId: string;
  formId: string;
  secret: string;
  secretHash: string;
  access: WorkflowFormAccess | null;
  enabled: boolean;
  /**
   * The `created_at` of the workflow that owns the form. A force delete frees the workflow
   * id, so a form left by a failed retire must not pass to a new workflow with the same id.
   */
  workflowCreatedAt: string;
}

const ATTRIBUTES_TO_ENCRYPT = ['secret'] as const;
// Only attributes that never change. Others stay out, so they change without a re-encryption.
export const ATTRIBUTES_INCLUDED_IN_AAD = ['workflowId', 'formId'] as const;

/** The only attributes a partial update may change: neither encrypted nor in AAD. */
export type PartiallyUpdatableWorkflowFormAttributes = Partial<
  Pick<WorkflowFormAttributes, 'access' | 'enabled'>
>;

/** Fixed namespace for the form id, so one form of one workflow always gets the same id. */
const FORM_ID_NAMESPACE = '0d8a6f0e-5c2b-4c3e-9a51-7f3c2d1b8e64';

/**
 * ESO accepts only UUID ids for encrypted types, so the id is a UUIDv5 of the workflow and
 * the form. Workflow ids are unique across spaces, so the id needs no space.
 */
export const getWorkflowFormSavedObjectId = ({
  workflowId,
  formId,
}: Pick<WorkflowFormRef, 'workflowId' | 'formId'>): string =>
  uuidv5(`${workflowId}:${formId}`, FORM_ID_NAMESPACE);

/**
 * Updates the attributes that are neither encrypted nor in AAD.
 * A partial update of those attributes would make the secret impossible to decrypt.
 */
export const partiallyUpdateWorkflowForm = async (
  client: Pick<SavedObjectsClientContract, 'update'>,
  id: string,
  attributes: PartiallyUpdatableWorkflowFormAttributes,
  options: Pick<
    SavedObjectsUpdateOptions<WorkflowFormAttributes>,
    'version' | 'refresh' | 'namespace'
  > = {}
): Promise<SavedObjectsUpdateResponse<WorkflowFormAttributes>> => {
  const { access, enabled } = attributes;
  // Drops other options at runtime too: `mergeAttributes: false` and `upsert` corrupt the form.
  const { version, refresh, namespace } = options;
  return client.update<WorkflowFormAttributes>(
    WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    id,
    {
      ...(access !== undefined ? { access } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
    },
    { version, refresh, namespace }
  );
};

export const registerWorkflowFormType = ({
  savedObjects,
  encryptedSavedObjects,
}: {
  savedObjects: SavedObjectsServiceSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
}): void => {
  savedObjects.registerType({
    name: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    hidden: true,
    namespaceType: 'multiple-isolated',
    mappings: {
      dynamic: false,
      properties: {
        workflowId: { type: 'keyword' },
      },
    },
    // Forms hold a secret and follow their workflow: they never export or import.
    management: { importableAndExportable: false },
    modelVersions: {
      1: {
        changes: [],
        schemas: {
          forwardCompatibility: workflowFormSchemaV1.extends({}, { unknowns: 'ignore' }),
          create: workflowFormSchemaV1,
          // Core checks the merged document, so a partial update cannot store an invalid value.
          update: workflowFormSchemaV1,
        },
      },
    },
  });

  encryptedSavedObjects.registerType({
    type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    attributesToEncrypt: new Set(ATTRIBUTES_TO_ENCRYPT),
    attributesToIncludeInAAD: new Set(ATTRIBUTES_INCLUDED_IN_AAD),
  });
};
