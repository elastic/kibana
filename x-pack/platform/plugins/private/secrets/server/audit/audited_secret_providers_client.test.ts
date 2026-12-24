/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent, AuditLogger } from '@kbn/core/server';
import {
  AWS_SSM_PROVIDER_TYPE,
  SecretProviderNotFoundError,
  SecretValidationError,
} from '@kbn/secrets';
import type { SecretProvider, SecretProviderTestResult } from '@kbn/secrets';
import { createAuditedSecretProvidersClient } from './audited_secret_providers_client';
import type { SecretProvidersClient } from '../providers/client_types';
import { AWS_SECRET_ACCESS_KEY, createAwsSsmProviderRequest } from '../providers/test_fixtures';
import {
  getSecretProviderSavedObjectId,
  SECRET_PROVIDER_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_provider_saved_object';

const SPACE_ID = 'default';
const CREATE = createAwsSsmProviderRequest();

const provider = (id: string): SecretProvider => ({
  id,
  name: 'AWS Production',
  type: AWS_SSM_PROVIDER_TYPE,
  authType: 'aws_credentials',
  config: { region: 'eu-west-1' },
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const savedObjectOf = (id: string, { named = true } = {}) => ({
  type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
  id: getSecretProviderSavedObjectId({ spaceId: SPACE_ID, id }),
  ...(named ? { name: id } : {}),
});

const working: SecretProvidersClient = {
  list: async () => [provider('aws-production'), provider('aws-staging')],
  create: async () => provider('aws-production'),
  update: async ({ id }) => provider(id),
  delete: async () => {},
  test: async () => ({ ok: true }),
};

const setup = (
  client: Partial<SecretProvidersClient> = {},
  { enabled = true, includeSavedObjectNames = true } = {}
) => {
  const log = jest.fn<void, [AuditEvent | undefined]>();
  const auditLogger: AuditLogger = { log, enabled, includeSavedObjectNames };
  return {
    client: createAuditedSecretProvidersClient({
      client: { ...working, ...client },
      auditLogger,
      spaceId: SPACE_ID,
    }),
    events: () => log.mock.calls.flatMap(([event]) => (event ? [event] : [])),
  };
};

const failing = (error: Error) => async (): Promise<never> => {
  throw error;
};

describe('createAuditedSecretProvidersClient', () => {
  it('returns what the client returns', async () => {
    const { client } = setup();

    await expect(client.list()).resolves.toEqual([
      provider('aws-production'),
      provider('aws-staging'),
    ]);
    await expect(client.create(CREATE)).resolves.toEqual(provider('aws-production'));
    await expect(client.update({ id: 'aws-production', name: 'x' })).resolves.toEqual(
      provider('aws-production')
    );
    await expect(client.delete({ id: 'aws-production' })).resolves.toBeUndefined();
    await expect(client.test({ id: 'aws-production' })).resolves.toEqual({ ok: true });
  });

  it('records one event for each provider listed', async () => {
    const { client, events } = setup();

    await client.list();

    expect(events()).toEqual(
      ['aws-production', 'aws-staging'].map((id) =>
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'secret_provider_find',
            type: ['access'],
            outcome: 'success',
          }),
          kibana: { saved_object: savedObjectOf(id) },
        })
      )
    );
  });

  it.each([
    [
      'create',
      'secret_provider_create',
      'creation',
      'created',
      (client: SecretProvidersClient) => client.create(CREATE),
    ],
    [
      'update',
      'secret_provider_update',
      'change',
      'updated',
      (client: SecretProvidersClient) => client.update({ id: 'aws-production', name: 'x' }),
    ],
    [
      'delete',
      'secret_provider_delete',
      'deletion',
      'deleted',
      (client: SecretProvidersClient) => client.delete({ id: 'aws-production' }),
    ],
    [
      'test',
      'secret_provider_test',
      'access',
      'tested',
      (client: SecretProvidersClient) => client.test({ id: 'aws-production' }),
    ],
  ])('records a successful %s', async (_, action, type, past, operation) => {
    const { client, events } = setup();

    await operation(client);

    const savedObject = savedObjectOf('aws-production');
    const fields = action === 'secret_provider_update' ? ' [fields=name]' : '';
    expect(events()).toEqual([
      {
        message: `User has ${past} secret provider [id=${savedObject.id}] [name=aws-production]${fields}`,
        event: { action, category: ['database'], type: [type], outcome: 'success' },
        kibana: { saved_object: savedObject },
        error: undefined,
      },
    ]);
  });

  it('names the fields an update supplies, never their values, also when it fails', async () => {
    const { credentials } = CREATE;
    const change = { id: 'aws-production', name: undefined, description: '', credentials };
    const succeeding = setup();
    const refusing = setup({ update: failing(new SecretValidationError('no')) });

    await succeeding.client.update(change);
    await expect(refusing.client.update(change)).rejects.toThrow('no');

    const [{ message: updated }] = succeeding.events();
    const [{ message: refused }] = refusing.events();
    expect(updated).toMatch(/^User has updated .* \[fields=credentials,description\]$/);
    expect(refused).toMatch(/^Failed attempt to update .* \[fields=credentials,description\]$/);
    expect(JSON.stringify([succeeding.events(), refusing.events()])).not.toContain(
      AWS_SECRET_ACCESS_KEY
    );
  });

  it('names the provider a create produced, whose id the request did not have', async () => {
    const { client, events } = setup({ create: async () => provider('aws-production-3') });

    await client.create(CREATE);

    expect(events()).toEqual([
      expect.objectContaining({ kibana: { saved_object: savedObjectOf('aws-production-3') } }),
    ]);
  });

  it('records a failed operation with its error, and throws the error as it is', async () => {
    const error = new SecretProviderNotFoundError('missing');
    const { client, events } = setup({ delete: failing(error) });

    await expect(client.delete({ id: 'missing' })).rejects.toBe(error);

    const savedObject = savedObjectOf('missing');
    expect(events()).toEqual([
      {
        message: `Failed attempt to delete secret provider [id=${savedObject.id}] [name=missing]`,
        event: {
          action: 'secret_provider_delete',
          category: ['database'],
          type: ['deletion'],
          outcome: 'failure',
        },
        kibana: { saved_object: savedObject },
        error: { code: 'SecretProviderNotFoundError', message: error.message },
      },
    ]);
  });

  it('records a failed create that has no id without a provider', async () => {
    const { client, events } = setup({ create: failing(new SecretValidationError('no')) });

    await expect(client.create(CREATE)).rejects.toThrow('no');

    expect(events()).toEqual([
      expect.objectContaining({
        message: 'Failed attempt to create a secret provider',
        kibana: { saved_object: undefined },
      }),
    ]);
  });

  it('records a failed list', async () => {
    const { client, events } = setup({ list: failing(new Error('Elasticsearch is down')) });

    await expect(client.list()).rejects.toThrow('Elasticsearch is down');

    expect(events()).toEqual([
      expect.objectContaining({
        message: 'Failed attempt to access secret providers',
        event: expect.objectContaining({ action: 'secret_provider_find', outcome: 'failure' }),
      }),
    ]);
  });

  it('records a test the secret manager refused as a failure, and still returns its result', async () => {
    const refused: SecretProviderTestResult = {
      ok: false,
      message: 'AWS refused to check the access key',
    };
    const { client, events } = setup({ test: async () => refused });

    await expect(client.test({ id: 'aws-production' })).resolves.toBe(refused);

    expect(events()).toEqual([
      expect.objectContaining({
        event: expect.objectContaining({ action: 'secret_provider_test', outcome: 'failure' }),
        error: {
          code: 'SecretProviderTestFailed',
          message: 'AWS refused to check the access key',
        },
      }),
    ]);
  });

  it('records an operation on an id that cannot be one without a provider', async () => {
    const { client, events } = setup({ update: failing(new SecretValidationError('no')) });

    await expect(client.update({ id: 'Not An Id', name: 'New name' })).rejects.toThrow('no');

    expect(events()).toEqual([
      expect.objectContaining({
        message: 'Failed attempt to update a secret provider [fields=name]',
        kibana: { saved_object: undefined },
      }),
    ]);
  });

  it('leaves out the provider ids and the error messages when names are left out, but keeps why a test failed', async () => {
    const { client, events } = setup(
      {
        delete: failing(new SecretProviderNotFoundError('missing')),
        test: async () => ({ ok: false, message: 'AWS refused to check the access key' }),
      },
      { includeSavedObjectNames: false }
    );

    await client.update({ id: 'aws-production', name: 'x' });
    await client.delete({ id: 'missing' }).catch(() => {});
    await client.test({ id: 'aws-production' });

    expect(events()).toEqual([
      expect.objectContaining({
        kibana: { saved_object: savedObjectOf('aws-production', { named: false }) },
      }),
      expect.objectContaining({
        kibana: { saved_object: savedObjectOf('missing', { named: false }) },
        error: { code: 'SecretProviderNotFoundError' },
      }),
      expect.objectContaining({
        error: { code: 'SecretProviderTestFailed', message: 'AWS refused to check the access key' },
      }),
    ]);
    expect(JSON.stringify(events())).not.toMatch(/aws-production|missing/);
  });

  it('never records a config or a credential', async () => {
    const { client, events } = setup();

    await client.create(CREATE);
    await client.update({
      id: 'aws-production',
      config: CREATE.config,
      credentials: CREATE.credentials,
    });

    expect(JSON.stringify(events())).not.toMatch(/eu-west-1|AKIA|wJalr/);
  });

  it('records nothing when the audit log is off', async () => {
    const { client, events } = setup({}, { enabled: false });

    await client.list();
    await client.create(CREATE);

    expect(events()).toEqual([]);
  });
});
