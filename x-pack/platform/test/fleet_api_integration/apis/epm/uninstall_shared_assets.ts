/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

// Both packages install the `logs-shared_dataset.test` data stream assets.
const PACKAGE_A = 'shared_dataset_a';
const PACKAGE_B = 'shared_dataset_b';
const VERSION = '1.0.0';
const INDEX_TEMPLATE = 'logs-shared_dataset.test';
const COMPONENT_TEMPLATE = 'logs-shared_dataset.test@package';
const PIPELINE = `logs-shared_dataset.test-${VERSION}`;

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const es = getService('es');
  const fleetAndAgents = getService('fleetAndAgents');

  const installPackage = async (name: string) => {
    await supertest
      .post(`/api/fleet/epm/packages/${name}/${VERSION}`)
      .set('kbn-xsrf', 'xxxx')
      .send({ force: true })
      .expect(200);
  };

  const uninstallPackage = async (name: string) => {
    await supertest
      .delete(`/api/fleet/epm/packages/${name}/${VERSION}`)
      .set('kbn-xsrf', 'xxxx')
      .expect(200);
  };

  const getInstalledEsIds = async (name: string): Promise<string[]> => {
    const { body } = await supertest.get(`/api/fleet/epm/packages/${name}/${VERSION}`).expect(200);
    return body.item.installationInfo.installed_es.map(({ id }: { id: string }) => id);
  };

  const getSharedAssets = async () => {
    const [indexTemplate, componentTemplate, pipeline] = await Promise.all([
      es.indices.getIndexTemplate({ name: INDEX_TEMPLATE }, { ignore: [404] }),
      es.cluster.getComponentTemplate({ name: COMPONENT_TEMPLATE }, { ignore: [404] }),
      es.ingest.getPipeline({ id: PIPELINE }, { ignore: [404] }),
    ]);
    return {
      indexTemplate: indexTemplate.index_templates?.[0]?.index_template,
      componentTemplate: componentTemplate.component_templates?.[0]?.component_template,
      pipeline: pipeline[PIPELINE],
    };
  };

  const uninstallIfInstalled = async (name: string) => {
    await supertest.delete(`/api/fleet/epm/packages/${name}/${VERSION}`).set('kbn-xsrf', 'xxxx');
  };

  describe('uninstalls a package whose assets another package also installs', () => {
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      await fleetAndAgents.setup();
    });

    beforeEach(async () => {
      await installPackage(PACKAGE_A);
      await installPackage(PACKAGE_B);
    });

    afterEach(async () => {
      await uninstallIfInstalled(PACKAGE_A);
      await uninstallIfInstalled(PACKAGE_B);
    });

    it('records the shared assets for both packages', async () => {
      for (const name of [PACKAGE_A, PACKAGE_B]) {
        expect(await getInstalledEsIds(name)).to.contain(INDEX_TEMPLATE);
        expect(await getInstalledEsIds(name)).to.contain(COMPONENT_TEMPLATE);
        expect(await getInstalledEsIds(name)).to.contain(PIPELINE);
      }
    });

    it('keeps the shared assets when the package that installed them first is uninstalled', async () => {
      await uninstallPackage(PACKAGE_A);

      const { indexTemplate, componentTemplate, pipeline } = await getSharedAssets();
      expect(indexTemplate?._meta?.package?.name).to.be(PACKAGE_B);
      expect(componentTemplate?._meta?.package?.name).to.be(PACKAGE_B);
      expect(pipeline?._meta?.package?.name).to.be(PACKAGE_B);
    });

    it('keeps the shared assets when the package that wrote them last is uninstalled', async () => {
      await uninstallPackage(PACKAGE_B);

      const { indexTemplate, componentTemplate, pipeline } = await getSharedAssets();
      expect(indexTemplate).not.to.be(undefined);
      expect(componentTemplate).not.to.be(undefined);
      expect(pipeline).not.to.be(undefined);
    });

    it('deletes the shared assets once no installed package uses them', async () => {
      await uninstallPackage(PACKAGE_A);
      await uninstallPackage(PACKAGE_B);

      const { indexTemplate, componentTemplate, pipeline } = await getSharedAssets();
      expect(indexTemplate).to.be(undefined);
      expect(componentTemplate).to.be(undefined);
      expect(pipeline).to.be(undefined);
    });
  });
}
