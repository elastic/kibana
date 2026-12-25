/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { createCase, deleteAllCaseItems, getCase, updateCase } from '../../../../common/lib/api';
import { getPostCaseRequest } from '../../../../common/lib/mock';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');

  // `xpack.cases.privateCases.enabled` is off by default, as in this config.
  describe('private cases: flag off', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    it('rejects private on create', async () => {
      const response = await createCase(supertest, getPostCaseRequest({ private: true }), 400);

      expect(response.message).to.contain('Private cases are not enabled');
    });

    it('rejects private false on create too', async () => {
      await createCase(supertest, getPostCaseRequest({ private: false }), 400);
    });

    it('rejects private on update and leaves the case unchanged', async () => {
      const postedCase = await createCase(supertest, getPostCaseRequest());

      await updateCase({
        supertest,
        params: { cases: [{ id: postedCase.id, version: postedCase.version, private: true }] },
        expectedHttpCode: 400,
      });

      expect(await getCase({ supertest, caseId: postedCase.id })).to.not.have.property('private');
    });

    it('does not add private to case responses', async () => {
      const postedCase = await createCase(supertest, getPostCaseRequest());

      expect(postedCase).to.not.have.property('private');
    });
  });
};
