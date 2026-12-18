/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import type { WorkflowYaml } from '@kbn/workflows';
import type { WorkflowFormAttributes } from './form_saved_object';
import {
  ATTRIBUTES_INCLUDED_IN_AAD,
  getWorkflowFormSavedObjectId,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from './form_saved_object';
import { generateFormSecret } from './form_secret';
import type { WorkflowFormRef } from './form_secret';
import type { WorkflowFormAuditLog } from './types';
import type { WorkflowFormsSystemClient } from './workflow_forms_system_client';

type StoredForm = SavedObject<WorkflowFormAttributes> & { namespace?: string };

/**
 * An in-memory store with the saved objects behavior the service relies on:
 * namespaces, `overwrite: false` conflicts, `version` checks, `updated_by`, and the ESO AAD rule.
 */
export const createFakeStore = () => {
  const docs = new Map<string, StoredForm>();
  // ESO builds the AAD from the attributes of the write, so a secret written without them never decrypts.
  const undecryptable = new Set<string>();
  let versionCounter = 0;
  const nextVersion = () => `v${++versionCounter}`;
  const key = (id: string, namespace?: string) => `${namespace ?? 'default'}:${id}`;
  const notFound = (id: string) =>
    SavedObjectsErrorHelpers.createGenericNotFoundError(WORKFLOW_FORM_SAVED_OBJECT_TYPE, id);
  // The standard client strips encrypted attributes.
  const strip = ({ attributes, namespace, ...rest }: StoredForm) => {
    const { secret, ...visible } = attributes;
    return {
      ...rest,
      namespaces: [namespace ?? 'default'],
      attributes: visible as WorkflowFormAttributes,
    };
  };

  /**
   * Pass `spaceId` for a request-scoped client. Like the spaces extension, it then uses that
   * space and rejects a `namespace` option.
   */
  const createClient = (user?: string, denied = false, spaceId?: string) => {
    const ns = (options?: { namespace?: string }): string | undefined => {
      if (spaceId === undefined) return options?.namespace;
      if (options?.namespace) {
        throw new Error(
          'Namespace cannot be specified by the caller when the spaces extension is enabled.'
        );
      }
      return spaceId === 'default' ? undefined : spaceId;
    };
    return {
      get: jest.fn(async (_type: string, id: string, options?: { namespace?: string }) => {
        if (denied) throw SavedObjectsErrorHelpers.decorateForbiddenError(new Error('forbidden'));
        const doc = docs.get(key(id, ns(options)));
        if (!doc) throw notFound(id);
        return strip(doc);
      }),
      create: jest.fn(
        async (
          type: string,
          attributes: WorkflowFormAttributes,
          options: { id: string; namespace?: string; overwrite?: boolean }
        ) => {
          if (denied) throw SavedObjectsErrorHelpers.decorateForbiddenError(new Error('forbidden'));
          const namespace = ns(options);
          const k = key(options.id, namespace);
          if (docs.has(k) && !options.overwrite) {
            throw SavedObjectsErrorHelpers.createConflictError(type, options.id);
          }
          const now = new Date().toISOString();
          const doc: StoredForm = {
            id: options.id,
            type,
            attributes,
            references: [],
            namespace,
            version: nextVersion(),
            created_at: now,
            created_by: user,
            updated_at: now,
            updated_by: user,
          };
          docs.set(k, doc);
          undecryptable.delete(k);
          return strip(doc);
        }
      ),
      update: jest.fn(
        async (
          _type: string,
          id: string,
          attributes: Partial<WorkflowFormAttributes>,
          options?: { namespace?: string; version?: string }
        ) => {
          if (denied) throw SavedObjectsErrorHelpers.decorateForbiddenError(new Error('forbidden'));
          const k = key(id, ns(options));
          const doc = docs.get(k);
          if (!doc) throw notFound(id);
          if (options?.version && options.version !== doc.version) {
            throw SavedObjectsErrorHelpers.createConflictError(WORKFLOW_FORM_SAVED_OBJECT_TYPE, id);
          }
          if ('secret' in attributes) {
            if (ATTRIBUTES_INCLUDED_IN_AAD.every((name) => name in attributes)) {
              undecryptable.delete(k);
            } else {
              undecryptable.add(k);
            }
          }
          const version = nextVersion();
          docs.set(k, {
            ...doc,
            attributes: { ...doc.attributes, ...attributes },
            version,
            updated_by: user,
          });
          // Core returns the changed attributes and the new metadata, not the whole form.
          return {
            id,
            type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
            attributes,
            references: [],
            version,
            updated_by: user,
          };
        }
      ),
      bulkDelete: jest.fn(
        async (objects: Array<{ id: string }>, options?: { namespace?: string }) => ({
          statuses: objects.map(({ id }) => {
            const existed = docs.delete(key(id, ns(options)));
            return existed
              ? { id, type: WORKFLOW_FORM_SAVED_OBJECT_TYPE, success: true }
              : {
                  id,
                  type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
                  success: false,
                  error: { error: 'Not Found', message: 'Not found', statusCode: 404 },
                };
          }),
        })
      ),
      find: jest.fn(async (options: { namespaces: string[]; filter: unknown }) => {
        const filterText = JSON.stringify(options.filter);
        const matches = [...docs.values()].filter(
          (doc) =>
            (options.namespaces[0] === '*' ||
              (doc.namespace ?? 'default') === options.namespaces[0]) &&
            filterText.includes(`"${doc.attributes.workflowId}"`)
        );
        return {
          saved_objects: matches.map(strip),
          total: matches.length,
          per_page: matches.length,
          page: 1,
        };
      }),
    } as unknown as jest.Mocked<SavedObjectsClientContract>;
  };

  const encryptedClient = {
    getDecryptedAsInternalUser: jest.fn(
      async (_type: string, id: string, options?: { namespace?: string }) => {
        const k = key(id, options?.namespace);
        const doc = docs.get(k);
        if (!doc) throw notFound(id);
        if (undecryptable.has(k)) throw new Error('Unable to decrypt attribute "secret"');
        return { ...doc };
      }
    ),
  } as unknown as jest.Mocked<EncryptedSavedObjectsClient>;

  return { docs, createClient, encryptedClient, key };
};

export const formDefinition = (formId?: string) =>
  ({
    triggers: [{ type: 'form', title: 'Report', ...(formId ? { id: formId } : {}) }],
    steps: [],
  }) as unknown as WorkflowYaml;

export const noFormDefinition = {
  triggers: [{ type: 'manual' }],
  steps: [],
} as unknown as WorkflowYaml;

export const WORKFLOW_CREATED_AT = '2026-01-01T00:00:00.000Z';

export const formRef: WorkflowFormRef = {
  workflowId: 'workflow-1',
  spaceId: 'default',
  formId: 'default',
};

/** Real form secrets, as a form link id carries them. */
export const FORM_SECRET = generateFormSecret();
export const OTHER_FORM_SECRET = generateFormSecret();

/** Checks a secret against a form, as the public routes do after they decode the link id. */
export const verifyForm = (
  client: Pick<WorkflowFormsSystemClient, 'verifyFormSecret'>,
  ref: WorkflowFormRef,
  secret: string
) =>
  client.verifyFormSecret(
    { spaceId: ref.spaceId, formObjectId: getWorkflowFormSavedObjectId(ref) },
    secret
  );

export const getStoredForm = (
  store: ReturnType<typeof createFakeStore>,
  ref: WorkflowFormRef = formRef
) => store.docs.get(store.key(getWorkflowFormSavedObjectId(ref), undefined));

export const createFormAuditMock = (): jest.Mocked<WorkflowFormAuditLog> => ({
  logFormLinkRead: jest.fn(),
  logFormSecretRotated: jest.fn(),
  logFormAccessChanged: jest.fn(),
  logFormEnabledChanged: jest.fn(),
  logFormCreated: jest.fn(),
  logFormRetired: jest.fn(),
});
