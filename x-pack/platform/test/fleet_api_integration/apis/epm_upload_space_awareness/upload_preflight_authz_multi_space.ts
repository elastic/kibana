/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import AdmZip from 'adm-zip';

import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { setupTestUsers, testUsers } from '../test_users';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const fleetAndAgents = getService('fleetAndAgents');
  const retry = getService('retry');
  const security = getService('security');
  const kibanaServer = getService('kibanaServer');

  const privilegeTestPkgName = 'preflight_authz_test';
  const privilegeTestPkgVersion = '1.0.0';

  function buildPackageZipWithAssetType(assetType: string, assetContent: object): Buffer {
    const pkgKey = `${privilegeTestPkgName}-${privilegeTestPkgVersion}`;
    const zip = new AdmZip();
    zip.addFile(
      `${pkgKey}/manifest.yml`,
      Buffer.from(
        [
          `name: ${privilegeTestPkgName}`,
          `title: Preflight Authz Test`,
          `version: ${privilegeTestPkgVersion}`,
          `description: Test package for preflight authz checks`,
          `type: integration`,
          `format_version: 1.0.0`,
          `categories: []`,
          `conditions:`,
          `  kibana.version: "^8.0.0"`,
          `owner:`,
          `  github: elastic/fleet`,
        ].join('\n')
      )
    );
    zip.addFile(
      `${pkgKey}/kibana/${assetType}/test-asset.json`,
      Buffer.from(JSON.stringify(assetContent))
    );
    return zip.toBuffer();
  }

  // Runs with space awareness enabled: fleetv2 privileges can only be scoped to a subset of
  // spaces in that mode, which this suite needs for the default-space-only user.
  describe('Upload preflight asset privilege checks (multi-Space)', () => {
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      await fleetAndAgents.setup();
      await setupTestUsers(security, true);
    });

    beforeEach(async () => {
      // Wait until the process-wide upload rate-limit has expired before each test.
      const probe = Buffer.from('not-a-zip');
      await retry.tryForTime(15_000, async () => {
        const { status } = await supertest
          .post('/api/fleet/epm/packages')
          .set('kbn-xsrf', 'xxxx')
          .type('application/zip')
          .send(probe);
        if (status === 429) {
          throw new Error('Upload rate limit still active');
        }
      });
    });

    afterEach(async () => {
      await supertest
        .delete(`/api/fleet/epm/packages/${privilegeTestPkgName}/${privilegeTestPkgVersion}`)
        .set('kbn-xsrf', 'xxxx');
    });

    // Verifies the multi-Space destination boundary: when a package was previously installed in
    // additional Spaces, uploading in the primary Space must check gated-asset privileges for all
    // destination Spaces, not just the request Space.
    describe('multi-Space destination authz', () => {
      const extraSpace = 'preflight-authz-extra';

      const securityRuleAsset = {
        id: 'test-rule-multispace',
        type: 'security-rule',
        attributes: {
          rule_id: 'test-rule-multispace',
          name: 'Test Rule Multispace',
          type: 'query',
          query: 'event.action: *',
          language: 'kuery',
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };

      beforeEach(async () => {
        // Pre-seed an install record that already has a security_rule ref in an additional Space.
        // This simulates a package previously installed into both default and the extra Space so
        // the preflight check must verify privileges for both destination Spaces.
        await kibanaServer.savedObjects.create({
          type: 'epm-packages',
          id: privilegeTestPkgName,
          overwrite: true,
          attributes: {
            name: privilegeTestPkgName,
            version: privilegeTestPkgVersion,
            install_status: 'installed',
            install_version: privilegeTestPkgVersion,
            install_started_at: new Date().toISOString(),
            install_source: 'upload',
            verification_status: 'unknown',
            installed_kibana_space_id: 'default',
            installed_kibana: [],
            installed_es: [],
            package_assets: [],
            additional_spaces_installed_kibana: {
              [extraSpace]: [{ id: 'pre-existing-rule', type: 'security-rule' }],
            },
          },
        });
      });

      it('rejects upload when caller lacks Security write access in destination additional Space — 403', async () => {
        const buf = buildPackageZipWithAssetType('security_rule', securityRuleAsset);

        // fleet_all_int_all_siem_default_only has siemV2:all scoped to [default] only,
        // so it lacks Security write access in the extra Space where the existing rule ref lives.
        await supertestWithoutAuth
          .post('/api/fleet/epm/packages')
          .auth(
            testUsers.fleet_all_int_all_siem_default_only.username,
            testUsers.fleet_all_int_all_siem_default_only.password
          )
          .set('kbn-xsrf', 'xxxx')
          .type('application/zip')
          .send(buf)
          .expect(403);
      });

      it('allows upload when caller has Security write access in all destination Spaces — 200', async () => {
        const buf = buildPackageZipWithAssetType('security_rule', securityRuleAsset);

        // fleet_all_int_all_siem_all has siemV2:all in spaces: ['*'] — covers the extra Space too.
        await supertestWithoutAuth
          .post('/api/fleet/epm/packages')
          .auth(
            testUsers.fleet_all_int_all_siem_all.username,
            testUsers.fleet_all_int_all_siem_all.password
          )
          .set('kbn-xsrf', 'xxxx')
          .type('application/zip')
          .send(buf)
          .expect(200);
      });
    });
  });
}
