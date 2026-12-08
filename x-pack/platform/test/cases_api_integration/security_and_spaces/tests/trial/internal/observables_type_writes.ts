/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_OBSERVABLES_PER_CASE,
  MAX_STORED_OBSERVABLES_PER_CASE,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { Case, ObservablesUserAction } from '@kbn/cases-plugin/common/types/domain';
import { UserActionTypes } from '@kbn/cases-plugin/common/types/domain';
import type { CasePersistedAttributes } from '@kbn/cases-plugin/server/common/types/case';
import type { ObservablePersistedAttributes } from '@kbn/cases-plugin/server/common/types/observable';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { buildUnifiedAlertReq, getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservable,
  bulkCreateAttachments,
  createCase,
  deleteAllCaseItems,
  findCaseUserActions,
  getCase,
  getSOFromKibanaIndex,
  seedObservables,
  setObservablesTypeWrites,
} from '../../../../common/lib/api';

const FIRST_CREATED_AT = Date.parse('2026-12-01T00:00:00.000Z');

const values = ({ observables }: { observables?: Case['observables'] }): string[] =>
  (observables ?? []).map(({ value }) => value);

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');

  const addIpv4Observable = (caseId: string, value: string, expectedHttpCode = 200) =>
    addObservable({
      supertest,
      caseId,
      params: { observable: { typeKey: OBSERVABLE_TYPE_IPV4.key, value, description: null } },
      expectedHttpCode,
    });

  const getAddError = async (caseId: string, value: string): Promise<string> => {
    const { message } = (await addIpv4Observable(caseId, value, 400)) as unknown as {
      message: string;
    };
    return message;
  };

  const getStoredCase = async (caseId: string) => {
    const { body } = await getSOFromKibanaIndex({ es, soType: CASE_SAVED_OBJECT, soId: caseId });
    return body._source?.[CASE_SAVED_OBJECT] as CasePersistedAttributes;
  };

  /** The case's `cases-observables` objects, oldest first. */
  const getTypeObservables = async (caseId: string): Promise<ObservablePersistedAttributes[]> => {
    await es.indices.refresh({ index: ALERTING_CASES_SAVED_OBJECT_INDEX });
    const { hits } = await es.search<Record<string, ObservablePersistedAttributes>>({
      index: ALERTING_CASES_SAVED_OBJECT_INDEX,
      size: MAX_STORED_OBSERVABLES_PER_CASE,
      sort: [{ [`${CASE_OBSERVABLE_SAVED_OBJECT}.created_at`]: 'asc' }],
      query: {
        bool: {
          filter: [
            { term: { type: CASE_OBSERVABLE_SAVED_OBJECT } },
            {
              nested: {
                path: 'references',
                query: { term: { 'references.id': caseId } },
              },
            },
          ],
        },
      },
    });
    return hits.hits.flatMap(({ _source }) => _source?.[CASE_OBSERVABLE_SAVED_OBJECT] ?? []);
  };

  const getAddUserActions = async (caseId: string) => {
    const { userActions } = await findCaseUserActions({ supertest, caseID: caseId });
    return userActions.filter(
      (userAction): userAction is ObservablesUserAction =>
        userAction.type === UserActionTypes.observables &&
        userAction.payload?.observables?.actionType === 'add'
    );
  };

  const seedHostnames = (caseId: string, count: number) =>
    seedObservables({
      es,
      caseId,
      observables: Array.from({ length: count }, (_, i) => ({
        id: `seeded-${i}`,
        typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
        value: `host-${i}.example.com`,
        createdAt: new Date(FIRST_CREATED_AT + i).toISOString(),
      })),
    });

  describe('saving new observables as cases-observables objects', () => {
    before(async () => {
      await setObservablesTypeWrites(supertest, true);
    });

    after(async () => {
      await setObservablesTypeWrites(supertest, null);
    });

    afterEach(async () => {
      await setObservablesTypeWrites(supertest, true);
      await deleteAllCaseItems(es);
    });

    it('saves an added observable as an object and not in the case field', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());

      const updatedCase = await addIpv4Observable(theCase.id, '10.0.0.1');

      expect(values(updatedCase)).to.eql(['10.0.0.1']);
      expect(updatedCase.total_observables).to.be(1);

      const storedCase = await getStoredCase(theCase.id);
      expect(storedCase.observables).to.eql([]);
      expect(storedCase.total_observables).to.be(1);
      expect(storedCase.updated_at).to.be.a('string');
      expect(storedCase.updated_by?.username).to.be('elastic');

      const typeObservables = await getTypeObservables(theCase.id);
      expect(typeObservables.map(({ type_key: typeKey, value }) => [typeKey, value])).to.eql([
        [OBSERVABLE_TYPE_IPV4.key, '10.0.0.1'],
      ]);
      expect(typeObservables[0].created_by.username).to.be('elastic');

      const addUserActions = await getAddUserActions(theCase.id);
      expect(addUserActions.map(({ payload }) => payload.observables.count)).to.eql([1]);
    });

    it('saves to the case field while the flag is off and to the type once it is on', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());

      await setObservablesTypeWrites(supertest, false);
      await addIpv4Observable(theCase.id, '10.0.0.1');
      await setObservablesTypeWrites(supertest, true);
      const updatedCase = await addIpv4Observable(theCase.id, '10.0.0.2');

      expect(values(updatedCase)).to.eql(['10.0.0.1', '10.0.0.2']);
      expect(updatedCase.total_observables).to.be(2);
      expect(values(await getStoredCase(theCase.id))).to.eql(['10.0.0.1']);
      expect((await getTypeObservables(theCase.id)).map(({ value }) => value)).to.eql(['10.0.0.2']);
    });

    it('rejects a value either store holds', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      await setObservablesTypeWrites(supertest, false);
      await addIpv4Observable(theCase.id, '10.0.0.1');
      await setObservablesTypeWrites(supertest, true);
      await addIpv4Observable(theCase.id, '10.0.0.2');

      for (const value of ['10.0.0.1', '10.0.0.2']) {
        expect(await getAddError(theCase.id, value)).to.contain(
          'Invalid duplicated observables in request.'
        );
      }

      expect((await getTypeObservables(theCase.id)).length).to.be(1);
    });

    it('raises the limit to 10,000 across both stores', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      await setObservablesTypeWrites(supertest, false);
      await addIpv4Observable(theCase.id, '10.0.0.1');
      await setObservablesTypeWrites(supertest, true);
      await seedHostnames(theCase.id, MAX_STORED_OBSERVABLES_PER_CASE - 2);

      const fullCase = await addIpv4Observable(theCase.id, '10.0.0.2');
      expect(fullCase.total_observables).to.be(MAX_STORED_OBSERVABLES_PER_CASE);

      expect(await getAddError(theCase.id, '10.0.0.3')).to.contain(
        `Max ${MAX_STORED_OBSERVABLES_PER_CASE} observables per case is allowed.`
      );
      expect((await getStoredCase(theCase.id)).total_observables).to.be(
        MAX_STORED_OBSERVABLES_PER_CASE
      );
    });

    it('saves every one of concurrent adds of different values', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      const addedValues = Array.from({ length: 10 }, (_, i) => `10.0.1.${i}`);

      await Promise.all(addedValues.map((value) => addIpv4Observable(theCase.id, value)));

      const typeValues = (await getTypeObservables(theCase.id)).map(({ value }) => value);
      expect([...typeValues].sort()).to.eql([...addedValues].sort());
      const refreshedCase = await getCase({ supertest, caseId: theCase.id });
      expect(refreshedCase.total_observables).to.be(addedValues.length);
      expect((await getAddUserActions(theCase.id)).length).to.be(addedValues.length);
    });

    describe('auto-extraction', () => {
      const alertIndex = 'synthetic-cases-observables-type-writes-alerts';
      const alertCount = MAX_OBSERVABLES_PER_CASE + 10;
      const alertIds = Array.from({ length: alertCount }, (_, i) => `type-writes-alert-${i}`);

      before(async () => {
        await es.bulk({
          refresh: 'wait_for',
          operations: alertIds.flatMap((id, i) => [
            { index: { _index: alertIndex, _id: id } },
            { 'source.ip': `10.1.0.${i}` },
          ]),
        });
      });

      after(async () => {
        await es.indices.delete({ index: alertIndex, ignore_unavailable: true });
      });

      it('saves the observables extracted from attached alerts as objects, past 50', async () => {
        const theCase = await createCase(
          supertest,
          getPostCaseRequest({ settings: { syncAlerts: false, extractObservables: true } })
        );

        await bulkCreateAttachments({
          supertest,
          caseId: theCase.id,
          params: [
            buildUnifiedAlertReq('securitySolutionFixture', {
              alertId: alertIds,
              index: alertIds.map(() => alertIndex),
            }),
          ],
        });

        const refreshedCase = await getCase({ supertest, caseId: theCase.id });
        expect(refreshedCase.total_observables).to.be(alertCount);
        expect(refreshedCase.observables.length).to.be(MAX_OBSERVABLES_PER_CASE);
        expect((await getStoredCase(theCase.id)).observables).to.eql([]);
        expect((await getTypeObservables(theCase.id)).length).to.be(alertCount);

        const addUserActions = await getAddUserActions(theCase.id);
        expect(addUserActions.map(({ payload }) => payload.observables.count)).to.eql([alertCount]);
      });
    });

    describe('with the flag off', () => {
      beforeEach(async () => {
        await setObservablesTypeWrites(supertest, false);
      });

      it('saves to the case field and stops at 50 across both stores', async () => {
        const theCase = await createCase(supertest, getPostCaseRequest());
        await seedHostnames(theCase.id, MAX_OBSERVABLES_PER_CASE - 2);

        const updatedCase = await addIpv4Observable(theCase.id, '10.0.0.1');
        expect(updatedCase.total_observables).to.be(MAX_OBSERVABLES_PER_CASE - 1);
        expect(values(await getStoredCase(theCase.id))).to.eql(['10.0.0.1']);

        await addIpv4Observable(theCase.id, '10.0.0.2');
        expect(await getAddError(theCase.id, '10.0.0.3')).to.contain(
          `Max ${MAX_OBSERVABLES_PER_CASE} observables per case is allowed.`
        );
        expect((await getTypeObservables(theCase.id)).length).to.be(MAX_OBSERVABLES_PER_CASE - 2);
      });
    });
  });
};
