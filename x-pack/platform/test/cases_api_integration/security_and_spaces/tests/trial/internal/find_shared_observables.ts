/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import {
  MAX_CASE_ID_LENGTH,
  MAX_OBSERVABLES_FIND_PER_PAGE,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { FindObservablesRequest } from '@kbn/cases-plugin/common/types/api';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import type { User } from '../../../../common/lib/authentication/types';
import {
  noKibanaPrivileges,
  obsOnly,
  secOnly,
  secOnlyRead,
  superUser,
} from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservable,
  createCase,
  deleteAllCaseItems,
  findObservables,
  seedObservables,
  similarCases,
} from '../../../../common/lib/api';

interface Key {
  typeKey: string;
  value: string;
}

const IPV4 = OBSERVABLE_TYPE_IPV4.key;
const HOSTNAME = OBSERVABLE_TYPE_HOSTNAME.key;
/** A type no configuration holds, as a custom type deleted from the case settings leaves behind. */
const DELETED_TYPE = 'deleted-observable-type';

const ip = (value: string): Key => ({ typeKey: IPV4, value });
const host = (value: string): Key => ({ typeKey: HOSTNAME, value });
const CREATED_AT = '2020-01-01T00:00:00.000Z';
// The RBAC users hold their privileges in this space.
const SPACE = 'space1';
const OTHER_SPACE = 'space2';

