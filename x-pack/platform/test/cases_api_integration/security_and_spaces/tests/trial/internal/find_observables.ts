/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import {
  MAX_DOCS_PER_PAGE,
  MAX_OBSERVABLE_VALUE_LENGTH,
  MAX_OBSERVABLES_FIND_PER_PAGE,
  OBSERVABLE_TYPE_FILE_PATH,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { FindObservablesRequest } from '@kbn/cases-plugin/common/types/api';
import type { Case, Observable } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  noKibanaPrivileges,
  obsOnly,
  secOnlyRead,
  superUser,
} from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import type { ObservableToSeed } from '../../../../common/lib/api';
import {
  addObservable,
  createCase,
  deleteAllCaseItems,
  findObservables,
  seedObservables,
} from '../../../../common/lib/api';

const IPV4 = OBSERVABLE_TYPE_IPV4.key;
const HOSTNAME = OBSERVABLE_TYPE_HOSTNAME.key;

const SORTS = [
  ['createdAt', 'asc'],
  ['createdAt', 'desc'],
  ['value', 'asc'],
  ['value', 'desc'],
  ['typeKey', 'asc'],
  ['typeKey', 'desc'],
] as const;

/** Type objects interleaved with the field's observables in every sort. */
const TYPE_OBSERVABLES: ObservableToSeed[] = [
  { id: 'type-1', typeKey: HOSTNAME, value: 'host-a', createdAt: '2020-01-01T00:00:00.000Z' },
  { id: 'type-2', typeKey: IPV4, value: '10.0.0.2', createdAt: '2020-01-01T00:00:00.000Z' },
  { id: 'type-3', typeKey: HOSTNAME, value: 'Host-C', createdAt: '2020-01-03T00:00:00.000Z' },
  { id: 'type-4', typeKey: IPV4, value: '10.0.0.4', createdAt: '2099-01-01T00:00:00.000Z' },
  { id: 'type-5', typeKey: HOSTNAME, value: 'host-é', createdAt: '2099-01-02T00:00:00.000Z' },
];

const FIELD_VALUES = [
  ['10.0.0.1', IPV4],
  ['10.0.0.3', IPV4],
  ['host-b', HOSTNAME],
] as const;

