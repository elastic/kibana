/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import type { KibanaSolution } from '@kbn/projects-solutions-groups';
import type { ElasticAppsProvider } from './types';
import { ElasticAppsPlugin } from './plugin';

const providerFor = (solution: KibanaSolution) =>
  ({
    solution,
    privileges: { read: 'read', manage: 'manage', configure: 'configure' },
  }) as unknown as ElasticAppsProvider;

const setupWith = (projectType?: KibanaSolution) => {
  const core = coreMock.createSetup();
  const cloud = cloudMock.createSetup();
  cloud.serverless.projectType = projectType;
  const setup = new ElasticAppsPlugin(coreMock.createPluginInitializerContext()).setup(core, {
    cloud,
  });
  return { core, setup };
};

describe('ElasticAppsPlugin setup', () => {
  it.each<[string, KibanaSolution | undefined, KibanaSolution, boolean]>([
    ['stateful Kibana uses the Observability provider', undefined, 'observability', true],
    ['a Security project uses the Security provider', 'security', 'security', true],
    ['a Security project ignores the Observability provider', 'security', 'observability', false],
  ])('%s', (_, projectType, solution, registers) => {
    const { core, setup } = setupWith(projectType);

    setup.registerProvider(providerFor(solution));

    expect(core.savedObjects.registerType).toHaveBeenCalledTimes(registers ? 1 : 0);
    if (registers) {
      expect(core.savedObjects.registerType).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'relay-app-connection' })
      );
    }
  });

  it('refuses a second provider for the running solution', () => {
    const { setup } = setupWith('security');
    setup.registerProvider(providerFor('security'));

    expect(() => setup.registerProvider(providerFor('security'))).toThrow(
      'An Elastic apps provider for security is already registered'
    );
  });
});
