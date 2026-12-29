/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { unset } from 'lodash';

import { fromKueryExpression, toKqlExpression } from '@kbn/es-query';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { SavedObjectsBulkResponse, SavedObjectsFindResponse } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { AttachmentGetter } from './get';
import { createAlertAttachment, createFileAttachment, createUserAttachment } from '../test_utils';
import { mockPointInTimeFinder, createSOFindResponse, createErrorSO } from '../../test_utils';
import {
  CASE_ATTACHMENT_SAVED_OBJECT,
  CASE_COMMENT_SAVED_OBJECT,
  MAX_DOCS_PER_PAGE,
  CASE_SAVED_OBJECT,
} from '../../../../common/constants';
import {
  OBSERVABILITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_ATTACK_ATTACHMENT_TYPE,
  SECURITY_EVENT_ATTACHMENT_TYPE,
  SECURITY_TIMELINE_ATTACHMENT_TYPE,
  STACK_ALERT_ATTACHMENT_TYPE,
} from '../../../../common/constants/attachments';
import { AttachmentType } from '../../../../common/types/domain';
import type { ConfigType } from '../../../config';
import { V2_NOOP_ATTACHMENTS_WRITER } from '../../../cases_analytics_v2';

describe('AttachmentService getter', () => {
  const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
  const mockLogger = loggerMock.create();

  const mockFinder = (soFindRes: SavedObjectsFindResponse) =>
    mockPointInTimeFinder(unsecuredSavedObjectsClient)(soFindRes);
  const createAttachmentGetter = (attachmentsEnabled = false) =>
    new AttachmentGetter({
      log: mockLogger,
      unsecuredSavedObjectsClient,
      config: { attachments: { enabled: attachmentsEnabled } } as unknown as ConfigType,
      // AttachmentGetter doesn't exercise the analytics writer (it's read-only),
      // but ServiceContext requires the field. The shared exported noop keeps
      // this in lockstep with the writer contract instead of a hand-rolled stub.
      analyticsV2AttachmentsWriter: V2_NOOP_ATTACHMENTS_WRITER,
    });
  const asUnifiedUserAttachment = (so = createUserAttachment()) => ({
    ...so,
    attributes: {
      type: 'comment',
      data: { content: so.attributes.comment },
      owner: so.attributes.owner,
      created_at: so.attributes.created_at,
      created_by: so.attributes.created_by,
      pushed_at: so.attributes.pushed_at,
      pushed_by: so.attributes.pushed_by,
      updated_at: so.attributes.updated_at,
      updated_by: so.attributes.updated_by,
    },
  });
  let attachmentGetter: AttachmentGetter;

  beforeEach(async () => {
    jest.clearAllMocks();
    attachmentGetter = createAttachmentGetter(false);
  });

  describe('bulkGet', () => {
    describe('Decoding', () => {
      it('does not throw when the response has the required fields', async () => {
        // Production `bulkGet` is called with `[unified, legacy]` per id, so the
        // mocked response must return matching pairs.
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            createUserAttachment(),
            { ...createErrorSO(CASE_COMMENT_SAVED_OBJECT), id: '1' },
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        await expect(attachmentGetter.bulkGet(['1'])).resolves.not.toThrow();
      });

      it('surfaces the legacy not-found error per id when FF is off and no SO type hits', async () => {
        const unifiedNotFoundForId1 = {
          ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
          id: '1',
        };
        const legacyNotFoundForMissing = {
          ...createErrorSO(CASE_COMMENT_SAVED_OBJECT),
          id: 'missing-id',
        };
        const unifiedNotFoundForMissing = {
          ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
          id: 'missing-id',
        };
        // Production order is interleaved as `[unified, legacy]` per id.
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            unifiedNotFoundForId1,
            createUserAttachment(),
            unifiedNotFoundForMissing,
            legacyNotFoundForMissing,
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1', 'missing-id']);

        // The success at id 1 is kept; the duplicate not-founds at `missing-id`
        // collapse to a single error. FF is off, so the surfaced error comes
        // from the legacy (`cases-comments`) bucket to match where new writes go.
        expect(res.saved_objects).toEqual([asUnifiedUserAttachment(), legacyNotFoundForMissing]);
      });

      it('surfaces the unified not-found error per id when FF is on and no SO type hits', async () => {
        const attachmentGetterWithFlagOn = createAttachmentGetter(true);
        const legacyNotFoundForMissing = {
          ...createErrorSO(CASE_COMMENT_SAVED_OBJECT),
          id: 'missing-id',
        };
        const unifiedNotFoundForMissing = {
          ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
          id: 'missing-id',
        };
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            unifiedNotFoundForMissing,
            legacyNotFoundForMissing,
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetterWithFlagOn.bulkGet(['missing-id']);

        // FF is on → surfaced error comes from the unified (`cases-attachments`)
        // bucket since that's where new writes go.
        expect(res.saved_objects).toEqual([unifiedNotFoundForMissing]);
      });

      it('Filters successful result over error', async () => {
        const attachmentGetterWithFlagOn = createAttachmentGetter(true);
        const unifiedError = {
          ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
          id: '1',
        };
        const legacy = {
          ...createUserAttachment(),
          id: '1',
        };
        const unifiedNotFound = {
          ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
          id: '2',
        };
        const legacyNotFound = {
          ...createErrorSO(CASE_COMMENT_SAVED_OBJECT),
          id: '2',
        };
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          // @ts-expect-error: SO client types are not correct
          saved_objects: [unifiedError, legacy, unifiedNotFound, legacyNotFound],
        });

        const res = await attachmentGetterWithFlagOn.bulkGet(['1', '2']);

        expect(res.saved_objects).toEqual([asUnifiedUserAttachment(legacy), unifiedNotFound]);
      });

      it('strips excess fields', async () => {
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...createUserAttachment({ foo: 'bar' }) },
            { ...createErrorSO(CASE_COMMENT_SAVED_OBJECT), id: '1' },
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1']);
        expect(res).toStrictEqual({ saved_objects: [asUnifiedUserAttachment()] });
      });

      it('returns a per-item error and logs a warning for an unrecognized attachment type', async () => {
        const unrecognizedAttachment = createFileAttachment({
          externalReferenceAttachmentTypeId: 'unknown-third-party-type',
        });
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT), id: '1' },
            unrecognizedAttachment,
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1']);

        expect(res.saved_objects).toEqual([
          {
            id: unrecognizedAttachment.id,
            type: unrecognizedAttachment.type,
            references: unrecognizedAttachment.references,
            error: {
              error: 'Bad Request',
              message: expect.stringContaining('is not recognized'),
              statusCode: 400,
            },
          },
        ]);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining(`Attachment ${unrecognizedAttachment.id}`)
        );
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('which has no unified mapping')
        );
      });

      it('returns a per-item error instead of throwing when a row fails the unified decode', async () => {
        const userAttachment = createUserAttachment();
        const junkTypeAttachment = {
          ...userAttachment,
          id: '2',
          attributes: { ...userAttachment.attributes, type: 'junk' },
        };
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT), id: '1' },
            userAttachment,
            { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT), id: '2' },
            junkTypeAttachment,
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1', '2']);

        expect(res.saved_objects).toEqual([
          asUnifiedUserAttachment(),
          {
            id: '2',
            type: junkTypeAttachment.type,
            references: junkTypeAttachment.references,
            error: {
              error: 'Bad Request',
              message: expect.stringMatching(/^Attachment type "junk" failed validation: .+/),
              statusCode: 400,
            },
          },
        ]);
        expect(mockLogger.warn).toHaveBeenCalledTimes(1);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringMatching(/^Attachment 2 .*which failed unified decode: .+\. Returning/)
        );
      });

      it('returns legacy events in unified shape', async () => {
        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT), id: '1' },
            {
              id: '1',
              type: CASE_COMMENT_SAVED_OBJECT,
              attributes: {
                type: AttachmentType.event,
                eventId: 'event-1',
                index: 'index-1',
                owner: 'securitySolution',
                created_at: '2019-11-25T21:55:00.177Z',
                created_by: {
                  full_name: 'elastic',
                  email: 'testemail@elastic.co',
                  username: 'elastic',
                },
                pushed_at: null,
                pushed_by: null,
                updated_at: null,
                updated_by: null,
              },
              references: [],
            },
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1']);

        expect(res.saved_objects).toEqual([
          expect.objectContaining({
            id: '1',
            attributes: expect.objectContaining({
              type: SECURITY_EVENT_ATTACHMENT_TYPE,
              attachmentId: 'event-1',
              metadata: { index: 'index-1' },
              owner: 'securitySolution',
            }),
          }),
        ]);
      });

      it('returns legacy file externalReference in unified shape', async () => {
        const legacyFile = createFileAttachment({
          externalReferenceMetadata: {
            files: [
              {
                name: 'foo',
                extension: 'txt',
                mimeType: 'text/plain',
                created: '2025-01-01T00:00:00.000Z',
              },
            ],
          },
        });

        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT), id: '1' },
            legacyFile,
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1']);

        expect(res.saved_objects).toEqual([
          expect.objectContaining({
            id: '1',
            attributes: expect.objectContaining({
              type: 'file',
              attachmentId: 'my-id',
              metadata: expect.objectContaining({
                soType: 'file',
                files: [
                  {
                    name: 'foo',
                    extension: 'txt',
                    mimeType: 'text/plain',
                    created: '2025-01-01T00:00:00.000Z',
                  },
                ],
              }),
              owner: 'securitySolution',
            }),
          }),
        ]);
      });

      it('maps a missing comment field to empty unified content', async () => {
        const invalidAttachment = createUserAttachment();
        unset(invalidAttachment, 'attributes.comment');

        unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            invalidAttachment,
            { ...createErrorSO(CASE_COMMENT_SAVED_OBJECT), id: '1' },
          ] as unknown as SavedObjectsBulkResponse['saved_objects'],
        });

        const res = await attachmentGetter.bulkGet(['1']);
        expect(res.saved_objects[0]).toEqual(
          expect.objectContaining({
            attributes: expect.objectContaining({
              type: 'comment',
              data: { content: '' },
            }),
          })
        );
      });
    });
  });

  describe('bulkGetForDeletion', () => {
    const unifiedNotFound = (id: string) => ({
      ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT),
      id,
    });
    const legacyNotFound = (id: string) => ({ ...createErrorSO(CASE_COMMENT_SAVED_OBJECT), id });
    const createUndecodableAttachment = () => {
      const userAttachment = createUserAttachment();
      return { ...userAttachment, attributes: { ...userAttachment.attributes, type: 'junk' } };
    };
    const mockBulkGet = (savedObjects: unknown[]) =>
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
        saved_objects: savedObjects as SavedObjectsBulkResponse['saved_objects'],
      });

    it('returns the decoded attributes for a valid row', async () => {
      mockBulkGet([unifiedNotFound('1'), createUserAttachment()]);

      const res = await attachmentGetter.bulkGetForDeletion(['1']);

      expect(res).toEqual([
        {
          id: '1',
          type: CASE_COMMENT_SAVED_OBJECT,
          owner: 'securitySolution',
          references: createUserAttachment().references,
          attributes: asUnifiedUserAttachment().attributes,
        },
      ]);
    });

    it('returns the row without attributes when it fails to decode', async () => {
      mockBulkGet([unifiedNotFound('1'), createUndecodableAttachment()]);

      const res = await attachmentGetter.bulkGetForDeletion(['1']);

      expect(res).toEqual([
        {
          id: '1',
          type: CASE_COMMENT_SAVED_OBJECT,
          owner: 'securitySolution',
          references: createUserAttachment().references,
        },
      ]);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Attachment 1 failed to decode')
      );
    });

    it('leaves out ids that exist in neither attachment type', async () => {
      mockBulkGet([
        unifiedNotFound('1'),
        createUserAttachment(),
        unifiedNotFound('missing-id'),
        legacyNotFound('missing-id'),
      ]);

      const res = await attachmentGetter.bulkGetForDeletion(['1', 'missing-id']);

      expect(res.map(({ id }) => id)).toEqual(['1']);
    });

    it('throws with the lookup status when it fails with an error other than not found', async () => {
      mockBulkGet([
        { ...createErrorSO(CASE_ATTACHMENT_SAVED_OBJECT, { statusCode: 503 }), id: '1' },
        { ...createErrorSO(CASE_COMMENT_SAVED_OBJECT, { statusCode: 503 }), id: '1' },
      ]);

      await expect(attachmentGetter.bulkGetForDeletion(['1'])).rejects.toMatchObject({
        message: 'Failed to retrieve attachment 1: message',
        output: { statusCode: 503 },
      });
    });

    it.each([42, ''])('leaves out the owner when the stored owner is %p', async (owner) => {
      const undecodableAttachment = createUndecodableAttachment();
      mockBulkGet([
        unifiedNotFound('1'),
        {
          ...undecodableAttachment,
          attributes: { ...undecodableAttachment.attributes, owner },
        },
      ]);

      const [res] = await attachmentGetter.bulkGetForDeletion(['1']);

      expect(res.owner).toBeUndefined();
    });

    describe('fileId', () => {
      it('reads the file id of a legacy file attachment from its references', async () => {
        mockBulkGet([unifiedNotFound('1'), createFileAttachment()]);

        const [res] = await attachmentGetter.bulkGetForDeletion(['1']);

        expect(res.fileId).toBe('my-id');
        expect(res.attributes).toBeDefined();
      });

      it('reads the file id of a unified file attachment', async () => {
        const userAttachment = createUserAttachment();
        mockBulkGet([
          {
            ...userAttachment,
            type: CASE_ATTACHMENT_SAVED_OBJECT,
            attributes: {
              ...userAttachment.attributes,
              type: 'file',
              attachmentId: 'unified-file-id',
              metadata: { files: [], soType: 'file' },
            },
          },
          legacyNotFound('1'),
        ]);

        const [res] = await attachmentGetter.bulkGetForDeletion(['1']);

        expect(res.fileId).toBe('unified-file-id');
      });

      it('keeps the file id when the file attachment fails to decode', async () => {
        mockBulkGet([unifiedNotFound('1'), createFileAttachment({ created_at: 42 })]);

        const [res] = await attachmentGetter.bulkGetForDeletion(['1']);

        expect(res.attributes).toBeUndefined();
        expect(res.fileId).toBe('my-id');
      });

      it('has no file id for an attachment that is not a file', async () => {
        mockBulkGet([unifiedNotFound('1'), createUserAttachment()]);

        const [res] = await attachmentGetter.bulkGetForDeletion(['1']);

        expect(res.fileId).toBeUndefined();
      });
    });

    describe('bulkGetForDeletionByType', () => {
      it('looks up each attachment only in its own saved object type', async () => {
        mockBulkGet([createUserAttachment()]);

        const res = await attachmentGetter.bulkGetForDeletionByType([
          { id: '1', type: CASE_COMMENT_SAVED_OBJECT },
        ]);

        expect(unsecuredSavedObjectsClient.bulkGet).toHaveBeenCalledWith([
          { id: '1', type: CASE_COMMENT_SAVED_OBJECT },
        ]);
        expect(res).toEqual([
          expect.objectContaining({ id: '1', attributes: asUnifiedUserAttachment().attributes }),
        ]);
      });

      it('leaves out attachments that no longer exist', async () => {
        mockBulkGet([legacyNotFound('missing-id')]);

        const res = await attachmentGetter.bulkGetForDeletionByType([
          { id: 'missing-id', type: CASE_COMMENT_SAVED_OBJECT },
        ]);

        expect(res).toEqual([]);
      });
    });

    it('looks up both attachment types in chunks', async () => {
      mockBulkGet([]);
      const ids = Array.from({ length: MAX_DOCS_PER_PAGE / 2 + 1 }, (_, index) => `${index}`);

      await attachmentGetter.bulkGetForDeletion(ids);

      expect(unsecuredSavedObjectsClient.bulkGet).toHaveBeenCalledTimes(2);
      expect(unsecuredSavedObjectsClient.bulkGet.mock.calls[0][0]).toHaveLength(MAX_DOCS_PER_PAGE);
      expect(unsecuredSavedObjectsClient.bulkGet.mock.calls[1][0]).toEqual([
        { id: `${MAX_DOCS_PER_PAGE / 2}`, type: CASE_ATTACHMENT_SAVED_OBJECT },
        { id: `${MAX_DOCS_PER_PAGE / 2}`, type: CASE_COMMENT_SAVED_OBJECT },
      ]);
    });
  });

  describe('getAllAlertsAttachToCase', () => {
    describe('Decoding', () => {
      it('does not throw when the response has the required fields', async () => {
        const soFindRes = createSOFindResponse([{ ...createAlertAttachment(), score: 0 }]);

        mockFinder(soFindRes);

        await expect(
          attachmentGetter.getAllDocumentsAttachedToCase({ caseId: '1', owner: 'securitySolution' })
        ).resolves.not.toThrow();
      });

      it('strips excess fields', async () => {
        const soFindRes = createSOFindResponse([
          { ...createAlertAttachment({ foo: 'bar' }), score: 0 },
        ]);

        mockFinder(soFindRes);

        const res = await attachmentGetter.getAllDocumentsAttachedToCase({
          caseId: '1',
          owner: 'securitySolution',
        });
        expect(res).toStrictEqual([{ ...createAlertAttachment(), score: 0 }]);
      });

      it('decodes unified event attachments from cases-attachments SO', async () => {
        const attachmentGetterWithFlagOn = createAttachmentGetter(true);
        const soFindRes = createSOFindResponse([
          {
            id: 'event-so-1',
            type: CASE_ATTACHMENT_SAVED_OBJECT,
            references: [],
            score: 0,
            attributes: {
              type: SECURITY_EVENT_ATTACHMENT_TYPE,
              attachmentId: 'event-1',
              metadata: { index: 'logs-1' },
              owner: 'securitySolution',
              created_at: '2020-01-01T00:00:00.000Z',
              created_by: {
                username: 'elastic',
                full_name: null,
                email: null,
              },
              pushed_at: null,
              pushed_by: null,
              updated_at: null,
              updated_by: null,
            },
          },
        ]);

        mockFinder(soFindRes);

        const res = await attachmentGetterWithFlagOn.getAllDocumentsAttachedToCase({
          caseId: '1',
          owner: 'securitySolution',
        });

        expect(res).toEqual([
          expect.objectContaining({
            attributes: expect.objectContaining({
              type: SECURITY_EVENT_ATTACHMENT_TYPE,
              attachmentId: 'event-1',
              metadata: { index: 'logs-1' },
            }),
          }),
        ]);
      });

      it('skips a row missing the attributes.alertId field and logs a warning', async () => {
        const invalidAlert = { ...createAlertAttachment(), id: 'invalid-alert', score: 0 };
        unset(invalidAlert, 'attributes.alertId');
        const validAlert = { ...createAlertAttachment(), score: 0 };
        const soFindRes = createSOFindResponse([invalidAlert, validAlert]);

        mockFinder(soFindRes);

        const res = await attachmentGetter.getAllDocumentsAttachedToCase({
          caseId: '1',
          owner: 'securitySolution',
        });

        expect(res).toStrictEqual([validAlert]);
        expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('invalid-alert'));
      });
    });

    it('builds an OR group for legacy/unified type filters', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      mockFinder(createSOFindResponse([]));

      await attachmentGetterWithFlagOn.getAllDocumentsAttachedToCase({
        caseId: '1',
        filter: fromKueryExpression('cases-comments.attributes.owner:securitySolution'),
        owner: 'securitySolution',
      });

      const finderArg = unsecuredSavedObjectsClient.createPointInTimeFinder.mock.calls[0][0] as {
        filter: { function: string; arguments: Array<{ function?: string }> };
      };
      expect(finderArg.filter.function).toBe('and');
      expect(finderArg.filter.arguments[0]?.function).toBe('or');
    });
  });

  describe('getUnifiedAttachmentsByTypes', () => {
    it('returns an empty array when types is empty without querying', async () => {
      const res = await attachmentGetter.getUnifiedAttachmentsByTypes({
        caseId: '1',
        types: [],
      });

      expect(res).toEqual([]);
      expect(unsecuredSavedObjectsClient.createPointInTimeFinder).not.toHaveBeenCalled();
    });

    it('preserves entity metadata fields that the document codec would drop', async () => {
      const soFindRes = createSOFindResponse([
        {
          id: 'entity-so-1',
          type: CASE_ATTACHMENT_SAVED_OBJECT,
          references: [],
          score: 0,
          attributes: {
            type: 'security.entity',
            attachmentId: 'user:alice@default',
            metadata: {
              entityName: 'alice',
              entityType: 'user',
              index: '.entities.*',
            },
            owner: 'securitySolution',
            created_at: '2020-01-01T00:00:00.000Z',
            created_by: {
              username: 'elastic',
              full_name: null,
              email: null,
            },
            pushed_at: null,
            pushed_by: null,
            updated_at: null,
            updated_by: null,
          },
        },
      ]);

      mockFinder(soFindRes);

      const res = await attachmentGetter.getUnifiedAttachmentsByTypes({
        caseId: '1',
        types: ['security.entity'],
      });

      expect(res).toEqual([
        expect.objectContaining({
          attributes: expect.objectContaining({
            type: 'security.entity',
            attachmentId: 'user:alice@default',
            metadata: {
              entityName: 'alice',
              entityType: 'user',
              index: '.entities.*',
            },
          }),
        }),
      ]);
    });

    it('skips a malformed attachment and logs a warning instead of throwing', async () => {
      const validAttachment = {
        id: 'entity-so-valid',
        type: CASE_ATTACHMENT_SAVED_OBJECT,
        references: [],
        score: 0,
        attributes: {
          type: 'security.entity',
          attachmentId: 'user:alice@default',
          metadata: { entityName: 'alice', entityType: 'user' },
          owner: 'securitySolution',
          created_at: '2020-01-01T00:00:00.000Z',
          created_by: { username: 'elastic', full_name: null, email: null },
          pushed_at: null,
          pushed_by: null,
          updated_at: null,
          updated_by: null,
        },
      };
      const malformedAttachment = {
        ...validAttachment,
        id: 'entity-so-malformed',
        attributes: { ...validAttachment.attributes },
      };
      unset(malformedAttachment, 'attributes.attachmentId');
      const soFindRes = createSOFindResponse([malformedAttachment, validAttachment]);

      mockFinder(soFindRes);

      const res = await attachmentGetter.getUnifiedAttachmentsByTypes({
        caseId: '1',
        types: ['security.entity'],
      });

      expect(res).toEqual([expect.objectContaining({ id: 'entity-so-valid' })]);
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('entity-so-malformed'));
    });
  });

  describe('get', () => {
    it('falls back to legacy SO when unified SO returns 404', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.get
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(CASE_ATTACHMENT_SAVED_OBJECT, '1')
        )
        .mockResolvedValueOnce(createUserAttachment());

      const res = await attachmentGetterWithFlagOn.get({ savedObjectId: '1' });

      expect(res).toEqual(asUnifiedUserAttachment());
      expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledTimes(2);
      expect(unsecuredSavedObjectsClient.get).toHaveBeenNthCalledWith(
        1,
        CASE_ATTACHMENT_SAVED_OBJECT,
        '1'
      );
      expect(unsecuredSavedObjectsClient.get).toHaveBeenNthCalledWith(
        2,
        CASE_COMMENT_SAVED_OBJECT,
        '1'
      );
    });

    it('does not fall back to legacy SO when unified SO returns non-404 error', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.get.mockRejectedValueOnce(new Error('ES timeout'));

      await expect(
        attachmentGetterWithFlagOn.get({ savedObjectId: '1' })
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"ES timeout"`);

      expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledTimes(1);
      expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledWith(
        CASE_ATTACHMENT_SAVED_OBJECT,
        '1'
      );
    });

    it('falls back to a legacy shape instead of throwing for an unrecognized attachment type', async () => {
      const unrecognizedAttachment = createFileAttachment({
        externalReferenceAttachmentTypeId: 'unknown-third-party-type',
      });
      unsecuredSavedObjectsClient.get.mockResolvedValue(unrecognizedAttachment);

      const res = await attachmentGetter.get({ savedObjectId: '1' });

      expect(res.attributes).toEqual(
        expect.objectContaining({
          type: 'externalReference',
          externalReferenceAttachmentTypeId: 'unknown-third-party-type',
        })
      );
    });

    it('throws a 404 when a row fails to decode', async () => {
      const userAttachment = createUserAttachment();
      unsecuredSavedObjectsClient.get.mockResolvedValue({
        ...userAttachment,
        attributes: { ...userAttachment.attributes, type: 'junk' },
      });

      await expect(attachmentGetter.get({ savedObjectId: '1' })).rejects.toMatchObject({
        message: 'Attachment 1 could not be read.',
        output: { statusCode: 404 },
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to decode attachment 1')
      );
    });

    describe('Decoding', () => {
      it('does not throw when the response has the required fields', async () => {
        unsecuredSavedObjectsClient.get.mockResolvedValue(createUserAttachment());

        await expect(attachmentGetter.get({ savedObjectId: '1' })).resolves.not.toThrow();
      });

      it('strips excess fields', async () => {
        unsecuredSavedObjectsClient.get.mockResolvedValue({
          ...createUserAttachment({ foo: 'bar' }),
        });

        const res = await attachmentGetter.get({ savedObjectId: '1' });
        expect(res).toEqual(asUnifiedUserAttachment());
      });

      it('maps a missing comment field to empty unified content', async () => {
        const invalidAttachment = createUserAttachment();
        unset(invalidAttachment, 'attributes.comment');

        unsecuredSavedObjectsClient.get.mockResolvedValue(invalidAttachment);

        const res = await attachmentGetter.get({ savedObjectId: '1' });
        expect(res.attributes).toEqual(
          expect.objectContaining({
            type: 'comment',
            data: { content: '' },
          })
        );
      });
    });
  });

  describe('getFileAttachmentsForDeletion', () => {
    it('returns the file attachments of the case with their file ids', async () => {
      mockFinder(createSOFindResponse([{ ...createFileAttachment(), score: 0 }]));

      const res = await attachmentGetter.getFileAttachmentsForDeletion({
        caseId: 'caseId',
        fileIds: ['my-id'],
      });

      expect(res).toEqual([
        expect.objectContaining({
          id: '1',
          owner: 'securitySolution',
          fileId: 'my-id',
          attributes: expect.objectContaining({ type: 'file', attachmentId: 'my-id' }),
        }),
      ]);
    });

    it('leaves out the attachments of other cases and logs them', async () => {
      mockFinder(createSOFindResponse([{ ...createFileAttachment(), score: 0 }]));

      const res = await attachmentGetter.getFileAttachmentsForDeletion({
        caseId: 'other-case',
        fileIds: ['my-id'],
      });

      expect(res).toEqual([]);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Found files associated to cases outside of request')
      );
    });

    it('keeps a row that fails to decode, without its attributes', async () => {
      const invalidFile = { ...createFileAttachment(), id: 'invalid-file', score: 0 };
      unset(invalidFile, 'attributes.externalReferenceAttachmentTypeId');
      const validFile = { ...createFileAttachment(), score: 0 };
      mockFinder(createSOFindResponse([invalidFile, validFile]));

      const res = await attachmentGetter.getFileAttachmentsForDeletion({
        caseId: 'caseId',
        fileIds: ['my-id'],
      });

      expect(res).toEqual([
        expect.objectContaining({ id: 'invalid-file' }),
        expect.objectContaining({ id: validFile.id, fileId: 'my-id' }),
      ]);
      expect(res[0]).not.toHaveProperty('attributes');
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('invalid-file'));
    });
  });

  describe('getAllAlertIds', () => {
    const aggsRes = {
      aggregations: { alertIds: { buckets: [{ key: 'alert-id-1' }, { key: 'alert-id-2' }] } },
      saved_objects: [],
      page: 1,
      per_page: 0,
      total: 0,
    };

    unsecuredSavedObjectsClient.find.mockResolvedValue(aggsRes);

    const caseId = 'test-case';

    it('returns the alert ids correctly', async () => {
      const res = await attachmentGetter.getAllAlertIds({ caseId });
      expect(Array.from(res.values())).toEqual(['alert-id-1', 'alert-id-2']);
    });

    it('calls find with correct arguments', async () => {
      await attachmentGetter.getAllAlertIds({ caseId });
      expect(unsecuredSavedObjectsClient.find.mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "aggs": Object {
                "alertIds": Object {
                  "terms": Object {
                    "field": "cases-comments.attributes.alertId",
                    "size": 1000,
                  },
                },
              },
              "filter": Object {
                "arguments": Array [
                  Object {
                    "isQuoted": false,
                    "type": "literal",
                    "value": "cases-comments.attributes.type",
                  },
                  Object {
                    "isQuoted": false,
                    "type": "literal",
                    "value": "alert",
                  },
                ],
                "function": "is",
                "type": "function",
              },
              "hasReference": Object {
                "id": "test-case",
                "type": "cases",
              },
              "perPage": 0,
              "sortField": "created_at",
              "sortOrder": "asc",
              "type": "cases-comments",
            },
          ],
          Array [
            Object {
              "aggs": Object {
                "alertIds": Object {
                  "terms": Object {
                    "field": "cases-attachments.attributes.attachmentId",
                    "size": 1000,
                  },
                },
              },
              "filter": Object {
                "arguments": Array [
                  Object {
                    "arguments": Array [
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "cases-attachments.attributes.type",
                      },
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "security.alert",
                      },
                    ],
                    "function": "is",
                    "type": "function",
                  },
                  Object {
                    "arguments": Array [
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "cases-attachments.attributes.type",
                      },
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "observability.alert",
                      },
                    ],
                    "function": "is",
                    "type": "function",
                  },
                  Object {
                    "arguments": Array [
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "cases-attachments.attributes.type",
                      },
                      Object {
                        "isQuoted": false,
                        "type": "literal",
                        "value": "stack.alert",
                      },
                    ],
                    "function": "is",
                    "type": "function",
                  },
                ],
                "function": "or",
                "type": "function",
              },
              "hasReference": Object {
                "id": "test-case",
                "type": "cases",
              },
              "perPage": 0,
              "type": "cases-attachments",
            },
          ],
        ]
      `);
    });

    it('returns an empty set when there is no response', async () => {
      // @ts-expect-error
      unsecuredSavedObjectsClient.find.mockResolvedValue({});

      const res = await attachmentGetter.getAllAlertIds({ caseId });
      expect(Array.from(res.values())).toEqual([]);
    });

    it('remove duplicate keys', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        ...aggsRes,
        aggregations: { alertIds: { buckets: [{ key: 'alert-id-1' }, { key: 'alert-id-1' }] } },
      });

      const res = await attachmentGetter.getAllAlertIds({ caseId });
      expect(Array.from(res.values())).toEqual(['alert-id-1']);
    });
  });

  describe('getAttachedUnifiedOnlyIds', () => {
    const caseId = 'test-case';

    it('only asks for the requested attack ids and sizes the aggregation to them', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        aggregations: { attachmentIds: { buckets: [{ key: 'attack-id-2' }] } },
        saved_objects: [],
        page: 1,
        per_page: 0,
        total: 0,
      });

      const res = await attachmentGetter.getAttachedUnifiedOnlyIds({
        caseId,
        type: SECURITY_ATTACK_ATTACHMENT_TYPE,
        attachmentIds: ['attack-id-1', 'attack-id-2', 'attack-id-1'],
      });

      expect(Array.from(res.values())).toEqual(['attack-id-2']);
      expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledTimes(1);

      const findArgs = unsecuredSavedObjectsClient.find.mock.calls[0][0];
      expect(findArgs).toEqual(
        expect.objectContaining({
          type: CASE_ATTACHMENT_SAVED_OBJECT,
          hasReference: { type: CASE_SAVED_OBJECT, id: caseId },
          perPage: 0,
          aggs: {
            attachmentIds: {
              terms: { field: `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.attachmentId`, size: 2 },
            },
          },
        })
      );
      expect(toKqlExpression(findArgs.filter)).toBe(
        `(${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.type: ${SECURITY_ATTACK_ATTACHMENT_TYPE} AND ` +
          `(${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.attachmentId: attack-id-1 OR ` +
          `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.attachmentId: attack-id-2))`
      );
    });

    it('returns an empty set without querying when no ids are requested', async () => {
      const res = await attachmentGetter.getAttachedUnifiedOnlyIds({
        caseId,
        type: SECURITY_ATTACK_ATTACHMENT_TYPE,
        attachmentIds: [],
      });

      expect(res.size).toBe(0);
      expect(unsecuredSavedObjectsClient.find).not.toHaveBeenCalled();
    });

    it('adds the given filter to the type and id filters', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        aggregations: { attachmentIds: { buckets: [] } },
        saved_objects: [],
        page: 1,
        per_page: 0,
        total: 0,
      });

      await attachmentGetter.getAttachedUnifiedOnlyIds({
        caseId,
        type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
        attachmentIds: ['timeline-id-1'],
        filter: fromKueryExpression(
          `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.owner: securitySolution`
        ),
      });

      expect(toKqlExpression(unsecuredSavedObjectsClient.find.mock.calls[0][0].filter)).toBe(
        `(${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.type: ${SECURITY_TIMELINE_ATTACHMENT_TYPE} AND ` +
          `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.attachmentId: timeline-id-1 AND ` +
          `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.owner: securitySolution)`
      );
    });

    it('filters on the given type and the requested ids', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        aggregations: { attachmentIds: { buckets: [{ key: 'timeline-id-1' }] } },
        saved_objects: [],
        page: 1,
        per_page: 0,
        total: 0,
      });

      const res = await attachmentGetter.getAttachedUnifiedOnlyIds({
        caseId,
        type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
        attachmentIds: ['timeline-id-1'],
      });

      expect(Array.from(res.values())).toEqual(['timeline-id-1']);
      expect(toKqlExpression(unsecuredSavedObjectsClient.find.mock.calls[0][0].filter)).toBe(
        `(${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.type: security.timeline AND ` +
          `${CASE_ATTACHMENT_SAVED_OBJECT}.attributes.attachmentId: timeline-id-1)`
      );
    });
  });

  describe('getAllEventIds', () => {
    const caseId = 'test-case';

    it('queries both legacy and unified event ids when attachments FF is enabled', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        aggregations: {
          legacyEventIds: { buckets: [{ key: 'legacy-event' }] },
          unifiedEventIds: { buckets: [{ key: 'unified-event' }] },
        },
        saved_objects: [],
        page: 1,
        per_page: 0,
        total: 0,
      });

      const ids = await attachmentGetterWithFlagOn.getAllEventIds({
        caseId,
        owner: 'securitySolution',
      });

      expect(Array.from(ids.values())).toEqual(['legacy-event', 'unified-event']);
      expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: [CASE_COMMENT_SAVED_OBJECT, CASE_ATTACHMENT_SAVED_OBJECT],
          filter: expect.objectContaining({ function: 'or' }),
          aggs: expect.objectContaining({
            legacyEventIds: expect.anything(),
            unifiedEventIds: expect.anything(),
          }),
        })
      );
    });
  });

  describe('getCaseAttatchmentStats', () => {
    it('aggregates unified comment and event totals from cases-attachments', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            references: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-1',
                    doc_count: 1,
                    reverse: {
                      comments: { doc_count: 2 },
                      alerts: { value: 0 },
                      events: { value: 0 },
                    },
                  },
                ],
              },
            },
          },
        })
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            refs: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-1',
                    reverse: {
                      comments: { doc_count: 3 },
                      events: { eventIds: { value: 2 } },
                      alerts: { alertIds: { value: 0 } },
                    },
                  },
                ],
              },
            },
          },
        });

      const stats = await attachmentGetterWithFlagOn.getCaseAttatchmentStats({
        caseIds: ['case-1'],
      });

      expect(stats.get('case-1')).toEqual({
        userComments: 5,
        alerts: 0,
        events: 2,
      });
      expect(unsecuredSavedObjectsClient.find.mock.calls[1][0]).toEqual(
        expect.objectContaining({ type: CASE_ATTACHMENT_SAVED_OBJECT })
      );
    });

    it('returns unified event-only totals for cases without legacy buckets', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            references: {
              caseIds: {
                buckets: [],
              },
            },
          },
        })
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            refs: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-events-only',
                    reverse: {
                      comments: { doc_count: 0 },
                      events: { eventIds: { value: 4 } },
                      alerts: { alertIds: { value: 0 } },
                    },
                  },
                ],
              },
            },
          },
        });

      const stats = await attachmentGetterWithFlagOn.getCaseAttatchmentStats({
        caseIds: ['case-events-only'],
      });

      expect(stats.get('case-events-only')).toEqual({
        userComments: 0,
        alerts: 0,
        events: 4,
      });
    });

    it('keeps unified buckets separated per case', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            references: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-a',
                    doc_count: 1,
                    reverse: {
                      comments: { doc_count: 1 },
                      alerts: { value: 0 },
                      events: { value: 0 },
                    },
                  },
                  {
                    key: 'case-b',
                    doc_count: 1,
                    reverse: {
                      comments: { doc_count: 2 },
                      alerts: { value: 0 },
                      events: { value: 1 },
                    },
                  },
                ],
              },
            },
          },
        })
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            refs: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-a',
                    reverse: {
                      comments: { doc_count: 1 },
                      events: { eventIds: { value: 2 } },
                      alerts: { alertIds: { value: 0 } },
                    },
                  },
                  {
                    key: 'case-b',
                    reverse: {
                      comments: { doc_count: 0 },
                      events: { eventIds: { value: 3 } },
                      alerts: { alertIds: { value: 0 } },
                    },
                  },
                ],
              },
            },
          },
        });

      const stats = await attachmentGetterWithFlagOn.getCaseAttatchmentStats({
        caseIds: ['case-a', 'case-b'],
      });

      expect(stats.get('case-a')).toEqual({
        userComments: 2,
        alerts: 0,
        events: 2,
      });
      expect(stats.get('case-b')).toEqual({
        userComments: 2,
        alerts: 0,
        events: 4,
      });
    });

    it('sums unified alert ids across the per-type filter buckets', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            references: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-mixed-alerts',
                    doc_count: 1,
                    reverse: {
                      comments: { doc_count: 0 },
                      alerts: { value: 1 },
                      events: { value: 0 },
                    },
                  },
                ],
              },
            },
          },
        })
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            refs: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-mixed-alerts',
                    reverse: {
                      comments: { doc_count: 0 },
                      events: { eventIds: { value: 0 } },
                      alerts: {
                        buckets: {
                          [SECURITY_ALERT_ATTACHMENT_TYPE]: { alertIds: { value: 2 } },
                          [OBSERVABILITY_ALERT_ATTACHMENT_TYPE]: { alertIds: { value: 1 } },
                          [STACK_ALERT_ATTACHMENT_TYPE]: { alertIds: { value: 4 } },
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        });

      const stats = await attachmentGetterWithFlagOn.getCaseAttatchmentStats({
        caseIds: ['case-mixed-alerts'],
      });

      expect(stats.get('case-mixed-alerts')).toEqual({
        userComments: 0,
        // 1 legacy + 2 + 1 + 4 unified across three alert types
        alerts: 8,
        events: 0,
      });
    });

    it('uses cardinality semantics for duplicated unified event ids', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      unsecuredSavedObjectsClient.find
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            references: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-dup-events',
                    doc_count: 1,
                    reverse: {
                      comments: { doc_count: 0 },
                      alerts: { value: 0 },
                      events: { value: 0 },
                    },
                  },
                ],
              },
            },
          },
        })
        .mockResolvedValueOnce({
          saved_objects: [],
          page: 1,
          per_page: 0,
          total: 0,
          aggregations: {
            refs: {
              caseIds: {
                buckets: [
                  {
                    key: 'case-dup-events',
                    reverse: {
                      comments: { doc_count: 0 },
                      // Cardinality should count unique values only.
                      events: { eventIds: { value: 1 } },
                      alerts: { alertIds: { value: 0 } },
                    },
                  },
                ],
              },
            },
          },
        });

      const stats = await attachmentGetterWithFlagOn.getCaseAttatchmentStats({
        caseIds: ['case-dup-events'],
      });

      expect(stats.get('case-dup-events')).toEqual({
        userComments: 0,
        alerts: 0,
        events: 1,
      });
    });

    it('runs the legacy and unified aggregations in parallel', async () => {
      const attachmentGetterWithFlagOn = createAttachmentGetter(true);
      const emptyPage = { saved_objects: [], page: 1, per_page: 0, total: 0 };
      let resolveLegacy: (value: typeof emptyPage) => void = () => {};
      unsecuredSavedObjectsClient.find
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveLegacy = resolve;
          })
        )
        .mockResolvedValueOnce(emptyPage);

      const stats = attachmentGetterWithFlagOn.getCaseAttatchmentStats({ caseIds: ['case-1'] });

      // The unified find starts while the legacy find is still pending.
      await new Promise(setImmediate);
      expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledTimes(2);

      resolveLegacy(emptyPage);
      await stats;
    });
  });

  describe('getCaseIdsByAttachmentIds', () => {
    it('maps each attachment id to the cases that reference it, with their owners', async () => {
      const caseBucket = (key: string, owner: string) => ({
        key,
        attachment: { owner: { buckets: [{ key: owner }] } },
      });
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        ...createSOFindResponse([]),
        aggregations: {
          attachmentIds: {
            buckets: [
              {
                key: 'host:a',
                references: {
                  cases: { caseIds: { buckets: [caseBucket('case-1', 'securitySolution')] } },
                },
              },
              {
                key: 'host:b',
                references: {
                  cases: {
                    caseIds: {
                      buckets: [
                        caseBucket('case-1', 'securitySolution'),
                        caseBucket('case-2', 'observability'),
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      });

      const res = await createAttachmentGetter().getCaseIdsByAttachmentIds({
        type: 'security.entity',
        attachmentIds: ['host:a', 'host:b', 'host:c'],
      });

      expect(res).toEqual([
        { attachmentId: 'host:a', cases: [{ id: 'case-1', owner: 'securitySolution' }] },
        {
          attachmentId: 'host:b',
          cases: [
            { id: 'case-1', owner: 'securitySolution' },
            { id: 'case-2', owner: 'observability' },
          ],
        },
      ]);
    });

    it('reads unified attachments of the type and ids, aggregating the case references of the requested ids', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

      await createAttachmentGetter().getCaseIdsByAttachmentIds({
        type: 'security.entity',
        attachmentIds: ['host:a', 'host:b'],
      });

      const [[findArgs]] = unsecuredSavedObjectsClient.find.mock.calls;
      expect(findArgs).toMatchObject({
        type: 'cases-attachments',
        perPage: 0,
        aggs: {
          attachmentIds: {
            terms: {
              field: 'cases-attachments.attributes.attachmentId',
              size: 2,
              include: ['host:a', 'host:b'],
            },
            aggs: {
              references: {
                nested: { path: 'cases-attachments.references' },
                aggregations: {
                  cases: {
                    filter: { term: { 'cases-attachments.references.type': 'cases' } },
                    aggregations: {
                      caseIds: {
                        terms: { field: 'cases-attachments.references.id' },
                        aggregations: {
                          attachment: {
                            reverse_nested: {},
                            aggregations: {
                              owner: {
                                terms: { field: 'cases-attachments.attributes.owner', size: 1 },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      expect(JSON.stringify(findArgs.filter)).toContain('security.entity');
      expect(JSON.stringify(findArgs.filter)).toContain('host:b');
    });

    it('throws when an attachment id is in more cases than one read returns', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        ...createSOFindResponse([]),
        aggregations: {
          attachmentIds: {
            buckets: [
              {
                key: 'host:a',
                references: { cases: { caseIds: { sum_other_doc_count: 1, buckets: [] } } },
              },
            ],
          },
        },
      });

      await expect(
        createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'security.entity',
          attachmentIds: ['host:a'],
        })
      ).rejects.toThrow('Attachment id host:a is in more than 10000 cases');
    });

    it('reads each requested id once', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

      await createAttachmentGetter().getCaseIdsByAttachmentIds({
        type: 'security.entity',
        attachmentIds: ['host:a', 'host:a'],
      });

      const [[findArgs]] = unsecuredSavedObjectsClient.find.mock.calls;
      expect(findArgs).toMatchObject({
        aggs: { attachmentIds: { terms: { size: 1, include: ['host:a'] } } },
      });
    });

    it('buckets only the requested ids of an attachment that holds several', async () => {
      // An attachment holding ['host:a', 'host:b'] matches a request for 'host:b'; without
      // `include`, its 'host:a' would take a bucket of the requested size.
      unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

      await createAttachmentGetter().getCaseIdsByAttachmentIds({
        type: 'security.entity',
        attachmentIds: ['host:b'],
      });

      const [[findArgs]] = unsecuredSavedObjectsClient.find.mock.calls;
      expect(findArgs.aggs?.attachmentIds.terms).toEqual({
        field: 'cases-attachments.attributes.attachmentId',
        size: 1,
        include: ['host:b'],
      });
    });

    describe('legacy cases-comments rows', () => {
      const findResponse = (attachmentId: string, caseIds: string[]) => ({
        ...createSOFindResponse([]),
        aggregations: {
          attachmentIds: {
            buckets: [
              {
                key: attachmentId,
                references: {
                  cases: {
                    caseIds: {
                      buckets: caseIds.map((key) => ({
                        key,
                        attachment: { owner: { buckets: [{ key: 'securitySolution' }] } },
                      })),
                    },
                  },
                },
              },
            ],
          },
        },
      });

      it('reads only cases-attachments for a type with no legacy form', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

        await createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'security.entity',
          attachmentIds: ['host:a'],
        });

        expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledTimes(1);
      });

      it('also reads the alert ids of legacy alert comments of the alert type owner, listing each case once', async () => {
        unsecuredSavedObjectsClient.find
          .mockResolvedValueOnce(findResponse('alert-1', ['case-1']))
          .mockResolvedValueOnce(findResponse('alert-1', ['case-1', 'case-2']));

        const res = await createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'security.alert',
          attachmentIds: ['alert-1'],
        });

        const [, [legacyArgs]] = unsecuredSavedObjectsClient.find.mock.calls;
        expect(legacyArgs).toMatchObject({
          type: 'cases-comments',
          aggs: {
            attachmentIds: {
              terms: { field: 'cases-comments.attributes.alertId', include: ['alert-1'] },
            },
          },
        });
        expect(JSON.stringify(legacyArgs.filter)).toContain('cases-comments.attributes.type');
        expect(JSON.stringify(legacyArgs.filter)).toContain('securitySolution');
        expect(res).toEqual([
          {
            attachmentId: 'alert-1',
            cases: [
              { id: 'case-1', owner: 'securitySolution' },
              { id: 'case-2', owner: 'securitySolution' },
            ],
          },
        ]);
      });

      it('reads the external reference id of legacy external reference comments', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

        await createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'security.endpoint',
          attachmentIds: ['endpoint-1'],
        });

        const [, [legacyArgs]] = unsecuredSavedObjectsClient.find.mock.calls;
        expect(legacyArgs).toMatchObject({
          aggs: {
            attachmentIds: { terms: { field: 'cases-comments.attributes.externalReferenceId' } },
          },
        });
        expect(JSON.stringify(legacyArgs.filter)).toContain('endpoint');
      });

      it('reads the references of legacy file comments, which keep the file id only there', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));
        mockFinder(
          createSOFindResponse([
            {
              id: 'comment-1',
              type: 'cases-comments',
              score: 0,
              attributes: { owner: 'securitySolution' },
              references: [
                { id: 'file-1', name: 'externalReferenceId', type: 'file' },
                { id: 'case-1', name: 'associated-cases', type: 'cases' },
              ],
            },
          ])
        );

        const res = await createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'file',
          attachmentIds: ['file-1'],
        });

        expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledTimes(1);
        expect(unsecuredSavedObjectsClient.createPointInTimeFinder).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'cases-comments',
            hasReference: [{ type: 'file', id: 'file-1' }],
          })
        );
        expect(res).toEqual([
          { attachmentId: 'file-1', cases: [{ id: 'case-1', owner: 'securitySolution' }] },
        ]);
      });

      it('skips legacy forms that keep no id, such as comments', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

        await createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'comment',
          attachmentIds: ['x'],
        });

        expect(unsecuredSavedObjectsClient.find).toHaveBeenCalledTimes(1);
      });
    });

    it('returns no case ids when nothing matches', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue(createSOFindResponse([]));

      await expect(
        createAttachmentGetter().getCaseIdsByAttachmentIds({
          type: 'security.entity',
          attachmentIds: ['x'],
        })
      ).resolves.toEqual([]);
    });
  });

  describe('getAttachmentIdsForCases', () => {
    it('always queries both legacy and unified SO types', async () => {
      mockFinder(createSOFindResponse([{ ...createUserAttachment(), score: 0 }]));

      await attachmentGetter.getAttachmentIdsForCases({ caseIds: ['case-1'] });

      expect(unsecuredSavedObjectsClient.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: [CASE_COMMENT_SAVED_OBJECT, CASE_ATTACHMENT_SAVED_OBJECT],
        })
      );
    });

    it('returns the attachments of every page', async () => {
      const firstPage = createSOFindResponse([{ ...createUserAttachment(), score: 0 }]);
      const secondPage = createSOFindResponse([
        { ...asUnifiedUserAttachment(), id: '2', type: CASE_ATTACHMENT_SAVED_OBJECT, score: 0 },
      ]);

      unsecuredSavedObjectsClient.createPointInTimeFinder.mockReturnValue({
        close: async () => {},
        async *find() {
          yield firstPage;
          yield secondPage;
        },
      });

      await expect(
        attachmentGetter.getAttachmentIdsForCases({ caseIds: ['case-1'] })
      ).resolves.toEqual([
        { id: '1', type: CASE_COMMENT_SAVED_OBJECT },
        { id: '2', type: CASE_ATTACHMENT_SAVED_OBJECT },
      ]);
    });
  });
});
