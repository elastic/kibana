/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { createUsageCollectionSetupMock } from '@kbn/usage-collection-plugin/server/mocks';
import { SearchBoostPlugin } from './plugin';

const setup = (projectType?: string) => {
  const core = coreMock.createSetup();
  const features = { registerElasticsearchFeature: jest.fn() };
  const cloud = { serverless: { projectType } } as unknown as CloudSetup;
  const usageCollection = createUsageCollectionSetupMock();
  new SearchBoostPlugin(coreMock.createPluginInitializerContext()).setup(core, {
    features: features as unknown as FeaturesPluginSetup,
    cloud,
    usageCollection,
  });
  return { core, features, usageCollection };
};

describe('SearchBoostPlugin setup', () => {
  it('registers the routes and the Elasticsearch feature in Vector DB projects', () => {
    const { core, features } = setup('vectordb');

    expect(core.http.createRouter).toHaveBeenCalled();
    expect(features.registerElasticsearchFeature).toHaveBeenCalledTimes(1);
  });

  it('registers the usage collector in Vector DB projects', () => {
    const { usageCollection } = setup('vectordb');

    expect(usageCollection.registerCollector).toHaveBeenCalledTimes(1);
  });

  it.each(['search', 'observability', 'security', undefined])(
    'registers nothing in %s projects',
    (projectType) => {
      const { core, features, usageCollection } = setup(projectType);

      expect(core.http.createRouter).not.toHaveBeenCalled();
      expect(features.registerElasticsearchFeature).not.toHaveBeenCalled();
      expect(usageCollection.registerCollector).not.toHaveBeenCalled();
    }
  );
});
