/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_EXECUTION_TEXT_MAX_LENGTH } from '@kbn/alertzero-common';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { createFakeManagement } from '../__fixtures__/fake_trail_deps';
import type { FakeExecution } from '../__fixtures__/fake_trail_deps';
import {
  CREATION_EXECUTION_ID,
  CREATION_REVIEW_EXECUTION_ID,
  COVERAGE_CREATION_EXECUTION_ID,
  COVERAGE_REVIEW_EXECUTION_ID,
  alertCreationExecution,
  alertReviewExecution,
  coverageCreationExecution,
  coverageReviewExecution,
} from '../__fixtures__/proposal_creation_fixtures';
import { readProposalCreations, readReviews } from './executions_reader';
import type { ExecutionReaderDeps } from './executions_reader';

const CREATOR_WORKFLOW = 'system-create-alertzero-proposal';

const setup = (executions: FakeExecution[]) => {
  const fake = createFakeManagement(executions);
  const deps: ExecutionReaderDeps = {
    management: fake.management,
    spaceId: 'default',
    request: httpServerMock.createKibanaRequest(),
    logger: loggingSystemMock.createLogger(),
  };
  return { ...fake, deps };
};

/** A review run whose context is `context`, as the engine would write it. */
const reviewWith = (context: Record<string, unknown> | undefined): FakeExecution => ({
  id: 'review-1',
  workflowId: 'system-create-proposal',
  status: ExecutionStatus.WAITING_FOR_INPUT,
  context,
});

