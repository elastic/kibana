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

    expect(await getApdexThreshold(defaultSpace, 'checkout-web')).toEqual({
      thresholdMs: 2000,
      isDefault: false,
    });
    expect(await getApdexThreshold(marketing, 'checkout-web')).toEqual({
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

/** A finder that yields `pages` of settings objects, each under the id `getApdexThreshold` reads. */
const finderOf = (
  pages: Array<Array<{ serviceName: string; apdexThresholdMs: number; id?: string }>>
) => {
  const close = jest.fn();
  return {
    close,
    finder: {
      close,
      async *find() {
        for (const page of pages) {
          yield {
            saved_objects: page.map(({ id, ...attributes }) => ({
              id: id ?? applicationSettingsId(attributes.serviceName, 'marketing'),
              attributes,
            })),
          };
        }
      },
    } as never,
  };
};

describe('getApdexThresholds', () => {
  it('reads every page of saved thresholds, and gives the default to the rest', async () => {
    const client = savedObjectsClientMock.create();
    client.getCurrentNamespace.mockReturnValue('marketing');
    // Past the first page, as a space can save more than a page of settings.
    const { close, finder } = finderOf([
      [{ serviceName: 'shop-web', apdexThresholdMs: 2000 }],
      [{ serviceName: 'docs', apdexThresholdMs: 500 }],
    ]);
    client.createPointInTimeFinder.mockReturnValue(finder);

    const thresholdOf = await getApdexThresholds(client);

    expect(client.createPointInTimeFinder).toHaveBeenCalledWith({
      type: APPLICATION_SETTINGS_SO_TYPE,
      perPage: 1000,
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(thresholdOf('shop-web')).toEqual({ thresholdMs: 2000, isDefault: false });
    expect(thresholdOf('docs')).toEqual({ thresholdMs: 500, isDefault: false });
    expect(thresholdOf('unknown')).toEqual(DEFAULT);
    expect([...thresholdOf.savedThresholds]).toEqual([
      ['shop-web', 2000],
      ['docs', 500],
    ]);
  });

  it('skips an object under another id, so the list agrees with the Overview', async () => {
    const client = savedObjectsClientMock.create();
    client.getCurrentNamespace.mockReturnValue('marketing');
    // As saved before the id held the space: the Overview, reading by id, never finds it.
    const { finder } = finderOf([
      [{ serviceName: 'checkout-web', apdexThresholdMs: 2000, id: 'pre-space-id' }],
    ]);
    client.createPointInTimeFinder.mockReturnValue(finder);

    const thresholdOf = await getApdexThresholds(client);

    expect(thresholdOf('checkout-web')).toEqual(DEFAULT);
    expect([...thresholdOf.savedThresholds]).toEqual([]);
  });
});
