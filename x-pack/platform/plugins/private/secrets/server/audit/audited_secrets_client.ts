/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/core/server';
import type { SecretsClient } from '../client/types';
import { createSecretAuditLog, toError } from './secret_audit_log';
import type { SecretAuditAction } from './secret_audit_log';

export interface CreateAuditedSecretsClientParams {
  readonly client: SecretsClient;
  /** Scoped to the request the client serves, so that events carry its user and space. */
  readonly auditLogger: AuditLogger;
  readonly spaceId: string;
}

/**
 * Wraps a secrets client so that every operation is recorded in the audit log. An event names
 * the secret and its saved object, never its value.
 */
export const createAuditedSecretsClient = ({
  client,
  auditLogger,
  spaceId,
}: CreateAuditedSecretsClientParams): SecretsClient => {
  const log = createSecretAuditLog({ auditLogger, spaceId });

  /** Runs an operation and records its failure; success is recorded by the caller. */
  const recordingFailure = async <T>({
    action,
    name,
    operation,
  }: {
    action: SecretAuditAction;
    name?: string;
    operation: () => Promise<T>;
  }): Promise<T> => {
    try {
      return await operation();
    } catch (thrown) {
      log({ action, name, error: toError(thrown) });
      throw thrown;
    }
  };

  return {
    list: async () => {
      const action = 'secret_find';
      const secrets = await recordingFailure({ action, operation: () => client.list() });
      // One event per secret returned, like saved objects and rules.
      secrets.forEach(({ name }) => log({ action, name }));
      return secrets;
    },

    create: async (params) => {
      const action = 'secret_create';
      const { name } = params;
      const created = await recordingFailure({
        action,
        name,
        operation: () => client.create(params),
      });
      log({ action, name });
      return created;
    },

    update: async (params) => {
      const action = 'secret_update';
      const { name } = params;
      const updated = await recordingFailure({
        action,
        name,
        operation: () => client.update(params),
      });
      log({ action, name });
      return updated;
    },

    delete: async (params) => {
      const action = 'secret_delete';
      const { name } = params;
      await recordingFailure({ action, name, operation: () => client.delete(params) });
      log({ action, name });
    },
  };
};
