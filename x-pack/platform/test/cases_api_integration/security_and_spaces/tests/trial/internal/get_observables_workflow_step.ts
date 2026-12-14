/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { MAX_OBSERVABLES_PER_CASE } from '@kbn/cases-plugin/common/constants';
import type { Observable } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  createSpaces,
  createUsersAndRoles,
  deleteSpaces,
  deleteUsersAndRoles,
} from '../../../../common/lib/authentication';
import type { Role, User } from '../../../../common/lib/authentication/types';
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
import { ipPost } from './observable_write_fixtures';

const STEP_ID = 'get_observables';
const ADDED_COUNT = MAX_OBSERVABLES_PER_CASE + 5;

const getObservablesOutput = (output?: Record<string, unknown>): Observable[] =>
  (output?.observables as Observable[] | undefined) ?? [];

// Each user creates and runs its own workflow, so the step reads the case as that user. The
// shared workflow roles can run workflows but not create them, so these roles have all of Workflows.
const workflowsAllRole = (
  name: string,
  casesFeature: string,
  casesPrivilege: 'all' | 'read' = 'all'
): Role => ({
  name,
  privileges: {
    elasticsearch: { indices: [{ names: ['*'], privileges: ['all'] }] },
    kibana: [
      {
        feature: { [casesFeature]: [casesPrivilege], workflowsManagement: ['all'] },
        spaces: ['space1'],
      },
    ],
  },
});
const toUser = ({ name }: Role): User => ({ username: name, password: name, roles: [name] });
const secWorkflowsRole = workflowsAllRole('sec_all_workflows_all_ftr', 'securitySolutionFixture');
const secReadWorkflowsRole = workflowsAllRole(
  'sec_read_workflows_all_ftr',
  'securitySolutionFixture',
  'read'
);
const obsWorkflowsRole = workflowsAllRole('obs_all_workflows_all_ftr', 'observabilityFixture');
const secWorkflowsUser = toUser(secWorkflowsRole);
const secReadWorkflowsUser = toUser(secReadWorkflowsRole);
const obsWorkflowsUser = toUser(obsWorkflowsRole);
const users = [superUser, secWorkflowsUser, secReadWorkflowsUser, obsWorkflowsUser];
const roles = [secWorkflowsRole, secReadWorkflowsRole, obsWorkflowsRole];

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const retry = getService('retry');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  describe('cases.getObservables workflow step', () => {
    let workflows: Array<{ id: string; auth: { user: User; space: string | null } }> = [];

    const createTrackedWorkflow = async (
      yaml: string,
      auth: { user: User; space: string | null } = { user: superUser, space: null }
    ) => {
      const id = await createWorkflow({ supertest: supertestWithoutAuth, yaml, auth });
      workflows.push({ id, auth });
      return id;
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

    it(`reads the values of all ${ADDED_COUNT} observables that cases.observablesAdded reports, past what the case lists`, async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      const workflowId = await createTrackedWorkflow(`
name: cases-get-observables-trigger-ftr
enabled: true
triggers:
  - type: cases.observablesAdded
    on:
      condition: 'event.caseId: "${theCase.id}"'
steps:
  - name: ${STEP_ID}
    type: cases.getObservables
    with:
      case_id: \${{ event.caseId }}
      observable_ids: \${{ event.observableIds }}
`);
      const values = Array.from({ length: ADDED_COUNT }, (_, i) => `10.0.5.${i}`);

      // One request adds all of them and emits one event for each group of 50.
      const { added } = await bulkCreateObservables({
        supertest,
        caseId: theCase.id,
        params: { observables: values.map((value) => ipPost(value)) },
      });
      expect(added.length).to.be(ADDED_COUNT);

      const stepExecutions = await retry.tryForTime(60_000, async () => {
        const results = await getWorkflowStepExecutions({
          supertest: supertestWithoutAuth,
          workflowId,
          stepId: STEP_ID,
        });
        expect(results.map(({ status }) => status)).to.eql(['completed', 'completed']);
        return results;
      });

      const outputs = stepExecutions.map(({ output }) => getObservablesOutput(output));
      expect(outputs.map((observables) => observables.length).sort((a, b) => a - b)).to.eql([
        ADDED_COUNT - MAX_OBSERVABLES_PER_CASE,
        MAX_OBSERVABLES_PER_CASE,
      ]);
      // event.observableIds is passed as is, and the step keeps its order.
      for (const { input, output } of stepExecutions) {
        expect(getObservablesOutput(output).map(({ id }) => id)).to.eql(input?.observable_ids);
      }
      expect(
        outputs
          .flat()
          .map(({ value }) => value)
          .sort()
      ).to.eql([...values].sort());

      const listed = await getCase({ supertest, caseId: theCase.id });
      expect(listed.total_observables).to.be(ADDED_COUNT);
      expect(listed.observables.length).to.be(MAX_OBSERVABLES_PER_CASE);
    });

    describe('permissions', () => {
      // This config loads the file without the trial suite's index, which creates the spaces.
      before(() => createSpaces(getService));
      after(() => deleteSpaces(getService));

      const runGetObservables = async (
        user: User,
        caseId: string,
        observableIds: string[],
        space = 'space1'
      ) => {
        const auth = { user, space };
        const workflowId = await createTrackedWorkflow(
          `
name: cases-get-observables-permissions-ftr
enabled: true
triggers:
  - type: manual
steps:
  - name: ${STEP_ID}
    type: cases.getObservables
    with:
      case_id: "${caseId}"
      observable_ids: ${JSON.stringify(observableIds)}
`,
          auth
        );
        await runWorkflow({ supertest: supertestWithoutAuth, workflowId, auth });

        // Step executions become searchable shortly after the run ends.
        return retry.try(async () => {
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

      const createSecurityCaseWithObservables = async () => {
        const auth = { user: superUser, space: 'space1' };
        const theCase = await createCase(
          supertestWithoutAuth,
          getPostCaseRequest({ owner: 'securitySolutionFixture' }),
          200,
          auth
        );
        const { added } = await bulkCreateObservables({
          supertest: supertestWithoutAuth,
          caseId: theCase.id,
          params: { observables: [ipPost('10.0.6.1'), ipPost('10.0.6.2')] },
          auth,
        });
        return { caseId: theCase.id, observableIds: added.map(({ id }) => id) };
      };

      it('returns the observables to a user who can read the case', async () => {
        const { caseId, observableIds } = await createSecurityCaseWithObservables();

        const stepExecution = await runGetObservables(secWorkflowsUser, caseId, observableIds);

        expect(stepExecution.status).to.be('completed');
        expect(getObservablesOutput(stepExecution.output).map(({ value }) => value)).to.eql([
          '10.0.6.1',
          '10.0.6.2',
        ]);
      });

      it('returns the observables to a user who can only read the case', async () => {
        const { caseId, observableIds } = await createSecurityCaseWithObservables();

        const stepExecution = await runGetObservables(secReadWorkflowsUser, caseId, observableIds);

        expect(stepExecution.status).to.be('completed');
        expect(getObservablesOutput(stepExecution.output).map(({ value }) => value)).to.eql([
          '10.0.6.1',
          '10.0.6.2',
        ]);
      });

      // The superuser can read the case in space1, so only the space of the run can make this fail.
      it('fails and returns nothing when the workflow runs in another space than the case', async () => {
        const { caseId, observableIds } = await createSecurityCaseWithObservables();

        const stepExecution = await runGetObservables(superUser, caseId, observableIds, 'space2');

        expect(stepExecution.status).to.be('failed');
        expect(getObservablesOutput(stepExecution.output)).to.eql([]);
        expect(JSON.stringify(stepExecution.error)).to.contain(
          `Saved object [cases/${caseId}] not found`
        );
      });

      it('fails and returns nothing to a user who cannot read the case', async () => {
        const { caseId, observableIds } = await createSecurityCaseWithObservables();

        const stepExecution = await runGetObservables(obsWorkflowsUser, caseId, observableIds);

        expect(stepExecution.status).to.be('failed');
        expect(getObservablesOutput(stepExecution.output)).to.eql([]);
        expect(JSON.stringify(stepExecution.error)).to.contain(
          'Unauthorized to access case with owners'
        );
      });
    });
  });
};