describe('readReviews', () => {
  it('reads the status of each distinct review run once', async () => {
    const { deps, mocks } = setup([reviewWith(undefined)]);

    const reviews = await readReviews(['review-1', 'review-1'], deps);

    expect(mocks.getWorkflowExecution).toHaveBeenCalledTimes(1);
    expect(reviews.get('review-1')).toEqual({
      status: 'ok',
      executionStatus: 'waiting_for_input',
      workflowId: 'system-create-proposal',
    });
  });

  describe('the workflow of the review run', () => {
    it('is the workflow id the execution document carries (real alert shape)', async () => {
      const { deps } = setup([alertReviewExecution()]);

      const review = (await readReviews([CREATION_REVIEW_EXECUTION_ID], deps)).get(
        CREATION_REVIEW_EXECUTION_ID
      );

      expect(review).toMatchObject({ status: 'ok', workflowId: 'system-create-proposal' });
    });

    it('is left out when the document has no workflow id', async () => {
      const { deps, mocks } = setup([]);
      const [{ id }] = [{ id: 'review-1' }];
      mocks.getWorkflowExecution.mockResolvedValueOnce({
        spaceId: 'default',
        id,
        status: ExecutionStatus.COMPLETED,
        isTestRun: false,
        startedAt: '2026-11-22T10:00:00.000Z',
        error: null,
        finishedAt: '2026-11-22T10:00:01.000Z',
        workflowDefinition: { version: '1', name: 'x', enabled: true, triggers: [], steps: [] },
        stepExecutions: [],
        duration: 1,
        yaml: '',
      });

      const review = (await readReviews(['review-1'], deps)).get('review-1');

      expect(review).toEqual({ status: 'ok', executionStatus: 'completed' });
    });

    it('is cut to the bound', async () => {
      const long = 'w'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH + 20);
      const { deps } = setup([{ ...reviewWith(undefined), workflowId: long }]);

      const review = (await readReviews(['review-1'], deps)).get('review-1');

      expect(review).toMatchObject({ workflowId: 'w'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH) });
    });
  });

  it('an execution that is not found is review_not_found', async () => {
    const { deps } = setup([]);

    expect((await readReviews(['missing'], deps)).get('missing')).toEqual({
      status: 'unavailable',
      reason: 'review_not_found',
    });
  });

  it('an execution whose read throws is review_unreadable', async () => {
    const { deps, mocks } = setup([]);
    mocks.getWorkflowExecution.mockRejectedValueOnce(new Error('boom'));

    expect((await readReviews(['broken'], deps)).get('broken')).toEqual({
      status: 'unavailable',
      reason: 'review_unreadable',
    });
  });

  describe('the creator run, from the context of the review run', () => {
    it('is the parent execution when the parent is the proposal creation workflow (real alert shape)', async () => {
      const { deps } = setup([alertReviewExecution()]);

      const reviews = await readReviews([CREATION_REVIEW_EXECUTION_ID], deps);

      expect(reviews.get(CREATION_REVIEW_EXECUTION_ID)).toEqual({
        status: 'ok',
        executionStatus: 'completed',
        workflowId: 'system-create-proposal',
        creationExecutionId: CREATION_EXECUTION_ID,
      });
    });

    it('is the parent execution for the real coverage worker shape too', async () => {
      const { deps } = setup([coverageReviewExecution()]);

      const reviews = await readReviews([COVERAGE_REVIEW_EXECUTION_ID], deps);

      expect(reviews.get(COVERAGE_REVIEW_EXECUTION_ID)).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
        creationExecutionId: COVERAGE_CREATION_EXECUTION_ID,
      });
    });

    it('is left out when the context has no parent', async () => {
      const { deps } = setup([reviewWith({ spaceId: 'default', inputs: {} })]);

      expect((await readReviews(['review-1'], deps)).get('review-1')).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });
    });

    it('is left out when the run has no context at all', async () => {
      const { deps } = setup([reviewWith(undefined)]);

      expect(await readReviews(['review-1'], deps)).toEqual(
        new Map([
          [
            'review-1',
            {
              status: 'ok',
              executionStatus: 'waiting_for_input',
              workflowId: 'system-create-proposal',
            },
          ],
        ])
      );
    });

    it('is left out when the parent is another workflow', async () => {
      const { deps } = setup([
        reviewWith({
          parentWorkflowId: 'system-security-floor-alert-triage-review',
          parentWorkflowExecutionId: 'parent-1',
        }),
      ]);

      const review = (await readReviews(['review-1'], deps)).get('review-1');

      expect(review).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });
    });

    it.each([
      ['a number', 42],
      ['an object', { id: 'parent-1' }],
      ['an empty string', ''],
      ['null', null],
      ['missing', undefined],
    ])('is left out when the parent execution id is %s', async (_name, parentId) => {
      const { deps } = setup([
        reviewWith({ parentWorkflowId: CREATOR_WORKFLOW, parentWorkflowExecutionId: parentId }),
      ]);

      const review = (await readReviews(['review-1'], deps)).get('review-1');

      expect(review).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });
    });

    it('is left out when the parent workflow id is not a string', async () => {
      const { deps } = setup([
        reviewWith({ parentWorkflowId: ['x'], parentWorkflowExecutionId: 'parent-1' }),
      ]);

      expect((await readReviews(['review-1'], deps)).get('review-1')).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });
    });

    it('is left out when the parent execution id is longer than the bound', async () => {
      const { deps } = setup([
        reviewWith({
          parentWorkflowId: CREATOR_WORKFLOW,
          parentWorkflowExecutionId: 'x'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH + 1),
        }),
      ]);

      expect((await readReviews(['review-1'], deps)).get('review-1')).toEqual({
        status: 'ok',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });
    });
  });
});

