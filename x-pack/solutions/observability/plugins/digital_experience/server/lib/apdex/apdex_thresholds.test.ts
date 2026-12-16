/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { APPLICATION_SETTINGS_SO_TYPE, applicationSettingsId } from '../../saved_objects';
import { getApdexThreshold, getApdexThresholds, saveApdexThreshold } from './apdex_thresholds';

const DEFAULT = { thresholdMs: 3000, isDefault: true };

/** A client that keeps what is created, as saved objects do. */
const createStoringClient = () => {
  const store = new Map<string, Record<string, unknown>>();
  const client = savedObjectsClientMock.create();
  client.create.mockImplementation((async (
    _type: string,
    attributes: Record<string, unknown>,
    options?: { id?: string }
  ) => {
    store.set(String(options?.id), attributes);
    return { id: options?.id, attributes };
  }) as never);
  client.get.mockImplementation((async (type: string, id: string) => {
    const attributes = store.get(id);
    if (!attributes) {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    }
    return { id, type, attributes };
  }) as never);
  client.delete.mockImplementation((async (type: string, id: string) => {
    if (!store.delete(id)) {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    }
    return {};
  }) as never);
  return client;
};

describe('getApdexThreshold', () => {
  it('is the default, flagged as such, while nothing is saved', async () => {
    expect(await getApdexThreshold(createStoringClient(), 'shop-web')).toEqual(DEFAULT);
  });

  it('is the saved threshold after saving it, and the default again after a null', async () => {
    const client = createStoringClient();

    expect(await saveApdexThreshold(client, 'shop-web', 2000)).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(client, 'shop-web')).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(client, 'other-app')).toEqual(DEFAULT);

    expect(await saveApdexThreshold(client, 'shop-web', null)).toEqual(DEFAULT);
    expect(await getApdexThreshold(client, 'shop-web')).toEqual(DEFAULT);
  });

  it('rethrows errors other than a missing object', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(new Error('boom'));

    await expect(getApdexThreshold(client, 'shop-web')).rejects.toThrow('boom');
  });
});

describe('saveApdexThreshold', () => {
  it('overwrites the object of the service name by its stable id', async () => {
    const client = createStoringClient();

    await saveApdexThreshold(client, 'shop-web', 2000);

    expect(client.create).toHaveBeenCalledWith(
      APPLICATION_SETTINGS_SO_TYPE,
      { serviceName: 'shop-web', apdexThresholdMs: 2000 },
      { id: applicationSettingsId('shop-web'), overwrite: true }
    );
  });

  it('resets an application that has no saved threshold without failing', async () => {
    expect(await saveApdexThreshold(createStoringClient(), 'shop-web', null)).toEqual(DEFAULT);
  });

  it('rethrows a failed delete other than a missing object', async () => {
    const client = savedObjectsClientMock.create();
    client.delete.mockRejectedValue(new Error('boom'));

    await expect(saveApdexThreshold(client, 'shop-web', null)).rejects.toThrow('boom');
  });
});

describe('getApdexThresholds', () => {
  it('reads every saved threshold with one find, and gives the default to the rest', async () => {
    const client = savedObjectsClientMock.create();
    client.find.mockResolvedValue({
      saved_objects: [
        { attributes: { serviceName: 'shop-web', apdexThresholdMs: 2000 } },
        { attributes: { serviceName: 'docs', apdexThresholdMs: 500 } },
      ],
    } as never);

    const thresholdOf = await getApdexThresholds(client);

    expect(client.find).toHaveBeenCalledTimes(1);
    expect(client.find).toHaveBeenCalledWith({
      type: APPLICATION_SETTINGS_SO_TYPE,
      perPage: 1000,
    });
    expect(thresholdOf('shop-web')).toEqual({ thresholdMs: 2000, isDefault: false });
    expect(thresholdOf('docs')).toEqual({ thresholdMs: 500, isDefault: false });
    expect(thresholdOf('unknown')).toEqual(DEFAULT);
  });
});