const keysOf = (observables: Key[]): string[] =>
  observables.map(({ typeKey, value }) => `${typeKey}:${value}`).sort();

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
    const auth = { user: superUser, space };
    const theCase = await createCase(supertest, getPostCaseRequest({ owner }), 200, auth);

    for (const { typeKey, value } of inField) {
      await addObservable({
        supertest,
        caseId: theCase.id,
        params: { observable: { typeKey, value, description: null } },
        auth,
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

  const findShared = async (
    caseId: string,
    inCommonWithCaseId: string,
    {
      params = {},
      user = superUser,
      space = SPACE,
      expectedHttpCode = 200,
    }: {
      params?: Omit<FindObservablesRequest, 'inCommonWithCaseId'>;
      user?: User;
      space?: string;
      expectedHttpCode?: number;
    } = {}
  ) =>
    findObservables({
      supertest: user === superUser ? supertest : supertestWithoutAuth,
      caseId,
      params: { ...params, inCommonWithCaseId },
      auth: { user, space },
      expectedHttpCode,
    });

  /** Follows the cursor through every page. */
  const findAllShared = async (
    caseId: string,
    inCommonWithCaseId: string,
    params: Omit<FindObservablesRequest, 'inCommonWithCaseId' | 'cursor'>
  ): Promise<Key[]> => {
    const found: Key[] = [];
    let cursor: string | undefined;

    do {
      const page = await findShared(caseId, inCommonWithCaseId, {
        params: { ...params, ...(cursor != null && { cursor }) },
      });
      found.push(...page.observables);
      cursor = page.cursor ?? undefined;
    } while (cursor != null);

    return found;
  };

  describe('find shared observables', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    /**
     * The source holds 10.0.0.1 and host-a in its field, 10.0.0.2 and host-b as objects. The
     * similar case holds two of them in each store, plus values that are not shared: another
     * value, another case of a value, a shared value under another type, and a shared key of a
     * type no longer configured.
     */
    const createSharingCases = async () => {
      const source = await createCaseWithObservables({
        inField: [ip('10.0.0.1'), host('host-a')],
        inType: [ip('10.0.0.2'), host('host-b'), { typeKey: DELETED_TYPE, value: 'gone' }],
      });
      const similar = await createCaseWithObservables({
        inField: [ip('10.0.0.2'), host('host-a'), ip('10.0.0.7')],
        inType: [
          ip('10.0.0.1'),
          host('host-b'),
          host('Host-A'),
          host('10.0.0.2'),
          { typeKey: DELETED_TYPE, value: 'gone' },
        ],
      });

      return { source, similar };
    };

    const SHARED = [ip('10.0.0.1'), ip('10.0.0.2'), host('host-a'), host('host-b')];

    it('lists the observables of the case the other case also holds, from both stores, and counts them as similar cases does', async () => {
      const { source, similar } = await createSharingCases();

      const result = await findShared(similar.id, source.id, {
        params: { perPage: MAX_OBSERVABLES_FIND_PER_PAGE },
      });

      expect(keysOf(result.observables)).to.eql(keysOf(SHARED));
      expect(result.total).to.be(SHARED.length);
      expect(result.cursor).to.be(null);

      const { cases } = await similarCases({
        supertest,
        caseId: source.id,
        body: { page: 1, perPage: 10 },
        auth: { user: superUser, space: SPACE },
      });
      const similarities = cases.find(({ id }) => id === similar.id)?.similarities;
      expect(similarities?.total_observables).to.be(result.total);
    });

    it('lists the source observables the similar case also holds the other way around', async () => {
      const { source, similar } = await createSharingCases();

      const result = await findShared(source.id, similar.id);

      expect(keysOf(result.observables)).to.eql(keysOf(SHARED));
      expect(result.total).to.be(SHARED.length);
    });

    it('searches values and filters by type within the observables in common', async () => {
      const { source, similar } = await createSharingCases();

      const hosts = await findShared(similar.id, source.id, { params: { search: 'HOST-' } });
      expect(keysOf(hosts.observables)).to.eql(keysOf([host('host-a'), host('host-b')]));
      expect(hosts.total).to.be(2);

      const ips = await findShared(similar.id, source.id, { params: { typeKeys: [IPV4] } });
      expect(keysOf(ips.observables)).to.eql(keysOf([ip('10.0.0.1'), ip('10.0.0.2')]));
      expect(ips.total).to.be(2);

      const none = await findShared(similar.id, source.id, {
        params: { typeKeys: [HOSTNAME], search: '10.0.0.' },
      });
      expect(none.observables).to.eql([]);
      expect(none.total).to.be(0);
    });

    it('pages through every observable in common once with the cursor', async () => {
      const { source, similar } = await createSharingCases();

      for (const sortField of ['createdAt', 'value', 'typeKey'] as const) {
        const onePage = await findShared(similar.id, source.id, {
          params: { sortField, sortOrder: 'asc', perPage: MAX_OBSERVABLES_FIND_PER_PAGE },
        });
        const paged = await findAllShared(similar.id, source.id, {
          sortField,
          sortOrder: 'asc',
          perPage: 1,
        });

        expect(paged).to.eql(onePage.observables);
      }
    });

    it('returns nothing when the cases hold no observable in common, or the other case holds none', async () => {
      const source = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });
      const other = await createCaseWithObservables({ inType: [ip('10.0.0.3')] });
      const empty = await createCaseWithObservables({});
      const nothing = { observables: [], total: 0, cursor: null };

      expect(await findShared(other.id, source.id)).to.eql(nothing);
      expect(await findShared(other.id, empty.id)).to.eql(nothing);
    });

    it('reads neither case from another space', async () => {
      const source = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });
      const similar = await createCaseWithObservables({
        inField: [ip('10.0.0.1')],
        inType: [ip('10.0.0.50')],
      });
      // The same case ids with objects in another space must not count.
      await seedObservables({
        es,
        caseId: source.id,
        observables: [{ id: 'space2-source', ...ip('10.0.0.50'), createdAt: CREATED_AT }],
        space: OTHER_SPACE,
      });
      await seedObservables({
        es,
        caseId: similar.id,
        observables: [{ id: 'space2-similar', ...ip('10.0.0.1'), createdAt: CREATED_AT }],
        space: OTHER_SPACE,
      });
      const caseOfOtherSpace = await createCaseWithObservables({
        inField: [ip('10.0.0.1')],
        space: OTHER_SPACE,
      });

      const result = await findShared(similar.id, source.id);
      expect(keysOf(result.observables)).to.eql(keysOf([ip('10.0.0.1')]));
      expect(result.total).to.be(1);

      await findShared(similar.id, caseOfOtherSpace.id, { expectedHttpCode: 404 });
      await findShared(caseOfOtherSpace.id, similar.id, { expectedHttpCode: 404 });
    });

    it('returns 404 when the other case does not exist', async () => {
      const theCase = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });

      await findShared(theCase.id, 'missing-case', { expectedHttpCode: 404 });
    });

    it('rejects an empty or too long case id to share with', async () => {
      const theCase = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });

      await findShared(theCase.id, '', { expectedHttpCode: 400 });
      await findShared(theCase.id, 'a'.repeat(MAX_CASE_ID_LENGTH + 1), { expectedHttpCode: 400 });
    });

    it('pages and counts the observables in common with a case of 10,000 observables', async () => {
      const hostname = (index: number) => host(`h-${index}.example.com`);
      const source = await createCaseWithObservables({
        inType: Array.from({ length: 10_000 }, (_, index) => hostname(index)),
      });
      const sharedCount = 150;
      const similar = await createCaseWithObservables({
        inType: [
          // Spread over the source, so the values of every page of its keys are matched.
          ...Array.from({ length: sharedCount }, (_, index) => hostname(index * 66)),
          ...Array.from({ length: 50 }, (_, index) => hostname(10_000 + index)),
        ],
      });

      const found = await findAllShared(similar.id, source.id, {
        perPage: MAX_OBSERVABLES_FIND_PER_PAGE,
      });
      const { total } = await findShared(similar.id, source.id, { params: { perPage: 1 } });

      expect(found.length).to.be(sharedCount);
      expect(new Set(keysOf(found)).size).to.be(sharedCount);
      expect(total).to.be(sharedCount);
    });

    describe('rbac', () => {
      it('lets a user who can read both cases list their observables in common', async () => {
        const source = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });
        const similar = await createCaseWithObservables({ inType: [ip('10.0.0.1')] });

        const { total } = await findShared(similar.id, source.id, { user: secOnlyRead });

        expect(total).to.be(1);
      });

      it('does not let a user who can read only one of the two cases list them, either way', async () => {
        const securityCase = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });
        const observabilityCase = await createCaseWithObservables({
          inField: [ip('10.0.0.1')],
          owner: 'observabilityFixture',
        });

        for (const user of [secOnly, obsOnly]) {
          await findShared(securityCase.id, observabilityCase.id, {
            user,
            expectedHttpCode: 403,
          });
          await findShared(observabilityCase.id, securityCase.id, {
            user,
            expectedHttpCode: 403,
          });
        }

        const { total } = await findShared(securityCase.id, observabilityCase.id);
        expect(total).to.be(1);
      });

      it('does not let a user without Kibana privileges list them', async () => {
        const source = await createCaseWithObservables({ inField: [ip('10.0.0.1')] });
        const similar = await createCaseWithObservables({ inType: [ip('10.0.0.1')] });

        await findShared(similar.id, source.id, {
          user: noKibanaPrivileges,
          expectedHttpCode: 403,
        });
      });
    });
  });
};
