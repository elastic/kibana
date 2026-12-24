/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { SecretsUnavailableError } from '@kbn/secrets';
import type { SecretsClient } from './client/types';
import { config } from './config';
import { SecretsPlugin } from './plugin';
import type { SecretProvidersClient } from './providers/client_types';
import { DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS } from './providers/network_settings';
import { createAwsSsmProviderRequest } from './providers/test_fixtures';
import { SECRET_PROVIDER_SAVED_OBJECT_TYPE } from './saved_objects/secret_provider_saved_object';
import { SECRET_SAVED_OBJECT_TYPE } from './saved_objects/secret_saved_object';

const VALUE = 'correct-horse-battery-staple';

const operations: Array<
  [keyof SecretsClient, string, (client: SecretsClient) => Promise<unknown>]
> = [
  ['list', 'secret_find', (client) => client.list()],
  ['create', 'secret_create', (client) => client.create({ name: 'github_token', value: VALUE })],
  ['update', 'secret_update', (client) => client.update({ name: 'github_token', value: VALUE })],
  ['delete', 'secret_delete', (client) => client.delete({ name: 'github_token' })],
];

const providerOperations: Array<
  [keyof SecretProvidersClient, string, (client: SecretProvidersClient) => Promise<unknown>]
> = [
  ['list', 'secret_provider_find', (client) => client.list()],
  ['create', 'secret_provider_create', (client) => client.create(createAwsSsmProviderRequest())],
  [
    'update',
    'secret_provider_update',
    (client) => client.update({ id: 'aws-production', name: 'AWS Prod' }),
  ],
  ['delete', 'secret_provider_delete', (client) => client.delete({ id: 'aws-production' })],
  ['test', 'secret_provider_test', (client) => client.test({ id: 'aws-production' })],
];

describe('SecretsPlugin without an encryption key', () => {
  const setup = () => {
    const plugin = new SecretsPlugin(
      coreMock.createPluginInitializerContext(config.schema.validate({}))
    );
    const coreSetup = coreMock.createSetup();
    plugin.setup(coreSetup, {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup({ canEncrypt: false }),
    });
    const coreStart = coreMock.createStart();
    const log = jest.fn<void, Parameters<AuditLogger['log']>>();
    jest
      .spyOn(coreStart.security.audit, 'asScoped')
      .mockReturnValue({ log, enabled: true, includeSavedObjectNames: true });
    const { getClient, getProvidersClient } = plugin.start(coreStart, {
      encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
    });
    return {
      coreSetup,
      client: getClient({ request: httpServerMock.createKibanaRequest() }),
      providersClient: getProvidersClient({ request: httpServerMock.createKibanaRequest() }),
      auditEvents: () => log.mock.calls.map(([auditEvent]) => auditEvent),
    };
  };

  it('still registers the secret type, so that migrations and checks see it', () => {
    const { coreSetup } = setup();

    expect(coreSetup.savedObjects.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ name: SECRET_SAVED_OBJECT_TYPE })
    );
  });

  it('fails to resolve a secret the same way, and records the attempt with its workload', async () => {
    const plugin = new SecretsPlugin(
      coreMock.createPluginInitializerContext(config.schema.validate({}))
    );
    plugin.setup(coreMock.createSetup(), {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup({ canEncrypt: false }),
    });
    const coreStart = coreMock.createStart();
    const log = jest.fn<void, Parameters<AuditLogger['log']>>();
    jest
      .spyOn(coreStart.security.audit, 'asScoped')
      .mockReturnValue({ log, enabled: true, includeSavedObjectNames: true });
    const { getResolver } = plugin.start(coreStart, {
      encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
    });
    const workload = {
      plugin_id: 'plugin',
      type: 'workflow',
      id: 'workflow-1',
      execution_id: 'run-1',
    };

    const attempt = getResolver({
      request: httpServerMock.createKibanaRequest(),
      workload,
    }).resolve({
      names: ['token'],
    });

    await expect(attempt).rejects.toThrow(SecretsUnavailableError);
    await expect(attempt).rejects.toThrow('xpack.encryptedSavedObjects.encryptionKey');
    expect(log.mock.calls.map(([auditEvent]) => auditEvent)).toMatchObject([
      {
        event: { action: 'secret_resolve', outcome: 'failure' },
        kibana: { workload },
        error: { code: 'SecretsUnavailableError' },
      },
    ]);
  });

  it.each(operations)(
    'fails %s, says how to fix it and records the attempt in the audit log',
    async (_, action, operation) => {
      const { client, auditEvents } = setup();

      const attempt = operation(client);

      await expect(attempt).rejects.toThrow(SecretsUnavailableError);
      await expect(attempt).rejects.toThrow('xpack.encryptedSavedObjects.encryptionKey');
      expect(auditEvents()).toMatchObject([
        { event: { action, outcome: 'failure' }, error: { code: 'SecretsUnavailableError' } },
      ]);
    }
  );

  it('still registers the secret provider type, so that migrations and checks see it', () => {
    const { coreSetup } = setup();

    expect(coreSetup.savedObjects.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ name: SECRET_PROVIDER_SAVED_OBJECT_TYPE })
    );
  });

  it.each(providerOperations)(
    'fails %s of a secret provider, says how to fix it and records the attempt in the audit log',
    async (_, action, operation) => {
      const { providersClient, auditEvents } = setup();

      const attempt = operation(providersClient);

      await expect(attempt).rejects.toThrow(SecretsUnavailableError);
      await expect(attempt).rejects.toThrow('xpack.encryptedSavedObjects.encryptionKey');
      expect(auditEvents()).toMatchObject([
        { event: { action, outcome: 'failure' }, error: { code: 'SecretsUnavailableError' } },
      ]);
    }
  );
});

describe('SecretsPlugin setup', () => {
  it('takes the network settings of secret providers from one plugin only', () => {
    const plugin = new SecretsPlugin(
      coreMock.createPluginInitializerContext(config.schema.validate({}))
    );
    const { setProviderNetworkSettings } = plugin.setup(coreMock.createSetup(), {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup({ canEncrypt: true }),
    });
    const getNetworkSettings = () => DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS;

    setProviderNetworkSettings(getNetworkSettings);

    expect(() => setProviderNetworkSettings(getNetworkSettings)).toThrow(/already set/);
  });
});
