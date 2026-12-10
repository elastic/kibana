/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent, AuditLogger, EcsEvent } from '@kbn/core/server';
import {
  getSecretSavedObjectId,
  SECRET_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_saved_object';

export type SecretAuditAction =
  | 'secret_find'
  | 'secret_create'
  | 'secret_update'
  | 'secret_delete'
  | 'secret_resolve';

const SECRET_AUDIT_ACTIONS: Record<
  SecretAuditAction,
  { type: EcsEvent['type']; present: string; past: string }
> = {
  secret_find: { type: ['access'], present: 'access', past: 'accessed' },
  secret_create: { type: ['creation'], present: 'create', past: 'created' },
  secret_update: { type: ['change'], present: 'update', past: 'updated' },
  secret_delete: { type: ['deletion'], present: 'delete', past: 'deleted' },
  secret_resolve: { type: ['access'], present: 'resolve', past: 'resolved' },
};

/** Who a value is read for, when it is not a person: the run of a workflow, for example. */
export type SecretAuditWorkload = NonNullable<NonNullable<AuditEvent['kibana']>['workload']>;

interface SecretAuditEventParams {
  readonly action: SecretAuditAction;
  /** The secret the event is about. Omitted when a list fails. */
  readonly savedObject?: { type: string; id: string; name?: string };
  readonly workload?: SecretAuditWorkload;
  readonly error?: AuditEvent['error'];
}

const secretAuditEvent = ({
  action,
  savedObject,
  workload,
  error,
}: SecretAuditEventParams): AuditEvent => {
  const { type, present, past } = SECRET_AUDIT_ACTIONS[action];
  const target = savedObject
    ? [`secret [id=${savedObject.id}]`, savedObject.name && `[name=${savedObject.name}]`]
        .filter(Boolean)
        .join(' ')
    : 'secrets';
  return {
    message: error ? `Failed attempt to ${present} ${target}` : `User has ${past} ${target}`,
    event: {
      action,
      category: ['database'],
      type,
      outcome: error ? 'failure' : 'success',
    },
    kibana: { saved_object: savedObject, ...(workload ? { workload } : {}) },
    error,
  };
};

export interface CreateSecretAuditLogParams {
  /** Scoped to the request that is served, so that events carry its user and space. */
  readonly auditLogger: AuditLogger;
  readonly spaceId: string;
  /** Recorded on every event, when the secrets are read for a workload and not for a person. */
  readonly workload?: SecretAuditWorkload;
}

/**
 * Returns the function that records an operation on a secret. An event names the secret and its
 * saved object, never its value.
 */
export const createSecretAuditLog =
  ({ auditLogger, spaceId, workload }: CreateSecretAuditLogParams) =>
  ({ action, name, error }: { action: SecretAuditAction; name?: string; error?: Error }): void => {
    if (!auditLogger.enabled) {
      return;
    }
    const savedObject =
      name === undefined
        ? undefined
        : {
            type: SECRET_SAVED_OBJECT_TYPE,
            id: getSecretSavedObjectId({ spaceId, name }),
            ...(auditLogger.includeSavedObjectNames ? { name } : {}),
          };
    const auditError = error && {
      code: error.name,
      // Several error messages name the secret, so they are left out with the names.
      ...(auditLogger.includeSavedObjectNames ? { message: error.message } : {}),
    };
    auditLogger.log(secretAuditEvent({ action, savedObject, workload, error: auditError }));
  };

export const toError = (thrown: unknown): Error =>
  thrown instanceof Error ? thrown : new Error(String(thrown));
