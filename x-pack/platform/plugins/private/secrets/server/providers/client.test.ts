/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AWS_SSM_PROVIDER_TYPE,
  SECRET_PROVIDERS_MAX_PER_SPACE,
  SecretProviderAlreadyExistsError,
  SecretProviderConflictError,
  SecretProviderNotFoundError,
  SecretProviderUndecryptableError,
  SecretValidationError,
} from '@kbn/secrets';
import type { AxiosAdapter } from 'axios';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createSecretProvidersClient } from './client';
import type { SecretProvidersStorage, StoredSecretProvider } from './storage';
import {
  AWS_ACCESS_KEY_ID as ACCESS_KEY_ID,
  AWS_CALLER_IDENTITY_RESPONSE,
  AWS_SECRET_ACCESS_KEY as SECRET_ACCESS_KEY,
  AWS_SSM_CONFIG,
  AWS_SSM_CREDENTIALS,
  createAwsSsmProviderRequest as request,
  createCannedHttp,
  respondWith,
} from './test_fixtures';

const NEW_CREDENTIALS = {
  accessKeyId: 'AKIAI44QH8DHBEXAMPLE',
  secretAccessKey: 'je7MtGbClwBF/2Zp9',
};
const AUTHOR = 'u_author';
const EDITOR = 'u_editor';

/** A storage that keeps the providers in memory, with the guarantees of the real one. */
const createStorage = () => {
  const stored = new Map<string, { provider: StoredSecretProvider; version: number }>();
  const state = { undecryptable: false, creates: 0 };
  const withoutCredentials = ({ credentials, ...provider }: StoredSecretProvider) => provider;

  const storage: SecretProvidersStorage = {
    list: async () => [...stored.values()].map(({ provider }) => withoutCredentials(provider)),
    count: async () => stored.size,
    get: async ({ id }) => {
      const found = stored.get(id);
      return (
        found && { provider: withoutCredentials(found.provider), version: String(found.version) }
      );
    },
    getWithCredentials: async ({ id }) => {
      const found = stored.get(id);
      if (found && state.undecryptable) {
        throw new SecretProviderUndecryptableError(id);
      }
      return found && { provider: found.provider, version: String(found.version) };
    },
    create: async ({ provider }) => {
      state.creates += 1;
      if (stored.has(provider.id)) {
        throw new SecretProviderAlreadyExistsError(provider.id);
      }
      stored.set(provider.id, { provider, version: 1 });
    },
    replace: async ({ provider, version }) => {
      const found = stored.get(provider.id);
      if (!found || String(found.version) !== version) {
        throw new SecretProviderConflictError(provider.id);
      }
      stored.set(provider.id, { provider, version: found.version + 1 });
    },
    delete: async ({ id }) => {
      if (!stored.delete(id)) {
        throw new SecretProviderNotFoundError(id);
      }
    },
  };
  return { storage, stored, state };
};

const setup = ({ profileId = AUTHOR }: { profileId?: string | null } = {}) => {
  const { storage, stored, state } = createStorage();
  // Answers as AWS does for an access key it accepts, unless a test says otherwise.
  const respond = jest.fn<ReturnType<AxiosAdapter>, Parameters<AxiosAdapter>>(
    respondWith({ data: AWS_CALLER_IDENTITY_RESPONSE })
  );
  const { createHttp, requests } = createCannedHttp(respond);
  const clientOf = (author: string | null) =>
    createSecretProvidersClient({
      storage,
      createHttp,
      logger: loggingSystemMock.createLogger(),
      profileId: author,
    });
  return {
    client: clientOf(profileId),
    clientOf,
    storage,
    state,
    respond,
    requests,
    storedCredentials: (id: string) => stored.get(id)?.provider.credentials,
    remove: (id: string) => stored.delete(id),
  };
};

