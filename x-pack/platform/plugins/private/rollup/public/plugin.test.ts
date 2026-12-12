/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { homePluginMock } from '@kbn/home-plugin/public/mocks';
import { managementPluginMock } from '@kbn/management-plugin/public/mocks';
import { RollupPlugin } from './plugin';

const startPlugin = (canManageRollupJobs: boolean) => {
  const plugin = new RollupPlugin(
    coreMock.createPluginInitializerContext({ ui: { enabled: true } })
  );
  const home = homePluginMock.createSetupContract();
  plugin.setup(coreMock.createSetup(), {
    home,
    management: managementPluginMock.createSetupContract(),
    dataViews: dataViewPluginMocks.createSetupContract(),
  });

  const coreStart = coreMock.createStart();
  coreStart.application.capabilities = {
    ...coreStart.application.capabilities,
    management: { data: { rollup_jobs: canManageRollupJobs } },
  };
  plugin.start(coreStart);

  const [[catalogueEntry]] = jest.mocked(home.featureCatalogue.register).mock.calls;
  return { catalogueEntry };
};

describe('RollupPlugin feature catalogue entry', () => {
  describe('WHEN the rollup jobs management app is available', () => {
    it('SHOULD be visible', () => {
      const { catalogueEntry } = startPlugin(true);

      expect(catalogueEntry.visible?.()).toBe(true);
    });
  });

  describe('WHEN the rollup jobs management app is unavailable', () => {
    it('SHOULD be hidden', () => {
      const { catalogueEntry } = startPlugin(false);

      expect(catalogueEntry.visible?.()).toBe(false);
    });
  });
});
