/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  AttachmentsAddedTriggerId,
  AttachmentsDeletedTriggerId,
} from '@kbn/cases-plugin/common/workflows/triggers';
import type { AttachmentRequestV2 } from '@kbn/cases-plugin/common/types/api';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import {
  persistableStateAttachment,
  postCaseReq,
  postCommentActionsReq,
  postCommentAlertReq,
  postCommentUserReq,
  postExternalReferenceESReq,
  postUnifiedAlertReq,
  postUnifiedCommentReq,
} from '../../../../common/lib/mock';
import {
  addAttachmentV2,
  bulkCreateAttachmentsRaw,
  bulkDeleteAttachments,
  createCase,
  createComment,
  createWorkflow,
  deleteAllAttachmentsV2,
  deleteAllCaseItems,
  deleteAttachmentV2,
  deleteWorkflow,
  getWorkflowExecution,
  runWorkflow,
  searchTriggerEvents,
} from '../../../../common/lib/api';

const EVENTS_INDEX = 'workflow-triggers-events-index';

const warmupWorkflowYaml = `
name: cases-attachment-triggers-warmup
enabled: false
triggers:
  - type: manual
steps:
  - name: log
    type: console
    with:
      message: "warmup"
`.trim();

interface AttachmentsTriggerEvent {
  attachmentType: string;
  ids: string[];
}

