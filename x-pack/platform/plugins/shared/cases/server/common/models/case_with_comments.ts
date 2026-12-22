/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Boom from '@hapi/boom';

import type {
  SavedObject,
  SavedObjectReference,
  SavedObjectsUpdateOptions,
  SavedObjectsUpdateResponse,
  SavedObjectsFindResponse,
} from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import {
  isAlertAttachmentType,
  isAttackAttachmentType,
  isEventAttachmentType,
  isTimelineAttachmentType,
} from '../../../common/utils/attachments';
import type { AttachmentAttributes, Case } from '../../../common/types/domain';
import {
  CaseStatuses,
  UserActionActions,
  UserActionTypes,
  CaseSchema,
} from '../../../common/types/domain';

import {
  CASE_SAVED_OBJECT,
  MAX_DOCS_PER_PAGE,
  SECURITY_ATTACK_ATTACHMENT_TYPE,
  SECURITY_TIMELINE_ATTACHMENT_TYPE,
} from '../../../common/constants';
import type { CasesClientArgs } from '../../client';
import type { RefreshSetting } from '../../services/types';
import type { AttachmentSavedObjectType } from '../../services/user_actions/types';
import { createCaseError } from '../error';
import { AttachmentLimitChecker } from '../limiter_checker';
import type { AttachmentRequestV2 } from '../../../common/types/api';
import type { AlertInfo } from '../types';
import type { CaseSavedObjectTransformed } from '../types/case';
import {
  countAlertsForID,
  flattenAttachmentSavedObjects,
  transformNewComment,
  getOrUpdateLensReferences,
  getAlertInfoFromComments,
  getAttackInfoFromComments,
  getEventInfoFromComments,
  getIDsAndIndicesAsArrays,
  countEventsForID,
  mergeObservablesPreview,
} from '../utils';
import { decodeOrThrowZod } from '../runtime_types';
import { extractCommentContent, isUnifiedPayloadCommentAttachment } from '../attachments/comment';
import type {
  AttachmentAttributesV2,
  UnifiedAttachmentPayload,
  UnifiedReferenceAttachmentPayload,
} from '../../../common/types/domain/attachment/v2';
import type { AttachmentSavedObjectTransformedV2 } from '../types/attachments_v2';

type CaseCommentModelParams = Omit<CasesClientArgs, 'authorization'>;
type CommentRequestWithId = Array<{ id: string } & UnifiedAttachmentPayload>;

/**
 * Only comment attachments (unified `comment`) are Lens-reference-eligible.
 * A generic `'comment' in payload` check would also match `security.endpoint`, which has
 * its own unrelated `data.content` field.
 */
const getCommentTextFromPayload = (payload: UnifiedAttachmentPayload): string | undefined => {
  if (isUnifiedPayloadCommentAttachment(payload)) {
    return payload.data.content;
  }
  return undefined;
};

/**
 * This class represents a case that can have a comment attached to it.
 */
export class CaseCommentModel {
  private readonly params: CaseCommentModelParams;
  private readonly caseInfo: CaseSavedObjectTransformed;

  private constructor(caseInfo: CaseSavedObjectTransformed, params: CaseCommentModelParams) {
    this.caseInfo = caseInfo;
    this.params = params;
  }

  public static async create(
    id: string,
    options: CaseCommentModelParams
  ): Promise<CaseCommentModel> {
    const savedObject = await options.services.caseService.getCase({
      id,
    });

    return new CaseCommentModel(savedObject, options);
  }

  public get savedObject(): CaseSavedObjectTransformed {
    return this.caseInfo;
  }

