/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { SavedObject } from '@kbn/core/server';

import type {
  AttachmentsV2,
  UnifiedAttachment,
  DocumentAttachmentAttributesV2,
} from '../../../common/types/domain';
import type { DocumentResponse, UnifiedAttachmentsFindResponse } from '../../../common/types/api';
import {
  DocumentResponseSchema,
  UnifiedAttachmentsFindQueryParamsSchema,
  UnifiedAttachmentsFindResponseSchema,
} from '../../../common/types/api';
import {
  UnifiedAttachmentSchema,
  AttachmentsSchemaV2,
} from '../../../common/types/domain/attachment/v2';
import type { CasesClient } from '../client';
import type { CasesClientArgs } from '../types';

import type {
  FindAttachmentsArgs,
  GetAllDocumentsAttachedToCase,
  GetAllArgs,
  GetArgs,
  GetAttachedUnifiedOnlyIdsArgs,
} from './types';

import { CASE_ATTACHMENT_SAVED_OBJECT, CASE_SAVED_OBJECT } from '../../../common/constants';
import { getAttachmentAuthorizationFilter, getOwnersFilter } from '../../authorization/utils';
import { decodeOrThrowZod, decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import {
  defaultSortField,
  flattenAttachmentSavedObject,
  flattenAttachmentSavedObjects,
  getIDsAndIndicesAsArrays,
} from '../../common/utils';
import { createCaseError } from '../../common/error';
import { getCaseReferenceId } from '../../common/references';
import { DEFAULT_PAGE, DEFAULT_PER_PAGE } from '../../routes/api';
import { combineFilters } from '../utils';
import { Operations } from '../../authorization';
import { buildAttachmentTypeFilter } from './type_filter';

const normalizeDocumentResponse = (
  documents: Array<SavedObject<DocumentAttachmentAttributesV2>>
): DocumentResponse =>
  documents.reduce((acc: DocumentResponse, document) => {
    const { ids, indices } = getIDsAndIndicesAsArrays(document.attributes);

    if (ids.length !== indices.length) {
      return acc;
    }

    acc.push(
      ...ids.map((id, index) => ({
        id,
        index: indices[index],
        attached_at: document.attributes.created_at,
      }))
    );
    return acc;
  }, []);

/**
 * Returns the subset of `attachmentIds` already attached to a case as unified-only attachments of `type`.
 */
export const getAttachedUnifiedOnlyIds = async (
  { caseId, type, attachmentIds }: GetAttachedUnifiedOnlyIdsArgs,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<string[]> => {
  const {
    authorization,
    services: { attachmentService },
    logger,
  } = clientArgs;

  try {
    // This will perform an authorization check to ensure the user has access to the parent case
    const theCase = await casesClient.cases.get({ id: caseId, includeComments: false });

    // The aggregation returns ids, not saved objects, so the owner filter is the only authorization
    // check. It queries only cases-attachments, so the cases-comments half of the filter can't be used.
    const { authorizedOwners } = await authorization.getAuthorizationFilter(
      Operations.findComments
    );
    const filter =
      authorizedOwners && authorizedOwners.length > 0
        ? getOwnersFilter(CASE_ATTACHMENT_SAVED_OBJECT, authorizedOwners)
        : undefined;

    const attachedIds = await attachmentService.getter.getAttachedUnifiedOnlyIds({
      caseId: theCase.id,
      type,
      attachmentIds,
      filter,
    });

    return [...attachedIds];
  } catch (error) {
    throw createCaseError({
      message: `Failed to get attached ${type} ids for case id: ${caseId}: ${error}`,
      error,
      logger,
    });
  }
};

const decodeUnifiedAttachment = (
  attachment: { id: string },
  logger: CasesClientArgs['logger']
): UnifiedAttachment | undefined => {
  try {
    return decodeOrThrowZod(UnifiedAttachmentSchema)(attachment);
  } catch (error) {
    logger.warn(`Failed to decode attachment id ${attachment.id} as unified: ${error}`);
    return undefined;
  }
};

/**
 * Retrieves all documents attached to a specific case.
 */
export const getAllDocumentsAttachedToCase = async (
  { caseId, filter, attachmentTypes, unifiedAttachmentTypes }: GetAllDocumentsAttachedToCase,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<DocumentResponse> => {
  const {
    authorization,
    services: { attachmentService },
    logger,
  } = clientArgs;

  try {
    // This will perform an authorization check to ensure the user has access to the parent case
    const theCase = await casesClient.cases.get({
      id: caseId,
      includeComments: false,
    });

    const { filter: authorizationFilter, ensureSavedObjectsAreAuthorized } =
      await getAttachmentAuthorizationFilter(authorization, Operations.getAlertsAttachedToCase);

    const filterArray = authorizationFilter ? [authorizationFilter] : [];
    if (filter) filterArray.push(filter);

    const documents = await attachmentService.getter.getAllDocumentsAttachedToCase({
      attachmentTypes,
      unifiedAttachmentTypes,
      caseId: theCase.id,
      filter: combineFilters(filterArray),
      owner: theCase.owner,
    });

    ensureSavedObjectsAreAuthorized(
      documents.map((document) => ({
        owner: document.attributes.owner,
        id: document.id,
      }))
    );

    const res = normalizeDocumentResponse(documents);

    return decodeOrThrowZod(DocumentResponseSchema)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to get documents attached to case id: ${caseId}: ${error}`,
      error,
      logger,
    });
  }
};

/**
 * Retrieves the attachments for a case entity, optionally filtered by `type`.
 * Omitting `type` returns every attachment type across both storage models.
 */
export async function find(
  { caseID, findQueryParams }: FindAttachmentsArgs,
  clientArgs: CasesClientArgs
): Promise<UnifiedAttachmentsFindResponse> {
  const {
    services: { attachmentService },
    logger,
    authorization,
  } = clientArgs;

  try {
    const queryParams = decodeWithExcessOrThrowZod(UnifiedAttachmentsFindQueryParamsSchema)(
      findQueryParams
    );

    const { filter: authorizationFilter, ensureSavedObjectsAreAuthorized } =
      await getAttachmentAuthorizationFilter(authorization, Operations.findComments);

    const requestedTypes =
      queryParams?.type == null
        ? undefined
        : Array.isArray(queryParams.type)
          ? queryParams.type
          : [queryParams.type];

    const filter = combineFilters([buildAttachmentTypeFilter(requestedTypes), authorizationFilter]);

    const theAttachments = await attachmentService.find({
      options: {
        page: queryParams?.page ?? DEFAULT_PAGE,
        perPage: queryParams?.perPage ?? DEFAULT_PER_PAGE,
        ...(queryParams?.sortOrder && { sortOrder: queryParams?.sortOrder }),
        sortField: 'created_at',
        hasReference: { type: CASE_SAVED_OBJECT, id: caseID },
        filter,
      },
    });

    ensureSavedObjectsAreAuthorized(
      theAttachments.saved_objects.map((attachment) => ({
        owner: attachment.attributes.owner,
        id: attachment.id,
      }))
    );

    const data = flattenAttachmentSavedObjects(theAttachments.saved_objects).flatMap(
      (attachment) => decodeUnifiedAttachment(attachment, logger) ?? []
    );

    const res = {
      data,
      page: theAttachments.page,
      per_page: theAttachments.per_page,
      total: theAttachments.total,
    };

    return decodeOrThrowZod(UnifiedAttachmentsFindResponseSchema)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to find attachments case id: ${caseID}: ${error}`,
      error,
      logger,
    });
  }
}

/**
 * Retrieves a single attachment by its saved object id. `AttachmentGetter.get`
 * already normalizes legacy-stored rows via `toUnifiedAttributes`, so this decodes
 * against the unified-only shape rather than the legacy-tolerant union.
 */
export async function get(
  { savedObjectId, caseID }: GetArgs,
  clientArgs: CasesClientArgs
): Promise<UnifiedAttachment> {
  const {
    services: { attachmentService },
    logger,
    authorization,
  } = clientArgs;

  try {
    const attachment = await attachmentService.getter.get({
      savedObjectId,
    });

    await authorization.ensureAuthorized({
      entities: [{ owner: attachment.attributes.owner, id: attachment.id }],
      operation: Operations.getComment,
    });

    if (getCaseReferenceId(attachment.references) !== caseID) {
      throw Boom.notFound(`This attachment ${savedObjectId} does not exist in case ${caseID}.`);
    }

    const decoded = decodeUnifiedAttachment(flattenAttachmentSavedObject(attachment), logger);
    if (decoded == null) {
      throw Boom.notFound(`Attachment ${savedObjectId} could not be read.`);
    }

    return decoded;
  } catch (error) {
    throw createCaseError({
      message: `Failed to get attachment case id: ${caseID} attachment id: ${savedObjectId}: ${error}`,
      error,
      logger,
    });
  }
}

/**
 * Retrieves all the attachments for a case.
 */
export async function getAll(
  { caseID }: GetAllArgs,
  clientArgs: CasesClientArgs
): Promise<AttachmentsV2> {
  const {
    services: { caseService },
    logger,
    authorization,
  } = clientArgs;

  try {
    const { filter, ensureSavedObjectsAreAuthorized } = await getAttachmentAuthorizationFilter(
      authorization,
      Operations.getAllComments
    );

    const comments = await caseService.getAllCaseComments({
      id: caseID,
      options: {
        filter,
        sortField: defaultSortField,
      },
    });

    ensureSavedObjectsAreAuthorized(
      comments.saved_objects.map((comment) => ({ id: comment.id, owner: comment.attributes.owner }))
    );

    const res = flattenAttachmentSavedObjects(comments.saved_objects);

    return decodeOrThrowZod(AttachmentsSchemaV2)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to get all comments case id: ${caseID}: ${error}`,
      error,
      logger,
    });
  }
}
