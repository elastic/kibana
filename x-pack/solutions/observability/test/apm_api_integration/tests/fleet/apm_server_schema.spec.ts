/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  APM_SERVER_SCHEMA_SAVED_OBJECT_ID,
  APM_SERVER_SCHEMA_SAVED_OBJECT_TYPE,
} from '@kbn/apm-plugin/common/apm_saved_object_constants';
import type { ApmApiError } from '../../common/apm_api_supertest';
import type { ApmApiClientKey } from '../../common/config';
import type { FtrProviderContext } from '../../common/ftr_provider_context';

export default function ApiTest({ getService }: FtrProviderContext) {
  const registry = getService('registry');
  const apmApiClient = getService('apmApiClient');
  const kibanaServer = getService('kibanaServer');

  const saveSchema = (user: ApmApiClientKey, schema: Record<string, unknown>) =>
    apmApiClient[user]({
      endpoint: 'POST /api/apm/fleet/apm_server_schema 2023-10-31',
      params: { body: { schema } },
    });

  const getUnsupportedSchema = async () => {
    const { body } = await apmApiClient.adminUser({
      endpoint: 'GET /internal/apm/fleet/apm_server_schema/unsupported',
    });
    return body.unsupported;
  };

  const getErrorStatus = (request: Promise<unknown>) =>
    request.then(
      () => undefined,
      (e: ApmApiError) => e.res.status
    );

  const deleteSchema = () =>
    kibanaServer.savedObjects
      .delete({ type: APM_SERVER_SCHEMA_SAVED_OBJECT_TYPE, id: APM_SERVER_SCHEMA_SAVED_OBJECT_ID })
      .catch(() => {});

  registry.when('Save APM server schema', { config: 'basic', archives: [] }, () => {
    before(deleteSchema);
    afterEach(deleteSchema);

    (['readUser', 'apmAllPrivilegesWithoutWriteSettingsUser'] as const).forEach((user) => {
      it(`returns forbidden for ${user} and does not store the schema`, async () => {
        expect(await getErrorStatus(saveSchema(user, { 'logging.level': 'error' }))).to.be(403);
        expect(await getErrorStatus(getUnsupportedSchema())).to.be(404);
      });
    });

    it('stores the schema for writeUser', async () => {
      const { status } = await saveSchema('writeUser', { 'logging.level': 'error' });

      expect(status).to.be(200);
      expect(await getUnsupportedSchema()).to.eql([{ key: 'logging.level', value: 'error' }]);
    });
  });
}
