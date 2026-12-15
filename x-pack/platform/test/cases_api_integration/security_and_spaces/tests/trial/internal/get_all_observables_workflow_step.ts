/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  MAX_BULK_CREATE_OBSERVABLES,
  MAX_OBSERVABLES_PER_CASE,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { Observable } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  createSpaces,
  createUsersAndRoles,
  deleteSpaces,
  deleteUsersAndRoles,
} from '../../../../common/lib/authentication';
import type { User } from '../../../../common/lib/authentication/types';
import { superUser } from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  bulkCreateObservables,
  createCase,
  createWorkflow,
  deleteAllCaseItems,
  deleteWorkflow,
  getCase,
  getWorkflowStepExecutions,
  runWorkflow,
} from '../../../../common/lib/api';
import {
  fieldIp,
  hostnames,
  ipPost,
  observableWriteFixtures,
  typeIp,
} from './observable_write_fixtures';
import { toUser, workflowsAllRole } from './workflow_step_users';

const STEP_ID = 'get_all_observables';
const SEEDED_COUNT = 60;

const getObservablesOutput = (output?: Record<string, unknown>): Observable[] =>
  (output?.observables as Observable[] | undefined) ?? [];

const ids = (observables: Array<Pick<Observable, 'id'>>) => observables.map(({ id }) => id);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// The order the step documents: oldest first, then by type key, value, and ID.
const compareOldestFirst = (a: Observable, b: Observable): number =>
  compareStrings(a.createdAt, b.createdAt) ||
  compareStrings(a.typeKey, b.typeKey) ||
  compareStrings(a.value, b.value) ||
  compareStrings(a.id, b.id);

