/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import expect from '@kbn/expect';
import { PACKAGES_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common/constants';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const kibanaServer = getService('kibanaServer');
  const fleetAndAgents = getService('fleetAndAgents');

  const pkgName = 'multiple_versions';

  const uninstallPackage = async (name: string, version: string) => {
    await supertest
      .delete(`/api/fleet/epm/packages/${name}/${version}`)
      .set('kbn-xsrf', 'xxxx')
      .send({ force: true });
  };

  const getInstallation = async () => {
    const res = await supertest
      .get(`/api/fleet/epm/packages/${pkgName}?prerelease=true`)
      .set('kbn-xsrf', 'xxxx')
      .expect(200);
    return res.body.item.installationInfo;
  };

  describe('asset verification after install', () => {
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      await fleetAndAgents.setup();
    });

    afterEach(async () => {
      await uninstallPackage(pkgName, '0.1.0');
      await uninstallPackage(pkgName, '0.2.0');
    });

    it('does not fail an upgrade on stale installed_es references to missing assets', async () => {
      await supertest
        .post(`/api/fleet/epm/packages/${pkgName}/0.1.0`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true })
        .expect(200);

      // Reference an ES asset of an older version that no longer exists, like earlier upgrades
      // could leave in installed_es.
      const installation = await getInstallation();
      await kibanaServer.savedObjects.update({
        id: pkgName,
        type: PACKAGES_SAVED_OBJECT_TYPE,
        attributes: {
          installed_es: [
            ...installation.installed_es,
            { id: `logs-${pkgName}.test-0.0.1`, type: 'ingest_pipeline' },
          ],
        },
      });

      await supertest
        .post(`/api/fleet/epm/packages/${pkgName}/0.2.0`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true })
        .expect(200);

      const upgraded = await getInstallation();
      expect(upgraded.install_status).to.be('installed');
      expect(upgraded.version).to.be('0.2.0');
    });

    // Failing: See https://github.com/elastic/kibana/issues/310201
    describe.skip('skip_asset_verification', () => {
      it('is accepted by the install API', async () => {
        await supertest
          .post(`/api/fleet/epm/packages/${pkgName}/0.1.0`)
          .set('kbn-xsrf', 'xxxx')
          .send({ force: true, skip_asset_verification: true })
          .expect(200);

        expect((await getInstallation()).install_status).to.be('installed');
      });

      it('is accepted by the bulk install API', async () => {
        const res = await supertest
          .post(`/api/fleet/epm/packages/_bulk`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            packages: [{ name: pkgName, version: '0.1.0' }],
            force: true,
            skip_asset_verification: true,
          })
          .expect(200);

        expect(res.body.items[0].error).to.be(undefined);
        expect((await getInstallation()).install_status).to.be('installed');
      });

      it('is accepted by the upload API', async () => {
        // Fleet rejects an upload within 10s of the previous one with a 429
        await new Promise((resolve) => setTimeout(resolve, 10000));
        const buf = fs.readFileSync(
          path.join(path.dirname(__filename), '../fixtures/direct_upload_packages/apache_0.1.4.zip')
        );
        try {
          await supertest
            .post(`/api/fleet/epm/packages?skipAssetVerification=true`)
            .set('kbn-xsrf', 'xxxx')
            .type('application/zip')
            .send(buf)
            .expect(200);
        } finally {
          await uninstallPackage('apache', '0.1.4');
        }
      });
    });
  });
}
