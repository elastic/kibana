/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { APPLICATION_SETTINGS_SO_TYPE, applicationSettingsId } from '../../saved_objects';
import { getApdexThreshold, getApdexThresholds, saveApdexThreshold } from './apdex_thresholds';

const DEFAULT = { thresholdMs: 3000, isDefault: true };
const logger = loggingSystemMock.createLogger();

/** A client of a space that keeps what is created, as saved objects do. */
const createStoringClient = (
  store = new Map<string, Record<string, unknown>>(),
  namespace?: string
) => {
  const client = savedObjectsClientMock.create();
  client.getCurrentNamespace.mockReturnValue(namespace);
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
    expect(await getApdexThreshold(createStoringClient(), 'shop-web', logger)).toEqual(DEFAULT);
  });

  it('is the saved threshold after saving it, and the default again after a null', async () => {
    const client = createStoringClient();

    expect(await saveApdexThreshold(client, 'shop-web', 2000)).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(client, 'shop-web', logger)).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(client, 'other-app', logger)).toEqual(DEFAULT);

    expect(await saveApdexThreshold(client, 'shop-web', null)).toEqual(DEFAULT);
    expect(await getApdexThreshold(client, 'shop-web', logger)).toEqual(DEFAULT);
  });

  it('is the default, warned of once, when the saved object is invalid or forbidden', async () => {
    jest.clearAllMocks();
    const client = savedObjectsClientMock.create();
    client.get.mockResolvedValue({
      attributes: { serviceName: 'imported', apdexThresholdMs: 'fast' },
    } as never);

    expect(await getApdexThreshold(client, 'imported', logger)).toEqual(DEFAULT);
    expect(await getApdexThreshold(client, 'imported', logger)).toEqual(DEFAULT);
    expect(logger.warn).toHaveBeenCalledTimes(1);

    client.get.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateForbiddenError(new Error('Unauthorized'))
    );
    expect(await getApdexThreshold(client, 'hidden', logger)).toEqual(DEFAULT);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('rethrows errors other than a missing object', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(new Error('boom'));

    await expect(getApdexThreshold(client, 'shop-web', logger)).rejects.toThrow('boom');
  });
});

describe('saveApdexThreshold', () => {
  it('overwrites the object of the service name by its stable id', async () => {
    const client = createStoringClient();

    await saveApdexThreshold(client, 'shop-web', 2000);

    expect(client.create).toHaveBeenCalledWith(
      APPLICATION_SETTINGS_SO_TYPE,
      { serviceName: 'shop-web', apdexThresholdMs: 2000 },
      { id: applicationSettingsId('shop-web', undefined), overwrite: true }
    );
  });

  it('keeps a threshold per space for the same service name', async () => {
    // One store, as the objects of every space share the index.
    const store = new Map<string, Record<string, unknown>>();
    const defaultSpace = createStoringClient(store);
    const marketing = createStoringClient(store, 'marketing');

    await saveApdexThreshold(defaultSpace, 'checkout-web', 2000);
    await saveApdexThreshold(marketing, 'checkout-web', 4000);

    expect(await getApdexThreshold(defaultSpace, 'checkout-web', logger)).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(marketing, 'checkout-web', logger)).toEqual({
      thresholdMs: 4000,
      isDefault: false,
    });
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
  /** A client whose `bulkGet` answers each id with its entry of `objects`, or a 404. */
  const bulkGetClient = (objects: Record<string, unknown>) => {
    const client = savedObjectsClientMock.create();
    client.getCurrentNamespace.mockReturnValue('marketing');
    client.bulkGet.mockImplementation((async (requests: Array<{ id: string; type: string }>) => ({
      saved_objects: requests.map(({ id, type }) => ({
        id,
        type,
        ...((objects[id] as object) ?? {
          error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
        }),
      })),
    })) as never);
    return client;
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads the settings of the listed applications only, by id, and gives the default to the rest', async () => {
    const client = bulkGetClient({
      [applicationSettingsId('shop-web', 'marketing')]: {
        attributes: { serviceName: 'shop-web', apdexThresholdMs: 2000 },
      },
    });

    const thresholdOf = await getApdexThresholds(client, ['shop-web', 'docs'], logger);

    expect(client.bulkGet).toHaveBeenCalledWith([
      { type: APPLICATION_SETTINGS_SO_TYPE, id: applicationSettingsId('shop-web', 'marketing') },
      { type: APPLICATION_SETTINGS_SO_TYPE, id: applicationSettingsId('docs', 'marketing') },
    ]);
    expect(thresholdOf('shop-web')).toEqual({ thresholdMs: 2000, isDefault: false });
    expect(thresholdOf('docs')).toEqual(DEFAULT);
    expect([...thresholdOf.savedThresholds]).toEqual([['shop-web', 2000]]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads nothing without an application', async () => {
    const client = bulkGetClient({});

    const thresholdOf = await getApdexThresholds(client, [], logger);

    expect(client.bulkGet).not.toHaveBeenCalled();
    expect(thresholdOf.savedThresholds.size).toBe(0);
  });

  it('leaves an application whose setting is invalid or unreadable at the default, without failing the others', async () => {
    const client = bulkGetClient({
      [applicationSettingsId('broken', 'marketing')]: {
        attributes: { serviceName: 'broken', apdexThresholdMs: 'fast' },
      },
      [applicationSettingsId('forbidden', 'marketing')]: {
        error: { statusCode: 403, error: 'Forbidden', message: 'Unauthorized' },
      },
      [applicationSettingsId('shop-web', 'marketing')]: {
        attributes: { serviceName: 'shop-web', apdexThresholdMs: 2000 },
      },
    });

    const thresholdOf = await getApdexThresholds(
      client,
      ['broken', 'forbidden', 'shop-web'],
      logger
    );

    expect(thresholdOf('broken')).toEqual(DEFAULT);
    expect(thresholdOf('forbidden')).toEqual(DEFAULT);
    expect(thresholdOf('shop-web')).toEqual({ thresholdMs: 2000, isDefault: false });
    expect(logger.warn).toHaveBeenCalledTimes(2);

    // Each bad object is logged once, not on every load of the list.
    await getApdexThresholds(client, ['broken', 'forbidden', 'shop-web'], logger);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('leaves every application at the default when the settings type is forbidden as a whole', async () => {
    const client = savedObjectsClientMock.create();
    client.bulkGet.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateForbiddenError(new Error('Unable to bulk_get'))
    );

    const thresholdOf = await getApdexThresholds(client, ['shop-web', 'docs'], logger);

    expect(thresholdOf('shop-web')).toEqual(DEFAULT);
    expect(thresholdOf('docs')).toEqual(DEFAULT);
    expect(thresholdOf.savedThresholds.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('rethrows a failed read other than a forbidden one', async () => {
    const client = savedObjectsClientMock.create();
    client.bulkGet.mockRejectedValue(new Error('boom'));

    await expect(getApdexThresholds(client, ['shop-web'], logger)).rejects.toThrow('boom');
  });
});