  /**
   * Update a comment and update the corresponding case's update_at and updated_by fields.
   */
  public async updateComment({
    updateRequest,
    updatedAt,
    currentAttachment,
  }: {
    updateRequest: UnifiedAttachmentPayload & { id: string; version: string };
    updatedAt: string;
    currentAttachment: AttachmentSavedObjectTransformedV2;
  }): Promise<CaseCommentModel> {
    try {
      // Without the create checks, a replace could add alerts to a closed case or exceed the limits.
      const currentRequest = currentAttachment.attributes as AttachmentRequestV2;
      const currentIds = new Set(getIDsAndIndicesAsArrays(currentRequest).ids);
      const hasNewReferences = getIDsAndIndicesAsArrays(updateRequest).ids.some(
        (referenceId) => !currentIds.has(referenceId)
      );

      await this.validateUpdateCommentRequest({ updateRequest, currentRequest, hasNewReferences });
      await this.ensureIndexedAttachmentsValid([updateRequest]);

      const { id, version, ...queryRestAttributes } = updateRequest;
      const options: SavedObjectsUpdateOptions<AttachmentAttributes> = {
        version,
        /**
         * This is to handle a scenario where an update occurs for an attachment framework style comment.
         * The code that extracts the reference information from the attributes doesn't know about the reference to the case
         * and therefore will accidentally remove that reference and we'll lose the connection between the comment and the
         * case.
         */
        references: [...this.buildRefsToCase()],
        // The case totals are aggregated from stored attachments, so the write must be searchable.
        refresh: true,
      };

      const patchCommentText = getCommentTextFromPayload(queryRestAttributes);

      if (patchCommentText != null) {
        const currentCommentText = extractCommentContent(currentAttachment.attributes);

        const updatedReferences = getOrUpdateLensReferences(
          this.params.lensEmbeddableFactory,
          patchCommentText,
          {
            references: currentAttachment.references,
            attributes: { comment: currentCommentText },
          }
        );

        /**
         * The call to getOrUpdateLensReferences already handles retrieving the reference to the case and ensuring that is
         * also included here so it's ok to overwrite what was set before.
         */
        options.references = updatedReferences;
      }

      const comment = await this.params.services.attachmentService.update({
        savedObjectId: id,
        updatedAttributes: {
          ...queryRestAttributes,
          updated_at: updatedAt,
          updated_by: this.params.user,
        },
        options,
        savedObjectType: currentAttachment.type as AttachmentSavedObjectType,
      });

      const commentableCase = await this.partialUpdateCaseWithAttachmentDataSkipRefresh({
        date: updatedAt,
      });

      await Promise.all([
        commentableCase.handleAddedReferences(updateRequest, currentIds),
        commentableCase.createUpdateCommentUserAction(
          comment,
          updateRequest,
          currentAttachment.attributes.owner
        ),
      ]);

      return commentableCase;
    } catch (error) {
      throw createCaseError({
        message: `Failed to update comment in commentable case, case id: ${this.caseInfo.id}: ${error}`,
        error,
        logger: this.params.logger,
      });
    }
  }

  private async partialUpdateCaseWithAttachmentDataSkipRefresh({
    date,
  }: {
    date: string;
  }): Promise<CaseCommentModel> {
    return this.partialUpdateCaseWithAttachmentData({
      date,
      refresh: false,
    });
  }

