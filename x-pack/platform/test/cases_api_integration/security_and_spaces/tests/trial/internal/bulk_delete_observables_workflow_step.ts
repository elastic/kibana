/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { MAX_OBSERVABLES_PER_EVENT } from '@kbn/cases-plugin/common/constants';
import type { ObservablesUserAction } from '@kbn/cases-plugin/common/types/domain';
import { UserActionTypes } from '@kbn/cases-plugin/common/types/domain';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { createUsersAndRoles, deleteUsersAndRoles } from '../../../../common/lib/authentication';
import { superUser } from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  bulkCreateObservables,
  createCase,
  createWorkflow,
  deleteAllCaseItems,
  deleteWorkflow,
  findCaseUserActions,
  getCase,
  getWorkflowStepExecutions,
} from '../../../../common/lib/api';
import { ipPost } from './observable_write_fixtures';

const STEP_ID = 'delete_observables';
// One bulk create request can add this many, and one event carries them all.
const ADDED_COUNT = MAX_OBSERVABLES_PER_EVENT;

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const retry = getService('retry');
  const supertest = getService('supertest');

  describe('cases.bulkDeleteObservables workflow step', () => {
    let workflowIds: string[] = [];

    before(() => createUsersAndRoles(getService, [superUser], []));
    after(() => deleteUsersAndRoles(getService, [superUser], []));

    afterEach(async () => {
      await deleteAllCaseItems(es);
      for (const workflowId of workflowIds) {
        // Background writes right after create or run can make the delete return 409.
        await retry.try(() => deleteWorkflow({ supertest, workflowId, auth: null }));
      }
      workflowIds = [];
    });

    // The bulk delete route takes at most 50 IDs, so the step is the only way to delete more.
    it(`deletes all ${ADDED_COUNT} observables that one cases.observablesAdded event reports`, async () => {
      const theCase = await createCase(supertest, getPostCaseRequest());
      const workflowId = await createWorkflow({
        supertest,
        auth: null,
        yaml: `
name: cases-bulk-delete-observables-trigger-ftr
enabled: true
triggers:
  - type: cases.observablesAdded
    on:
      condition: 'event.caseId: "${theCase.id}"'
steps:
  - name: ${STEP_ID}
    type: cases.bulkDeleteObservables
    with:
      case_id: \${{ event.caseId }}
      observable_ids: \${{ event.observableIds }}
`,
      });
      workflowIds.push(workflowId);
      const values = Array.from(
        { length: ADDED_COUNT },
        (_, i) => `10.1.${Math.floor(i / 250)}.${i % 250}`
      );

      const { added } = await bulkCreateObservables({
        supertest,
        caseId: theCase.id,
        params: { observables: values.map((value) => ipPost(value)) },
      });
      expect(added.length).to.be(ADDED_COUNT);

      const [stepExecution] = await retry.tryForTime(60_000, async () => {
        const results = await getWorkflowStepExecutions({
          supertest,
          workflowId,
          stepId: STEP_ID,
          auth: null,
        });
        expect(results.map(({ status }) => status)).to.eql(['completed']);
        return results;
      });
      expect(stepExecution.output?.observable_ids).to.eql(added.map(({ id }) => id));

      const emptiedCase = await getCase({ supertest, caseId: theCase.id });
      expect(emptiedCase.total_observables).to.be(0);
      expect(emptiedCase.observables).to.eql([]);

      // One delete is recorded once, with the count.
      const { userActions } = await findCaseUserActions({ supertest, caseID: theCase.id });
      const deleteActions = userActions.filter(
        (userAction): userAction is ObservablesUserAction =>
          userAction.type === UserActionTypes.observables &&
          userAction.payload?.observables?.actionType === 'delete'
      );
      expect(deleteActions.length).to.be(1);
      expect(deleteActions[0].payload.observables.count).to.be(ADDED_COUNT);
    });
  });
};
