/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '@kbn/cases-plugin/common/constants';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import type { User } from '../../../../common/lib/authentication/types';
import { secOnly, superUser } from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservable,
  createCase,
  deleteAllCaseItems,
  searchCases,
  seedObservables,
} from '../../../../common/lib/api';

const IPV4 = OBSERVABLE_TYPE_IPV4.key;
const HOSTNAME = OBSERVABLE_TYPE_HOSTNAME.key;
const OBSERVABLE_VALUE_FIELD = 'cases.observables.value';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  /** Creates a case in `space` holding `fieldValues` in its field and `typeValues` as objects. */
  const createCaseWithObservables = async ({
    typeKey = IPV4,
    fieldValues = [],
    typeValues = [],
    owner = 'securitySolutionFixture',
    space = 'space1',
  }: {
    typeKey?: string;
    fieldValues?: string[];
    typeValues?: string[];
    owner?: string;
    space?: string;
  }): Promise<Case> => {
    const auth = { user: superUser, space };
    const theCase = await createCase(supertest, getPostCaseRequest({ owner }), 200, auth);

    for (const value of fieldValues) {
      await addObservable({
        supertest,
        caseId: theCase.id,
        params: { observable: { typeKey, value, description: null } },
        auth,
      });
    }

    if (typeValues.length > 0) {
      await seedObservables({
        es,
        caseId: theCase.id,
        observables: typeValues.map((value, index) => ({
          id: `${theCase.id}-${index}`,
          typeKey,
          value,
          createdAt: '2020-01-01T00:00:00.000Z',
        })),
        owner,
        space,
      });
    }

    return theCase;
  };

  const searchIds = async (
    search: string,
    {
      searchFields = [OBSERVABLE_VALUE_FIELD],
      // The route requires an owner; an empty list searches every owner the user can read.
      owner = [],
      user = superUser,
      space = 'space1',
    }: { searchFields?: string[]; owner?: string[]; user?: User; space?: string } = {}
  ): Promise<string[]> => {
    const { cases } = await searchCases({
      supertest: supertestWithoutAuth,
      body: { search, searchFields, owner },
      auth: { user, space },
    });

    return cases.map(({ id }) => id).sort();
  };

  describe('search cases by observable value', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    it('finds the cases holding a value that contains the search, in either store', async () => {
      const inField = await createCaseWithObservables({ fieldValues: ['10.0.0.8'] });
      const inType = await createCaseWithObservables({ typeValues: ['10.0.0.9'] });
      const other = await createCaseWithObservables({ typeValues: ['192.168.0.1'] });

      expect(await searchIds('10.0.0')).to.eql([inField.id, inType.id].sort());
      expect(await searchIds('10.0.0.9')).to.eql([inType.id]);
      expect(await searchIds('0.0.8')).to.eql([inField.id]);
      expect(await searchIds('.0.9')).to.eql([inType.id]);
      expect(await searchIds('68.0')).to.eql([other.id]);
      expect(await searchIds('0.0.')).to.eql([inField.id, inType.id].sort());
      // Wildcard characters in the search match only themselves.
      expect(await searchIds('*')).to.eql([]);
      expect(await searchIds('10.0.0.?')).to.eql([]);
      // The search is trimmed, as the cases list trims it.
      expect(await searchIds(' 10.0.0 ')).to.eql([inField.id, inType.id].sort());
    });

    it('ignores case in either store', async () => {
      const inField = await createCaseWithObservables({
        typeKey: HOSTNAME,
        fieldValues: ['Web-01'],
      });
      const inType = await createCaseWithObservables({ typeKey: HOSTNAME, typeValues: ['WEB-02'] });

      expect(await searchIds('web-0')).to.eql([inField.id, inType.id].sort());
      expect(await searchIds('EB-0')).to.eql([inField.id, inType.id].sort());
    });

    it('does not search the type when observable values are not searched', async () => {
      await createCaseWithObservables({ typeValues: ['10.0.0.9'] });

      expect(await searchIds('10.0.0', { searchFields: ['cases.title'] })).to.eql([]);
    });

    describe('rbac', () => {
      // The owner tests check the response only: the case query's own owner and authorization
      // filters already leave out other owners' cases, so they pass even without the owner filter
      // on the cases-observables search. That filter, which keeps the 1,000-case cap for cases the
      // user can see, is covered by the unit tests of the getter and the search client.
      it('leaves out cases of owners the user cannot read', async () => {
        const securityCase = await createCaseWithObservables({ typeValues: ['10.1.1.1'] });
        await createCaseWithObservables({
          typeValues: ['10.1.1.2'],
          owner: 'observabilityFixture',
        });

        expect(await searchIds('10.1.1', { user: secOnly })).to.eql([securityCase.id]);
      });

      it('leaves out cases of owners not requested', async () => {
        await createCaseWithObservables({ typeValues: ['10.1.1.1'] });
        const observabilityCase = await createCaseWithObservables({
          typeValues: ['10.1.1.2'],
          owner: 'observabilityFixture',
        });

        expect(await searchIds('10.1.1', { owner: ['observabilityFixture'] })).to.eql([
          observabilityCase.id,
        ]);
      });

      it('finds a case only through the objects in its own space', async () => {
        const space1Case = await createCaseWithObservables({});
        // An object in another space that references the space1 case must not match it.
        await seedObservables({
          es,
          caseId: space1Case.id,
          observables: [
            { id: 'space2-1', typeKey: IPV4, value: '10.2.2.2', createdAt: '2020-01-01T00:00:00Z' },
          ],
          space: 'space2',
        });
        const space2Case = await createCaseWithObservables({
          typeValues: ['10.2.2.3'],
          space: 'space2',
        });

        expect(await searchIds('10.2.2')).to.eql([]);
        expect(await searchIds('10.2.2', { space: 'space2' })).to.eql([space2Case.id]);
      });
    });
  });
};
