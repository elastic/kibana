/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import type { ElasticAppsProvider } from './types';
import { ElasticAppsPlugin } from './plugin';

const provider = {
  privileges: { read: 'read', manage: 'manage', configure: 'configure' },
} as unknown as ElasticAppsProvider;

describe('ElasticAppsPlugin setup', () => {
  it('registers the connection saved object type only once a provider registers', () => {
    const core = coreMock.createSetup();
    const setup = new ElasticAppsPlugin(coreMock.createPluginInitializerContext()).setup(core, {});

    expect(core.savedObjects.registerType).not.toHaveBeenCalled();

    setup.registerProvider(provider);

    expect(core.savedObjects.registerType).toHaveBeenCalledTimes(1);
    expect(core.savedObjects.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'relay-app-connection' })
    );
  });
});
