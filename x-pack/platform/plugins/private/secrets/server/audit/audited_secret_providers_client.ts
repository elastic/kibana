/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/core/server';
import type { SecretProvidersClient } from '../providers/client_types';
import { toError } from './secret_audit_log';
import {
  createSecretProviderAuditLog,
  SECRET_PROVIDER_TEST_FAILED_ERROR_CODE,
} from './secret_provider_audit_log';
import type { SecretProviderAuditAction } from './secret_provider_audit_log';

export interface CreateAuditedSecretProvidersClientParams {
  readonly client: SecretProvidersClient;
  /** Scoped to the request the client serves, so that events carry its user and space. */
  readonly auditLogger: AuditLogger;
  readonly spaceId: string;
}

/**
 * Wraps a secret providers client so that every operation is recorded in the audit log. An event
 * names the provider by its id and its saved object, and an update names the fields it supplies.
 * No event has the config or the credentials of a provider.
 */
export const createAuditedSecretProvidersClient = ({
  client,
  auditLogger,
  spaceId,
}: CreateAuditedSecretProvidersClientParams): SecretProvidersClient => {
  const log = createSecretProviderAuditLog({ auditLogger, spaceId });

  /** Runs an operation and records its failure; success is recorded by the caller. */
  const recordingFailure = async <T>({
    action,
    id,
    fields,
    operation,
  }: {
    action: SecretProviderAuditAction;
    id?: string;
    fields?: readonly string[];
    operation: () => Promise<T>;
  }): Promise<T> => {
    try {
      return await operation();
    } catch (thrown) {
      log({ action, id, fields, error: toError(thrown) });
      throw thrown;
    }
  };

  return {
    list: async () => {
      const action = 'secret_provider_find';
      const providers = await recordingFailure({ action, operation: () => client.list() });
      // One event per provider returned, like saved objects and rules.
      providers.forEach(({ id }) => log({ action, id }));
      return providers;
    },

    create: async (params) => {
      const action = 'secret_provider_create';
      // Without an id in the request, the id is only known once the provider is created.
      const created = await recordingFailure({
        action,
        id: params.id,
        operation: () => client.create(params),
      });
      log({ action, id: created.id });
      return created;
    },

    update: async (params) => {
      const action = 'secret_provider_update';
      const { id, ...changes } = params;
      // Says whether an update replaces the config or the credentials, or only relabels the
      // provider. Read from the request, so that a field that becomes updatable is named too.
      const fields = Object.entries(changes)
        .filter(([, value]) => value !== undefined)
        .map(([field]) => field)
        .sort();
      const updated = await recordingFailure({
        action,
        id,
        fields,
        operation: () => client.update(params),
      });
      log({ action, id, fields });
      return updated;
    },

    delete: async (params) => {
      const action = 'secret_provider_delete';
      const { id } = params;
      await recordingFailure({ action, id, operation: () => client.delete(params) });
      log({ action, id });
    },

    test: async (params) => {
      const action = 'secret_provider_test';
      const { id } = params;
      const result = await recordingFailure({ action, id, operation: () => client.test(params) });
      // A refused test is a result for the caller, and a failure in the audit log.
      log({
        action,
        id,
        error: result.ok
          ? undefined
          : { name: SECRET_PROVIDER_TEST_FAILED_ERROR_CODE, message: result.message },
      });
      return result;
    },
  };
};
