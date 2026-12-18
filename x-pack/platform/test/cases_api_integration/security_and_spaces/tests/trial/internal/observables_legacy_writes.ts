/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { OBSERVABLE_TYPE_IPV4 } from '@kbn/cases-plugin/common/constants';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { createCase, deleteAllCaseItems, findObservables } from '../../../../common/lib/api';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  FIELD_IP,
  LEGACY_LIMIT,
  TYPE_IP,
  fieldIp,
  hostnames,
  ipValues,
  limitMessage,
  observableWriteFixtures,
} from './observable_write_fixtures';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const { postIp, getStoredCase, seedStoredObservables, getAddCounts } =
    observableWriteFixtures(getService);

  describe('observable legacy writes', () => {
    afterEach(() => deleteAllCaseItems(es));

    it('writes to the case field and caps both stores at 50 by default', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, { type: hostnames(id, LEGACY_LIMIT - 1) });

      const atLimit = await postIp(id, FIELD_IP).expect(200);
      expect(atLimit.body.total_observables).to.be(LEGACY_LIMIT);
      const legacy = await getStoredCase(id);
      expect(ipValues(legacy.field)).to.eql([FIELD_IP]);
      expect(legacy.total).to.be(LEGACY_LIMIT);

      const rejected = await postIp(id, TYPE_IP).expect(400);
      expect(rejected.body.message).to.contain(limitMessage(LEGACY_LIMIT));
      expect(await getStoredCase(id)).to.eql(legacy);
      expect(await getAddCounts(id)).to.eql([1]);
    });

    it('keeps an over-limit case readable in both stores after rollback and rejects new writes', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, {
        field: [fieldIp],
        type: [
          ...hostnames(id, LEGACY_LIMIT - 1),
          {
            id: 'type-ip',
            typeKey: OBSERVABLE_TYPE_IPV4.key,
            value: TYPE_IP,
            createdAt: fieldIp.createdAt,
          },
        ],
      });

      const rejected = await postIp(id, '10.0.0.3').expect(400);
      expect(rejected.body.message).to.contain(limitMessage(LEGACY_LIMIT));
      expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: LEGACY_LIMIT + 1 });
      expect((await findObservables({ supertest, caseId: id })).total).to.be(LEGACY_LIMIT + 1);
      const listed = await findObservables({
        supertest,
        caseId: id,
        params: { typeKeys: [OBSERVABLE_TYPE_IPV4.key] },
      });
      expect(ipValues(listed.observables)).to.eql([FIELD_IP, TYPE_IP]);
      expect(await getAddCounts(id)).to.eql([]);
    });
  });
};
