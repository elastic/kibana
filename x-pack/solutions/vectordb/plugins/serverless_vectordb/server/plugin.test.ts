/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import type { DataViewsServerPluginStart } from '@kbn/data-views-plugin/server';
import { ServerlessVectordbPlugin } from './plugin';
import type { StartDependencies } from './types';

/** Minimal in-memory stand-in for the data views service default handling. */
const createFakeDataViews = (initialDefault: string | null, onCreate?: () => Promise<void>) => {
  const views = new Set<string>();
  let defaultIndex = initialDefault;
  const service = {
    get: jest.fn(async (id: string) => {
      if (!views.has(id)) throw new Error('not found');
    }),
    getDefaultId: jest.fn(async () => defaultIndex),
    getDefault: jest.fn(async () =>
      defaultIndex && views.has(defaultIndex) ? defaultIndex : null
    ),
    defaultDataViewExists: jest.fn(async () => views.size > 0),
    createAndSave: jest.fn(async ({ id }: { id: string }) => {
      await onCreate?.();
      views.add(id);
      return { id };
    }),
    setDefault: jest.fn(async (id: string | null, force = false) => {
      if (force || !defaultIndex) defaultIndex = id;
    }),
  };
  const initializerContext = coreMock.createPluginInitializerContext({});
  return {
    getDefaultIndex: () => defaultIndex,
    addView: (id: string) => views.add(id),
    service,
    logger: initializerContext.logger.get(),
    start: async () => {
      const plugin = new ServerlessVectordbPlugin(initializerContext);
      plugin.start(coreMock.createStart(), {
        dataViews: {
          dataViewsServiceFactory: jest.fn().mockResolvedValue(service),
        } as unknown as DataViewsServerPluginStart,
      } as unknown as StartDependencies);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
};

describe('ServerlessVectordbPlugin default data view bootstrap', () => {
  it('sets the created data view as default when none is configured', async () => {
    const fake = createFakeDataViews(null);
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('default_all_data_id');
  });

  it('replaces a stale defaultIndex', async () => {
    const fake = createFakeDataViews('deleted-id');
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('default_all_data_id');
  });

  it('retries the whole bootstrap on the next startup when setting the default fails', async () => {
    const fake = createFakeDataViews(null);
    fake.service.setDefault.mockRejectedValueOnce(new Error('write rejected'));
    await fake.start();
    expect(fake.service.createAndSave).not.toHaveBeenCalled();
    expect(fake.getDefaultIndex()).toBeNull();

    await fake.start();
    expect(fake.service.createAndSave).toHaveBeenCalledTimes(1);
    expect(fake.getDefaultIndex()).toBe('default_all_data_id');
  });

  it('restores the previous setting when creating the view fails', async () => {
    const fake = createFakeDataViews('deleted-id');
    fake.service.createAndSave.mockRejectedValueOnce(new Error('create failed'));
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('deleted-id');
  });

  it('keeps a default an admin set while the failed create was pending', async () => {
    const fake = createFakeDataViews('deleted-id');
    fake.service.createAndSave.mockImplementationOnce(async () => {
      fake.addView('admin-id');
      await fake.service.setDefault('admin-id', true);
      throw new Error('create failed');
    });
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('admin-id');
  });

  it('reports a failed rollback check instead of overwriting the setting', async () => {
    const fake = createFakeDataViews(null);
    fake.service.createAndSave.mockRejectedValueOnce(new Error('create failed'));
    fake.service.getDefaultId
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('settings read failed'));
    await fake.start();
    expect(fake.service.setDefault).toHaveBeenCalledTimes(1);
    expect(fake.getDefaultIndex()).toBe('default_all_data_id');
    expect(fake.logger.warn).toHaveBeenCalledWith(expect.stringContaining('settings read failed'));
    expect(fake.logger.warn).toHaveBeenCalledWith(expect.stringContaining('create failed'));
  });

  it('keeps the default when another instance created the view first', async () => {
    const fake = createFakeDataViews(null);
    fake.service.createAndSave.mockImplementationOnce(async () => {
      fake.addView('default_all_data_id');
      throw new Error('conflict');
    });
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('default_all_data_id');
  });

  it('creates the view without rewriting a setting that already points at it', async () => {
    const fake = createFakeDataViews('default_all_data_id');
    await fake.start();
    expect(fake.service.setDefault).not.toHaveBeenCalled();
    expect(fake.service.createAndSave).toHaveBeenCalledTimes(1);
  });

  it('does not restore a default an admin cleared after bootstrap', async () => {
    const fake = createFakeDataViews(null);
    await fake.start();
    await fake.service.setDefault(null, true);

    await fake.start();
    expect(fake.getDefaultIndex()).toBeNull();
  });

  it('keeps a valid default configured while createAndSave is pending', async () => {
    const fake = createFakeDataViews(null, async () => {
      fake.addView('other-id');
      // the management UI writes the setting unconditionally
      await fake.service.setDefault('other-id', true);
    });
    await fake.start();
    expect(fake.getDefaultIndex()).toBe('other-id');
  });
});
