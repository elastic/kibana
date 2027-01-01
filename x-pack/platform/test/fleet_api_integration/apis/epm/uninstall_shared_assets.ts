/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

// Both packages install the `logs-shared_dataset.test` templates, each with its own versioned
// ingest pipeline. Package B is installed last, so the templates point to its pipeline.
const PACKAGE_A = { name: 'shared_dataset_a', version: '1.0.0' };
const PACKAGE_B = { name: 'shared_dataset_b', version: '2.0.0' };
const INDEX_TEMPLATE = 'logs-shared_dataset.test';
const COMPONENT_TEMPLATE = 'logs-shared_dataset.test@package';
const PIPELINE_A = `logs-shared_dataset.test-${PACKAGE_A.version}`;
const PIPELINE_B = `logs-shared_dataset.test-${PACKAGE_B.version}`;

type Package = typeof PACKAGE_A;

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const es = getService('es');
  const fleetAndAgents = getService('fleetAndAgents');

  const installPackage = async ({ name, version }: Package) => {
    await supertest
      .post(`/api/fleet/epm/packages/${name}/${version}`)
      .set('kbn-xsrf', 'xxxx')
      .send({ force: true })
      .expect(200);
  };

  const uninstallPackage = async ({ name, version }: Package) => {
    await supertest
      .delete(`/api/fleet/epm/packages/${name}/${version}`)
      .set('kbn-xsrf', 'xxxx')
      .expect(200);
  };

  const uninstallIfInstalled = async ({ name, version }: Package) => {
    await supertest.delete(`/api/fleet/epm/packages/${name}/${version}`).set('kbn-xsrf', 'xxxx');
  };

  const getInstalledEsIds = async ({ name, version }: Package): Promise<string[]> => {
    const { body } = await supertest.get(`/api/fleet/epm/packages/${name}/${version}`).expect(200);
    return body.item.installationInfo.installed_es.map(({ id }: { id: string }) => id);
  };

  const getSharedAssets = async () => {
    const [indexTemplate, componentTemplate, pipelines] = await Promise.all([
      es.indices.getIndexTemplate({ name: INDEX_TEMPLATE }, { ignore: [404] }),
      es.cluster.getComponentTemplate({ name: COMPONENT_TEMPLATE }, { ignore: [404] }),
      es.ingest.getPipeline({ id: `${PIPELINE_A},${PIPELINE_B}` }, { ignore: [404] }),
    ]);
    return {
      indexTemplate: indexTemplate.index_templates?.[0]?.index_template,
      componentTemplate: componentTemplate.component_templates?.[0]?.component_template,
      pipelineA: pipelines[PIPELINE_A],
      pipelineB: pipelines[PIPELINE_B],
    };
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
      // A pipeline kept for a template is not recorded by any package once both are removed.
      await es.ingest.deletePipeline({ id: PIPELINE_B }, { ignore: [404] });
    });

    it('records the shared templates for both packages', async () => {
      for (const pkg of [PACKAGE_A, PACKAGE_B]) {
        const ids = await getInstalledEsIds(pkg);
        expect(ids).to.contain(INDEX_TEMPLATE);
        expect(ids).to.contain(COMPONENT_TEMPLATE);
      }
    });

    it('keeps the shared templates when the package that installed them first is uninstalled', async () => {
      await uninstallPackage(PACKAGE_A);

      const { indexTemplate, componentTemplate, pipelineA, pipelineB } = await getSharedAssets();
      expect(indexTemplate?._meta?.package?.name).to.be(PACKAGE_B.name);
      expect(componentTemplate?._meta?.package?.name).to.be(PACKAGE_B.name);
      expect(componentTemplate?.template.settings?.index?.default_pipeline).to.be(PIPELINE_B);
      expect(pipelineB).not.to.be(undefined);
      expect(pipelineA).to.be(undefined);
    });

    it('keeps the shared templates and the pipeline they use when the package that wrote them last is uninstalled', async () => {
      await uninstallPackage(PACKAGE_B);

      const { indexTemplate, componentTemplate, pipelineA, pipelineB } = await getSharedAssets();
      expect(indexTemplate).not.to.be(undefined);
      expect(componentTemplate?.template.settings?.index?.default_pipeline).to.be(PIPELINE_B);
      expect(pipelineB).not.to.be(undefined);
      expect(pipelineA).not.to.be(undefined);
    });

    it('deletes the shared templates once no installed package uses them, in either order', async () => {
      await uninstallPackage(PACKAGE_A);
      await uninstallPackage(PACKAGE_B);

      let assets = await getSharedAssets();
      expect(assets.indexTemplate).to.be(undefined);
      expect(assets.componentTemplate).to.be(undefined);
      expect(assets.pipelineA).to.be(undefined);
      expect(assets.pipelineB).to.be(undefined);

      await installPackage(PACKAGE_A);
      await installPackage(PACKAGE_B);
      await uninstallPackage(PACKAGE_B);
      await uninstallPackage(PACKAGE_A);

      assets = await getSharedAssets();
      expect(assets.indexTemplate).to.be(undefined);
      expect(assets.componentTemplate).to.be(undefined);
      expect(assets.pipelineA).to.be(undefined);
    });
  });
}
