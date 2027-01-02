/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent, AuditLogger } from '@kbn/core/server';
import {
  SECRETS_MAX_PER_RESOLVE,
  SecretsUnavailableError,
  SecretValidationError,
} from '@kbn/secrets';
import { createAuditedSecretsResolver } from './audited_secrets_resolver';
import type { ResolvedSecrets, SecretsResolver } from '../resolver/types';

const VALUE = 'sup3r-s3cret-value';
const INVALID_NAME = '../not a secret name!';
const WORKLOAD = {
  plugin_id: 'workflowsExecutionEngine',
  type: 'workflow',
  id: 'workflow-1',
  execution_id: 'run-1',
};
const FOUND: ResolvedSecrets = {
  values: new Map([['a', VALUE]]),
  missing: [],
  unreadable: [],
  invalid: [],
};

const setup = (resolver: SecretsResolver, { enabled = true } = {}) => {
  const log = jest.fn<void, [AuditEvent | undefined]>();
  const auditLogger: AuditLogger = { log, enabled, includeSavedObjectNames: true };
  return {
    resolver: createAuditedSecretsResolver({
      resolver,
      auditLogger,
      spaceId: 'default',
      workload: WORKLOAD,
    }),
    events: () => log.mock.calls.flatMap(([event]) => (event ? [event] : [])),
  };
};

describe('createAuditedSecretsResolver', () => {
  it('returns what the resolver returns', async () => {
    const resolved = {
      values: new Map([['a', VALUE]]),
      missing: ['gone'],
      unreadable: [{ name: 'broken', message: 'cannot decrypt' }],
      invalid: [INVALID_NAME],
    };

    const { resolver } = setup({ resolve: async () => resolved });

    await expect(resolver.resolve({ names: ['a', 'gone', 'broken', INVALID_NAME] })).resolves.toBe(
      resolved
    );
  });

  it('records one event for every secret read, with the workload', async () => {
    const { resolver, events } = setup({ resolve: async () => FOUND });

    await resolver.resolve({ names: ['a'] });

    expect(events()).toEqual([
      expect.objectContaining({
        event: expect.objectContaining({ action: 'secret_resolve', outcome: 'success' }),
        kibana: expect.objectContaining({ workload: WORKLOAD }),
      }),
    ]);
  });

  it('records a failure for a secret that is missing or unreadable, and nothing for an invalid name', async () => {
    const { resolver, events } = setup({
      resolve: async () => ({
        values: new Map(),
        missing: ['gone'],
        unreadable: [{ name: 'broken', message: 'cannot decrypt' }],
        invalid: [INVALID_NAME],
      }),
    });

    await resolver.resolve({ names: ['gone', 'broken', INVALID_NAME] });

    expect(events().map(({ event, error }) => [event?.outcome, error?.code])).toEqual([
      ['failure', 'SecretNotFoundError'],
      ['failure', 'SecretUndecryptableError'],
    ]);
  });

  it('records a failure for each valid name, once, and throws, when the resolver fails', async () => {
    const failure = new SecretsUnavailableError('no encryption key');
    const { resolver, events } = setup({
      resolve: async () => {
        throw failure;
      },
    });

    await expect(resolver.resolve({ names: ['a', 'b', 'a', INVALID_NAME] })).rejects.toBe(failure);

    expect(events()).toHaveLength(2);
    expect(events().every(({ event }) => event?.outcome === 'failure')).toBe(true);
  });

  it('refuses more distinct names than it reads at a time, before reading or recording any', async () => {
    const inner = { resolve: jest.fn(async () => FOUND) };
    const { resolver, events } = setup(inner);
    const names = Array.from({ length: SECRETS_MAX_PER_RESOLVE }, (_, index) => `name_${index}`);

    await resolver.resolve({ names: [...names, ...names] });
    await expect(resolver.resolve({ names: [...names, 'one_too_many'] })).rejects.toThrow(
      SecretValidationError
    );

    expect(inner.resolve).toHaveBeenCalledTimes(1);
    expect(events()).toHaveLength(1);
  });

  it('never records a value', async () => {
    const { resolver, events } = setup({ resolve: async () => FOUND });

    await resolver.resolve({ names: ['a'] });

    expect(JSON.stringify(events())).not.toContain(VALUE);
  });

  it('records nothing when the audit log is disabled', async () => {
    const { resolver, events } = setup({ resolve: async () => FOUND }, { enabled: false });

    await resolver.resolve({ names: ['a'] });

    expect(events()).toEqual([]);
  });
});