describe('readProposalCreations', () => {
  it('reads nothing for no ids', async () => {
    const { deps, mocks } = setup([]);

    expect(await readProposalCreations([], deps)).toEqual(new Map());
    expect(mocks.getExecutionsByIds).not.toHaveBeenCalled();
  });

  it('reads all creator runs in one request-scoped call over the distinct ids', async () => {
    const { deps, mocks } = setup([alertCreationExecution(), coverageCreationExecution()]);

    await readProposalCreations(
      [CREATION_EXECUTION_ID, COVERAGE_CREATION_EXECUTION_ID, CREATION_EXECUTION_ID],
      deps
    );

    expect(mocks.getExecutionsByIds).toHaveBeenCalledTimes(1);
    expect(mocks.getExecutionsByIds).toHaveBeenCalledWith(
      [CREATION_EXECUTION_ID, COVERAGE_CREATION_EXECUTION_ID],
      'default',
      deps.request
    );
  });

  it('turns a real completed creator run into a record', async () => {
    const { deps } = setup([alertCreationExecution()]);

    const creations = await readProposalCreations([CREATION_EXECUTION_ID], deps);

    expect(creations.get(CREATION_EXECUTION_ID)).toEqual({
      status: 'ok',
      executionId: CREATION_EXECUTION_ID,
      workflowId: CREATOR_WORKFLOW,
      executionStatus: 'completed',
      startedAt: '2026-11-22T10:23:09.757Z',
      durationMs: 67514052,
      triggeredBy: 'workflow-step',
    });
  });

  it('a real creator run that is still waiting for its child has no duration', async () => {
    const { deps } = setup([coverageCreationExecution()]);

    const creations = await readProposalCreations([COVERAGE_CREATION_EXECUTION_ID], deps);

    expect(creations.get(COVERAGE_CREATION_EXECUTION_ID)).toEqual({
      status: 'ok',
      executionId: COVERAGE_CREATION_EXECUTION_ID,
      workflowId: CREATOR_WORKFLOW,
      executionStatus: 'waiting_for_child',
      startedAt: '2026-11-22T23:53:01.236Z',
      durationMs: undefined,
      triggeredBy: 'workflow-step',
    });
  });

  it('cuts the workflow id and the trigger to the bound', async () => {
    const long = 'w'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH + 30);
    const { deps } = setup([
      { id: 'creator-1', workflowId: long, status: ExecutionStatus.COMPLETED, triggeredBy: long },
    ]);

    const record = (await readProposalCreations(['creator-1'], deps)).get('creator-1');

    expect(record).toMatchObject({
      workflowId: 'w'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH),
      triggeredBy: 'w'.repeat(TRAIL_EXECUTION_TEXT_MAX_LENGTH),
    });
  });

  it('leaves out a trigger that is not a string and a duration that is not a number', async () => {
    const { deps, mocks } = setup([]);
    mocks.getExecutionsByIds.mockResolvedValueOnce([
      {
        id: 'creator-1',
        workflowId: CREATOR_WORKFLOW,
        status: ExecutionStatus.COMPLETED,
        startedAt: '2026-11-22T10:00:00.000Z',
        duration: null,
        triggeredBy: 7 as unknown as string,
        spaceId: 'default',
        isTestRun: false,
        error: null,
        finishedAt: '2026-11-22T10:00:01.000Z',
      },
    ]);

    const record = (await readProposalCreations(['creator-1'], deps)).get('creator-1');

    expect(record).toEqual({
      status: 'ok',
      executionId: 'creator-1',
      workflowId: CREATOR_WORKFLOW,
      executionStatus: 'completed',
      startedAt: '2026-11-22T10:00:00.000Z',
      durationMs: undefined,
      triggeredBy: undefined,
    });
  });

  it('an execution the read does not return is creation_not_found, the others are kept', async () => {
    const { deps } = setup([alertCreationExecution()]);

    const creations = await readProposalCreations([CREATION_EXECUTION_ID, 'missing'], deps);

    expect(creations.get(CREATION_EXECUTION_ID)?.status).toBe('ok');
    expect(creations.get('missing')).toEqual({
      status: 'unavailable',
      executionId: 'missing',
      reason: 'creation_not_found',
    });
  });

  it('a read that fails makes every requested creator creation_unreadable instead of throwing', async () => {
    const { deps, mocks } = setup([alertCreationExecution()]);
    mocks.getExecutionsByIds.mockRejectedValueOnce(new Error('es is down'));

    const creations = await readProposalCreations([CREATION_EXECUTION_ID, 'other'], deps);

    expect(creations).toEqual(
      new Map([
        [
          CREATION_EXECUTION_ID,
          {
            status: 'unavailable',
            executionId: CREATION_EXECUTION_ID,
            reason: 'creation_unreadable',
          },
        ],
        ['other', { status: 'unavailable', executionId: 'other', reason: 'creation_unreadable' }],
      ])
    );
    expect(deps.logger.warn).toHaveBeenCalledTimes(1);
  });

  it('a forbidden read follows the review read: it is unreadable, and never throws', async () => {
    const { deps, mocks } = setup([]);
    mocks.getExecutionsByIds.mockRejectedValueOnce(
      Object.assign(new Error('Forbidden'), { statusCode: 403 })
    );

    const creations = await readProposalCreations(['creator-1'], deps);

    expect(creations.get('creator-1')).toEqual({
      status: 'unavailable',
      executionId: 'creator-1',
      reason: 'creation_unreadable',
    });
  });
});