  private async partialUpdateCaseWithAttachmentData({
    date,
    refresh,
  }: {
    date: string;
    refresh: RefreshSetting;
  }): Promise<CaseCommentModel> {
    try {
      const { totalComments, totalAlerts, totalEvents } = await this.getAttachmentStats();

      const updatedCase = await this.params.services.caseService.patchCase({
        originalCase: this.caseInfo,
        caseId: this.caseInfo.id,
        updatedAttributes: {
          updated_at: date,
          updated_by: { ...this.params.user },
          total_comments: totalComments,
          total_alerts: totalAlerts,
          total_events: totalEvents,
        },
        refresh,
      });

      return this.newObjectWithInfo({
        ...this.caseInfo,
        attributes: {
          ...this.caseInfo.attributes,
          ...updatedCase.attributes,
        },
        version: updatedCase.version ?? this.caseInfo.version,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to update commentable case, case id: ${this.caseInfo.id}: ${error}`,
        error,
        logger: this.params.logger,
      });
    }
  }

  private async getAttachmentStats() {
    const attachmentStats =
      await this.params.services.attachmentService.getter.getCaseAttatchmentStats({
        caseIds: [this.caseInfo.id],
      });

    const totalComments = attachmentStats.get(this.caseInfo.id)?.userComments ?? 0;
    const totalAlerts = attachmentStats.get(this.caseInfo.id)?.alerts ?? 0;
    const totalEvents = attachmentStats.get(this.caseInfo.id)?.events ?? 0;

    return {
      totalComments,
      totalAlerts,
      totalEvents,
    };
  }

  public newObjectWithInfo(caseInfo: CaseSavedObjectTransformed): CaseCommentModel {
    return new CaseCommentModel(caseInfo, this.params);
  }

  private async createUpdateCommentUserAction(
    comment: SavedObjectsUpdateResponse<AttachmentAttributesV2>,
    updateRequest: UnifiedAttachmentPayload & { id: string; version: string },
    owner: string
  ) {
    const { id, version, ...queryRestAttributes } = updateRequest;

    await this.params.services.userActionService.creator.createUserAction({
      userAction: {
        type: UserActionTypes.comment,
        action: UserActionActions.update,
        caseId: this.caseInfo.id,
        savedObjectId: comment.id,
        savedObjectType: comment.type as AttachmentSavedObjectType,
        payload: { attachment: queryRestAttributes },
        user: this.params.user,
        owner,
      },
    });
  }

  /**
   * Create a new comment on the appropriate case. This updates the case's updated_at and updated_by fields.
   * `attachment` is `undefined` when every referenced id is already on the case.
   */
  public async createComment({
    createdDate,
    commentReq,
    id,
  }: {
    createdDate: string;
    commentReq: UnifiedAttachmentPayload;
    id: string;
  }): Promise<{ model: CaseCommentModel; attachment?: AttachmentSavedObjectTransformedV2 }> {
    try {
      await this.validateCreateCommentRequest([commentReq]);
      const attachmentsWithoutDuplicates = await this.filterDuplicatedAttachments([
        { ...commentReq, id },
      ]);

      if (attachmentsWithoutDuplicates.length === 0) {
        return { model: this };
      }

      const { id: commentId, ...attachment } = attachmentsWithoutDuplicates[0];

      await this.ensureIndexedAttachmentsValid([attachment]);

      const references = [...this.buildRefsToCase(), ...this.getCommentReferences(attachment)];

      const comment = await this.params.services.attachmentService.create({
        attributes: transformNewComment({
          createdDate,
          ...attachment,
          ...this.params.user,
        }),
        references,
        id,
        refresh: true,
      });

      const commentableCase = await this.partialUpdateCaseWithAttachmentDataSkipRefresh({
        date: createdDate,
      });

      await Promise.all([
        commentableCase.handleAlertComments([attachment]),
        commentableCase.handleAttackComments([attachment]),
        this.createCommentUserAction(comment, attachment),
      ]);

      return { model: commentableCase, attachment: comment };
    } catch (error) {
      throw createCaseError({
        message: `Failed creating a comment on a commentable case, case id: ${this.caseInfo.id}: ${error}`,
        error,
        logger: this.params.logger,
      });
    }
  }

  private async filterDuplicatedAttachments(
    attachments: CommentRequestWithId
  ): Promise<CommentRequestWithId> {
    /**
     * This function removes the elements in items that exist at the passed in positions.
     */
    const removeItemsByPosition = (items: string[], positionsToRemove: number[]): string[] =>
      items.filter((_, itemIndex) => !positionsToRemove.some((position) => position === itemIndex));

    const dedupedAttachments: CommentRequestWithId = [];
    const idsAlreadySeen = new Set();
    // Attack ids are document ids from a different index than alerts and events, so they get
    // their own intra-request set — an attack must never be dropped because an alert in the same
    // request happened to share its id.
    const attackIdsAlreadySeen = new Set<string>();
    const timelineIdsAlreadySeen = new Set<string>();

    // Dedup helper for unified alert/event attachments. The unified contract for
    // metadata.index is "scalar broadcast OR 1-to-1 array of matching length"; an array
    // whose length does not match attachmentId has no sensible interpretation and is
    // rejected.
    const dedupeUnifiedAttachment = <T extends UnifiedReferenceAttachmentPayload>(
      attachment: T,
      idsAlreadyInCase: Set<string>
    ): T | undefined => {
      const { ids } = getIDsAndIndicesAsArrays(attachment);
      const existingMetadata =
        attachment.metadata && typeof attachment.metadata === 'object'
          ? (attachment.metadata as Record<string, unknown>)
          : {};
      const rawMetadataIndex = existingMetadata.index as string | string[] | undefined;

      if (Array.isArray(rawMetadataIndex) && rawMetadataIndex.length !== ids.length) {
        throw Boom.badRequest(
          `attachmentId and metadata.index must have matching lengths when metadata.index is an array. Received attachmentId.length=${ids.length} and metadata.index.length=${rawMetadataIndex.length}.`
        );
      }

      const idPositionsThatAlreadyExistInCase: number[] = [];

      ids.forEach((id, index) => {
        if (idsAlreadyInCase.has(id) || idsAlreadySeen.has(id)) {
          idPositionsThatAlreadyExistInCase.push(index);
        }

        idsAlreadySeen.add(id);
      });

      const newIds = removeItemsByPosition(ids, idPositionsThatAlreadyExistInCase);

      // A scalar metadata.index broadcasts across every id (see doc comment above).
      // Expand it to a 1-to-1 array before filtering, so the output stays array-shaped
      // like the legacy alertId/index branch instead of leaving a lone scalar behind.
      const broadcastMetadataIndex = Array.isArray(rawMetadataIndex)
        ? rawMetadataIndex
        : rawMetadataIndex != null
          ? ids.map(() => rawMetadataIndex)
          : undefined;
      const newMetadataIndex =
        broadcastMetadataIndex != null
          ? removeItemsByPosition(broadcastMetadataIndex, idPositionsThatAlreadyExistInCase)
          : broadcastMetadataIndex;

      if (newIds.length === 0) {
        return undefined;
      }

      return {
        ...attachment,
        attachmentId: newIds,
        metadata: {
          ...existingMetadata,
          index: newMetadataIndex,
        },
      };
    };
    const { getter } = this.params.services.attachmentService;
    const hasAlerts = attachments.some((attachment) => isAlertAttachmentType(attachment.type));
    const hasEvents = attachments.some((attachment) => isEventAttachmentType(attachment.type));
    const getRequestedIds = (isType: (type: string) => boolean): string[] => [
      ...new Set(
        attachments.flatMap((attachment) =>
          isType(attachment.type) && 'attachmentId' in attachment
            ? getIDsAndIndicesAsArrays(attachment).ids
            : []
        )
      ),
    ];
    const requestedAttackIds = getRequestedIds(isAttackAttachmentType);
    const requestedTimelineIds = getRequestedIds(isTimelineAttachmentType);

    // Only look up the id types the request carries.
    const [
      alertsAttachedToCase,
      eventsAttachedToCase,
      attacksAttachedToCase,
      timelinesAttachedToCase,
    ] = await Promise.all([
      hasAlerts ? getter.getAllAlertIds({ caseId: this.caseInfo.id }) : new Set<string>(),
      hasEvents
        ? getter.getAllEventIds({
            caseId: this.caseInfo.id,
            owner: this.caseInfo.attributes.owner,
          })
        : new Set<string>(),
      requestedAttackIds.length > 0
        ? getter.getAttachedUnifiedOnlyIds({
            caseId: this.caseInfo.id,
            type: SECURITY_ATTACK_ATTACHMENT_TYPE,
            attachmentIds: requestedAttackIds,
          })
        : new Set<string>(),
      requestedTimelineIds.length > 0
        ? getter.getAttachedUnifiedOnlyIds({
            caseId: this.caseInfo.id,
            type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
            attachmentIds: requestedTimelineIds,
          })
        : new Set<string>(),
    ]);

    // Attacks and timelines carry 1 id, so a duplicate drops the whole attachment.
    // `dedupeUnifiedAttachment` would widen `attachmentId` to an array, which their schemas reject.
    const isDuplicate = (
      attachment: CommentRequestWithId[number],
      idsAlreadyInCase: Set<string>,
      idsAlreadySeenInRequest: Set<string>
    ): boolean =>
      getIDsAndIndicesAsArrays(attachment).ids.some(
        (id) => idsAlreadyInCase.has(id) || idsAlreadySeenInRequest.has(id)
      );
    const markAsSeen = (attachment: CommentRequestWithId[number], idsSeen: Set<string>) =>
      getIDsAndIndicesAsArrays(attachment).ids.forEach((id) => idsSeen.add(id));

    attachments.forEach((attachment) => {
      if (isAlertAttachmentType(attachment.type)) {
        if (!('attachmentId' in attachment)) {
          throw Boom.badRequest(`Alert attachment is missing required field 'attachmentId'`);
        }
        const deduped = dedupeUnifiedAttachment(attachment, alertsAttachedToCase);
        if (deduped) {
          dedupedAttachments.push(deduped);
        }
        return;
      }

      if (isAttackAttachmentType(attachment.type)) {
        if (!('attachmentId' in attachment)) {
          throw Boom.badRequest(`Attack attachment is missing required field 'attachmentId'`);
        }
        if (!isDuplicate(attachment, attacksAttachedToCase, attackIdsAlreadySeen)) {
          dedupedAttachments.push(attachment);
        }
        markAsSeen(attachment, attackIdsAlreadySeen);
        return;
      }

      if (isTimelineAttachmentType(attachment.type)) {
        if (!('attachmentId' in attachment)) {
          throw Boom.badRequest(`Timeline attachment is missing required field 'attachmentId'`);
        }
        if (!isDuplicate(attachment, timelinesAttachedToCase, timelineIdsAlreadySeen)) {
          dedupedAttachments.push(attachment);
        }
        markAsSeen(attachment, timelineIdsAlreadySeen);
        return;
      }

      if (isEventAttachmentType(attachment.type)) {
        if (!('attachmentId' in attachment)) {
          throw Boom.badRequest(`Event attachment is missing required field 'attachmentId'`);
        }
        const deduped = dedupeUnifiedAttachment(attachment, eventsAttachedToCase);
        if (deduped) {
          dedupedAttachments.push(deduped);
        }
        return;
      }

      dedupedAttachments.push(attachment);
    });

    return dedupedAttachments;
  }

  private async validateCreateCommentRequest(req: Array<UnifiedAttachmentPayload>) {
    this.assertCaseOpenForIndexedAttachments(req);
    this.assertOwnerMatchesCase(req);

    await this.createLimitChecker().validate(req);
  }

  /**
   * Applies the create checks to an update. A closed case only rejects newly added references,
   * and the limits exclude the attachment being replaced.
   */
  private async validateUpdateCommentRequest({
    updateRequest,
    currentRequest,
    hasNewReferences,
  }: {
    updateRequest: UnifiedAttachmentPayload;
    currentRequest: AttachmentRequestV2;
    hasNewReferences: boolean;
  }) {
    if (hasNewReferences) {
      this.assertCaseOpenForIndexedAttachments([updateRequest]);
    }

    await this.createLimitChecker().validate([updateRequest], [currentRequest]);
  }

  private assertCaseOpenForIndexedAttachments(req: Array<UnifiedAttachmentPayload>) {
    if (this.caseInfo.attributes.status !== CaseStatuses.closed) {
      return;
    }

    if (req.some((a) => isAlertAttachmentType(a.type))) {
      throw Boom.badRequest('Alert cannot be attached to a closed case');
    }

    // `isEventAttachmentType` matches both the legacy `event` type and the unified
    // `security.event` type — a type-only match here would miss unified events.
    if (req.some((a) => isEventAttachmentType(a.type))) {
      throw Boom.badRequest('Event cannot be attached to a closed case');
    }

    if (req.some((a) => isAttackAttachmentType(a.type))) {
      throw Boom.badRequest('Attack cannot be attached to a closed case');
    }
  }

  private assertOwnerMatchesCase(req: Array<UnifiedAttachmentPayload>) {
    if (req.some((attachment) => attachment.owner !== this.caseInfo.attributes.owner)) {
      throw Boom.badRequest('The owner field of the comment must match the case');
    }
  }

  private createLimitChecker() {
    return new AttachmentLimitChecker(
      this.params.services.attachmentService,
      this.params.fileService,
      this.caseInfo.id
    );
  }

  private buildRefsToCase(): SavedObjectReference[] {
    return [
      {
        type: CASE_SAVED_OBJECT,
        name: `associated-${CASE_SAVED_OBJECT}`,
        id: this.caseInfo.id,
      },
    ];
  }

  private getCommentReferences(commentReq: UnifiedAttachmentPayload) {
    let references: SavedObjectReference[] = [];

    if (isUnifiedPayloadCommentAttachment(commentReq)) {
      const commentStringReferences = getOrUpdateLensReferences(
        this.params.lensEmbeddableFactory,
        commentReq.data.content
      );
      references = [...references, ...commentStringReferences];
    }

    return references;
  }

  /**
   * Validates alert/event/attack attachments before the saved object is persisted, so a failure
   * here never leaves an already-created attachment on the case.
   */
  private async ensureIndexedAttachmentsValid(attachments: UnifiedAttachmentPayload[]) {
    const alertAttachments = attachments.filter((a) => isAlertAttachmentType(a.type));
    const alerts = getAlertInfoFromComments(alertAttachments, true);

    if (alerts.length > 0) {
      await this.params.services.alertsService.ensureAlertsAuthorized({
        alerts,
        spaceId: this.params.spaceId,
      });
    }

    const eventAttachments = attachments.filter((a) => isEventAttachmentType(a.type));
    const events = getEventInfoFromComments(eventAttachments, true);

    if (events.length > 0) {
      await this.params.services.alertsService.ensureDocumentsExist({ alerts: events });
    }

    // An attack discovery is an AAD alert, so the reference is checked for existence, rule type
    // and space before it is persisted: without that a caller could persist an arbitrary id/index
    // pair and have the status sync write to any document it can reach. Scheduled discoveries are
    // additionally authorized for read through alerting RBAC; ad-hoc ones, whose sentinel rule type
    // alerting never registers, are authorized by the caller's index privileges.
    const attackAttachments = attachments.filter((a) => isAttackAttachmentType(a.type));
    const attacks = getAttackInfoFromComments(attackAttachments, true);

    if (attacks.length > 0) {
      await this.params.services.alertsService.ensureAttacksAuthorized({
        attacks,
        spaceId: this.params.spaceId,
      });
    }
  }

  private async handleAlertComments(attachments: UnifiedAttachmentPayload[]) {
    const alertAttachments = attachments.filter((a) => isAlertAttachmentType(a.type));

    await this.linkAlertsToCase(getAlertInfoFromComments(alertAttachments));
  }

  private async linkAlertsToCase(alerts: AlertInfo[]) {
    if (alerts.length > 0) {
      await this.updateAlertsSchemaWithCaseInfo(alerts);

      if (this.caseInfo.attributes.settings.syncAlerts) {
        await this.updateAlertsStatus(alerts);
      }
    }
  }

  /**
   * Gives alerts and attacks newly referenced by an update the same linking and sync as a create.
   */
  private async handleAddedReferences(
    updateRequest: UnifiedAttachmentPayload,
    currentIds: Set<string>
  ) {
    const isAdded = ({ id }: AlertInfo) => !currentIds.has(id);

    await Promise.all([
      this.linkAlertsToCase(getAlertInfoFromComments([updateRequest]).filter(isAdded)),
      this.syncAttacksWithCaseStatus(getAttackInfoFromComments([updateRequest]).filter(isAdded)),
    ]);
  }

  /**
   * Syncs an attack to the case status when it is attached, mirroring what alerts get in
   * `handleAlertComments`. Without this an attack attached to an already in-progress or closed
   * case would stay open until the next case status change.
   *
   * Unlike alerts, the case id is not written onto the attack document.
   */
  private async handleAttackComments(attachments: UnifiedAttachmentPayload[]) {
    const attackAttachments = attachments.filter((a) => isAttackAttachmentType(a.type));

    await this.syncAttacksWithCaseStatus(getAttackInfoFromComments(attackAttachments));
  }

  private async syncAttacksWithCaseStatus(attacks: AlertInfo[]) {
    if (!this.caseInfo.attributes.settings.syncAlerts) {
      return;
    }

    if (attacks.length > 0) {
      await this.updateAlertsStatus(attacks);
    }
  }

  private async updateAlertsStatus(alerts: AlertInfo[]) {
    const alertsToUpdate = alerts.map((alert) => ({
      ...alert,
      status: this.caseInfo.attributes.status,
    }));

    await this.params.services.alertsService.updateAlertsStatus(alertsToUpdate);
  }

  private async updateAlertsSchemaWithCaseInfo(alerts: AlertInfo[]) {
    await this.params.services.alertsService.bulkUpdateCases({
      alerts,
      caseIds: [this.caseInfo.id],
    });
  }

  private async createCommentUserAction(
    comment: SavedObject<AttachmentAttributesV2>,
    req: UnifiedAttachmentPayload
  ) {
    await this.params.services.userActionService.creator.createUserAction({
      userAction: {
        type: UserActionTypes.comment,
        action: UserActionActions.create,
        caseId: this.caseInfo.id,
        savedObjectId: comment.id,
        savedObjectType: comment.type as AttachmentSavedObjectType,
        payload: {
          attachment: req,
        },
        user: this.params.user,
        owner: req.owner,
      },
    });
  }

  private async bulkCreateCommentUserAction(
    attachments: Array<
      { id: string; savedObjectType: AttachmentSavedObjectType } & UnifiedAttachmentPayload
    >
  ) {
    await this.params.services.userActionService.creator.bulkCreateAttachmentCreation({
      caseId: this.caseInfo.id,
      attachments: attachments.map(({ id, savedObjectType, ...attachment }) => ({
        id,
        owner: attachment.owner,
        attachment,
        savedObjectType,
      })),
      user: this.params.user,
    });
  }

  private formatForEncoding(totalComment: number) {
    return {
      id: this.caseInfo.id,
      version: this.caseInfo.version ?? '0',
      totalComment,
      ...this.caseInfo.attributes,
    };
  }

  public async encodeWithComments(): Promise<Case> {
    try {
      const [comments, observablesPreviews] = await Promise.all([
        this.params.services.caseService.getAllCaseComments({
          id: this.caseInfo.id,
          options: {
            fields: [],
            page: 1,
            perPage: MAX_DOCS_PER_PAGE,
          },
        }),
        this.params.services.observableService.getter.getPreviews(
          [{ id: this.caseInfo.id, observables: this.caseInfo.attributes.observables }],
          { ignoreErrors: true }
        ),
      ]);
      const totalAlerts =
        countAlertsForID({
          comments: comments as SavedObjectsFindResponse<AttachmentAttributes>,
          id: this.caseInfo.id,
        }) ?? 0;
      const totalEvents =
        countEventsForID({
          comments: comments as SavedObjectsFindResponse<AttachmentAttributes>,
        }) ?? 0;

      const caseResponse = mergeObservablesPreview(
        {
          comments: flattenAttachmentSavedObjects(comments.saved_objects),
          totalAlerts,
          totalEvents,
          ...this.formatForEncoding(comments.total),
        },
        observablesPreviews.get(this.caseInfo.id)
      );

      return decodeOrThrowZod(CaseSchema)(caseResponse);
    } catch (error) {
      throw createCaseError({
        message: `Failed encoding the commentable case, case id: ${this.caseInfo.id}: ${error}`,
        error,
        logger: this.params.logger,
      });
    }
  }

  /**
   * Creates the attachments that aren't duplicates. `attachments` holds the saved objects that were created.
   */
  public async bulkCreate({
    attachments,
  }: {
    attachments: CommentRequestWithId;
  }): Promise<{ model: CaseCommentModel; attachments: AttachmentSavedObjectTransformedV2[] }> {
    try {
      await this.validateCreateCommentRequest(attachments);

      const attachmentWithoutDuplicateAlerts = await this.filterDuplicatedAttachments(attachments);

      if (attachmentWithoutDuplicateAlerts.length === 0) {
        return { model: this, attachments: [] };
      }

      await this.ensureIndexedAttachmentsValid(attachmentWithoutDuplicateAlerts);

      const caseReference = this.buildRefsToCase();

      const newlyCreatedAttachments = await this.params.services.attachmentService.bulkCreate({
        attachments: attachmentWithoutDuplicateAlerts.map(({ id, ...attachment }) => {
          return {
            attributes: transformNewComment({
              createdDate: new Date().toISOString(),
              ...attachment,
              ...this.params.user,
            }),
            references: [...caseReference, ...this.getCommentReferences(attachment)],
            id,
          };
        }),
        refresh: true,
      });

      const commentableCase = await this.partialUpdateCaseWithAttachmentDataSkipRefresh({
        date: new Date().toISOString(),
      });

      const savedObjectsWithoutErrors = newlyCreatedAttachments.saved_objects.flatMap(
        (attachment) => (isSavedObjectErrorResult(attachment) ? [] : [attachment])
      );

      const withoutErrors = (items: CommentRequestWithId) =>
        items.flatMap((attachment) => {
          const savedObject = savedObjectsWithoutErrors.find((so) => so.id === attachment.id);

          return savedObject
            ? [
                {
                  ...attachment,
                  savedObjectType: savedObject.type as AttachmentSavedObjectType,
                },
              ]
            : [];
        });

      await Promise.all([
        // Partial duplicates sync every requested alert id, including ids already on the case.
        // Full duplicates were not created, so `withoutErrors` drops them.
        commentableCase.handleAlertComments(withoutErrors(attachments)),
        commentableCase.handleAttackComments(withoutErrors(attachments)),
        this.bulkCreateCommentUserAction(withoutErrors(attachmentWithoutDuplicateAlerts)),
      ]);

      return { model: commentableCase, attachments: savedObjectsWithoutErrors };
    } catch (error) {
      throw createCaseError({
        message: `Failed bulk creating attachments on a commentable case, case id: ${this.caseInfo.id}: ${error}`,
        error,
        logger: this.params.logger,
      });
    }
  }
}
