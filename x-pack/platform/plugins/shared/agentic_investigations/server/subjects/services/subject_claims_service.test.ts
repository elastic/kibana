/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkRequest } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { SUBJECT_CLAIM_INDEX_NAME } from '../../../common/subjects/constants';
import { createInMemoryStorage } from '../../investigation_attachments/in_memory_storage.mock';
import type { SubjectClaimDocument } from '../storage/subject_storage';
import { InvestigationAttachmentConflictError } from '../../investigation_attachments';
import {
  SUBJECT_CLAIM_PENDING_MS,
  SubjectClaimsService,
  createSubjectClaimBulkDeleteAtVersions,
  createSubjectClaimRealtimeGet,
  subjectClaimId,
} from './subject_claims_service';

const SPACE_ID = 'default';
const ALERT = { type: 'alert' as const, id: 'alert-1' };
const EVENT = { type: 'significant_event' as const, id: 'event-1' };

const setup = (startMs = Date.parse('2026-09-01T00:00:00.000Z')) => {
  const storage = createInMemoryStorage<SubjectClaimDocument>();
  let nowMs = startMs;
  const wait = jest.fn().mockResolvedValue(undefined);
  // Claims are read through the production get, over the in-memory index's refresh lag.
  const getRealtime = createSubjectClaimRealtimeGet({
    get: storage.get,
  } as unknown as ElasticsearchClient);
  // Versioned deletes go through the production bulk request, over the in-memory index.
  const esBulk = jest.fn(async ({ operations = [] }: BulkRequest) =>
    storage.bulkDeleteAtVersions(
      operations.flatMap((operation) => {
        // Every operation is an action; a delete has no document line after it.
        const { delete: action } = operation as {
          delete?: { _id?: string; if_seq_no?: number; if_primary_term?: number };
        };
        return action
          ? [
              {
                id: action._id ?? '',
                seqNo: action.if_seq_no ?? -1,
                primaryTerm: action.if_primary_term ?? -1,
              },
            ]
          : [];
      })
    )
  );
  const bulkDeleteAtVersions = createSubjectClaimBulkDeleteAtVersions({
    bulk: esBulk,
  } as unknown as ElasticsearchClient);
  const service = new SubjectClaimsService({
    storage: { ...storage, getRealtime, bulkDeleteAtVersions },
    now: () => nowMs,
    wait,
  });
  const advance = (ms: number) => {
    nowMs += ms;
  };
  const holderOf = (subject: typeof ALERT | typeof EVENT, spaceId = SPACE_ID) =>
    storage.entries.get(subjectClaimId(spaceId, subject))?.source.conversationId;
  return { storage, service, advance, holderOf, wait, esBulk };
};

const isOpen = (open: boolean) => jest.fn().mockResolvedValue(open);

