/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { SearchBoostPlugin } from './plugin';

const setup = (projectType?: string) => {
  const core = coreMock.createSetup();
  const features = { registerElasticsearchFeature: jest.fn() };
  const cloud = { serverless: { projectType } } as unknown as CloudSetup;
  new SearchBoostPlugin().setup(core, {
    features: features as unknown as FeaturesPluginSetup,
    cloud,
  });
  return { core, features };
};

describe('SearchBoostPlugin setup', () => {
  it('registers the routes and the Elasticsearch feature in Vector DB projects', () => {
    const { core, features } = setup('vectordb');

    expect(core.http.createRouter).toHaveBeenCalled();
    expect(features.registerElasticsearchFeature).toHaveBeenCalledTimes(1);
  });

  it.each(['search', 'observability', 'security', undefined])(
    'registers nothing in %s projects',
    (projectType) => {
      const { core, features } = setup(projectType);

      expect(core.http.createRouter).not.toHaveBeenCalled();
      expect(features.registerElasticsearchFeature).not.toHaveBeenCalled();
    }
  );
});