const valuesOf = (observables: Observable[]): string[] => observables.map(({ value }) => value);

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  const createCaseWithBothStores = async (
    typeObservables: ObservableToSeed[] = TYPE_OBSERVABLES,
    space: string | null = null
  ): Promise<Case> => {
    const auth = { user: superUser, space };
    const theCase = await createCase(supertest, getPostCaseRequest(), 200, auth);

    for (const [value, typeKey] of FIELD_VALUES) {
      await addObservable({
        supertest,
        caseId: theCase.id,
        params: { observable: { typeKey, value, description: null } },
        auth,
      });
    }

    await seedObservables({
      es,
      caseId: theCase.id,
      observables: typeObservables,
      space: space ?? 'default',
    });

    return theCase;
  };

  const findAll = async (
    caseId: string,
    params: FindObservablesRequest,
    space: string | null = null
  ): Promise<Observable[]> => {
    const found: Observable[] = [];
    let cursor: string | undefined;

    do {
      const page = await findObservables({
        supertest,
        caseId,
        params: { ...params, cursor },
        auth: { user: superUser, space },
      });
      found.push(...page.observables);
      cursor = page.cursor ?? undefined;
    } while (cursor != null);

    return found;
  };

  describe('find observables', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    it('lists the observables of both stores newest first by default and counts them', async () => {
      const theCase = await createCaseWithBothStores();

      const { observables, total, cursor } = await findObservables({
        supertest,
        caseId: theCase.id,
      });

      expect(total).to.be(8);
      expect(cursor).to.be(null);
      // The field's observables were added now, between the type's 2020 and 2099 objects.
      expect(valuesOf(observables).slice(0, 2)).to.eql(['host-é', '10.0.0.4']);
      // Ties on the created time break by type key: hostname before IPv4.
      expect(valuesOf(observables).slice(5)).to.eql(['Host-C', 'host-a', '10.0.0.2']);
    });

    for (const [sortField, sortOrder] of SORTS) {
      it(`pages by ${sortField} ${sortOrder} through every observable once, in the order of one page`, async () => {
        const theCase = await createCaseWithBothStores();

        const { observables: onePage } = await findObservables({
          supertest,
          caseId: theCase.id,
          params: { sortField, sortOrder, perPage: MAX_OBSERVABLES_FIND_PER_PAGE },
        });

        expect(onePage.length).to.be(8);

        for (const perPage of [1, 3]) {
          const walked = await findAll(theCase.id, { sortField, sortOrder, perPage });
          expect(walked.map(({ id }) => id)).to.eql(onePage.map(({ id }) => id));
        }
      });
    }

    it('sorts values in the byte order Elasticsearch uses, in both stores', async () => {
      const theCase = await createCaseWithBothStores();

      const observables = await findAll(theCase.id, {
        sortField: 'value',
        sortOrder: 'asc',
        perPage: 2,
      });

      expect(valuesOf(observables)).to.eql([
        '10.0.0.1',
        '10.0.0.2',
        '10.0.0.3',
        '10.0.0.4',
        'Host-C',
        'host-a',
        'host-b',
        'host-é',
      ]);
    });

    it('filters both stores by type and by part of the value, ignoring case', async () => {
      const theCase = await createCaseWithBothStores();

      const { observables, total } = await findObservables({
        supertest,
        caseId: theCase.id,
        params: { typeKeys: [HOSTNAME], search: 'HOST-', sortField: 'value', sortOrder: 'asc' },
      });

      expect(total).to.be(4);
      expect(valuesOf(observables)).to.eql(['Host-C', 'host-a', 'host-b', 'host-é']);
    });

    it('matches the search anywhere in the value, in both stores', async () => {
      const theCase = await createCaseWithBothStores();

      const matches = async (search: string) => {
        const { observables, total } = await findObservables({
          supertest,
          caseId: theCase.id,
          params: { search, sortField: 'value', sortOrder: 'asc' },
        });
        expect(total).to.be(observables.length);
        return valuesOf(observables);
      };

      expect(await matches('OST-')).to.eql(['Host-C', 'host-a', 'host-b', 'host-é']);
      expect(await matches('0.0.')).to.eql(['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4']);
      expect(await matches('.0.4')).to.eql(['10.0.0.4']);
      expect(await matches('t-b')).to.eql(['host-b']);
      // Wildcard characters in the search match only themselves.
      expect(await matches('*')).to.eql([]);
      expect(await matches('host-?')).to.eql([]);
    });

    it('ignores case the same way in both stores, one character at a time', async () => {
      // File paths accept these characters; hostnames accept ASCII only.
      const filePath = OBSERVABLE_TYPE_FILE_PATH.key;
      const theCase = await createCase(supertest, getPostCaseRequest());
      for (const value of ['ΟΔΟΣΑ', 'ÉCLAIR', 'istanbul', 'ẞTRASSE', 'ılgın', 'kayak']) {
        await addObservable({
          supertest,
          caseId: theCase.id,
          params: { observable: { typeKey: filePath, value, description: null } },
        });
      }
      await seedObservables({
        es,
        caseId: theCase.id,
        observables: ['οδοσβ', 'éclat', 'İzmir', 'straße', 'ISPARTA', 'ılık', '\u212Aelp'].map(
          (value, index) => ({
            id: `type-unicode-${index}`,
            typeKey: filePath,
            value,
            createdAt: '2020-01-01T00:00:00.000Z',
          })
        ),
      });

      const matches = async (search: string) => {
        const { observables } = await findObservables({
          supertest,
          caseId: theCase.id,
          params: { search, sortField: 'value', sortOrder: 'asc' },
        });
        return valuesOf(observables);
      };

      // Each search character matches its whole case-folding class, in the field and in the type:
      // Σ, σ and ς; ß and ẞ; k, K and the Kelvin sign.
      expect(await matches('ΟΔΟΣ')).to.eql(['ΟΔΟΣΑ', 'οδοσβ']);
      expect(await matches('οδος')).to.eql(['ΟΔΟΣΑ', 'οδοσβ']);
      expect(await matches('ß')).to.eql(['straße', 'ẞTRASSE']);
      expect(await matches('ẞ')).to.eql(['straße', 'ẞTRASSE']);
      expect(await matches('\u212A')).to.eql(['kayak', 'ılık', '\u212Aelp']);
      expect(await matches('K')).to.eql(['kayak', 'ılık', '\u212Aelp']);
      expect(await matches('É')).to.eql(['ÉCLAIR', 'éclat']);
      expect(await matches('é')).to.eql(['ÉCLAIR', 'éclat']);
      expect(await matches('İ')).to.eql(['istanbul', 'İzmir']);
      expect(await matches('ZMI')).to.eql(['İzmir']);
      expect(await matches('lai')).to.eql(['ÉCLAIR']);
      // Lowercasing the value would turn İ into "i̇" and match a search for iz.
      expect(await matches('iz')).to.eql([]);
      // ı also matches its Java uppercase I, in the field and in the type, but neither i nor I
      // matches ı.
      expect(await matches('ı')).to.eql(['ISPARTA', 'ÉCLAIR', 'ılgın', 'ılık']);
      expect(await matches('il')).to.eql([]);
    });

    it('pages through a tie between unindexed values at the same timestamp without skipping an object', async () => {
      const longValue = `host-${'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH)}`;
      const theCase = await createCaseWithBothStores([
        ...TYPE_OBSERVABLES,
        ...[4, 2, 5, 1, 3].map((suffix) => ({
          id: `type-long-${suffix}`,
          typeKey: HOSTNAME,
          value: `${longValue}${suffix}`,
          createdAt: '2020-01-05T00:00:00.000Z',
        })),
      ]);

      for (const sortOrder of ['asc', 'desc'] as const) {
        for (const perPage of [1, 3]) {
          const observables = await findAll(theCase.id, { sortField: 'value', sortOrder, perPage });

          expect(observables.length).to.be(13);
          expect(observables.slice(8).map(({ id }) => id)).to.eql(
            [1, 2, 3, 4, 5].map((suffix) => `type-long-${suffix}`)
          );
        }
      }
    });

    it('pages by ID through an imported tie larger than the Elasticsearch result window', async () => {
      const space = 'space1';
      const theCase = await createCase(supertest, getPostCaseRequest(), 200, {
        user: superUser,
        space,
      });
      // These two IDs sort before the others in UTF-8 order, but in reverse order in UTF-16.
      const firstId = 'a-\uFFFD';
      const secondId = 'a-😀';
      const ids = [
        ...Array.from({ length: MAX_DOCS_PER_PAGE - 1 }, (_, index) => `z-${index}`),
        secondId,
        firstId,
      ];
      const sameSortValues = {
        typeKey: HOSTNAME,
        value: 'same-host',
        createdAt: '2020-01-05T00:00:00.000Z',
      };
      await seedObservables({
        es,
        caseId: theCase.id,
        space,
        observables: ids.map((id) => ({ id, ...sameSortValues })),
      });
      await seedObservables({
        es,
        caseId: theCase.id,
        space: 'space2',
        observables: [{ id: '0-would-sort-first', ...sameSortValues }],
      });

      let cursor: string | undefined;
      for (const id of [firstId, secondId, 'z-0']) {
        const page = await findObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          auth: { user: secOnlyRead, space },
          params: { perPage: 1, cursor },
        });
        expect(page.total).to.be(ids.length);
        expect(page.observables.map((item) => item.id)).to.eql([id]);
        expect(page.cursor).not.to.be(null);
        cursor = page.cursor ?? undefined;
      }
    });

    it('rejects a cursor of another sort', async () => {
      const theCase = await createCaseWithBothStores();
      const { cursor } = await findObservables({
        supertest,
        caseId: theCase.id,
        params: { sortField: 'value', sortOrder: 'asc', perPage: 2 },
      });

      await findObservables({
        supertest,
        caseId: theCase.id,
        params: { sortField: 'typeKey', sortOrder: 'asc', perPage: 2, cursor: cursor ?? undefined },
        expectedHttpCode: 400,
      });
    });

    it('rejects out-of-bound parameters', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());

      await findObservables({
        supertest,
        caseId: theCase.id,
        params: { perPage: MAX_OBSERVABLES_FIND_PER_PAGE + 1 },
        expectedHttpCode: 400,
      });
      await findObservables({
        supertest,
        caseId: theCase.id,
        params: { search: 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1) },
        expectedHttpCode: 400,
      });
    });

    it('returns 404 for a case that does not exist', async () => {
      await findObservables({ supertest, caseId: 'missing-case', expectedHttpCode: 404 });
    });

    describe('rbac', () => {
      it('lets a user with read access list the observables', async () => {
        const theCase = await createCaseWithBothStores(TYPE_OBSERVABLES, 'space1');

        const { total } = await findObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          auth: { user: secOnlyRead, space: 'space1' },
        });

        expect(total).to.be(8);
      });

      it('does not let a user without access to the owner list the observables', async () => {
        const theCase = await createCaseWithBothStores(TYPE_OBSERVABLES, 'space1');

        await findObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          auth: { user: obsOnly, space: 'space1' },
          expectedHttpCode: 403,
        });
      });

      it('does not let a user without Kibana privileges list the observables', async () => {
        const theCase = await createCaseWithBothStores(TYPE_OBSERVABLES, 'space1');

        await findObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          auth: { user: noKibanaPrivileges, space: 'space1' },
          expectedHttpCode: 403,
        });
      });

      it('does not find a case of another space', async () => {
        const theCase = await createCaseWithBothStores(TYPE_OBSERVABLES, 'space1');

        await findObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          auth: { user: superUser, space: 'space2' },
          expectedHttpCode: 404,
        });
      });

      it('lists only the type objects of the case space', async () => {
        const theCase = await createCaseWithBothStores(TYPE_OBSERVABLES, 'space1');
        // The same case id with objects in another space must not leak into the list.
        await seedObservables({
          es,
          caseId: theCase.id,
          observables: [
            {
              id: 'space2-1',
              typeKey: IPV4,
              value: '10.0.0.9',
              createdAt: '2020-01-01T00:00:00.000Z',
            },
          ],
          space: 'space2',
        });

        const observables = await findAll(theCase.id, {}, 'space1');

        expect(observables.length).to.be(8);
        expect(valuesOf(observables)).not.to.contain('10.0.0.9');
      });
    });
  });
};
