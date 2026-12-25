/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { UserActionTypes } from '@kbn/cases-plugin/common/types/domain';
import type { SecurityCreateApiKeyResponse } from '@elastic/elasticsearch/lib/api/types';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  createCase,
  deleteAllCaseItems,
  findCaseUserActions,
  getCase,
  suggestUserProfiles,
  updateCase,
} from '../../../../common/lib/api';
import { setupSuperUserProfile } from '../../../../common/lib/api/user_profiles';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import { superUser } from '../../../../common/lib/authentication/users';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  describe('private cases', () => {
    let headers: Record<string, string>;
    let actingUid: string;
    let otherUid: string;
    let noProfileHeaders: Record<string, string>;

    before(async () => {
      const { headers: sessionHeaders, superUserWithProfile } =
        await setupSuperUserProfile(getService);
      headers = sessionHeaders;
      actingUid = superUserWithProfile.profile_uid;

      const profiles = await suggestUserProfiles({
        supertest: supertestWithoutAuth,
        req: { name: 'delete', owners: ['securitySolutionFixture'], size: 1 },
        auth: { user: superUser, space: 'space1' },
      });
      otherUid = profiles[0].uid;

      // An API key without security privileges has no profile, so it can never be an assignee.
      const apiKey: SecurityCreateApiKeyResponse = await es.security.createApiKey({
        name: 'private cases no profile key',
        role_descriptors: {
          some_role: {
            indices: [{ names: ['*'], privileges: ['read', 'view_index_metadata'] }],
            applications: [
              {
                application: 'kibana-.kibana',
                privileges: [
                  'feature_securitySolutionCasesV2.all',
                  'feature_securitySolutionFixture.all',
                ],
                resources: ['*'],
              },
            ],
          },
        },
      });
      noProfileHeaders = {
        Authorization: `apikey ${Buffer.from(`${apiKey.id}:${apiKey.api_key}`).toString('base64')}`,
      };
    });

    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    const create = (overrides = {}, expectedHttpCode = 200, requestHeaders = headers) =>
      createCase(
        supertestWithoutAuth,
        getPostCaseRequest(overrides),
        expectedHttpCode,
        null,
        requestHeaders
      );

    const patch = (cases: Array<Record<string, unknown>>, expectedHttpCode = 200) =>
      updateCase({
        supertest: supertestWithoutAuth,
        params: { cases } as Parameters<typeof updateCase>[0]['params'],
        expectedHttpCode,
        auth: null,
        headers,
      });

    describe('create', () => {
      it('makes the creator the first assignee of a private case and returns private', async () => {
        const postedCase = await create({ private: true });

        expect(postedCase.private).to.be(true);
        expect(postedCase.assignees.map(({ uid }) => uid)).to.eql([actingUid]);
        expect((await getCase({ supertest, caseId: postedCase.id })).private).to.be(true);
      });

      it('keeps the requested assignees and adds the creator', async () => {
        const postedCase = await create({ private: true, assignees: [{ uid: otherUid }] });

        expect(postedCase.assignees.map(({ uid }) => uid)).to.eql([otherUid, actingUid]);
      });

      it('stores private false without changing assignees', async () => {
        const postedCase = await create({ private: false });

        expect(postedCase.private).to.be(false);
        expect(postedCase.assignees).to.eql([]);
      });

      it('rejects a private case when the caller has no profile to assign', async () => {
        await create({ private: true }, 400, noProfileHeaders);
      });

      it('records the privacy in the create case user action', async () => {
        const postedCase = await create({ private: true });
        const { userActions } = await findCaseUserActions({
          supertest: supertestWithoutAuth,
          caseID: postedCase.id,
        });

        expect((userActions[0].payload as { private?: boolean }).private).to.be(true);
      });
    });

    describe('update', () => {
      it('makes a case private, adds the acting user and records who did it', async () => {
        const postedCase = await create({ assignees: [{ uid: otherUid }] });

        const [updated] = await patch([
          { id: postedCase.id, version: postedCase.version, private: true },
        ]);

        expect(updated.private).to.be(true);
        expect(updated.assignees.map(({ uid }) => uid)).to.eql([otherUid, actingUid]);

        const { userActions } = await findCaseUserActions({
          supertest: supertestWithoutAuth,
          caseID: postedCase.id,
        });
        const privateActions = userActions.filter(({ type }) => type === UserActionTypes.private);

        expect(privateActions.length).to.be(1);
        expect(privateActions[0].payload).to.eql({ private: true });
        expect(privateActions[0].action).to.be('update');
      });

      it('rejects making a case private when it has no assignees', async () => {
        const postedCase = await create();

        await patch([{ id: postedCase.id, version: postedCase.version, private: true }], 400);

        expect((await getCase({ supertest, caseId: postedCase.id })).private).to.be(undefined);
      });

      it('makes a case without assignees private when the request assigns someone', async () => {
        const postedCase = await create();

        const [updated] = await patch([
          {
            id: postedCase.id,
            version: postedCase.version,
            private: true,
            assignees: [{ uid: otherUid }],
          },
        ]);

        expect(updated.private).to.be(true);
        expect(updated.assignees.map(({ uid }) => uid)).to.eql([otherUid, actingUid]);
      });

      it('rejects removing the last assignee of a private case', async () => {
        const postedCase = await create({ private: true });

        await patch([{ id: postedCase.id, version: postedCase.version, assignees: [] }], 400);

        expect(
          (await getCase({ supertest, caseId: postedCase.id })).assignees.map(({ uid }) => uid)
        ).to.eql([actingUid]);
      });

      it('rejects a bulk update where one case would lose its last assignee and updates none', async () => {
        const privateCase = await create({ private: true });
        const publicCase = await create({ assignees: [{ uid: otherUid }] });

        await patch(
          [
            { id: publicCase.id, version: publicCase.version, title: 'new title' },
            { id: privateCase.id, version: privateCase.version, assignees: [] },
          ],
          400
        );

        expect((await getCase({ supertest, caseId: publicCase.id })).title).to.be(publicCase.title);
      });

      it('allows replacing the assignees of a private case', async () => {
        const privateCase = await create({ private: true });

        const [updated] = await patch([
          { id: privateCase.id, version: privateCase.version, assignees: [{ uid: otherUid }] },
        ]);

        expect(updated.assignees.map(({ uid }) => uid)).to.eql([otherUid]);
      });

      it('makes a private case public, records it, and then allows removing all assignees', async () => {
        const privateCase = await create({ private: true });

        const [madePublic] = await patch([
          { id: privateCase.id, version: privateCase.version, private: false },
        ]);
        expect(madePublic.private).to.be(false);

        const [unassigned] = await patch([
          { id: madePublic.id, version: madePublic.version, assignees: [] },
        ]);
        expect(unassigned.assignees).to.eql([]);

        const { userActions } = await findCaseUserActions({
          supertest: supertestWithoutAuth,
          caseID: privateCase.id,
        });
        expect(
          userActions
            .filter(({ type }) => type === UserActionTypes.private)
            .map(({ payload }) => payload)
        ).to.eql([{ private: false }]);
      });
    });
  });
};