describe('SubjectClaimsService', () => {
  it('claims unclaimed subjects and is idempotent for the same investigation', async () => {
    const { service, holderOf } = setup();

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT, EVENT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: true });
    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: true });

    expect(holderOf(ALERT)).toBe('conv-1');
    expect(holderOf(EVENT)).toBe('conv-1');
  });

  it('reports the holder of a pending claim without asking whether it is open', async () => {
    const { service } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    const isHolderOpen = isOpen(false);

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen,
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
    expect(isHolderOpen).not.toHaveBeenCalled();
  });

  it('keeps a claim whose investigation is still open after the pending window', async () => {
    const { service, advance } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    advance(SUBJECT_CLAIM_PENDING_MS + 1);
    const isHolderOpen = isOpen(true);

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen,
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
    expect(isHolderOpen).toHaveBeenCalledWith('conv-1');
  });

  it('takes over a claim whose investigation is closed or gone', async () => {
    const { service, advance, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    advance(SUBJECT_CLAIM_PENDING_MS + 1);

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(false),
      })
    ).resolves.toEqual({ claimed: true });
    expect(holderOf(ALERT)).toBe('conv-2');
  });

  it('claims all subjects or none, handing what it took to the holder', async () => {
    const { service, holderOf } = setup();
    // Claims are taken in claim id order: hold the later one so the call takes the earlier first.
    const [first, second] = [ALERT, EVENT].sort((left, right) =>
      subjectClaimId(SPACE_ID, left).localeCompare(subjectClaimId(SPACE_ID, right))
    );
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [second],
      isHolderOpen: isOpen(true),
    });

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [second, first],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
    // The caller follows up on conv-1 with both subjects, so a concurrent start for the first
    // subject must be pointed there too, not at the abandoned conv-2.
    expect(holderOf(first)).toBe('conv-1');
    expect(holderOf(second)).toBe('conv-1');
    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-3',
        subjects: [first],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
  });

  it('keeps claims apart per space', async () => {
    const { service } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });

    await expect(
      service.claim({
        spaceId: 'other',
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: true });
  });

  it('removes the claims it already wrote when a later claim fails', async () => {
    const { storage, service, holderOf } = setup();
    const index = storage.index as jest.Mock;
    const realIndex = index.getMockImplementation();
    index.mockImplementationOnce(async (request) => realIndex?.(request));
    index.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT, EVENT],
        isHolderOpen: isOpen(true),
      })
    ).rejects.toThrow('storage unavailable');

    expect(holderOf(ALERT)).toBeUndefined();
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('keeps the claims the investigation held before a failed claim', async () => {
    const { storage, service, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    (storage.index as jest.Mock).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT, EVENT],
        isHolderOpen: isOpen(true),
      })
    ).rejects.toThrow('storage unavailable');

    expect(holderOf(ALERT)).toBe('conv-1');
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('re-reads when a concurrent start wins the create', async () => {
    const { storage, service } = setup();
    const id = subjectClaimId(SPACE_ID, ALERT);
    const index = storage.index as jest.Mock;
    const realIndex = index.getMockImplementation();
    index.mockImplementationOnce(async (request) => {
      // Another start creates the claim between this call's read and its write.
      storage.put(id, {
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjectType: 'alert',
        subjectId: 'alert-1',
        claimedAt: new Date().toISOString(),
      });
      return realIndex?.(request);
    });

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
  });

  it('follows up on a concurrent claim that is not searchable yet', async () => {
    const { storage, service, wait } = setup();
    const id = subjectClaimId(SPACE_ID, ALERT);
    const index = storage.index as jest.Mock;
    const realIndex = index.getMockImplementation();
    index.mockImplementationOnce(async (request) => {
      // Another start creates the claim between this call's read and its write. Its refresh is
      // still pending for the whole call: a search never sees the claim, only a real-time get.
      storage.put(
        id,
        {
          spaceId: SPACE_ID,
          conversationId: 'conv-1',
          subjectType: 'alert',
          subjectId: 'alert-1',
          claimedAt: new Date().toISOString(),
        },
        { refresh: false }
      );
      return realIndex?.(request);
    });

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
    expect(storage.search).not.toHaveBeenCalled();
    expect(wait.mock.calls).toEqual([[100]]);
    expect(storage.entries.get(id)?.source.conversationId).toBe('conv-1');
  });

  it('follows up on the start that took over a stale claim first', async () => {
    const { storage, service, advance, holderOf, wait } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    advance(SUBJECT_CLAIM_PENDING_MS + 1);
    const id = subjectClaimId(SPACE_ID, ALERT);
    const index = storage.index as jest.Mock;
    const realIndex = index.getMockImplementation();
    index.mockImplementationOnce(async (request) => {
      // Another start takes over the same stale claim between this call's read and its write,
      // and its refresh is still pending.
      storage.put(
        id,
        {
          spaceId: SPACE_ID,
          conversationId: 'conv-3',
          subjectType: 'alert',
          subjectId: 'alert-1',
          claimedAt: new Date(
            Date.parse('2026-09-01T00:00:00.000Z') + SUBJECT_CLAIM_PENDING_MS + 1
          ).toISOString(),
        },
        { refresh: false }
      );
      return realIndex?.(request);
    });

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(false),
      })
    ).resolves.toEqual({ claimed: false, heldBy: 'conv-3' });
    expect(wait.mock.calls).toEqual([[100]]);
    expect(holderOf(ALERT)).toBe('conv-3');
  });

  it('gives up after repeated version conflicts', async () => {
    const { storage, service, wait } = setup();
    jest
      .mocked(storage.index)
      .mockRejectedValue(Object.assign(new Error('version_conflict'), { statusCode: 409 }));

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).rejects.toThrow(InvestigationAttachmentConflictError);
    expect(wait.mock.calls).toEqual([[100], [200], [400], [800]]);
  });

  it('claims on a fresh cluster whose claim index does not exist yet', async () => {
    const { service, storage, holderOf } = setup();
    storage.get.mockRejectedValue(
      Object.assign(new Error('no such index'), {
        statusCode: 404,
        body: { error: { type: 'index_not_found_exception' } },
      })
    );

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).resolves.toEqual({ claimed: true });
    expect(holderOf(ALERT)).toBe('conv-1');
    await expect(service.findHolder(SPACE_ID, ALERT)).resolves.toBeUndefined();
  });

  it('retries a claim read while the new claim index has no available shard', async () => {
    jest.useFakeTimers();
    try {
      const { service, storage } = setup();
      await service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      });
      storage.get.mockRejectedValueOnce(
        Object.assign(new Error('no shard available'), {
          statusCode: 503,
          body: { error: { type: 'no_shard_available_action_exception' } },
        })
      );

      const claim = service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      });
      await jest.advanceTimersByTimeAsync(200);

      await expect(claim).resolves.toEqual({ claimed: false, heldBy: 'conv-1' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('rethrows other claim read errors', async () => {
    const { service, storage } = setup();
    storage.get.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { statusCode: 403 }));

    await expect(
      service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        subjects: [ALERT],
        isHolderOpen: isOpen(true),
      })
    ).rejects.toThrow('forbidden');
    expect(storage.index).not.toHaveBeenCalled();
  });

  it('releases the claims a failed start took', async () => {
    const { service, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT, EVENT],
      isHolderOpen: isOpen(true),
    });

    await service.release({ spaceId: SPACE_ID, conversationId: 'conv-1' });

    expect(holderOf(ALERT)).toBeUndefined();
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('leaves a claim another investigation holds when releasing', async () => {
    const { service, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-other',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [EVENT],
      isHolderOpen: isOpen(true),
    });

    await service.release({ spaceId: SPACE_ID, conversationId: 'conv-1' });

    expect(holderOf(ALERT)).toBe('conv-other');
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('leaves a claim another start took over after the release read it', async () => {
    const { storage, service, holderOf, advance } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    const id = subjectClaimId(SPACE_ID, ALERT);
    const bulkDelete = storage.bulkDeleteAtVersions;
    const deleteClaims = bulkDelete.getMockImplementation();
    bulkDelete.mockImplementationOnce(async (claims) => {
      advance(SUBJECT_CLAIM_PENDING_MS);
      await service.claim({
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjects: [ALERT],
        isHolderOpen: isOpen(false),
      });
      if (!deleteClaims) {
        throw new Error('missing bulk delete implementation');
      }
      return deleteClaims(claims);
    });

    await service.release({ spaceId: SPACE_ID, conversationId: 'conv-1' });

    expect(bulkDelete).toHaveBeenCalledWith([expect.objectContaining({ id })]);
    expect(holderOf(ALERT)).toBe('conv-2');
  });

  it('keeps a claim another start took over between the maintenance search and the delete', async () => {
    const { storage, service, advance, holderOf, esBulk } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT, EVENT],
      isHolderOpen: isOpen(true),
    });
    advance(SUBJECT_CLAIM_PENDING_MS + 1);
    const alertClaimId = subjectClaimId(SPACE_ID, ALERT);
    const search = storage.search as jest.Mock;
    const realSearch = search.getMockImplementation();
    search.mockImplementationOnce(async (request) => {
      const response = await realSearch?.(request);
      // A start takes over the expired alert claim after the maintenance search read it.
      storage.put(alertClaimId, {
        spaceId: SPACE_ID,
        conversationId: 'conv-2',
        subjectType: 'alert',
        subjectId: 'alert-1',
        claimedAt: new Date().toISOString(),
      });
      return response;
    });

    await expect(service.deleteByConversationIds(['conv-1'], SPACE_ID)).resolves.toBe(1);

    // The conflict on the alert claim does not fail the page's single bulk request.
    expect(esBulk).toHaveBeenCalledTimes(1);
    expect(holderOf(ALERT)).toBe('conv-2');
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('does not delete a claim it cannot read', async () => {
    const { storage, service, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    (storage.search as jest.Mock).mockResolvedValue({ hits: { hits: [] } });

    await service.release({ spaceId: SPACE_ID, conversationId: 'conv-1' });

    expect(storage.bulkDeleteAtVersions).not.toHaveBeenCalled();
    expect(holderOf(ALERT)).toBe('conv-1');
  });

  it('deletes every claim in a space for maintenance', async () => {
    const { service, storage } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT, EVENT],
      isHolderOpen: isOpen(true),
    });
    await service.claim({
      spaceId: 'other',
      conversationId: 'conv-2',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });

    await expect(service.deleteAllInSpace(SPACE_ID)).resolves.toBe(2);
    expect(storage.entries.size).toBe(1);
  });

  it('deletes a page of claims in one bulk request, each at the version the search read', async () => {
    const { service, storage, esBulk } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT, EVENT],
      isHolderOpen: isOpen(true),
    });
    const versionOf = (subject: typeof ALERT | typeof EVENT) => {
      const id = subjectClaimId(SPACE_ID, subject);
      return {
        delete: { _id: id, if_seq_no: storage.entries.get(id)?.seqNo, if_primary_term: 1 },
      };
    };
    const expectedOperations = [versionOf(ALERT), versionOf(EVENT)];

    await expect(service.deleteAllInSpace(SPACE_ID)).resolves.toBe(2);

    expect(esBulk).toHaveBeenCalledTimes(1);
    expect(esBulk).toHaveBeenCalledWith({
      index: SUBJECT_CLAIM_INDEX_NAME,
      refresh: 'wait_for',
      require_alias: true,
      operations: expect.arrayContaining(expectedOperations),
    });
    expect(esBulk.mock.calls[0][0].operations).toHaveLength(2);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('skips a claim that is already gone when deleting for maintenance', async () => {
    const { service, storage, holderOf } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT, EVENT],
      isHolderOpen: isOpen(true),
    });
    const alertClaimId = subjectClaimId(SPACE_ID, ALERT);
    const bulkDelete = storage.bulkDeleteAtVersions;
    const deleteClaims = bulkDelete.getMockImplementation();
    bulkDelete.mockImplementationOnce(async (claims) => {
      if (!deleteClaims) {
        throw new Error('missing bulk delete implementation');
      }
      const response = await deleteClaims(claims.filter(({ id }) => id !== alertClaimId));
      // Another maintenance run deleted the alert claim already.
      storage.entries.delete(alertClaimId);
      return {
        ...response,
        items: [
          ...response.items,
          {
            delete: { _index: '.kibana-test', _id: alertClaimId, status: 404, result: 'not_found' },
          },
        ],
      };
    });

    await expect(service.deleteAllInSpace(SPACE_ID)).resolves.toBe(1);
    expect(holderOf(ALERT)).toBeUndefined();
    expect(holderOf(EVENT)).toBeUndefined();
  });

  it('throws when a claim delete fails for a reason other than a conflict', async () => {
    const { service, storage } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    const id = subjectClaimId(SPACE_ID, ALERT);
    storage.bulkDeleteAtVersions.mockResolvedValueOnce({
      errors: true,
      took: 0,
      items: [
        {
          delete: {
            _index: '.kibana-test',
            _id: id,
            status: 429,
            error: { type: 'es_rejected_execution_exception', reason: 'queue full' },
          },
        },
      ],
    });

    await expect(service.deleteAllInSpace(SPACE_ID)).rejects.toThrow(
      'es_rejected_execution_exception'
    );
    expect(storage.entries.has(id)).toBe(true);
  });

  it('deletes every claim in every space for maintenance', async () => {
    const { service, storage } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });
    await service.claim({
      spaceId: 'other',
      conversationId: 'conv-2',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });

    await expect(service.deleteAllAcrossSpaces()).resolves.toBe(2);
    expect(storage.entries.size).toBe(0);
  });

  it('finds the holder of a subject in its space only', async () => {
    const { service } = setup();
    await service.claim({
      spaceId: SPACE_ID,
      conversationId: 'conv-1',
      subjects: [ALERT],
      isHolderOpen: isOpen(true),
    });

    await expect(service.findHolder(SPACE_ID, ALERT)).resolves.toBe('conv-1');
    await expect(service.findHolder('other', ALERT)).resolves.toBeUndefined();
    await expect(service.findHolder(SPACE_ID, EVENT)).resolves.toBeUndefined();
  });
});
