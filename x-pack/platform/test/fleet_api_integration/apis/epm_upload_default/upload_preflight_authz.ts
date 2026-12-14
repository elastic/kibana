/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import AdmZip from 'adm-zip';
import expect from '@kbn/expect';
import { INGEST_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';

import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { setupTestUsers, testUsers } from '../test_users';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esClient = getService('es');
  const fleetAndAgents = getService('fleetAndAgents');
  const retry = getService('retry');
  const security = getService('security');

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

  describe('Upload preflight asset privilege checks', () => {
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      await fleetAndAgents.setup();
      await setupTestUsers(security);
    });

    beforeEach(async () => {
      // Wait until the process-wide upload rate-limit (10 s) has expired before each test.
      // The probe uses a deliberately invalid zip so it always fails before
      // setLastUploadInstallCache() is reached — each probe leaves the slot unchanged.
      // retry.tryForTime throws on 429 and succeeds on any other status, so the hook
      // unblocks as soon as the window clears.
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

    it('rejects upload of package with security_ai_prompt asset for Fleet-only user — 403', async () => {
      const aiPromptAsset = {
        id: 'test-prompt-id',
        type: 'security-ai-prompt',
        attributes: { name: 'Test Prompt', content: 'You are a security assistant.' },
      };
      const buf = buildPackageZipWithAssetType('security_ai_prompt', aiPromptAsset);

      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(testUsers.fleet_all_int_all.username, testUsers.fleet_all_int_all.password)
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(403);
    });

    it('rejects upload of package with security_rule asset for Fleet-only user — 403 before any install writes', async () => {
      const securityRuleAsset = {
        id: 'test-rule-id',
        type: 'security-rule',
        attributes: {
          name: 'Test Rule',
          type: 'query',
          query: 'event.action: *',
          language: 'kuery',
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };
      const buf = buildPackageZipWithAssetType('security_rule', securityRuleAsset);

      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(testUsers.fleet_all_int_all.username, testUsers.fleet_all_int_all.password)
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(403);

      // Verify no install state was written — the preflight check must have fired
      // before any saved object or package-install records were created.
      const installRecord = await esClient.search({
        index: INGEST_SAVED_OBJECT_INDEX,
        size: 0,
        rest_total_hits_as_int: true,
        query: {
          bool: {
            filter: [{ term: { 'epm-packages.name': privilegeTestPkgName } }],
          },
        },
      });
      expect(installRecord.hits.total).to.equal(0);
    });

    it('allows upload of package with security_rule asset for user with Fleet + SIEM all — 200', async () => {
      const securityRuleAsset = {
        id: 'test-rule-id',
        type: 'security-rule',
        attributes: {
          rule_id: 'test-rule-ok',
          name: 'Test Rule',
          type: 'query',
          query: 'event.action: *',
          language: 'kuery',
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };
      const buf = buildPackageZipWithAssetType('security_rule', securityRuleAsset);

      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(
          testUsers.fleet_all_int_all_siem_all.username,
          testUsers.fleet_all_int_all_siem_all.password
        )
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(200);
    });

    describe('security_rule upload with each flavour of Security access', () => {
      const securityRuleAsset = {
        id: 'test-rule-id',
        type: 'security-rule',
        attributes: {
          rule_id: 'test-rule-access',
          name: 'Test Rule',
          type: 'query',
          query: 'event.action: *',
          language: 'kuery',
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };

      const upload = (user: keyof typeof testUsers) =>
        supertestWithoutAuth
          .post(`/api/fleet/epm/packages`)
          .auth(testUsers[user].username, testUsers[user].password)
          .set('kbn-xsrf', 'xxxx')
          .type('application/zip')
          .send(buildPackageZipWithAssetType('security_rule', securityRuleAsset));

      it('allows upload for user with Fleet + SIEM minimal_all — 200', async () => {
        await upload('fleet_all_int_all_siem_minimal_all').expect(200);
      });

      it('allows upload for user with Fleet + legacy SIEM all — 200', async () => {
        await upload('fleet_all_int_all_siem_legacy_all').expect(200);
      });

      it('rejects upload for user with Fleet + SIEM read only — 403', async () => {
        await upload('fleet_all_int_all_siem_read').expect(403);
      });
    });

    it('allows upload of package with security_ai_prompt asset for user with Fleet + elasticAssistant — 200', async () => {
      const aiPromptAsset = {
        id: 'test-prompt-id-ok',
        type: 'security-ai-prompt',
        attributes: { name: 'Test Prompt', content: 'You are a security assistant.' },
      };
      const buf = buildPackageZipWithAssetType('security_ai_prompt', aiPromptAsset);

      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(
          testUsers.fleet_all_int_all_assistant_all.username,
          testUsers.fleet_all_int_all_assistant_all.password
        )
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(200);
    });

    it('allows upload of ML security_rule asset for user with Fleet + SIEM + ML all — 200', async () => {
      const mlRuleAsset = {
        id: 'test-ml-rule-id-ok',
        type: 'security-rule',
        attributes: {
          rule_id: 'test-ml-rule-ok',
          name: 'Test ML Rule',
          type: 'machine_learning',
          machine_learning_job_id: 'test-ml-job',
          anomaly_threshold: 50,
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };
      const buf = buildPackageZipWithAssetType('security_rule', mlRuleAsset);

      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(
          testUsers.fleet_all_int_all_siem_all_ml_all.username,
          testUsers.fleet_all_int_all_siem_all_ml_all.password
        )
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(200);
    });

    it('rejects upload of ML security_rule for SIEM-only user (missing ml:canCreateJob) — 403', async () => {
      const mlRuleAsset = {
        id: 'test-ml-rule-id-deny',
        type: 'security-rule',
        attributes: {
          rule_id: 'test-ml-rule-deny',
          name: 'Test ML Rule Deny',
          type: 'machine_learning',
          machine_learning_job_id: 'test-ml-job-deny',
          anomaly_threshold: 50,
          enabled: false,
          risk_score: 50,
          severity: 'medium',
          version: 1,
        },
      };
      const buf = buildPackageZipWithAssetType('security_rule', mlRuleAsset);

      // fleet_all_int_all_siem_all has Security write access (via siemV2:all) but not ml:canCreateJob
      await supertestWithoutAuth
        .post(`/api/fleet/epm/packages`)
        .auth(
          testUsers.fleet_all_int_all_siem_all.username,
          testUsers.fleet_all_int_all_siem_all.password
        )
        .set('kbn-xsrf', 'xxxx')
        .type('application/zip')
        .send(buf)
        .expect(403);
    });
  });
}