describe('createSecretProvidersClient', () => {
  describe('create', () => {
    it('stores the provider and returns it without its credentials', async () => {
      const { client, storedCredentials } = setup();

      const created = await client.create(request({ description: 'The production account' }));

      expect(created).toEqual({
        id: 'aws-production',
        name: 'AWS Production',
        description: 'The production account',
        type: AWS_SSM_PROVIDER_TYPE,
        authType: 'aws_credentials',
        config: AWS_SSM_CONFIG,
        createdBy: AUTHOR,
        createdAt: expect.any(String),
        updatedBy: AUTHOR,
        updatedAt: created.createdAt,
      });
      expect(JSON.stringify(created)).not.toContain(SECRET_ACCESS_KEY);
      expect(storedCredentials('aws-production')).toEqual(AWS_SSM_CREDENTIALS);
    });

    it('records no author for a request without a user profile', async () => {
      const { client } = setup({ profileId: null });

      await expect(client.create(request())).resolves.toMatchObject({
        createdBy: null,
        updatedBy: null,
      });
    });

    it('stores an empty description as no description', async () => {
      const { client } = setup();

      const created = await client.create(request({ description: '' }));

      expect(created.description).toBeUndefined();
    });

    it('gives providers with the same name different ids, each with one write', async () => {
      const { client, state } = setup();

      const ids = [
        (await client.create(request())).id,
        (await client.create(request())).id,
        (await client.create(request())).id,
      ];

      expect(ids).toEqual(['aws-production', 'aws-production-1', 'aws-production-2']);
      expect(state.creates).toBe(3);
    });

    it('gives two providers created at once with the same name different ids', async () => {
      const { client } = setup();

      const created = await Promise.all([client.create(request()), client.create(request())]);

      expect(created.map(({ id }) => id).sort()).toEqual(['aws-production', 'aws-production-1']);
    });

    it('uses the id of the request', async () => {
      const { client } = setup();

      await expect(client.create(request({ id: 'prod' }))).resolves.toMatchObject({ id: 'prod' });
    });

    it('fails, and tries no other id, when the id of the request is taken', async () => {
      const { client, state } = setup();
      await client.create(request({ id: 'prod' }));

      await expect(client.create(request({ id: 'prod' }))).rejects.toThrow(
        SecretProviderAlreadyExistsError
      );
      expect(state.creates).toBe(2);
    });

    it.each([
      ['an invalid id', request({ id: 'Not An Id' }), /secret provider id/],
      ['a blank name', request({ name: ' ' }), /secret provider name/],
      [
        'an auth type the type does not have',
        request({ authType: 'aws_iam_role' }),
        /AWS SSM provider auth type/,
      ],
      ['a config that is not that of the type', request({ config: {} }), /AWS SSM provider config/],
      [
        'an unsupported Region',
        request({ config: { region: 'cn-north-1' } }),
        /AWS SSM provider config/,
      ],
      [
        'credentials that are not those of the type',
        request({ credentials: { accessKeyId: ACCESS_KEY_ID } }),
        /AWS SSM provider credentials/,
      ],
    ])('refuses %s and stores nothing', async (_, params, message) => {
      const { client, state } = setup();

      const creation = client.create(params);

      await expect(creation).rejects.toThrow(SecretValidationError);
      await expect(creation).rejects.toThrow(message);
      expect(state.creates).toBe(0);
    });

    it('never puts a credential in the message of a validation error', async () => {
      const { client } = setup();

      const error = await client
        .create(
          request({ credentials: { accessKeyId: 12345, secretAccessKey: SECRET_ACCESS_KEY } })
        )
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(SecretValidationError);
      expect(String(error)).not.toContain(SECRET_ACCESS_KEY);
    });

    it('refuses a provider when the space is full', async () => {
      const { client } = setup();
      for (let index = 0; index < SECRET_PROVIDERS_MAX_PER_SPACE; index++) {
        await client.create(request({ id: `provider-${index}` }));
      }

      const creation = client.create(request());

      await expect(creation).rejects.toThrow(SecretValidationError);
      await expect(creation).rejects.toThrow(/at most/);
    });
  });

  describe('list', () => {
    it('returns the providers without their credentials', async () => {
      const { client } = setup();
      await client.create(request());

      const providers = await client.list();

      expect(providers).toHaveLength(1);
      expect(JSON.stringify(providers)).not.toContain(SECRET_ACCESS_KEY);
    });
  });

  describe('update', () => {
    it('changes the name and keeps the rest, credentials included', async () => {
      const { client, clientOf, storedCredentials } = setup();
      const created = await client.create(request({ description: 'The production account' }));

      const updated = await clientOf(EDITOR).update({ id: created.id, name: 'AWS Prod' });

      expect(updated).toEqual({
        ...created,
        name: 'AWS Prod',
        updatedBy: EDITOR,
        updatedAt: expect.any(String),
      });
      expect(storedCredentials(created.id)).toEqual(AWS_SSM_CREDENTIALS);
    });

    it('clears the description with an empty one', async () => {
      const { client } = setup();
      const { id } = await client.create(request({ description: 'The production account' }));

      const updated = await client.update({ id, description: '' });

      expect(updated.description).toBeUndefined();
    });

    it('replaces the config as a whole', async () => {
      const { client } = setup();
      const { id } = await client.create(request());

      await expect(client.update({ id, config: { region: 'us-east-1' } })).resolves.toMatchObject({
        config: { region: 'us-east-1' },
      });
    });

    it('replaces the credentials as a whole and does not return them', async () => {
      const { client, storedCredentials } = setup();
      const { id } = await client.create(request());

      const updated = await client.update({ id, credentials: NEW_CREDENTIALS });

      expect(storedCredentials(id)).toEqual(NEW_CREDENTIALS);
      expect(JSON.stringify(updated)).not.toContain(NEW_CREDENTIALS.secretAccessKey);
    });

    it('replaces credentials that no longer decrypt, without reading them', async () => {
      const { client, state, storedCredentials } = setup();
      const { id } = await client.create(request());
      state.undecryptable = true;

      await client.update({ id, credentials: NEW_CREDENTIALS });

      expect(storedCredentials(id)).toEqual(NEW_CREDENTIALS);
    });

    it('fails when the credentials are kept and no longer decrypt', async () => {
      const { client, state } = setup();
      const { id } = await client.create(request());
      state.undecryptable = true;

      await expect(client.update({ id, name: 'AWS Prod' })).rejects.toThrow(
        SecretProviderUndecryptableError
      );
    });

    it.each([
      ['a change of nothing', {}, /needs a name/],
      ['a blank name', { name: ' ' }, /secret provider name/],
      ['a config that is not that of the type', { config: {} }, /AWS SSM provider config/],
      [
        'part of the credentials',
        { credentials: { accessKeyId: ACCESS_KEY_ID } },
        /AWS SSM provider credentials/,
      ],
    ])('refuses %s', async (_, change, message) => {
      const { client } = setup();
      const { id } = await client.create(request());

      const update = client.update({ id, ...change });

      await expect(update).rejects.toThrow(SecretValidationError);
      await expect(update).rejects.toThrow(message);
    });

    it('fails for a provider the space does not have', async () => {
      const { client } = setup();

      await expect(client.update({ id: 'missing', name: 'AWS Prod' })).rejects.toThrow(
        SecretProviderNotFoundError
      );
      await expect(client.update({ id: 'missing', credentials: NEW_CREDENTIALS })).rejects.toThrow(
        SecretProviderNotFoundError
      );
    });

    it('fails with a conflict when another request changed the provider meanwhile', async () => {
      const { client, storage } = setup();
      const { id } = await client.create(request());
      const { replace } = storage;
      jest.spyOn(storage, 'replace').mockImplementationOnce(async (params) => {
        await client.update({ id, name: 'Changed first' });
        return replace(params);
      });

      await expect(client.update({ id, name: 'Changed second' })).rejects.toThrow(
        SecretProviderConflictError
      );
    });

    it('reports a provider deleted meanwhile as missing, not as a conflict', async () => {
      const { client, storage, remove } = setup();
      const { id } = await client.create(request());
      const { replace } = storage;
      jest.spyOn(storage, 'replace').mockImplementationOnce(async (params) => {
        remove(id);
        return replace(params);
      });

      await expect(client.update({ id, name: 'AWS Prod' })).rejects.toThrow(
        SecretProviderNotFoundError
      );
    });
  });

  describe('delete', () => {
    it('deletes the provider', async () => {
      const { client } = setup();
      const { id } = await client.create(request());

      await client.delete({ id });

      await expect(client.list()).resolves.toEqual([]);
    });

    it('reports an invalid id as such, and a missing provider as missing', async () => {
      const { client } = setup();

      await expect(client.delete({ id: 'Not An Id' })).rejects.toThrow(SecretValidationError);
      await expect(client.delete({ id: 'missing' })).rejects.toThrow(SecretProviderNotFoundError);
    });
  });

  describe('test', () => {
    it('tests the provider with its stored credentials', async () => {
      const { client, requests } = setup();
      const { id } = await client.create(request());

      await expect(client.test({ id })).resolves.toEqual({ ok: true });
      expect(requests).toHaveLength(1);
      const [{ url, headers }] = requests;
      expect(url).toContain(`sts.${AWS_SSM_CONFIG.region}.amazonaws.com`);
      expect(String(headers.Authorization)).toContain(`Credential=${ACCESS_KEY_ID}/`);
    });

    it('returns what the secret manager said when it refuses the credentials', async () => {
      const { client, respond } = setup();
      const { id } = await client.create(request());
      respond.mockImplementationOnce(
        respondWith({
          status: 403,
          data: { Error: { Code: 'InvalidClientTokenId', Message: 'The token is invalid.' } },
        })
      );

      await expect(client.test({ id })).resolves.toEqual({
        ok: false,
        message:
          'AWS refused to check the access key with status 403 (InvalidClientTokenId: The token is invalid.)',
      });
    });

    it('throws any other failure of the test as it is', async () => {
      const { client, respond } = setup();
      const { id } = await client.create(request());
      const failure = new TypeError('a bug');
      respond.mockRejectedValueOnce(failure);

      await expect(client.test({ id })).rejects.toBe(failure);
    });

    it('fails for an invalid id, a missing provider and credentials that no longer decrypt', async () => {
      const { client, state, requests } = setup();
      const { id } = await client.create(request());

      await expect(client.test({ id: 'Not An Id' })).rejects.toThrow(SecretValidationError);
      await expect(client.test({ id: 'missing' })).rejects.toThrow(SecretProviderNotFoundError);
      state.undecryptable = true;
      await expect(client.test({ id })).rejects.toThrow(SecretProviderUndecryptableError);
      expect(requests).toHaveLength(0);
    });
  });
});