export default ({ getService }: FtrProviderContext): void => {
  const supertest = getService('supertest');
  const es = getService('es');
  const retry = getService('retry');

  const seedEvent = (id: string) =>
    es.index({
      index: EVENTS_INDEX,
      id,
      document: { '@timestamp': new Date().toISOString() },
      refresh: true,
    });

  const triggerEventsFor = async ({
    triggerId,
    caseId,
    since,
  }: {
    triggerId: string;
    caseId: string;
    since: string;
  }): Promise<AttachmentsTriggerEvent[]> => {
    const events = await searchTriggerEvents({ supertest, triggerId, from: since });

    return events
      .filter(({ payload }) => payload.caseId === caseId)
      .map(({ payload }) => ({
        attachmentType: payload.attachmentType as string,
        ids: payload.ids as string[],
      }));
  };

  /** Waits until `count` events of the trigger are logged for the case, sorted by type. */
  const waitForTriggerEvents = async (args: {
    triggerId: string;
    caseId: string;
    since: string;
    count: number;
  }): Promise<AttachmentsTriggerEvent[]> => {
    let events: AttachmentsTriggerEvent[] = [];
    await retry.try(async () => {
      events = await triggerEventsFor(args);
      expect(events.length).to.be(args.count);
    });

    return events.sort((a, b) => a.attachmentType.localeCompare(b.attachmentType));
  };

  let workflowIds: string[] = [];

  const runWorkflowToCompletion = async (yaml: string) => {
    const workflowId = await createWorkflow({ supertest, yaml });
    workflowIds.push(workflowId);

    const executionId = await runWorkflow({ supertest, workflowId });
    await retry.try(async () => {
      const { status } = await getWorkflowExecution({ supertest, executionId });
      expect(status).to.be('completed');
    });
  };

  describe('workflow triggers: attachmentType contract', () => {
    before(async () => {
      // Cases skips the emit while the workflows index has no active shard, which can happen
      // right after Kibana starts. Creating a workflow waits for that shard.
      workflowIds.push(await createWorkflow({ supertest, yaml: warmupWorkflowYaml }));
    });

    afterEach(async () => {
      await deleteAllCaseItems(es);
      await es.indices.delete({ index: EVENTS_INDEX, ignore_unavailable: true });
      for (const workflowId of workflowIds) {
        // Background writes right after create or run can make the delete return 409.
        await retry.try(() => deleteWorkflow({ supertest, workflowId }));
      }
      workflowIds = [];
    });

    describe(AttachmentsAddedTriggerId, () => {
      describe('POST /comments reports the request type', () => {
        const cases: Array<[string, AttachmentRequestV2, string]> = [
          // The workflows bridge maps `user` to `comment` on every path.
          ['user', postCommentUserReq, 'comment'],
          ['alert', postCommentAlertReq, 'alert'],
          ['actions', postCommentActionsReq, 'actions'],
          ['externalReference', postExternalReferenceESReq, 'externalReference'],
          ['persistableState', persistableStateAttachment, 'persistableState'],
        ];

        for (const [requestType, params, expectedType] of cases) {
          it(`reports \`${expectedType}\` for a \`${requestType}\` body`, async () => {
            const since = new Date().toISOString();
            const theCase = await createCase(supertest, postCaseReq);
            const { comments } = await createComment({ supertest, caseId: theCase.id, params });

            const events = await waitForTriggerEvents({
              triggerId: AttachmentsAddedTriggerId,
              caseId: theCase.id,
              since,
              count: 1,
            });

            expect(events).to.eql([{ attachmentType: expectedType, ids: [comments![0].id] }]);
          });
        }

        it('reports `event` for an `event` body', async () => {
          await seedEvent('legacy-event-1');
          const since = new Date().toISOString();
          const theCase = await createCase(supertest, postCaseReq);
          const { comments } = await createComment({
            supertest,
            caseId: theCase.id,
            params: {
              type: 'event',
              eventId: 'legacy-event-1',
              index: EVENTS_INDEX,
              owner: 'securitySolutionFixture',
            } as AttachmentRequestV2,
          });

          const events = await waitForTriggerEvents({
            triggerId: AttachmentsAddedTriggerId,
            caseId: theCase.id,
            since,
            count: 1,
          });

          expect(events).to.eql([{ attachmentType: 'event', ids: [comments![0].id] }]);
        });
      });

      it('POST /attachments reports the unified type', async () => {
        const since = new Date().toISOString();
        const theCase = await createCase(supertest, postCaseReq);
        const comment = await addAttachmentV2({
          supertest,
          caseId: theCase.id,
          params: postUnifiedCommentReq,
        });
        const alert = await addAttachmentV2({
          supertest,
          caseId: theCase.id,
          params: postUnifiedAlertReq,
        });

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsAddedTriggerId,
          caseId: theCase.id,
          since,
          count: 2,
        });

        expect(events).to.eql([
          { attachmentType: 'comment', ids: [comment.id] },
          { attachmentType: 'security.alert', ids: [alert.id] },
        ]);
      });

      it('internal _bulk_create reports 1 event per type, for created attachments only', async () => {
        const since = new Date().toISOString();
        const theCase = await createCase(supertest, postCaseReq);
        const alert = await addAttachmentV2({
          supertest,
          caseId: theCase.id,
          params: postUnifiedAlertReq,
        });

        // The alert is already on the case, so only the comment is created.
        const { body: created } = await bulkCreateAttachmentsRaw({
          supertest,
          caseId: theCase.id,
          params: [postUnifiedAlertReq, postUnifiedCommentReq],
        });
        const comment = created.find(({ type }) => type === 'comment');

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsAddedTriggerId,
          caseId: theCase.id,
          since,
          count: 2,
        });

        expect(events).to.eql([
          { attachmentType: 'comment', ids: [comment!.id] },
          { attachmentType: 'security.alert', ids: [alert.id] },
        ]);
      });

      it('the add steps report the unified type', async () => {
        await seedEvent('step-event-1');
        const since = new Date().toISOString();
        const theCase = await createCase(supertest, postCaseReq);

        await runWorkflowToCompletion(`
name: cases-attachments-added-trigger-ftr
enabled: true
triggers:
  - type: manual
steps:
  - name: add_comment
    type: cases.addComment
    with:
      case_id: "${theCase.id}"
      comment: "Added by cases.addComment"
  - name: add_alerts
    type: cases.addAlerts
    with:
      case_id: "${theCase.id}"
      alerts:
        - alertId: "step-alert-1"
          index: "test-index"
  - name: add_events
    type: cases.addEvents
    with:
      case_id: "${theCase.id}"
      events:
        - eventId: "step-event-1"
          index: "${EVENTS_INDEX}"
  - name: add_attachments
    type: cases.addAttachments
    with:
      case_id: "${theCase.id}"
      attachments:
        - type: comment
          data:
            content: "Added by cases.addAttachments"
`);

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsAddedTriggerId,
          caseId: theCase.id,
          since,
          count: 4,
        });

        expect(events.map(({ attachmentType }) => attachmentType)).to.eql([
          'comment',
          'comment',
          'security.alert',
          'security.event',
        ]);
      });
    });

    describe(AttachmentsDeletedTriggerId, () => {
      const createCaseWithAttachments = async () => {
        const theCase = await createCase(supertest, postCaseReq);
        const comment = await addAttachmentV2({
          supertest,
          caseId: theCase.id,
          params: postUnifiedCommentReq,
        });
        const alert = await addAttachmentV2({
          supertest,
          caseId: theCase.id,
          params: postUnifiedAlertReq,
        });

        return { caseId: theCase.id, commentId: comment.id, alertId: alert.id };
      };

      it('DELETE /attachments/{id} reports the stored type', async () => {
        const since = new Date().toISOString();
        const { caseId, alertId } = await createCaseWithAttachments();

        await deleteAttachmentV2({ supertest, caseId, attachmentId: alertId });

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsDeletedTriggerId,
          caseId,
          since,
          count: 1,
        });

        expect(events).to.eql([{ attachmentType: 'security.alert', ids: [alertId] }]);
      });

      it('DELETE /attachments reports 1 event per type', async () => {
        const since = new Date().toISOString();
        const { caseId, commentId, alertId } = await createCaseWithAttachments();

        await deleteAllAttachmentsV2({ supertest, caseId });

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsDeletedTriggerId,
          caseId,
          since,
          count: 2,
        });

        expect(events).to.eql([
          { attachmentType: 'comment', ids: [commentId] },
          { attachmentType: 'security.alert', ids: [alertId] },
        ]);
      });

      it('internal _bulk_delete reports 1 event per type', async () => {
        const since = new Date().toISOString();
        const { caseId, commentId, alertId } = await createCaseWithAttachments();

        await bulkDeleteAttachments({ supertest, caseId, savedObjectIds: [commentId, alertId] });

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsDeletedTriggerId,
          caseId,
          since,
          count: 2,
        });

        expect(events).to.eql([
          { attachmentType: 'comment', ids: [commentId] },
          { attachmentType: 'security.alert', ids: [alertId] },
        ]);
      });

      it('the cases.deleteAttachments step reports 1 event per type', async () => {
        const since = new Date().toISOString();
        const { caseId, commentId, alertId } = await createCaseWithAttachments();

        await runWorkflowToCompletion(`
name: cases-attachments-deleted-trigger-ftr
enabled: true
triggers:
  - type: manual
steps:
  - name: delete_attachments
    type: cases.deleteAttachments
    with:
      case_id: "${caseId}"
      ids:
        - "${commentId}"
        - "${alertId}"
`);

        const events = await waitForTriggerEvents({
          triggerId: AttachmentsDeletedTriggerId,
          caseId,
          since,
          count: 2,
        });

        expect(events).to.eql([
          { attachmentType: 'comment', ids: [commentId] },
          { attachmentType: 'security.alert', ids: [alertId] },
        ]);
      });
    });
  });
};
