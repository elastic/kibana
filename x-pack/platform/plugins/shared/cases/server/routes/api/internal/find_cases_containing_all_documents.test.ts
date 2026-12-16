/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type CasesClient } from '../../../client';
import { processCase } from './find_cases_containing_all_documents';

describe('findCasesContainingAllDocuments', () => {
  describe('processCase', () => {
    const buildCasesClient = (
      overrides: {
        documents?: Array<{ id: string }>;
        timelineIds?: string[];
      } = {}
    ) => {
      const timelineIds = overrides.timelineIds ?? [];
      return {
        attachments: {
          getAllDocumentsAttachedToCase: jest.fn().mockResolvedValue(overrides.documents ?? []),
          find: jest.fn().mockResolvedValue({
            data: timelineIds.map((attachmentId) => ({
              type: 'security.timeline',
              attachmentId,
            })),
            page: 1,
            per_page: 100,
            total: timelineIds.length,
          }),
        },
      } as unknown as CasesClient;
    };

    it('returns null when required alert not found', async () => {
      const casesClient = buildCasesClient();

      const result = await processCase(casesClient, 'case-id', new Set(['alert-id']));
      expect(casesClient.attachments.getAllDocumentsAttachedToCase).toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('returns case id when all alerts are present', async () => {
      const casesClient = buildCasesClient({ documents: [{ id: 'alert-id' }] });

      const result = await processCase(casesClient, 'case-id', new Set(['alert-id']));
      expect(result).toBe('case-id');
      expect(casesClient.attachments.getAllDocumentsAttachedToCase).toHaveBeenCalledTimes(1);
    });

    it('targets both cases-comments alert/event ids and cases-attachments attachmentId', async () => {
      const casesClient = buildCasesClient({ documents: [{ id: 'alert-id' }] });

      await processCase(casesClient, 'case-id', new Set(['alert-id']));

      const {
        calls: [params],
      } = jest.mocked(casesClient.attachments.getAllDocumentsAttachedToCase).mock;

      const filter = JSON.stringify(params[0].filter);
      expect(filter).toContain('cases-comments.attributes.alertId');
      expect(filter).toContain('cases-comments.attributes.eventId');
      expect(filter).toContain('cases-attachments.attributes.attachmentId');
      // type/owner restriction is handled by the attachment service, not the route
      expect(filter).not.toContain('cases-attachments.attributes.type');
    });

    it('includes the security.entity and security.attack unified types so they participate', async () => {
      const casesClient = buildCasesClient({ documents: [{ id: 'alert-id' }] });

      await processCase(casesClient, 'case-id', new Set(['alert-id']));

      const {
        calls: [params],
      } = jest.mocked(casesClient.attachments.getAllDocumentsAttachedToCase).mock;

      expect(params[0].unifiedAttachmentTypes).toEqual(['security.entity', 'security.attack']);
    });

    it('returns case id when the attack and its alerts are present', async () => {
      const casesClient = buildCasesClient({
        documents: [{ id: 'attack-id' }, { id: 'alert-id' }],
      });

      const result = await processCase(casesClient, 'case-id', new Set(['attack-id', 'alert-id']));
      expect(result).toBe('case-id');
    });

    it('returns null when the attack is present but one of its alerts is not', async () => {
      const casesClient = buildCasesClient({ documents: [{ id: 'attack-id' }] });

      const result = await processCase(casesClient, 'case-id', new Set(['attack-id', 'alert-id']));
      expect(result).toBeNull();
    });

    it('returns case id when an entity attachment id is present', async () => {
      const entityId = 'user:alice@host@default';
      const casesClient = buildCasesClient({ documents: [{ id: entityId }] });

      const result = await processCase(casesClient, 'case-id', new Set([entityId]));
      expect(result).toBe('case-id');
    });

    it('does not look up timelines when every id is already found', async () => {
      const casesClient = buildCasesClient({ documents: [{ id: 'alert-id' }] });

      await processCase(casesClient, 'case-id', new Set(['alert-id']));
      expect(casesClient.attachments.find).not.toHaveBeenCalled();
    });

    it('returns case id when a timeline attachment id is present', async () => {
      const casesClient = buildCasesClient({ timelineIds: ['timeline-id'] });

      const result = await processCase(casesClient, 'case-id', new Set(['timeline-id']));
      expect(result).toBe('case-id');
      expect(casesClient.attachments.find).toHaveBeenCalledWith({
        caseID: 'case-id',
        findQueryParams: { type: 'security.timeline', page: 1, perPage: 100 },
      });
    });

    it('returns null when the timeline is not attached to the case', async () => {
      const casesClient = buildCasesClient({ timelineIds: ['other-timeline-id'] });

      const result = await processCase(casesClient, 'case-id', new Set(['timeline-id']));
      expect(result).toBeNull();
    });

    it('reads every page of timeline attachments', async () => {
      const casesClient = buildCasesClient();
      jest
        .mocked(casesClient.attachments.find)
        .mockResolvedValueOnce({
          data: [],
          page: 1,
          per_page: 100,
          total: 101,
        })
        .mockResolvedValueOnce({
          data: [
            {
              type: 'security.timeline',
              attachmentId: 'timeline-id',
            } as unknown as Awaited<ReturnType<CasesClient['attachments']['find']>>['data'][number],
          ],
          page: 2,
          per_page: 100,
          total: 101,
        });

      const result = await processCase(casesClient, 'case-id', new Set(['timeline-id']));
      expect(result).toBe('case-id');
      expect(casesClient.attachments.find).toHaveBeenCalledTimes(2);
    });
  });
});
