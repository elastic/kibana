/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import {
  MAX_SIMILAR_OBSERVABLE_CASES,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { CasesSimilarResponse } from '@kbn/cases-plugin/common/types/api';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import type { User } from '../../../../common/lib/authentication/types';
import { obsOnly, secOnly, superUser } from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservable,
  createCase,
  deleteAllCaseItems,
  seedObservables,
  similarCases,
} from '../../../../common/lib/api';

interface Key {
  typeKey: string;
  value: string;
}

const ip = (value: string): Key => ({ typeKey: OBSERVABLE_TYPE_IPV4.key, value });
const host = (value: string): Key => ({ typeKey: OBSERVABLE_TYPE_HOSTNAME.key, value });
const CREATED_AT = '2020-01-01T00:00:00.000Z';
// The RBAC users hold their privileges in this space.
const SPACE = 'space1';
const OTHER_SPACE = 'space2';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  /** Creates a case holding `inField` in its `observables` field and `inType` as objects. */
  const createCaseWithObservables = async ({
    inField = [],
    inType = [],
    owner = 'securitySolutionFixture',
    space = SPACE,
  }: {
    inField?: Key[];
    inType?: Key[];
    owner?: string;
    space?: string;
  }): Promise<Case> => {
    const superUserAuth = { user: superUser, space };
    const theCase = await createCase(supertest, getPostCaseRequest({ owner }), 200, superUserAuth);

    for (const { typeKey, value } of inField) {
      await addObservable({
        supertest,
        caseId: theCase.id,
        params: { observable: { typeKey, value, description: null } },
        auth: superUserAuth,
      });
    }

    if (inType.length > 0) {
      await seedObservables({
        es,
        caseId: theCase.id,
        observables: inType.map((key, index) => ({
          id: `${theCase.id}-${index}`,
          ...key,
          createdAt: CREATED_AT,
        })),
        owner,
        space,
      });
    }

    return theCase;
  };

  /** Objects holding `key` in `count` other cases, which need not exist to be counted. */
  const seedHolders = async (
    key: Key,
    count: number,
    { owner = 'securitySolutionFixture', space = SPACE }: { owner?: string; space?: string } = {}
  ) =>
    seedObservables({
      es,
      caseId: 'unused',
      observables: Array.from({ length: count }, (_, index) => ({
        id: `holder-${space}-${owner}-${index}`,
        caseId: `holder-case-${space}-${owner}-${index}`,
        ...key,
        createdAt: CREATED_AT,
      })),
      owner,
      space,
    });

  const findSimilar = async (
    caseId: string,
    {
      user = superUser,
      body = { page: 1, perPage: 10 },
    }: { user?: User; body?: { page: number; perPage: number } } = {}
  ): Promise<CasesSimilarResponse> =>
    similarCases({
      supertest: user === superUser ? supertest : supertestWithoutAuth,
      body,
      caseId,
      auth: { user, space: SPACE },
    });

  describe('similar cases across both stores', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    it("finds a case holding the source's object in its field", async () => {
      const source = await createCaseWithObservables({ inType: [ip('10.0.0.8')] });
      const other = await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
      await createCaseWithObservables({ inField: [ip('10.0.0.9')] });

      const res = await findSimilar(source.id);

      expect(res.cases.map(({ id }) => id)).to.eql([other.id]);
      expect(res.cases[0].similarities).to.eql({
        observables: [{ ...ip('10.0.0.8'), typeLabel: OBSERVABLE_TYPE_IPV4.label }],
        total_observables: 1,
      });
      expect(res).to.have.property('total', 1);
      expect(res).to.have.property('total_relation', 'eq');
      expect(res).to.have.property('skipped_common_observables', 0);
    });

    it("finds a case holding as an object an observable of the source's field", async () => {
      const source = await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
      const other = await createCaseWithObservables({ inType: [ip('10.0.0.8')] });

      const res = await findSimilar(source.id);

      expect(res.cases.map(({ id }) => id)).to.eql([other.id]);
      expect(res.cases[0].similarities.total_observables).to.be(1);
    });

    it('lists and counts the observables a case shares in both stores', async () => {
      const source = await createCaseWithObservables({
        inField: [ip('10.0.0.8')],
        inType: [host('host-1')],
      });
      const other = await createCaseWithObservables({
        inField: [host('host-1')],
        inType: [ip('10.0.0.8')],
      });

      const res = await findSimilar(source.id);

      expect(res.cases.map(({ id }) => id)).to.eql([other.id]);
      const [similarCase] = res.cases;
      expect(similarCase.similarities.total_observables).to.be(2);
      // Listed in the source case's order: its field, then its objects.
      expect(
        similarCase.similarities.observables.map(({ typeKey, value }) => ({ typeKey, value }))
      ).to.eql([ip('10.0.0.8'), host('host-1')]);
      // The case response lists its field, then its objects, and counts both stores.
      expect(similarCase.total_observables).to.be(2);
      expect(similarCase.observables.map(({ value }) => value)).to.eql(['host-1', '10.0.0.8']);
    });

    it('skips an observable more than the threshold of other cases hold, and reports it', async () => {
      const common = ip('8.8.8.8');
      const source = await createCaseWithObservables({ inField: [common, host('host-1')] });
      await createCaseWithObservables({ inField: [common] });
      const rare = await createCaseWithObservables({ inType: [host('host-1'), common] });
      await seedHolders(common, MAX_SIMILAR_OBSERVABLE_CASES);

      const res = await findSimilar(source.id);

      expect(res.cases.map(({ id }) => id)).to.eql([rare.id]);
      expect(res.skipped_common_observables).to.be(1);
      // The common observable is still listed for a case matched on another one.
      expect(res.cases[0].similarities.total_observables).to.be(2);
    });

    it('finds nothing and reports the skip when every source observable is common', async () => {
      const common = ip('8.8.8.8');
      const source = await createCaseWithObservables({ inField: [common] });
      await createCaseWithObservables({ inField: [common] });
      await seedHolders(common, MAX_SIMILAR_OBSERVABLE_CASES);

      const res = await findSimilar(source.id);

      expect(res.cases).to.eql([]);
      expect(res.total).to.be(0);
      expect(res.skipped_common_observables).to.be(1);
    });

    it('counts similar cases for the case view badge without returning them', async () => {
      const source = await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
      await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
      await createCaseWithObservables({ inType: [ip('10.0.0.8')] });

      // The badge asks for no page at all, the way the case view does.
      const res = await findSimilar(source.id, { body: { page: 0, perPage: 0 } });

      expect(res.cases).to.eql([]);
      expect(res.total).to.be(2);
      expect(res.total_relation).to.be('eq');
    });

    describe('owners and spaces', () => {
      it("does not count another owner's objects toward a common value", async () => {
        const value = ip('8.8.8.8');
        const source = await createCaseWithObservables({ inField: [value] });
        const other = await createCaseWithObservables({ inType: [value] });
        await seedHolders(value, MAX_SIMILAR_OBSERVABLE_CASES, { owner: 'observabilityFixture' });

        const res = await findSimilar(source.id);

        expect(res.cases.map(({ id }) => id)).to.eql([other.id]);
        expect(res.skipped_common_observables).to.be(0);
      });

      it('does not return a case of another owner through its objects', async () => {
        const source = await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
        await createCaseWithObservables({
          inType: [ip('10.0.0.8')],
          owner: 'observabilityFixture',
        });

        const res = await findSimilar(source.id);

        expect(res.cases).to.eql([]);
      });

      it("counts and returns only the cases and objects of the source case's space", async () => {
        const value = ip('8.8.8.8');
        const source = await createCaseWithObservables({ inField: [value] });
        const other = await createCaseWithObservables({ inType: [value] });
        // Counted in space1, these would make the value common and hide `other`.
        await createCaseWithObservables({ inField: [value], space: OTHER_SPACE });
        await seedHolders(value, MAX_SIMILAR_OBSERVABLE_CASES, { space: OTHER_SPACE });

        const res = await findSimilar(source.id);

        expect(res.cases.map(({ id }) => id)).to.eql([other.id]);
        expect(res.total).to.be(1);
        expect(res.skipped_common_observables).to.be(0);
      });
    });

    describe('rbac', () => {
      it("returns nothing to a user who cannot find the source case's owner", async () => {
        const source = await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
        await createCaseWithObservables({ inField: [ip('10.0.0.8')] });
        await createCaseWithObservables({ inType: [ip('10.0.0.8')] });

        expect((await findSimilar(source.id, { user: secOnly })).total).to.be(2);

        const res = await findSimilar(source.id, { user: obsOnly });

        expect(res.cases).to.eql([]);
        expect(res.total).to.be(0);
        expect(res.skipped_common_observables).to.be(0);
      });
    });
  });
};
