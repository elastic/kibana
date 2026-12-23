/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';

import type { RawAction } from '../../types';
import { getConnectorEventRequest } from './get_connector_event_request';

const storedApiKey = Buffer.from('es-id:es-secret').toString('base64');

const connectorAttributes = (overrides: Partial<RawAction> = {}): RawAction => ({
  actionTypeId: '.inboundWebhook',
  name: 'ingress',
  isMissingSecrets: false,
  config: {},
  secrets: {},
  hasInboundEventIdentity: true,
  apiKey: storedApiKey,
  ...overrides,
});

const setup = (getDecryptedConnectorAttributes: () => Promise<RawAction>) => {
  const logger = loggingSystemMock.createLogger();
  const decrypt = jest.fn(getDecryptedConnectorAttributes);
  const run = () =>
    getConnectorEventRequest({
      connectorId: 'connector-1',
      spaceId: 'sales',
      getDecryptedConnectorAttributes: decrypt,
      logger,
    });
  return { logger, decrypt, run };
};

describe('getConnectorEventRequest', () => {
  test('builds a request in the space from the stored identity', async () => {
    const { decrypt, run } = setup(async () => connectorAttributes());

    const request = await run();

    expect(decrypt).toHaveBeenCalledWith('connector-1', 'sales');
    expect(request?.headers.authorization).toBe(`ApiKey ${storedApiKey}`);
    expect(request?.spaceId).toBe('sales');
  });

  test('returns undefined when inbound events are off on the connector', async () => {
    const { run } = setup(async () => connectorAttributes({ hasInboundEventIdentity: false }));

    await expect(run()).resolves.toBeUndefined();
  });

  test('returns undefined when the connector has no stored key', async () => {
    const { run } = setup(async () => connectorAttributes({ apiKey: null }));

    await expect(run()).resolves.toBeUndefined();
  });

  test('returns undefined without logging when the connector is not found', async () => {
    const { logger, run } = setup(async () => {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError('action', 'connector-1');
    });

    await expect(run()).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test('returns undefined and warns when the connector fails to decrypt', async () => {
    const { logger, run } = setup(async () => {
      throw new Error('Unable to decrypt attribute "apiKey"');
    });

    await expect(run()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to decrypt connector "connector-1" in space "sales" for its event identity: Unable to decrypt attribute "apiKey"'
    );
  });
});