// Each user creates and runs its own workflow, so the step reads the case as that user.
const secReadWorkflowsRole = workflowsAllRole(
  'sec_read_workflows_all_get_all_ftr',
  'securitySolutionFixture',
  'read'
);
const obsWorkflowsRole = workflowsAllRole(
  'obs_all_workflows_all_get_all_ftr',
  'observabilityFixture'
);
const secReadWorkflowsUser = toUser(secReadWorkflowsRole);
const obsWorkflowsUser = toUser(obsWorkflowsRole);
const users = [superUser, secReadWorkflowsUser, obsWorkflowsUser];
const roles = [secReadWorkflowsRole, obsWorkflowsRole];

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const retry = getService('retry');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const { seedStoredObservables } = observableWriteFixtures(getService);

  describe('cases.getAllObservables workflow step', () => {
    let workflows: Array<{ id: string; auth: { user: User; space: string | null } }> = [];

    const runGetAllObservables = async ({
      caseId,
      typeKeys,
      user = superUser,
      space = null,
    }: {
      caseId: string;
      typeKeys?: string[];
      user?: User;
      space?: string | null;
    }) => {
      const auth = { user, space };
      const typeKeysLine = typeKeys ? `\n      type_keys: ${JSON.stringify(typeKeys)}` : '';
      const workflowId = await createWorkflow({
        supertest: supertestWithoutAuth,
        auth,
        yaml: `
name: cases-get-all-observables-ftr
enabled: true
triggers:
  - type: manual
steps:
  - name: ${STEP_ID}
    type: cases.getAllObservables
    with:
      case_id: "${caseId}"${typeKeysLine}
`,
      });
      workflows.push({ id: workflowId, auth });
      await runWorkflow({ supertest: supertestWithoutAuth, workflowId, auth });

      // Step executions become searchable shortly after the run ends.
      return retry.tryForTime(60_000, async () => {
        const [stepExecution] = await getWorkflowStepExecutions({
          supertest: supertestWithoutAuth,
          workflowId,
          stepId: STEP_ID,
          auth,
        });
        expect(['completed', 'failed']).to.contain(stepExecution?.status);
        return stepExecution;
      });
    };

    before(() => createUsersAndRoles(getService, users, roles));
    after(() => deleteUsersAndRoles(getService, users, roles));

    afterEach(async () => {
      await deleteAllCaseItems(es);
      for (const { id, auth } of workflows) {
        // Background writes right after create or run can make the delete return 409.
        await retry.try(() =>
          deleteWorkflow({ supertest: supertestWithoutAuth, workflowId: id, auth })
        );
      }
      workflows = [];
    });

    it('reads every observable of a case from both stores, oldest first, past what the case lists', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      const seeded = hostnames(theCase.id, SEEDED_COUNT);
      // One observable in the case field and older objects, as data from before the setting was on.
      await seedStoredObservables(theCase.id, { field: [fieldIp], type: seeded });
      // The most one request can add, all of them newer than the seeded ones.
      const { added } = await bulkCreateObservables({
        supertest,
        caseId: theCase.id,
        params: {
          observables: Array.from({ length: MAX_BULK_CREATE_OBSERVABLES }, (_, i) =>
            ipPost(`10.1.${Math.floor(i / 250)}.${i % 250}`)
          ),
        },
      });
      expect(added.length).to.be(MAX_BULK_CREATE_OBSERVABLES);

      const stepExecution = await runGetAllObservables({ caseId: theCase.id });

      expect(stepExecution.status).to.be('completed');
      const observables = getObservablesOutput(stepExecution.output);
      // The first seeded object has the created time of the field observable, and its type key
      // sorts first.
      const [firstSeeded, ...restSeeded] = ids(seeded);
      expect(ids(observables)).to.eql([
        firstSeeded,
        fieldIp.id,
        ...restSeeded,
        ...ids([...added].sort(compareOldestFirst)),
      ]);

      const listed = await getCase({ supertest, caseId: theCase.id });
      expect(listed.total_observables).to.be(observables.length);
      expect(listed.observables.length).to.be(MAX_OBSERVABLES_PER_CASE);
    });

    it('reads only the observables of the type keys from both stores', async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      await seedStoredObservables(theCase.id, {
        field: [fieldIp],
        type: [...hostnames(theCase.id, 3), typeIp(theCase.id)],
      });

      const stepExecution = await runGetAllObservables({
        caseId: theCase.id,
        typeKeys: [OBSERVABLE_TYPE_IPV4.key],
      });

      expect(stepExecution.status).to.be('completed');
      expect(ids(getObservablesOutput(stepExecution.output))).to.eql([
        fieldIp.id,
        typeIp(theCase.id).id,
      ]);
    });

    describe('permissions', () => {
      // This config loads the file without the trial suite's index, which creates the spaces.
      before(() => createSpaces(getService));
      after(() => deleteSpaces(getService));

      const createSecurityCaseWithObservables = async () => {
        const auth = { user: superUser, space: 'space1' };
        const theCase = await createCase(
          supertestWithoutAuth,
          getPostCaseRequest({ owner: 'securitySolutionFixture' }),
          200,
          auth
        );
        await bulkCreateObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          params: { observables: [ipPost('10.0.6.1'), ipPost('10.0.6.2')] },
          auth,
        });
        return theCase.id;
      };

      it('returns the observables to a user who can only read the case', async () => {
        const caseId = await createSecurityCaseWithObservables();

        const stepExecution = await runGetAllObservables({
          caseId,
          user: secReadWorkflowsUser,
          space: 'space1',
        });

        expect(stepExecution.status).to.be('completed');
        expect(
          getObservablesOutput(stepExecution.output)
            .map(({ value }) => value)
            .sort()
        ).to.eql(['10.0.6.1', '10.0.6.2']);
      });

      // The superuser can read the case in space1, so only the space of the run can make this fail.
      it('fails and returns nothing when the workflow runs in another space than the case', async () => {
        const caseId = await createSecurityCaseWithObservables();

        const stepExecution = await runGetAllObservables({
          caseId,
          user: superUser,
          space: 'space2',
        });

        expect(stepExecution.status).to.be('failed');
        expect(getObservablesOutput(stepExecution.output)).to.eql([]);
        expect(JSON.stringify(stepExecution.error)).to.contain(
          `Saved object [cases/${caseId}] not found`
        );
      });

      it('fails and returns nothing to a user who cannot read the case', async () => {
        const caseId = await createSecurityCaseWithObservables();

        const stepExecution = await runGetAllObservables({
          caseId,
          user: obsWorkflowsUser,
          space: 'space1',
        });

        expect(stepExecution.status).to.be('failed');
        expect(getObservablesOutput(stepExecution.output)).to.eql([]);
        expect(JSON.stringify(stepExecution.error)).to.contain(
          'Unauthorized to access observables with owners'
        );
      });
    });
  });
};
