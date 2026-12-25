/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { createCase, deleteAllCaseItems, updateCase } from '../../../../common/lib/api';
import { getPostCaseRequest } from '../../../../common/lib/mock';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');

  describe('private cases license gate', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    it('is forbidden to create a private case without an Enterprise license', async () => {
      const response = await createCase(supertest, getPostCaseRequest({ private: true }), 403);

      expect(response.message).to.contain('Enterprise license');
    });

    it('is forbidden to make a case private without an Enterprise license', async () => {
      const postedCase = await createCase(supertest, getPostCaseRequest());

      await updateCase({
        supertest,
        params: { cases: [{ id: postedCase.id, version: postedCase.version, private: true }] },
        expectedHttpCode: 403,
      });
    });

    it('still allows a case without private, and private false', async () => {
      const postedCase = await createCase(supertest, getPostCaseRequest({ private: false }));

      expect(postedCase.private).to.be(false);
    });
  });
};
