/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AlertAttachmentAttributes,
  EventAttachmentAttributes,
} from '../../../common/types/domain';
import { AttachmentType, CaseStatuses } from '../../../common/types/domain';
import type { SavedObject } from '@kbn/core-saved-objects-api-server';
import { createCasesClientMockArgs } from '../../client/mocks';
import {
  alertComment,
  comment,
  eventComment,
  mockCaseComments,
  mockCases,
  multipleAlert,
} from '../../mocks';
import { CaseCommentModel } from './case_with_comments';
import {
  MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES,
  SECURITY_SOLUTION_OWNER,
} from '../../../common/constants';
import {
  SECURITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_EVENT_ATTACHMENT_TYPE,
  SECURITY_TIMELINE_ATTACHMENT_TYPE,
} from '../../../common/constants/attachments';
import {
  commentExternalReference,
  commentFileExternalReference,
  commentPersistableState,
  isolateCommentActions,
} from '../../client/cases/mock';

const unifiedTimelineComment = {
  type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
  owner: SECURITY_SOLUTION_OWNER,
  attachmentId: 'timeline-id-1',
  metadata: { title: 'Investigation' },
};

// Bulk-create mock args are typed as saved-object create args (attributes untyped);
// tests assert on the unified attributes shape instead of repeating this cast.
interface UnifiedAttachmentSOForTest {
  attributes: { type?: string; attachmentId: string | string[] };
}

const asUnifiedAttachmentSO = (attachment: unknown): UnifiedAttachmentSOForTest =>
  attachment as UnifiedAttachmentSOForTest;

