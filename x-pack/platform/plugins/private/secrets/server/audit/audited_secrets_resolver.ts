/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/core/server';
import {
  isValidSecretName,
  SECRETS_MAX_PER_RESOLVE,
  SecretNotFoundError,
  SecretUndecryptableError,
  SecretValidationError,
} from '@kbn/secrets';
import { createSecretAuditLog, toError } from './secret_audit_log';
import type { SecretAuditWorkload } from './secret_audit_log';
import type { ResolvedSecrets, SecretsResolver } from '../resolver/types';

export interface CreateAuditedSecretsResolverParams {
  readonly resolver: SecretsResolver;
  /** Scoped to the request the resolver serves, so that events carry its user and space. */
  readonly auditLogger: AuditLogger;
  readonly spaceId: string;
  /** What the values are read for. It is recorded on every event. */
  readonly workload: SecretAuditWorkload;
}

/**
 * Wraps a resolver so that every value it returns, and every one it fails to return, is recorded
 * in the audit log with the workload it was read for. An event names the secret, never its value.
 */
export const createAuditedSecretsResolver = ({
  resolver,
  auditLogger,
  spaceId,
  workload,
}: CreateAuditedSecretsResolverParams): SecretsResolver => {
  const action = 'secret_resolve';
  const log = createSecretAuditLog({ auditLogger, spaceId, workload });

  return {
    resolve: async ({ names }) => {
      const distinctNames = [...new Set(names)];
      // Checked before the read so that a refused list writes no event per name.
      if (distinctNames.length > SECRETS_MAX_PER_RESOLVE) {
        throw new SecretValidationError(
          `Secrets can be read at most ${SECRETS_MAX_PER_RESOLVE} at a time, not ${distinctNames.length}.`
        );
      }
      let resolved: ResolvedSecrets;
      try {
        resolved = await resolver.resolve({ names });
      } catch (thrown) {
        const error = toError(thrown);
        distinctNames.filter(isValidSecretName).forEach((name) => log({ action, name, error }));
        throw thrown;
      }
      // Only the names: this code never reads a value. Invalid names are not recorded.
      for (const name of resolved.values.keys()) {
        log({ action, name });
      }
      resolved.missing.forEach((name) =>
        log({ action, name, error: new SecretNotFoundError(name) })
      );
      resolved.unreadable.forEach(({ name }) =>
        log({ action, name, error: new SecretUndecryptableError(name) })
      );
      return resolved;
    },
  };
};
