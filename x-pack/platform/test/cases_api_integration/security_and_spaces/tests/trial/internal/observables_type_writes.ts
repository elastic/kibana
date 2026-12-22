/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  createSpaces,
  createUsersAndRoles,
  deleteSpaces,
  deleteUsersAndRoles,
} from '../../../../common/lib/authentication';
import {
  observabilityOnlyAll,
  securitySolutionOnlyAll,
  securitySolutionOnlyRead,
} from '../../../../common/lib/authentication/roles';
import type { User } from '../../../../common/lib/authentication/types';
import {
  obsOnly,
  secOnly,
  secOnlyRead,
  superUser,
} from '../../../../common/lib/authentication/users';
import { buildUnifiedAlertReq, getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservableRequest,
  bulkCreateAttachments,
  bulkCreateObservables,
  createCase,
  createComment,
  deleteAllCaseItems,
  findObservables,
  getSOFromKibanaIndex,
} from '../../../../common/lib/api';
import {
  FIELD_IP,
  LEGACY_LIMIT,
  TYPE_IP,
  fieldIp,
  hostnames,
  ipPost,
  ipValues,
  limitMessage,
  observableWriteFixtures,
  typeIp,
} from './observable_write_fixtures';

const TYPE_WRITE_LIMIT = 10_000;

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const { postIp, getStoredCase, seedStoredObservables, getAddCounts } =
    observableWriteFixtures(getService);

  describe('observable type writes', () => {
    before(() => createUsersAndRoles(getService, [superUser], []));
    after(() => deleteUsersAndRoles(getService, [superUser], []));
    afterEach(() => deleteAllCaseItems(es));

    it('writes past the legacy limit without moving existing field observables', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, { field: [fieldIp], type: hostnames(id, LEGACY_LIMIT - 1) });
      const accepted = await postIp(id, TYPE_IP).expect(200);
      expect(accepted.body.total_observables).to.be(LEGACY_LIMIT + 1);
      expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: LEGACY_LIMIT + 1 });
      const listed = await findObservables({
        supertest,
        caseId: id,
        params: { typeKeys: [OBSERVABLE_TYPE_IPV4.key] },
      });
      expect(ipValues(listed.observables)).to.eql([FIELD_IP, TYPE_IP]);
    });

    it('writes a separate object, preserves the old field, and rejects duplicates from either store', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, { field: [fieldIp] });
      const { body: updated }: { body: Case } = await postIp(id, TYPE_IP).expect(200);
      expect(ipValues(updated.observables)).to.eql([FIELD_IP, TYPE_IP]);
      expect(updated.total_observables).to.be(2);
      const { body } = await getSOFromKibanaIndex({
        es,
        soType: CASE_OBSERVABLE_SAVED_OBJECT,
        soId: updated.observables[1].id,
      });
      expect(body._source?.[CASE_OBSERVABLE_SAVED_OBJECT].value).to.be(TYPE_IP);
      expect(body._source?.references?.find((ref) => ref.id === id)).to.eql({
        type: CASE_SAVED_OBJECT,
        id,
        name: `associated-${CASE_SAVED_OBJECT}`,
      });

      for (const value of [FIELD_IP, TYPE_IP]) {
        const rejected = await postIp(id, value).expect(400);
        expect(rejected.body.message).to.contain('Invalid duplicated observables in request.');
      }

      expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: 2 });
      expect((await findObservables({ supertest, caseId: id })).total).to.be(2);
      expect(await getAddCounts(id)).to.eql([1]);
    });

    it('persists each distinct simultaneous add and the combined total', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      const values = ['10.0.1.1', '10.0.1.2', '10.0.1.3'];
      const responses = await Promise.all(values.map((value) => postIp(id, value)));
      expect(responses.map(({ status }) => status)).to.eql([200, 200, 200]);

      const listed = await findObservables({ supertest, caseId: id });
      expect(ipValues(listed.observables)).to.eql(values);
      expect(listed.total).to.be(values.length);
      expect(await getStoredCase(id)).to.eql({ field: [], total: values.length });
      expect(await getAddCounts(id)).to.eql([1, 1, 1]);
    });

    it('adds up to 10,000 across both stores and rejects the next add', async () => {
      const { id } = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(id, {
        field: [fieldIp],
        type: hostnames(id, TYPE_WRITE_LIMIT - 2),
      });
      expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: TYPE_WRITE_LIMIT - 1 });

      const accepted = await postIp(id, TYPE_IP).expect(200);
      expect(accepted.body.total_observables).to.be(TYPE_WRITE_LIMIT);

      const rejected = await postIp(id, '10.0.2.1').expect(400);
      expect(rejected.body.message).to.contain(limitMessage(TYPE_WRITE_LIMIT));
      expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: TYPE_WRITE_LIMIT });
      // The list counts the stored objects; do not fetch all 10,000.
      const all = await findObservables({ supertest, caseId: id, params: { perPage: 1 } });
      expect(all.total).to.be(TYPE_WRITE_LIMIT);
      expect(await getAddCounts(id)).to.eql([1]);
    });

    describe('bulk create', () => {
      it('saves new values as objects, lists the repeats, and succeeds without adding when nothing is new', async () => {
        const { id } = await createCase(supertest, getPostCaseRequest());
        await seedStoredObservables(id, { field: [fieldIp], type: [typeIp(id)] });
        const repeat = ipPost('10.0.3.1', 'same value, other description');
        const observables = [ipPost(FIELD_IP), ipPost('10.0.3.1'), repeat, ipPost(TYPE_IP)];

        const result = await bulkCreateObservables({
          supertest,
          caseId: id,
          params: { observables },
        });

        expect(ipValues(result.added)).to.eql(['10.0.3.1']);
        expect(result.skipped_duplicates).to.eql([ipPost(FIELD_IP), repeat, ipPost(TYPE_IP)]);
        expect(result.skipped_over_limit).to.eql([]);
        expect(result.total_observables).to.be(3);
        const { body } = await getSOFromKibanaIndex({
          es,
          soType: CASE_OBSERVABLE_SAVED_OBJECT,
          soId: result.added[0].id,
        });
        expect(body._source?.[CASE_OBSERVABLE_SAVED_OBJECT].value).to.be('10.0.3.1');
        expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: 3 });

        const again = await bulkCreateObservables({
          supertest,
          caseId: id,
          params: { observables },
        });

        expect(again).to.eql({
          added: [],
          skipped_duplicates: observables,
          skipped_over_limit: [],
          total_observables: 3,
        });
        expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: 3 });
        expect(await getAddCounts(id)).to.eql([1]);
      });

      it(`adds up to ${TYPE_WRITE_LIMIT} across both stores and lists the rest as over the limit`, async () => {
        const { id } = await createCase(supertest, getPostCaseRequest());
        await seedStoredObservables(id, {
          field: [fieldIp],
          type: hostnames(id, TYPE_WRITE_LIMIT - 2),
        });
        const observables = ['10.0.4.1', '10.0.4.2', '10.0.4.3'].map((value) => ipPost(value));

        const result = await bulkCreateObservables({
          supertest,
          caseId: id,
          params: { observables },
        });

        expect(ipValues(result.added)).to.eql(['10.0.4.1']);
        expect(result.skipped_duplicates).to.eql([]);
        expect(result.skipped_over_limit).to.eql(observables.slice(1));
        expect(result.total_observables).to.be(TYPE_WRITE_LIMIT);
        expect(await getStoredCase(id)).to.eql({ field: [fieldIp], total: TYPE_WRITE_LIMIT });
        expect(await getAddCounts(id)).to.eql([1]);
      });
    });

    describe('permissions and spaces', () => {
      const users = [secOnly, secOnlyRead, obsOnly];
      const roles = [securitySolutionOnlyAll, securitySolutionOnlyRead, observabilityOnlyAll];
      const superUserAuth = { user: superUser, space: 'space1' };

      // This config loads the file without the trial suite's index, which creates the spaces and users.
      before(async () => {
        await createSpaces(getService);
        await createUsersAndRoles(getService, users, roles);
      });
      after(async () => {
        await deleteUsersAndRoles(getService, users, roles);
        await deleteSpaces(getService);
      });

      const addIp = (caseId: string, user: User) =>
        addObservableRequest({
          supertest: supertestWithoutAuth,
          caseId,
          params: {
            observable: { typeKey: OBSERVABLE_TYPE_IPV4.key, value: TYPE_IP, description: null },
          },
          auth: { user, space: 'space1' },
        });

      it('saves the object in the space of the case', async () => {
        const { id } = await createCase(supertest, getPostCaseRequest(), 200, superUserAuth);

        const { body: updated }: { body: Case } = await addIp(id, secOnly).expect(200);

        const { body } = await getSOFromKibanaIndex({
          es,
          soType: CASE_OBSERVABLE_SAVED_OBJECT,
          soId: updated.observables[0].id,
        });
        expect(body._source?.namespaces).to.eql(['space1']);
      });

      for (const { name, user } of [
        { name: 'a read-only user', user: secOnlyRead },
        { name: "a user of another owner's cases", user: obsOnly },
      ]) {
        it(`rejects ${name} without saving an object`, async () => {
          const { id } = await createCase(supertest, getPostCaseRequest(), 200, superUserAuth);

          const { body } = await addIp(id, user).expect(400);

          expect(body.message).to.contain('Unauthorized to update case');
          const listed = await findObservables({ supertest, caseId: id, auth: superUserAuth });
          expect(listed.total).to.be(0);
        });
      }
    });

    describe('attachment extraction', () => {
      const alertIndex = 'synthetic-cases-observable-type-writes-alerts';
      const newValues = Array.from({ length: LEGACY_LIMIT + 1 }, (_, i) => `10.0.3.${i}`);
      const allValues = [FIELD_IP, TYPE_IP, ...newValues];
      const alertIds = allValues.map((_, i) => `extract-${i}`);

      before(async () => {
        const result = await es.bulk({
          operations: allValues.flatMap((value, i) => [
            { index: { _index: alertIndex, _id: alertIds[i] } },
            { 'source.ip': value },
          ]),
          refresh: true,
        });
        expect(result.errors).to.be(false);
      });

      after(async () => {
        await es.indices.delete({ index: alertIndex, ignore_unavailable: true });
      });

      for (const route of ['attachments/_bulk_create', 'comments'] as const) {
        it(`extracts from ${alertIds.length} alerts via ${route} and skips values in both stores`, async () => {
          const { id } = await createCase(
            supertest,
            getPostCaseRequest({ settings: { syncAlerts: false, extractObservables: true } })
          );
          await seedStoredObservables(id, { field: [fieldIp] });
          await postIp(id, TYPE_IP).expect(200);

          const alert = buildUnifiedAlertReq('securitySolutionFixture', {
            alertId: alertIds,
            index: alertIds.map(() => alertIndex),
          });
          const updated =
            route === 'comments'
              ? await createComment({ supertest, caseId: id, params: alert })
              : await bulkCreateAttachments({ supertest, caseId: id, params: [alert] });

          expect(updated.total_observables).to.be(allValues.length);
          expect(updated.observables.length).to.be(LEGACY_LIMIT);
          const listed = await findObservables({
            supertest,
            caseId: id,
            params: { perPage: allValues.length },
          });
          expect(ipValues(listed.observables)).to.eql([...allValues].sort());
          expect(await getStoredCase(id)).to.eql({
            field: [fieldIp],
            total: allValues.length,
          });
          expect((await getAddCounts(id)).sort((a, b) => a - b)).to.eql([1, newValues.length]);
        });
      }
    });
  });
};
