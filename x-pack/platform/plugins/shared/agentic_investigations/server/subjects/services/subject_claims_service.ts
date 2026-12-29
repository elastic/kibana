/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';
import type {
  BulkResponse,
  GetResponse,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { StorageIndexAdapter } from '@kbn/storage-adapter';
import { SUBJECT_CLAIM_INDEX_NAME } from '../../../common/subjects/constants';
import type { InvestigationSubjectKey } from '../../../common/subjects/subject';
import {
  hashInvestigationAttachmentId,
  InvestigationAttachmentConflictError,
  type InvestigationAttachmentStorage,
  retryWhileShardUnavailable,
  withTransientSearchRetry,
} from '../../investigation_attachments';
import { isVersionConflict } from '../../investigation_attachments/errors';
import {
  subjectClaimStorageSettings,
  type SubjectClaimDocument,
  type SubjectClaimStorageSettings,
} from '../storage/subject_storage';

/**
 * How long a fresh claim holds without its investigation being checked. Covers the gap between
 * claiming a subject and creating the investigation's conversation, during which the holder
 * cannot be read yet.
 */
export const SUBJECT_CLAIM_PENDING_MS = 2 * 60 * 1000;

const MAX_CLAIM_ATTEMPTS = 5;
/**
 * Claims are read with a real-time get by id, so a start that loses the create to a concurrent
 * one sees that claim at once, without waiting for an index refresh. Attempts are retried, with
 * backoff, only when a write still conflicts: another start changed the claim between the read
 * and the write, as when two starts take over the same stale claim.
 */
const CLAIM_RETRY_BASE_DELAY_MS = 100;
const MAX_DELETE_PAGES = 100;
const DELETE_PAGE_SIZE = 1000;

/** Outcome of {@link SubjectClaimsService.claim}: all subjects claimed, or the holding investigation. */
export type ClaimSubjectsResult = { claimed: true } | { claimed: false; heldBy: string };

export interface ClaimSubjectsParams {
  spaceId: string;
  /** The investigation (conversation id) to claim the subjects for. */
  conversationId: string;
  subjects: InvestigationSubjectKey[];
  /**
   * Whether the investigation holding a claim is still open. A claim past its pending window
   * whose holder is closed, or no longer exists, is taken over.
   */
  isHolderOpen: (conversationId: string) => Promise<boolean>;
}

/** A claim to delete only if it is still at this version. */
export interface ClaimVersion {
  id: string;
  seqNo: number;
  primaryTerm: number;
}

/**
 * The subject claim index, as the storage adapter provides it, plus a real-time get by id and a
 * versioned bulk delete. The storage adapter's own `get` is a search, which misses a claim written
 * since the last refresh, and its `delete` runs a search per claim.
 */
export type SubjectClaimStorage = InvestigationAttachmentStorage<SubjectClaimDocument> & {
  /** Elasticsearch's real-time get: throws a 404 response error for a missing claim or index. */
  getRealtime: (id: string) => Promise<GetResponse<SubjectClaimDocument>>;
  /**
   * One Elasticsearch bulk request deleting each claim only at its version, with one refresh wait.
   * Per-item failures, such as version conflicts, are in the response items, not thrown.
   */
  bulkDeleteAtVersions: (claims: ClaimVersion[]) => Promise<BulkResponse>;
};

/**
 * Elasticsearch's real-time get of a claim by id. The storage adapter writes through an alias over
 * a single index (it never rolls over), so a get by id through the alias is unambiguous.
 */
export const createSubjectClaimRealtimeGet =
  (esClient: ElasticsearchClient): SubjectClaimStorage['getRealtime'] =>
  (id: string): Promise<GetResponse<SubjectClaimDocument>> =>
    esClient.get<SubjectClaimDocument>({ index: SUBJECT_CLAIM_INDEX_NAME, id, realtime: true });

/**
 * Elasticsearch's bulk delete of claims at their versions, through the same alias as the real-time
 * get. Waits for a refresh, as the storage adapter's bulk did, so a following search skips them.
 */
export const createSubjectClaimBulkDeleteAtVersions =
  (esClient: ElasticsearchClient): SubjectClaimStorage['bulkDeleteAtVersions'] =>
  (claims: ClaimVersion[]): Promise<BulkResponse> =>
    esClient.bulk({
      index: SUBJECT_CLAIM_INDEX_NAME,
      refresh: 'wait_for',
      require_alias: true,
      operations: claims.map(({ id, seqNo, primaryTerm }) => ({
        delete: { _id: id, if_seq_no: seqNo, if_primary_term: primaryTerm },
      })),
    });

export const createSubjectClaimStorageClient = ({
  esClient,
  logger,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
}): SubjectClaimStorage => ({
  ...new StorageIndexAdapter<SubjectClaimStorageSettings, SubjectClaimDocument>(
    esClient,
    logger,
    subjectClaimStorageSettings
  ).getClient(),
  getRealtime: createSubjectClaimRealtimeGet(esClient),
  bulkDeleteAtVersions: createSubjectClaimBulkDeleteAtVersions(esClient),
});

/** One claim document per space and subject. */
export const subjectClaimId = (spaceId: string, { type, id }: InvestigationSubjectKey): string =>
  hashInvestigationAttachmentId(spaceId, type, id);

interface VersionedClaim {
  claim: SubjectClaimDocument;
  seqNo: number;
  primaryTerm: number;
}

type ClaimOneOutcome = { taken: boolean } | { heldBy: string };

/**
 * Create-if-absent claims that make starting an investigation race-safe: of two concurrent starts
 * for the same subject, one claims it and the other learns which investigation holds it, and
 * follows up on that one instead of opening a second. Reads and writes go through the internal
 * user; callers authorize first.
 */
export class SubjectClaimsService {
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<unknown>;
  /** Every search of the claim index: a missing index has no hits, unallocated shards are retried. */
  private readonly search: SubjectClaimStorage['search'];

  constructor(
    private readonly deps: {
      storage: SubjectClaimStorage;
      now?: () => number;
      wait?: (ms: number) => Promise<unknown>;
    }
  ) {
    this.now = deps.now ?? Date.now;
    this.wait = deps.wait ?? delay;
    this.search = withTransientSearchRetry<SubjectClaimDocument>((...args) =>
      deps.storage.search(...args)
    );
  }

  /**
   * Claims every subject for the investigation, or none. Subjects are claimed in a fixed order,
   * so two starts with overlapping subjects contend for the same subject first. When a subject is
   * held by another open (or still pending) investigation, that investigation is returned and the
   * claims this call made are handed over to it, since the caller follows up on it with all of
   * its subjects. Handing over rather than deleting keeps a concurrent start that already read
   * one of those claims from opening the investigation this call abandons; the remaining window
   * is between this call's claim and its hand-over. The holder may not have its conversation
   * yet, so a follow-up has to get or create it.
   */
  async claim({
    spaceId,
    conversationId,
    subjects,
    isHolderOpen,
  }: ClaimSubjectsParams): Promise<ClaimSubjectsResult> {
    const claims = new Map(subjects.map((subject) => [subjectClaimId(spaceId, subject), subject]));
    const ordered = [...claims.entries()].sort(([left], [right]) => left.localeCompare(right));

    const taken: string[] = [];
    try {
      for (const [id, subject] of ordered) {
        const outcome = await this.claimOne({ id, spaceId, conversationId, subject, isHolderOpen });
        if ('heldBy' in outcome) {
          await this.handOver({ spaceId, from: conversationId, to: outcome.heldBy, ids: taken });
          return { claimed: false, heldBy: outcome.heldBy };
        }
        if (outcome.taken) {
          taken.push(id);
        }
      }
    } catch (error) {
      await this.deleteMatching([
        { term: { spaceId } },
        { term: { conversationId } },
        { terms: { _id: taken } },
      ]).catch(() => undefined);
      throw error;
    }
    return { claimed: true };
  }

  /**
   * Releases the claims a new investigation holds, its own and any handed over to it, for a start
   * that failed before it ran. Each claim is deleted only at the version read here, so one another
   * start has taken over since is left alone.
   */
  async release({
    spaceId,
    conversationId,
  }: {
    spaceId: string;
    conversationId: string;
  }): Promise<void> {
    const response = await this.search({
      track_total_hits: false,
      size: DELETE_PAGE_SIZE,
      seq_no_primary_term: true,
      query: { bool: { filter: [{ term: { spaceId } }, { term: { conversationId } }] } },
    });
    await this.deleteAtVersions(response.hits.hits);
  }

  /** The investigation (conversation id) holding the subject's claim in the space, open or closed. */
  async findHolder(spaceId: string, subject: InvestigationSubjectKey): Promise<string | undefined> {
    const existing = await this.findVersioned(subjectClaimId(spaceId, subject));
    return existing?.claim.conversationId;
  }

  /** Maintenance: removes every claim in the space. */
  async deleteAllInSpace(spaceId: string): Promise<number> {
    return this.deleteMatching([{ term: { spaceId } }]);
  }

  /** Maintenance: removes the claims the given investigations hold in the space. */
  async deleteByConversationIds(conversationIds: string[], spaceId: string): Promise<number> {
    if (conversationIds.length === 0) {
      return 0;
    }
    return this.deleteMatching([
      { term: { spaceId } },
      { terms: { conversationId: conversationIds } },
    ]);
  }

  /** Maintenance: removes every claim in every space. Callers authorize this themselves. */
  async deleteAllAcrossSpaces(): Promise<number> {
    return this.deleteMatching([]);
  }

  /**
   * Deletes the claims that match the filter, each only at the version the search returned. A
   * search can lag behind, and a concurrent start can take over a claim between the search and the
   * delete; either way the delete conflicts and the claim, now someone else's, is kept.
   */
  private async deleteMatching(filter: QueryDslQueryContainer[]): Promise<number> {
    let deleted = 0;
    for (let page = 0; page < MAX_DELETE_PAGES; page++) {
      const response = await this.search({
        track_total_hits: false,
        size: DELETE_PAGE_SIZE,
        seq_no_primary_term: true,
        // The storage adapter rejects hits without a source.
        _source: ['spaceId'],
        query: { bool: { filter } },
      });
      const { hits } = response.hits;
      if (hits.length === 0) {
        return deleted;
      }
      const deletedOnPage = await this.deleteAtVersions(hits);
      deleted += deletedOnPage;
      // Every hit was taken over or already gone; the next search may return the same stale hits.
      if (deletedOnPage === 0) {
        return deleted;
      }
    }
    return deleted;
  }

  /**
   * Deletes each claim only at the given version, in one bulk request; a claim changed since (a
   * version conflict) is kept, and one already gone is skipped. Any other failed delete throws.
   * Resolves to the number deleted.
   */
  private async deleteAtVersions(
    hits: Array<{ _id?: string; _seq_no?: number; _primary_term?: number }>
  ): Promise<number> {
    const claims = hits.flatMap(({ _id: id, _seq_no: seqNo, _primary_term: primaryTerm }) =>
      id !== undefined && seqNo !== undefined && primaryTerm !== undefined
        ? [{ id, seqNo, primaryTerm }]
        : []
    );
    if (claims.length === 0) {
      return 0;
    }
    const { items } = await this.deps.storage.bulkDeleteAtVersions(claims);
    let deleted = 0;
    const failures: string[] = [];
    for (const { delete: item } of items) {
      if (!item) {
        continue;
      }
      if (item.result === 'deleted') {
        deleted++;
      } else if (item.error && item.status !== 409 && item.status !== 404) {
        failures.push(`[${item._id}]: ${item.error.type} ${item.error.reason ?? ''}`.trim());
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `Failed to delete ${failures.length} of ${claims.length} subject claims: ${failures.join(
          '; '
        )}`
      );
    }
    return deleted;
  }

  private async claimOne({
    id,
    spaceId,
    conversationId,
    subject,
    isHolderOpen,
  }: {
    id: string;
    spaceId: string;
    conversationId: string;
    subject: InvestigationSubjectKey;
    isHolderOpen: ClaimSubjectsParams['isHolderOpen'];
  }): Promise<ClaimOneOutcome> {
    const document: SubjectClaimDocument = {
      spaceId,
      conversationId,
      subjectType: subject.type,
      subjectId: subject.id,
      claimedAt: new Date(this.now()).toISOString(),
    };

    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        await this.wait(CLAIM_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
      }
      const existing = await this.findVersioned(id);
      try {
        if (!existing) {
          await this.deps.storage.index({ id, document, op_type: 'create' });
          return { taken: true };
        }
        if (existing.claim.conversationId === conversationId) {
          return { taken: false };
        }
        if (await this.isHolderLive(existing.claim, isHolderOpen)) {
          return { heldBy: existing.claim.conversationId };
        }
        await this.deps.storage.index({
          id,
          document,
          if_seq_no: existing.seqNo,
          if_primary_term: existing.primaryTerm,
        });
        return { taken: true };
      } catch (error) {
        if (!isVersionConflict(error)) {
          throw error;
        }
      }
    }
    throw new InvestigationAttachmentConflictError(SUBJECT_CLAIM_INDEX_NAME, id);
  }

  private async isHolderLive(
    { claimedAt, conversationId }: SubjectClaimDocument,
    isHolderOpen: ClaimSubjectsParams['isHolderOpen']
  ): Promise<boolean> {
    const claimedAtMs = Date.parse(claimedAt);
    if (Number.isFinite(claimedAtMs) && this.now() - claimedAtMs < SUBJECT_CLAIM_PENDING_MS) {
      return true;
    }
    return isHolderOpen(conversationId);
  }

  /**
   * Moves the given claims to the investigation the caller follows up on, while `from` still
   * holds them. A fresh `claimedAt` restarts the pending window, as that investigation may not
   * have its conversation yet.
   */
  private async handOver({
    spaceId,
    from,
    to,
    ids,
  }: {
    spaceId: string;
    from: string;
    to: string;
    ids: string[];
  }): Promise<void> {
    for (const id of ids) {
      const existing = await this.findVersioned(id);
      if (
        !existing ||
        existing.claim.spaceId !== spaceId ||
        existing.claim.conversationId !== from
      ) {
        continue;
      }
      try {
        await this.deps.storage.index({
          id,
          document: {
            ...existing.claim,
            conversationId: to,
            claimedAt: new Date(this.now()).toISOString(),
          },
          if_seq_no: existing.seqNo,
          if_primary_term: existing.primaryTerm,
        });
      } catch (error) {
        if (!isVersionConflict(error)) {
          throw error;
        }
      }
    }
  }

  /**
   * Versioned read of one claim by id. Real time, unlike a search: a claim a concurrent start has
   * just created is seen before the next index refresh. A missing claim, or a claim index that
   * does not exist yet on a fresh cluster, reads as no claim; unallocated shards are retried.
   */
  private async findVersioned(id: string): Promise<VersionedClaim | undefined> {
    let response: GetResponse<SubjectClaimDocument>;
    try {
      response = await retryWhileShardUnavailable(() => this.deps.storage.getRealtime(id));
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
    if (!response.found) {
      return undefined;
    }
    if (
      !response._source ||
      response._seq_no === undefined ||
      response._primary_term === undefined
    ) {
      throw new Error(`Subject claim [${id}] is missing concurrency metadata`);
    }
    return {
      claim: response._source,
      seqNo: response._seq_no,
      primaryTerm: response._primary_term,
    };
  }
}

/** A get by id answers 404 both for a missing document and for a missing index. */
const isNotFound = (error: unknown): boolean => {
  const candidate = error as { statusCode?: number; meta?: { statusCode?: number } } | undefined;
  return (candidate?.statusCode ?? candidate?.meta?.statusCode) === 404;
};
