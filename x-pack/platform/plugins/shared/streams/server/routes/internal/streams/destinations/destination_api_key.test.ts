/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { createDestinationApiKey } from './destination_api_key';

const PATTERNS = ['logs-*-*', 'metrics-app.otel-default'];

const setup = ({
  cluster = true,
  missingPatterns = [],
  isSecurityEnabled = true,
}: { cluster?: boolean; missingPatterns?: string[]; isSecurityEnabled?: boolean } = {}) => {
  const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
  const { security } = scopedClusterClient.asCurrentUser;
  security.hasPrivileges.mockResolvedValue({
    cluster: { manage_own_api_key: cluster },
    index: Object.fromEntries(
      PATTERNS.map((pattern) => {
        const granted = !missingPatterns.includes(pattern);
        return [pattern, { create_doc: granted, auto_configure: granted }];
      })
    ),
  } as unknown as Awaited<ReturnType<typeof security.hasPrivileges>>);
  security.createApiKey.mockResolvedValue({
    id: 'key-1',
    name: 'streams-destination-es-local',
    api_key: 'secret',
    encoded: 'ENCODED',
  });
  const unitSoClient = savedObjectsClientMock.create();
  unitSoClient.get.mockRejectedValue(
    SavedObjectsErrorHelpers.createGenericNotFoundError('streams-configuration', 'default')
  );
  unitSoClient.create.mockImplementation(async (type, attributes) => ({
    id: 'default',
    type,
    attributes,
    references: [],
  }));
  const invalidateApiKeysAsInternalUser = jest.fn();

  const create = () =>
    createDestinationApiKey({
      clients: {
        scopedClusterClient,
        isSecurityEnabled,
        unitSoClient,
        canEncrypt: true,
        invalidateApiKeysAsInternalUser,
      },
      logger: loggerMock.create(),
      unitId: 'default',
      destinationId: 'es-local',
      patterns: PATTERNS,
    });

  return { create, security, unitSoClient };
};

describe('createDestinationApiKey', () => {
  it('creates the key as the current user with the write scope, name and metadata, and records it', async () => {
    const { create, security, unitSoClient } = setup();

    await expect(create()).resolves.toEqual({ id: 'key-1', encoded: 'ENCODED' });

    expect(security.createApiKey).toHaveBeenCalledWith({
      name: 'streams-destination-es-local',
      role_descriptors: {
        streams_destination: {
          indices: [{ names: PATTERNS, privileges: ['create_doc', 'auto_configure'] }],
        },
      },
      metadata: {
        managed_by: 'streams',
        streams_destination_id: 'es-local',
        streams_unit_id: 'default',
      },
    });
    expect(unitSoClient.create).toHaveBeenCalledWith(
      'streams-configuration',
      expect.objectContaining({
        api_keys: [expect.objectContaining({ key_id: 'key-1', component_id: 'es-local' })],
      }),
      expect.anything()
    );
  });

  it.each([
    ['cannot manage API keys', { cluster: false }, "Your account can't create API keys."],
    [
      'cannot write to a pattern',
      { missingPatterns: ['metrics-app.otel-default'] },
      "Your account can't write to metrics-app.otel-default.",
    ],
    ['runs without security', { isSecurityEnabled: false }, "Your account can't create API keys."],
  ])('answers 403 and creates no key when the user %s', async (_, options, message) => {
    const { create, security } = setup(options);

    await expect(create()).rejects.toMatchObject({ statusCode: 403, message });
    expect(security.createApiKey).not.toHaveBeenCalled();
  });
});
