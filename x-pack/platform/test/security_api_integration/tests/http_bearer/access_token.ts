/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect as jestExpect } from 'expect';

import expect from '@kbn/expect';
import { adminTestUser } from '@kbn/test';

import type { FtrProviderContext } from '../../ftr_provider_context';

export default function ({ getService }: FtrProviderContext) {
  const esSupertest = getService('esSupertestWithoutAuth');
  const es = getService('es');

  async function createToken() {
    const { access_token: accessToken } = await es.security.getToken({
      grant_type: 'password',
      ...adminTestUser,
    });

    return { accessToken };
  }

  // The valid, multiple-request, invalid and invalidated token cases moved to Scout:
  // x-pack/platform/plugins/shared/security/test/scout/api/tests/bearer_access_token.spec.ts
  // The expired token cases moved there too:
  // x-pack/platform/plugins/shared/security/test/scout_token_http/api/parallel_tests/bearer_expired_token.spec.ts
  // The missing token case below also has a Scout copy, which makes this file a duplicate. It stays only
  // because `http_bearer.config.ts` is the base of `api_keys.config.ts`, and a config without tests would
  // still be listed in the CI manifest:
  // x-pack/platform/plugins/shared/security/test/scout_token_http/api/tests/token_document_removed.spec.ts
  describe('access token', () => {
    // These tests verify that appropriate error details are included in the response when access token is rejected due
    // to expiration or because it is missing from the index. This is important for Kibana to be able to distinguish
    // between different failure scenarios and react accordingly (e.g. trigger re-authentication).
    describe('error contracts', () => {
      it('missing token error should include appropriate `additional_unsuccessful_credentials`', async () => {
        const { accessToken } = await createToken();

        // Make sure newly created token documents are available for search.
        await es.indices.refresh({ index: '.security-tokens' });

        // Let's delete tokens from `.security` index directly to simulate the case when
        // Elasticsearch automatically removes access/refresh token document from the index
        // after some period of time.
        const esResponse = await es.deleteByQuery({
          index: '.security-tokens',
          query: { match: { doc_type: 'token' } },
          refresh: true,
        });
        expect(esResponse).to.have.property('deleted').greaterThan(0);

        const errorResponse = await esSupertest
          .get('/_security/_authenticate')
          .set('authorization', `Bearer ${accessToken}`)
          .expect(401);
        jestExpect(errorResponse.body).toEqual(
          jestExpect.objectContaining({
            error: jestExpect.objectContaining({
              type: 'security_exception',
              additional_unsuccessful_credentials: 'oauth2 token: invalid token',
            }),
            status: 401,
          })
        );
      });
    });
  });
}
