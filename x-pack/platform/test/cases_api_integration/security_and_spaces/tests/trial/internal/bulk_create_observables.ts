/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  MAX_BULK_CREATE_OBSERVABLES,
  MAX_OBSERVABLE_DESCRIPTION_LENGTH,
  MAX_OBSERVABLE_TYPE_KEY_LENGTH,
  MAX_OBSERVABLE_VALUE_LENGTH,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { ObservablePost } from '@kbn/cases-plugin/common/types/api';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  bulkCreateObservables,
  bulkCreateObservablesRequest,
  createCase,
  deleteAllCaseItems,
  getCase,
} from '../../../../common/lib/api';
import {
  obsOnly,
  secOnly,
  secOnlyRead,
  superUser,
} from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  FIELD_IP,
  LEGACY_LIMIT,
  TYPE_IP,
  fieldIp,
  hostnames,
  ipPost,
  ipValues,
  observableWriteFixtures,
  typeIp,
} from './observable_write_fixtures';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const { getStoredCase, seedStoredObservables, getAddCounts } =
    observableWriteFixtures(getService);

  describe('bulk create observables', () => {
    afterEach(() => deleteAllCaseItems(es));

    describe('request bounds', () => {
      // Each message is the route schema's own, so a bound left out of the route fails its test even
      // when a later check also rejects the input.
      const rejected: Array<{ name: string; observables: ObservablePost[]; message: string }> = [
        { name: 'no observables', observables: [], message: 'cannot be smaller than [1]' },
        {
          name: `more than ${MAX_BULK_CREATE_OBSERVABLES} observables`,
          observables: Array.from({ length: MAX_BULK_CREATE_OBSERVABLES + 1 }, (_, i) =>
            ipPost(`10.1.${Math.floor(i / 256)}.${i % 256}`)
          ),
          message: `cannot be greater than [${MAX_BULK_CREATE_OBSERVABLES}]`,
        },
        {
          name: 'a type key that is too long',
          observables: [
            { ...ipPost('10.1.0.1'), typeKey: 'a'.repeat(MAX_OBSERVABLE_TYPE_KEY_LENGTH + 1) },
          ],
          message: `maximum length of [${MAX_OBSERVABLE_TYPE_KEY_LENGTH}]`,
        },
        {
          name: 'a value that is too long',
          observables: [ipPost('1'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1))],
          message: `maximum length of [${MAX_OBSERVABLE_VALUE_LENGTH}]`,
        },
        {
          name: 'a description that is too long',
          observables: [ipPost('10.1.0.1', 'd'.repeat(MAX_OBSERVABLE_DESCRIPTION_LENGTH + 1))],
          message: `maximum length of [${MAX_OBSERVABLE_DESCRIPTION_LENGTH}]`,
        },
        {
          name: 'an unknown type key',
          observables: [ipPost('10.1.0.1'), { ...ipPost('10.1.0.2'), typeKey: 'unknown-type' }],
          message: 'Invalid observable type, key does not exist: unknown-type',
        },
        {
          name: 'a value invalid for its type',
          observables: [ipPost('10.1.0.1'), ipPost('not-an-ip')],
          message: `Observable value "not-an-ip" is not valid for selected observable type ${OBSERVABLE_TYPE_IPV4.key}.`,
        },
      ];

      for (const { name, observables, message } of rejected) {
        it(`rejects ${name} without adding anything`, async () => {
          const { id } = await createCase(supertest, getPostCaseRequest());

          const { body } = await bulkCreateObservablesRequest({
            supertest,
            caseId: id,
            params: { observables },
          }).expect(400);

          expect(body.message).to.contain(message);
          expect(await getStoredCase(id)).to.eql({ field: [], total: 0 });
          expect(await getAddCounts(id)).to.eql([]);
        });
      }
    });

    it('adds new values to the case field and lists the repeats of either store and of the request', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, { field: [fieldIp], type: [typeIp(id)] });
      const repeat = ipPost('10.0.3.1', 'same value, other description');

      const result = await bulkCreateObservables({
        supertest,
        caseId: id,
        params: { observables: [ipPost(FIELD_IP), ipPost('10.0.3.1'), repeat, ipPost(TYPE_IP)] },
      });

      expect(ipValues(result.added)).to.eql(['10.0.3.1']);
      expect(result.skipped_duplicates).to.eql([ipPost(FIELD_IP), repeat, ipPost(TYPE_IP)]);
      expect(result.skipped_over_limit).to.eql([]);
      expect(result.total_observables).to.be(3);
      const stored = await getStoredCase(id);
      expect(ipValues(stored.field)).to.eql([FIELD_IP, '10.0.3.1']);
      expect(stored.total).to.be(3);
      expect(await getAddCounts(id)).to.eql([1]);
    });

    it(`adds up to the limit of ${LEGACY_LIMIT}, and succeeds without adding when nothing is new`, async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, { type: hostnames(id, LEGACY_LIMIT - 1) });
      const observables = ['10.0.4.1', '10.0.4.2', '10.0.4.3'].map((value) => ipPost(value));

      const first = await bulkCreateObservables({ supertest, caseId: id, params: { observables } });

      expect(ipValues(first.added)).to.eql(['10.0.4.1']);
      expect(first.skipped_duplicates).to.eql([]);
      expect(first.skipped_over_limit).to.eql(observables.slice(1));
      expect(first.total_observables).to.be(LEGACY_LIMIT);

      const again = await bulkCreateObservables({ supertest, caseId: id, params: { observables } });

      expect(again).to.eql({
        added: [],
        skipped_duplicates: observables.slice(0, 1),
        skipped_over_limit: observables.slice(1),
        total_observables: LEGACY_LIMIT,
      });
      expect((await getStoredCase(id)).total).to.be(LEGACY_LIMIT);
      expect(await getAddCounts(id)).to.eql([1]);
    });

    describe('permissions', () => {
      const params = { observables: [ipPost('10.0.5.1')] };

      it('adds for a user who can update cases of the owner in the space', async () => {
        const { id } = await createCase(supertest, getPostCaseRequest(), 200, {
          user: superUser,
          space: 'space1',
        });

        const result = await bulkCreateObservables({
          supertest: supertestWithoutAuth,
          caseId: id,
          params,
          auth: { user: secOnly, space: 'space1' },
        });

        expect(ipValues(result.added)).to.eql(['10.0.5.1']);
      });

      for (const { name, user, space } of [
        { name: 'a user without access to the space', user: secOnly, space: null },
        { name: 'a read-only user', user: secOnlyRead, space: 'space1' },
        { name: "a user of another owner's cases", user: obsOnly, space: 'space1' },
      ]) {
        it(`rejects ${name} without adding anything`, async () => {
          const superUserAuth = { user: superUser, space };
          const { id } = await createCase(supertest, getPostCaseRequest(), 200, superUserAuth);

          await bulkCreateObservablesRequest({
            supertest: supertestWithoutAuth,
            caseId: id,
            params,
            auth: { user, space },
          }).expect(403);

          const theCase = await getCase({ supertest, caseId: id, auth: superUserAuth });
          expect(theCase.total_observables).to.be(0);
        });
      }

      it('does not find a case of another space', async () => {
        const superUserAuth = { user: superUser, space: 'space1' };
        const { id } = await createCase(supertest, getPostCaseRequest(), 200, superUserAuth);

        await bulkCreateObservablesRequest({
          supertest: supertestWithoutAuth,
          caseId: id,
          params,
          auth: { user: superUser, space: 'space2' },
        }).expect(404);

        const theCase = await getCase({ supertest, caseId: id, auth: superUserAuth });
        expect(theCase.total_observables).to.be(0);
      });
    });
  });
};
