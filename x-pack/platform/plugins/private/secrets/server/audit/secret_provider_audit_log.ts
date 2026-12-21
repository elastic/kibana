/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent, AuditLogger, EcsEvent } from '@kbn/core/server';
import {
  getSecretProviderSavedObjectId,
  SECRET_PROVIDER_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_provider_saved_object';

export type SecretProviderAuditAction =
  | 'secret_provider_find'
  | 'secret_provider_create'
  | 'secret_provider_update'
  | 'secret_provider_delete'
  | 'secret_provider_test';

const SECRET_PROVIDER_AUDIT_ACTIONS: Record<
  SecretProviderAuditAction,
  { type: EcsEvent['type']; present: string; past: string }
> = {
  secret_provider_find: { type: ['access'], present: 'access', past: 'accessed' },
  secret_provider_create: { type: ['creation'], present: 'create', past: 'created' },
  secret_provider_update: { type: ['change'], present: 'update', past: 'updated' },
  secret_provider_delete: { type: ['deletion'], present: 'delete', past: 'deleted' },
  secret_provider_test: { type: ['access'], present: 'test', past: 'tested' },
};

interface SecretProviderAuditEventParams {
  readonly action: SecretProviderAuditAction;
  /** The provider the event is about. Omitted when its id is not known. */
  readonly savedObject?: { type: string; id: string; name?: string };
  readonly error?: AuditEvent['error'];
}

// Only a create has no id while it is on one provider: the id is chosen when it succeeds.
const unnamedTargetOf = (action: SecretProviderAuditAction): string =>
  action === 'secret_provider_create' ? 'a secret provider' : 'secret providers';

const secretProviderAuditEvent = ({
  action,
  savedObject,
  error,
}: SecretProviderAuditEventParams): AuditEvent => {
  const { type, present, past } = SECRET_PROVIDER_AUDIT_ACTIONS[action];
  const target = savedObject
    ? [`secret provider [id=${savedObject.id}]`, savedObject.name && `[name=${savedObject.name}]`]
        .filter(Boolean)
        .join(' ')
    : unnamedTargetOf(action);
  return {
    message: error ? `Failed attempt to ${present} ${target}` : `User has ${past} ${target}`,
    event: {
      action,
      category: ['database'],
      type,
      outcome: error ? 'failure' : 'success',
    },
    kibana: { saved_object: savedObject },
    error,
  };
};

export interface CreateSecretProviderAuditLogParams {
  /** Scoped to the request that is served, so that events carry its user and space. */
  readonly auditLogger: AuditLogger;
  readonly spaceId: string;
}

/**
 * Returns the function that records an operation on a secret provider. An event names the
 * provider by its id and its saved object, never its config or its credentials.
 */
export const createSecretProviderAuditLog =
  ({ auditLogger, spaceId }: CreateSecretProviderAuditLogParams) =>
  ({
    action,
    id,
    error,
  }: {
    action: SecretProviderAuditAction;
    /** The id of the provider. Omitted when a list fails, and when a create fails before an id is chosen. */
    id?: string;
    error?: Pick<Error, 'name' | 'message'>;
  }): void => {
    if (!auditLogger.enabled) {
      return;
    }
    const savedObject =
      id === undefined
        ? undefined
        : {
            type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
            id: getSecretProviderSavedObjectId({ spaceId, id }),
            ...(auditLogger.includeSavedObjectNames ? { name: id } : {}),
          };
    const auditError = error && {
      code: error.name,
      // Several error messages name the provider, so they are left out with the names.
      ...(auditLogger.includeSavedObjectNames ? { message: error.message } : {}),
    };
    auditLogger.log(secretProviderAuditEvent({ action, savedObject, error: auditError }));
  };