describe('CaseCommentModel', () => {
  const theCase = mockCases[0];
  const closedCase = mockCases[3];

  const clientArgs = createCasesClientMockArgs();
  const createdDate = '2023-04-07T12:18:36.941Z';

  clientArgs.services.caseService.getCase.mockResolvedValue(theCase);
  clientArgs.services.caseService.patchCase.mockResolvedValue(theCase);
  clientArgs.services.attachmentService.create.mockResolvedValue(mockCaseComments[0]);
  clientArgs.services.attachmentService.update.mockResolvedValue(mockCaseComments[0]);
  clientArgs.services.attachmentService.bulkCreate.mockResolvedValue({
    saved_objects: mockCaseComments,
  });
  clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(new Map());

  const alertIdsAttachedToCase = new Set(['test-id-4']);
  clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValue(
    alertIdsAttachedToCase
  );
  clientArgs.services.attachmentService.getter.getAllEventIds.mockResolvedValue(new Set());

  let model: CaseCommentModel;

  beforeAll(async () => {
    model = await CaseCommentModel.create(theCase.id, clientArgs);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('does not remove comments when filtering out duplicate alerts', async () => {
      await model.createComment({
        id: 'comment-1',
        commentReq: comment,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "attributes": Object {
                "comment": "a comment",
                "created_at": "2023-04-07T12:18:36.941Z",
                "created_by": Object {
                  "email": "damaged_raccoon@elastic.co",
                  "full_name": "Damaged Raccoon",
                  "profile_uid": "u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0",
                  "username": "damaged_raccoon",
                },
                "owner": "securitySolution",
                "pushed_at": null,
                "pushed_by": null,
                "type": "user",
                "updated_at": null,
                "updated_by": null,
              },
              "id": "comment-1",
              "references": Array [
                Object {
                  "id": "mock-id-1",
                  "name": "associated-cases",
                  "type": "cases",
                },
              ],
              "refresh": true,
            },
          ],
        ]
      `);
    });

    it('does not remove alerts not attached to the case', async () => {
      await model.createComment({
        id: 'comment-1',
        commentReq: alertComment,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "attributes": Object {
                "alertId": Array [
                  "alert-id-1",
                ],
                "created_at": "2023-04-07T12:18:36.941Z",
                "created_by": Object {
                  "email": "damaged_raccoon@elastic.co",
                  "full_name": "Damaged Raccoon",
                  "profile_uid": "u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0",
                  "username": "damaged_raccoon",
                },
                "index": Array [
                  "alert-index-1",
                ],
                "owner": "securitySolution",
                "pushed_at": null,
                "pushed_by": null,
                "rule": Object {
                  "id": "rule-id-1",
                  "name": "rule-name-1",
                },
                "type": "alert",
                "updated_at": null,
                "updated_by": null,
              },
              "id": "comment-1",
              "references": Array [
                Object {
                  "id": "mock-id-1",
                  "name": "associated-cases",
                  "type": "cases",
                },
              ],
              "refresh": true,
            },
          ],
        ]
      `);
    });

    it('remove alerts attached to the case', async () => {
      await model.createComment({
        id: 'comment-1',
        commentReq: multipleAlert,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "attributes": Object {
                "alertId": Array [
                  "test-id-3",
                  "test-id-5",
                ],
                "created_at": "2023-04-07T12:18:36.941Z",
                "created_by": Object {
                  "email": "damaged_raccoon@elastic.co",
                  "full_name": "Damaged Raccoon",
                  "profile_uid": "u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0",
                  "username": "damaged_raccoon",
                },
                "index": Array [
                  "test-index-3",
                  "test-index-5",
                ],
                "owner": "securitySolution",
                "pushed_at": null,
                "pushed_by": null,
                "rule": Object {
                  "id": "rule-id-1",
                  "name": "rule-name-1",
                },
                "type": "alert",
                "updated_at": null,
                "updated_by": null,
              },
              "id": "comment-1",
              "references": Array [
                Object {
                  "id": "mock-id-1",
                  "name": "associated-cases",
                  "type": "cases",
                },
              ],
              "refresh": true,
            },
          ],
        ]
      `);
    });

    it('remove multiple alerts', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-3', 'test-id-5'])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: multipleAlert,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "attributes": Object {
                "alertId": Array [
                  "test-id-4",
                ],
                "created_at": "2023-04-07T12:18:36.941Z",
                "created_by": Object {
                  "email": "damaged_raccoon@elastic.co",
                  "full_name": "Damaged Raccoon",
                  "profile_uid": "u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0",
                  "username": "damaged_raccoon",
                },
                "index": Array [
                  "test-index-4",
                ],
                "owner": "securitySolution",
                "pushed_at": null,
                "pushed_by": null,
                "rule": Object {
                  "id": "rule-id-1",
                  "name": "rule-name-1",
                },
                "type": "alert",
                "updated_at": null,
                "updated_by": null,
              },
              "id": "comment-1",
              "references": Array [
                Object {
                  "id": "mock-id-1",
                  "name": "associated-cases",
                  "type": "cases",
                },
              ],
              "refresh": true,
            },
          ],
        ]
      `);
    });

    it('does not create attachments if all alerts are attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-3', 'test-id-4', 'test-id-5'])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: multipleAlert,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create).not.toHaveBeenCalled();
    });

    it('does not create attachments if the alert is attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['alert-id-1'])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: alertComment,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.create).not.toHaveBeenCalled();
    });

    it('partial updates the case', async () => {
      await model.createComment({
        id: 'comment-1',
        commentReq: comment,
        createdDate,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.version).toBeUndefined();
    });

    it('updates the total number of comments correctly', async () => {
      // user comment
      clientArgs.services.attachmentService.create.mockResolvedValue(mockCaseComments[0]);

      clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([
          [
            'mock-id-1',
            {
              userComments: 2,
              alerts: 2,
              events: 0,
            },
          ],
        ])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: comment,
        createdDate,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.updatedAttributes.total_comments).toEqual(2);
      expect(args.updatedAttributes.total_alerts).toEqual(2);
    });

    it('updates the total number of alerts correctly', async () => {
      // alert comment
      clientArgs.services.attachmentService.create.mockResolvedValue(mockCaseComments[3]);

      clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([
          [
            'mock-id-1',
            {
              userComments: 1,
              alerts: 3,
              events: 0,
            },
          ],
        ])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: alertComment,
        createdDate,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.updatedAttributes.total_alerts).toEqual(3);
      expect(args.updatedAttributes.total_comments).toEqual(1);
    });

    describe('validation', () => {
      clientArgs.services.attachmentService.countPersistableStateAndExternalReferenceAttachments.mockResolvedValue(
        MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES
      );

      afterAll(() => {
        jest.clearAllMocks();
      });

      it('throws if limit is reached when creating persistable state attachment', async () => {
        await expect(
          model.createComment({
            id: 'comment-1',
            commentReq: commentPersistableState,
            createdDate,
          })
        ).rejects.toThrow(
          `Case has reached the maximum allowed number (${MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES}) of attached persistable state and external reference attachments.`
        );
      });

      it('throws if limit is reached when creating external reference', async () => {
        await expect(
          model.createComment({
            id: 'comment-1',
            commentReq: commentExternalReference,
            createdDate,
          })
        ).rejects.toThrow(
          `Case has reached the maximum allowed number (${MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES}) of attached persistable state and external reference attachments.`
        );
      });

      it('does not throw if creating a file external reference and the limit is reached', async () => {
        clientArgs.fileService.find.mockResolvedValue({ total: 0, files: [] });

        await expect(
          model.createComment({
            id: 'comment-1',
            commentReq: commentFileExternalReference,
            createdDate,
          })
        ).resolves.not.toThrow();
      });

      it('throws if limit is reached when creating an actions attachment with unified attachments enabled', async () => {
        await expect(
          model.createComment({
            id: 'comment-1',
            commentReq: isolateCommentActions,
            createdDate,
          })
        ).rejects.toThrow(
          `Case has reached the maximum allowed number (${MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES}) of attached persistable state and external reference attachments.`
        );

        expect(clientArgs.services.attachmentService.create).not.toHaveBeenCalled();
      });

      it('creates an actions attachment when the limit is reached with unified attachments disabled', async () => {
        const modelWithUnifiedAttachmentsDisabled = await CaseCommentModel.create(theCase.id, {
          ...clientArgs,
          config: { ...clientArgs.config, attachments: { enabled: false } },
        });

        await modelWithUnifiedAttachmentsDisabled.createComment({
          id: 'comment-1',
          commentReq: isolateCommentActions,
          createdDate,
        });

        expect(clientArgs.services.attachmentService.create).toHaveBeenCalledTimes(1);
      });

      it('throws if trying to add an event or alert to a closed case', async () => {
        expect(closedCase.attributes.status).toEqual(CaseStatuses.closed);
        clientArgs.services.caseService.getCase.mockResolvedValue(closedCase);

        const modelForClosedCase = await CaseCommentModel.create(closedCase.id, clientArgs);

        await expect(
          modelForClosedCase.createComment({
            id: 'comment-1',
            commentReq: alertComment,
            createdDate,
          })
        ).rejects.toThrow();

        await expect(
          modelForClosedCase.createComment({
            id: 'comment-1',
            commentReq: eventComment,
            createdDate,
          })
        ).rejects.toThrow();
      });

      it('throws if trying to add a unified (v2) event to a closed case', async () => {
        clientArgs.services.caseService.getCase.mockResolvedValue(closedCase);

        const modelForClosedCase = await CaseCommentModel.create(closedCase.id, clientArgs);

        const unifiedEventComment = {
          type: SECURITY_EVENT_ATTACHMENT_TYPE,
          owner: SECURITY_SOLUTION_OWNER,
          attachmentId: 'event-id-1',
          metadata: { index: 'idx-1' },
        };

        await expect(
          modelForClosedCase.createComment({
            id: 'comment-1',
            commentReq: unifiedEventComment as never,
            createdDate,
          })
        ).rejects.toThrow('Event cannot be attached to a closed case');
      });
    });
  });

  describe('bulkCreate', () => {
    it('does not remove user comments when filtering out duplicate alerts', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...comment,
          },
          {
            id: 'comment-2',
            ...alertComment,
          },
          {
            id: 'comment-3',
            ...multipleAlert,
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      const singleAlertCall = attachments[1] as SavedObject<AlertAttachmentAttributes>;
      const multipleAlertsCall = attachments[2] as SavedObject<AlertAttachmentAttributes>;

      expect(attachments.length).toBe(3);
      expect(attachments[0].attributes.type).toBe('user');
      expect(attachments[1].attributes.type).toBe('alert');
      expect(attachments[2].attributes.type).toBe('alert');

      expect(singleAlertCall.attributes.alertId).toEqual(['alert-id-1']);
      expect(singleAlertCall.attributes.index).toEqual(['alert-index-1']);

      // test-id-4 is omitted because it is returned by getAllAlertIds, see the top of this file
      expect(multipleAlertsCall.attributes.alertId).toEqual(['test-id-3', 'test-id-5']);
      expect(multipleAlertsCall.attributes.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('does not remove events when filtering out duplicate alerts', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...eventComment,
          },
          {
            id: 'comment-2',
            ...alertComment,
          },
          {
            id: 'comment-3',
            ...multipleAlert,
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      const singleAlertCall = attachments[1] as SavedObject<AlertAttachmentAttributes>;
      const multipleAlertsCall = attachments[2] as SavedObject<AlertAttachmentAttributes>;

      expect(attachments.length).toBe(3);
      expect(attachments[0].attributes.type).toBe('event');
      expect(attachments[1].attributes.type).toBe('alert');
      expect(attachments[2].attributes.type).toBe('alert');

      expect(singleAlertCall.attributes.alertId).toEqual(['alert-id-1']);
      expect(singleAlertCall.attributes.index).toEqual(['alert-index-1']);

      // test-id-4 is omitted because it is returned by getAllAlertIds, see the top of this file
      expect(multipleAlertsCall.attributes.alertId).toEqual(['test-id-3', 'test-id-5']);
      expect(multipleAlertsCall.attributes.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('drops only matching event ids from a multi-id legacy event attachment', async () => {
      clientArgs.services.attachmentService.getter.getAllEventIds.mockResolvedValueOnce(
        new Set(['event-id-2'])
      );

      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            type: AttachmentType.event,
            owner: SECURITY_SOLUTION_OWNER,
            eventId: ['event-id-1', 'event-id-2', 'event-id-3'],
            index: ['idx-1', 'idx-2', 'idx-3'],
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments.length).toBe(1);
      const eventCall = attachments[0] as SavedObject<EventAttachmentAttributes>;
      expect(eventCall.attributes.eventId).toEqual(['event-id-1', 'event-id-3']);
      expect(eventCall.attributes.index).toEqual(['idx-1', 'idx-3']);
    });

    it('dedupes event ids that repeat within the same bulk create batch', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            type: AttachmentType.event,
            owner: SECURITY_SOLUTION_OWNER,
            eventId: ['event-id-1', 'event-id-2'],
            index: ['idx-1', 'idx-2'],
          },
          {
            id: 'comment-2',
            type: AttachmentType.event,
            owner: SECURITY_SOLUTION_OWNER,
            eventId: ['event-id-2', 'event-id-3'],
            index: ['idx-2', 'idx-3'],
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments.length).toBe(2);
      const first = attachments[0] as SavedObject<EventAttachmentAttributes>;
      const second = attachments[1] as SavedObject<EventAttachmentAttributes>;

      expect(first.attributes.eventId).toEqual(['event-id-1', 'event-id-2']);
      expect(first.attributes.index).toEqual(['idx-1', 'idx-2']);
      // event-id-2 is dropped from the second attachment because the first one already claimed it
      expect(second.attributes.eventId).toEqual(['event-id-3']);
      expect(second.attributes.index).toEqual(['idx-3']);
    });

    it('drops the legacy event attachment entirely when every id is already attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllEventIds.mockResolvedValueOnce(
        new Set(['event-id-1', 'event-id-2'])
      );

      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            type: AttachmentType.event,
            owner: SECURITY_SOLUTION_OWNER,
            eventId: ['event-id-1', 'event-id-2'],
            index: ['idx-1', 'idx-2'],
          },
        ],
      });

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('drops only matching ids from a unified (v2) event attachment', async () => {
      clientArgs.services.attachmentService.getter.getAllEventIds.mockResolvedValueOnce(
        new Set(['event-id-2'])
      );

      const unifiedMultipleEvent = {
        type: SECURITY_EVENT_ATTACHMENT_TYPE,
        owner: SECURITY_SOLUTION_OWNER,
        attachmentId: ['event-id-1', 'event-id-2', 'event-id-3'],
        metadata: {
          index: ['idx-1', 'idx-2', 'idx-3'],
        },
      };

      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...unifiedMultipleEvent } as never],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments.length).toBe(1);
      const unifiedCall = attachments[0] as unknown as {
        attributes: { attachmentId: string[]; metadata: { index: string[] } };
      };
      expect(unifiedCall.attributes.attachmentId).toEqual(['event-id-1', 'event-id-3']);
      expect(unifiedCall.attributes.metadata.index).toEqual(['idx-1', 'idx-3']);
    });

    it('rejects a unified (v2) event attachment when metadata.index is an array of mismatched length', async () => {
      const unifiedEventWithMismatchedIndex = {
        type: SECURITY_EVENT_ATTACHMENT_TYPE,
        owner: SECURITY_SOLUTION_OWNER,
        attachmentId: ['event-id-1', 'event-id-2', 'event-id-3'],
        metadata: {
          index: ['idx-1', 'idx-2'],
        },
      };

      await expect(
        model.bulkCreate({
          attachments: [{ id: 'comment-1', ...unifiedEventWithMismatchedIndex } as never],
        })
      ).rejects.toThrow(
        'attachmentId and metadata.index must have matching lengths when metadata.index is an array'
      );

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('preserves scalar metadata.index when a unified (v2) event attachment has array attachmentId', async () => {
      const unifiedEventWithScalarIndex = {
        type: SECURITY_EVENT_ATTACHMENT_TYPE,
        owner: SECURITY_SOLUTION_OWNER,
        attachmentId: ['event-id-1', 'event-id-2', 'event-id-3'],
        metadata: {
          index: 'test-events-index',
        },
      };

      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...unifiedEventWithScalarIndex } as never],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments.length).toBe(1);
      const unifiedCall = attachments[0] as unknown as {
        attributes: { attachmentId: string[]; metadata: { index: string } };
      };
      expect(unifiedCall.attributes.attachmentId).toEqual([
        'event-id-1',
        'event-id-2',
        'event-id-3',
      ]);
      expect(unifiedCall.attributes.metadata.index).toBe('test-events-index');
    });

    it('does not remove alerts not attached to the case', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...alertComment,
          },
        ],
      });

      const attachments = clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0]
        .attachments as Array<SavedObject<AlertAttachmentAttributes>>;

      expect(attachments.length).toBe(1);
      expect(attachments[0].attributes.type).toBe('alert');
      expect(attachments[0].attributes.alertId).toEqual(['alert-id-1']);
      expect(attachments[0].attributes.index).toEqual(['alert-index-1']);
    });

    it('remove alerts attached to the case', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...multipleAlert,
          },
        ],
      });

      const attachments = clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0]
        .attachments as Array<SavedObject<AlertAttachmentAttributes>>;

      expect(attachments.length).toBe(1);
      expect(attachments[0].attributes.type).toBe('alert');
      expect(attachments[0].attributes.alertId).toEqual(['test-id-3', 'test-id-5']);
      expect(attachments[0].attributes.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('remove multiple alerts', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-3', 'test-id-5'])
      );

      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...multipleAlert,
          },
        ],
      });

      const attachments = clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0]
        .attachments as Array<SavedObject<AlertAttachmentAttributes>>;

      expect(attachments.length).toBe(1);
      expect(attachments[0].attributes.type).toBe('alert');
      expect(attachments[0].attributes.alertId).toEqual(['test-id-4']);
      expect(attachments[0].attributes.index).toEqual(['test-index-4']);
    });

    it('does not create attachments if all alerts are attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-3', 'test-id-4', 'test-id-5'])
      );

      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...multipleAlert,
          },
        ],
      });

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('does not create attachments if the alert is attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-1'])
      );

      await model.createComment({
        id: 'comment-1',
        commentReq: alertComment,
        createdDate,
      });

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('remove alerts from multiple attachments', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...comment,
          },
          {
            id: 'comment-2',
            ...alertComment,
          },
          {
            id: 'comment-3',
            ...alertComment,
          },
          {
            id: 'comment-4',
            ...multipleAlert,
          },
          {
            id: 'comment-5',
            ...multipleAlert,
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      const singleAlertCall = attachments[1] as SavedObject<AlertAttachmentAttributes>;
      const multipleAlertsCall = attachments[2] as SavedObject<AlertAttachmentAttributes>;

      expect(attachments.length).toBe(3);
      expect(attachments[0].attributes.type).toBe('user');
      expect(attachments[1].attributes.type).toBe('alert');
      expect(attachments[2].attributes.type).toBe('alert');

      expect(singleAlertCall.attributes.alertId).toEqual(['alert-id-1']);
      expect(singleAlertCall.attributes.index).toEqual(['alert-index-1']);

      expect(multipleAlertsCall.attributes.alertId).toEqual(['test-id-3', 'test-id-5']);
      expect(multipleAlertsCall.attributes.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('remove alerts from multiple attachments on the same request', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...comment,
          },
          {
            id: 'comment-2',
            ...alertComment,
          },
          {
            id: 'comment-3',
            ...multipleAlert,
            alertId: ['alert-id-1', 'test-id-2'],
            index: ['alert-index-1', 'test-index-2'],
          },
          {
            id: 'comment-4',
            ...multipleAlert,
            alertId: ['test-id-2', 'test-id-4', 'test-id-5'],
            index: ['test-index-1', 'test-index-4', 'test-index-5'],
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      const alertOne = attachments[1] as SavedObject<AlertAttachmentAttributes>;
      const alertTwo = attachments[2] as SavedObject<AlertAttachmentAttributes>;
      const alertThree = attachments[3] as SavedObject<AlertAttachmentAttributes>;

      expect(attachments.length).toBe(4);
      expect(attachments[0].attributes.type).toBe('user');
      expect(attachments[1].attributes.type).toBe('alert');
      expect(attachments[2].attributes.type).toBe('alert');
      expect(attachments[3].attributes.type).toBe('alert');

      expect(alertOne.attributes.alertId).toEqual(['alert-id-1']);
      expect(alertOne.attributes.index).toEqual(['alert-index-1']);

      expect(alertTwo.attributes.alertId).toEqual(['test-id-2']);
      expect(alertTwo.attributes.index).toEqual(['test-index-2']);

      // test-id-4 is omitted because it is returned by getAllAlertIds, see the top of this file
      expect(alertThree.attributes.alertId).toEqual(['test-id-5']);
      expect(alertThree.attributes.index).toEqual(['test-index-5']);
    });

    it('filters duplicate ids from unified (v2) alert attachments while preserving order', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-4'])
      );

      const unifiedMultipleAlert = {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        owner: SECURITY_SOLUTION_OWNER,
        attachmentId: ['test-id-3', 'test-id-4', 'test-id-5'],
        metadata: {
          index: ['test-index-3', 'test-index-4', 'test-index-5'],
          rule: { id: 'rule-id-1', name: 'rule-name-1' },
        },
      } as unknown as typeof multipleAlert & { attachmentId: string[] };

      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...unifiedMultipleAlert,
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments.length).toBe(1);
      const unifiedCall = attachments[0] as unknown as {
        attributes: { attachmentId: string[]; metadata: { index: string[] } };
      };
      // test-id-4 was already on the case → must be filtered out from both attachmentId and metadata.index
      expect(unifiedCall.attributes.attachmentId).toEqual(['test-id-3', 'test-id-5']);
      expect(unifiedCall.attributes.metadata.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('drops the unified alert attachment entirely when every id is already attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['test-id-3', 'test-id-4', 'test-id-5'])
      );

      const unifiedAllDuplicates = {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        owner: SECURITY_SOLUTION_OWNER,
        attachmentId: ['test-id-3', 'test-id-4', 'test-id-5'],
        metadata: {
          index: ['test-index-3', 'test-index-4', 'test-index-5'],
          rule: { id: 'rule-id-1', name: 'rule-name-1' },
        },
      };

      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...unifiedAllDuplicates } as never],
      });

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('remove alerts from multiple attachments with multiple alerts attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAllAlertIds.mockResolvedValueOnce(
        new Set(['alert-id-1', 'test-id-4'])
      );
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...comment,
          },
          {
            id: 'comment-2',
            ...alertComment,
          },
          {
            id: 'comment-3',
            ...multipleAlert,
          },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      const multipleAlertsCall = attachments[1] as SavedObject<AlertAttachmentAttributes>;

      expect(attachments.length).toBe(2);
      expect(attachments[0].attributes.type).toBe('user');
      expect(attachments[1].attributes.type).toBe('alert');

      expect(multipleAlertsCall.attributes.alertId).toEqual(['test-id-3', 'test-id-5']);
      expect(multipleAlertsCall.attributes.index).toEqual(['test-index-3', 'test-index-5']);
    });

    it('partial updates the case', async () => {
      await model.bulkCreate({
        attachments: [
          {
            id: 'comment-1',
            ...comment,
          },
        ],
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.version).toBeUndefined();
    });

    it('updates the total number of comments and alerts correctly', async () => {
      clientArgs.services.attachmentService.bulkCreate.mockResolvedValue({
        saved_objects: mockCaseComments,
      });

      clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([
          [
            'mock-id-1',
            {
              userComments: 4,
              alerts: 5,
              events: 0,
            },
          ],
        ])
      );

      await model.bulkCreate({
        attachments: [
          {
            id: 'mock-comment-1',
            ...comment,
          },
          {
            id: 'mock-comment-2',
            ...comment,
          },
          {
            id: 'mock-comment-3',
            ...comment,
          },
          {
            id: 'mock-comment-4',
            ...alertComment,
          },
          {
            id: 'mock-comment-5',
            ...alertComment,
          },
          {
            id: 'mock-comment-6',
            ...alertComment,
          },
        ],
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.updatedAttributes.total_alerts).toEqual(5);
      expect(args.updatedAttributes.total_comments).toEqual(4);
    });

    describe('validation', () => {
      clientArgs.services.attachmentService.countPersistableStateAndExternalReferenceAttachments.mockResolvedValue(
        MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES
      );

      afterAll(() => {
        jest.clearAllMocks();
      });

      it('throws if limit is reached when creating persistable state attachment', async () => {
        await expect(
          model.bulkCreate({
            attachments: [commentPersistableState],
          })
        ).rejects.toThrow(
          `Case has reached the maximum allowed number (${MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES}) of attached persistable state and external reference attachments.`
        );
      });

      it('throws if limit is reached when creating external reference', async () => {
        await expect(model.bulkCreate({ attachments: [commentExternalReference] })).rejects.toThrow(
          `Case has reached the maximum allowed number (${MAX_PERSISTABLE_STATE_AND_EXTERNAL_REFERENCES}) of attached persistable state and external reference attachments.`
        );
      });

      it('does not throw if creating a file external reference and the limit is reached', async () => {
        clientArgs.fileService.find.mockResolvedValue({ total: 0, files: [] });

        await expect(
          model.bulkCreate({
            attachments: [commentFileExternalReference],
          })
        ).resolves.not.toThrow();
      });
    });
  });

  describe('updateComment', () => {
    it('partial updates the case', async () => {
      await model.updateComment({
        updateRequest: {
          id: 'comment-id',
          version: 'comment-version',
          type: AttachmentType.user,
          comment: 'my updated comment',
          owner: SECURITY_SOLUTION_OWNER,
        },
        updatedAt: createdDate,
        owner: SECURITY_SOLUTION_OWNER,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.version).toBeUndefined();
    });

    it('does not increase the counters when updating a user comment', async () => {
      // the case has 1 user comment and 2 alert comments
      clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([
          [
            'mock-id-1',
            {
              userComments: 1,
              alerts: 2,
              events: 0,
            },
          ],
        ])
      );

      await model.updateComment({
        updateRequest: {
          id: 'comment-id',
          version: 'comment-version',
          type: AttachmentType.user,
          comment: 'my updated comment',
          owner: SECURITY_SOLUTION_OWNER,
        },
        updatedAt: createdDate,
        owner: SECURITY_SOLUTION_OWNER,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.updatedAttributes.total_alerts).toEqual(2);
      expect(args.updatedAttributes.total_comments).toEqual(1);
    });

    it('does not increase the counters when updating an alert', async () => {
      // the case has 1 user comment and 2 alert comments
      clientArgs.services.attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([
          [
            'mock-id-1',
            {
              userComments: 1,
              alerts: 2,
              events: 0,
            },
          ],
        ])
      );

      await model.updateComment({
        updateRequest: {
          id: 'comment-id',
          version: 'comment-version',
          type: AttachmentType.alert,
          alertId: ['alert-id-1'],
          index: ['alert-index-1'],
          rule: { id: 'rule-id-1', name: 'rule-name-1' },
          owner: SECURITY_SOLUTION_OWNER,
        },
        updatedAt: createdDate,
        owner: SECURITY_SOLUTION_OWNER,
      });

      const args = clientArgs.services.caseService.patchCase.mock.calls[0][0];

      expect(args.updatedAttributes.total_alerts).toEqual(2);
      expect(args.updatedAttributes.total_comments).toEqual(1);
    });
  });

  describe('alert/event indexed-reference validation', () => {
    it('checks alert authorization before persisting the attachment (createComment)', async () => {
      clientArgs.services.alertsService.ensureAlertsAuthorized.mockRejectedValueOnce(
        new Error('not authorized')
      );

      await expect(
        model.createComment({
          id: 'comment-1',
          commentReq: alertComment,
          createdDate,
        })
      ).rejects.toThrow('not authorized');

      expect(clientArgs.services.attachmentService.create).not.toHaveBeenCalled();
    });

    it('checks alert authorization before persisting the attachment batch (bulkCreate)', async () => {
      clientArgs.services.alertsService.ensureAlertsAuthorized.mockRejectedValueOnce(
        new Error('not authorized')
      );

      await expect(
        model.bulkCreate({
          attachments: [
            { id: 'comment-1', ...comment },
            { id: 'comment-2', ...alertComment },
          ],
        })
      ).rejects.toThrow('not authorized');

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('checks event existence before persisting the attachment (createComment)', async () => {
      clientArgs.services.alertsService.ensureDocumentsExist.mockRejectedValueOnce(
        new Error('document not found')
      );

      await expect(
        model.createComment({
          id: 'comment-1',
          commentReq: eventComment,
          createdDate,
        })
      ).rejects.toThrow('document not found');

      expect(clientArgs.services.alertsService.ensureDocumentsExist).toHaveBeenCalledWith({
        alerts: [{ id: 'event-id-1', index: 'mock-index' }],
      });
      expect(clientArgs.services.attachmentService.create).not.toHaveBeenCalled();
    });

    it('checks event existence before persisting the attachment batch (bulkCreate)', async () => {
      clientArgs.services.alertsService.ensureDocumentsExist.mockRejectedValueOnce(
        new Error('document not found')
      );

      await expect(
        model.bulkCreate({
          attachments: [{ id: 'comment-1', ...eventComment }],
        })
      ).rejects.toThrow('document not found');

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('does not call ensureDocumentsExist for a batch with no event attachments', async () => {
      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...alertComment }],
      });

      expect(clientArgs.services.alertsService.ensureDocumentsExist).not.toHaveBeenCalled();
    });

    it('does not call ensureAlertsAuthorized for a batch with no alert attachments', async () => {
      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...eventComment }],
      });

      expect(clientArgs.services.alertsService.ensureAlertsAuthorized).not.toHaveBeenCalled();
    });

    it('validates alert authorization before the saved object is created', async () => {
      await model.createComment({
        id: 'comment-1',
        commentReq: alertComment,
        createdDate,
      });

      const authorizeOrder =
        clientArgs.services.alertsService.ensureAlertsAuthorized.mock.invocationCallOrder[0];
      const createOrder = clientArgs.services.attachmentService.create.mock.invocationCallOrder[0];

      expect(authorizeOrder).toBeLessThan(createOrder);
    });
  });

  describe('timeline deduplication', () => {
    it('drops a timeline that is already attached to the case', async () => {
      clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds.mockResolvedValueOnce(
        new Set(['timeline-id-1'])
      );

      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...unifiedTimelineComment }],
      });

      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
      expect(
        clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds
      ).toHaveBeenCalledWith({
        caseId: theCase.id,
        type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
        attachmentIds: ['timeline-id-1'],
      });
    });

    it('dedupes the same timeline repeated within one batch and keeps attachmentId a scalar', async () => {
      await model.bulkCreate({
        attachments: [
          { id: 'comment-1', ...unifiedTimelineComment },
          { id: 'comment-2', ...unifiedTimelineComment },
          { id: 'comment-3', ...unifiedTimelineComment, attachmentId: 'timeline-id-2' },
        ],
      });

      const attachments =
        clientArgs.services.attachmentService.bulkCreate.mock.calls[0][0].attachments;

      expect(attachments).toHaveLength(2);
      expect(asUnifiedAttachmentSO(attachments[0]).attributes.attachmentId).toBe('timeline-id-1');
      expect(asUnifiedAttachmentSO(attachments[1]).attributes.attachmentId).toBe('timeline-id-2');
    });

    it('rejects a timeline attachment without an attachmentId', async () => {
      const { attachmentId, ...timelineWithoutId } = unifiedTimelineComment;

      await expect(
        model.bulkCreate({
          attachments: [{ id: 'comment-1', ...timelineWithoutId } as never],
        })
      ).rejects.toThrow("Timeline attachment is missing required field 'attachmentId'");
      expect(clientArgs.services.attachmentService.bulkCreate).not.toHaveBeenCalled();
    });

    it('does not look up attached timelines when the request carries none', async () => {
      await model.bulkCreate({
        attachments: [{ id: 'comment-1', ...alertComment }],
      });

      expect(
        clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds
      ).not.toHaveBeenCalled();
    });
  });
});
