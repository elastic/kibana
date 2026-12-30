/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Case, AttachmentsV2, AttachmentV2 } from '../../../common/types/domain';
import type {
  DocumentResponse,
  AttachmentsFindResponse,
  BulkGetAttachmentsResponseV2,
} from '../../../common/types/api';
import type { CasesClient } from '../client';

import type { CasesClientInternal } from '../client_internal';
import type { CasesClientArgs } from '../types';
import { addComment } from './add';
import type {
  BulkCreateArgs,
  AddArgs,
  DeleteAllArgs,
  DeleteArgs,
  FindCommentsArgs,
  GetAllDocumentsAttachedToCase,
  GetAllArgs,
  GetArgs,
  GetAttachedUnifiedOnlyIdsArgs,
  UpdateArgs,
  BulkGetArgs,
  BulkDeleteFileArgs,
  AddFileArgs,
} from './types';
import { bulkCreate } from './bulk_create';
import { deleteAll, deleteComment } from './delete';
import { find, get, getAll, getAllDocumentsAttachedToCase, getAttachedUnifiedOnlyIds } from './get';
import { bulkGet } from './bulk_get';
import { update } from './update';
import { bulkDeleteFileAttachments } from './bulk_delete';
import { addFile } from './add_file';
import { withUsageCounter } from '../usage_counters';

/**
 * API for interacting with the attachments to a case.
 */
export interface AttachmentsSubClient {
  /**
   * Adds an attachment to a case.
   */
  add(params: AddArgs): Promise<Case>;
  bulkCreate(params: BulkCreateArgs): Promise<Case>;
  bulkGet(params: BulkGetArgs): Promise<BulkGetAttachmentsResponseV2>;
  /**
   * Deletes all attachments associated with a single case.
   */
  deleteAll(deleteAllArgs: DeleteAllArgs): Promise<void>;
  /**
   * Deletes a single attachment for a specific case.
   */
  delete(deleteArgs: DeleteArgs): Promise<void>;
  bulkDeleteFileAttachments(deleteArgs: BulkDeleteFileArgs): Promise<void>;
  /**
   * Retrieves all comments matching the search criteria.
   */
  find(findArgs: FindCommentsArgs): Promise<AttachmentsFindResponse>;
  /**
   * Retrieves all documents attached to a case given a single case ID
   */
  getAllDocumentsAttachedToCase(params: GetAllDocumentsAttachedToCase): Promise<DocumentResponse>;
  /**
   * Returns the subset of the given ids already attached to a case as unified-only attachments of the given type.
   */
  getAttachedUnifiedOnlyIds(params: GetAttachedUnifiedOnlyIdsArgs): Promise<Set<string>>;
  /**
   * Gets all attachments for a single case.
   */
  getAll(getAllArgs: GetAllArgs): Promise<AttachmentsV2>;
  /**
   * Retrieves a single attachment for a case.
   */
  get(getArgs: GetArgs): Promise<AttachmentV2>;
  /**
   * Updates a specific attachment.
   *
   * The request must include all fields for the attachment. Even the fields that are not changing.
   */
  update(updateArgs: UpdateArgs): Promise<Case>;
  /**
   * Adds a file attachment to a case. Returns the case with comments.
   */
  addFile(params: AddFileArgs): Promise<Case>;
}

// Keep this exhaustive so every new client method requires an explicit telemetry decision.
const usageCounterByMethod = {
  add: 'add_attachment',
  bulkCreate: 'bulk_create_attachments',
  bulkGet: null,
  deleteAll: 'delete_all_attachments',
  delete: 'delete_attachment',
  bulkDeleteFileAttachments: 'bulk_delete_file_attachments',
  find: null,
  getAllDocumentsAttachedToCase: null,
  getAttachedUnifiedOnlyIds: null,
  getAll: null,
  get: null,
  update: 'update_attachment',
  addFile: 'add_file_attachment',
} as const satisfies Record<keyof AttachmentsSubClient, string | null>;

/**
 * Creates an API object for interacting with attachments.
 *
 * @ignore
 */
export const createAttachmentsSubClient = (
  clientArgs: CasesClientArgs,
  casesClient: CasesClient,
  casesClientInternal: CasesClientInternal
): AttachmentsSubClient => {
  const attachmentSubClient: AttachmentsSubClient = {
    add: withUsageCounter(usageCounterByMethod.add, clientArgs, (params: AddArgs) =>
      addComment(params, clientArgs)
    ),
    bulkCreate: withUsageCounter(
      usageCounterByMethod.bulkCreate,
      clientArgs,
      (params: BulkCreateArgs) => bulkCreate(params, clientArgs)
    ),
    bulkGet: (params: BulkGetArgs) => bulkGet(params, clientArgs, casesClient),
    delete: withUsageCounter(usageCounterByMethod.delete, clientArgs, (params: DeleteArgs) =>
      deleteComment(params, clientArgs)
    ),
    deleteAll: withUsageCounter(
      usageCounterByMethod.deleteAll,
      clientArgs,
      (params: DeleteAllArgs) => deleteAll(params, clientArgs)
    ),
    bulkDeleteFileAttachments: withUsageCounter(
      usageCounterByMethod.bulkDeleteFileAttachments,
      clientArgs,
      (params: BulkDeleteFileArgs) => bulkDeleteFileAttachments(params, clientArgs, casesClient)
    ),
    find: (params: FindCommentsArgs) => find(params, clientArgs),
    getAllDocumentsAttachedToCase: (params: GetAllDocumentsAttachedToCase) =>
      getAllDocumentsAttachedToCase(params, clientArgs, casesClient),
    getAttachedUnifiedOnlyIds: (params: GetAttachedUnifiedOnlyIdsArgs) =>
      getAttachedUnifiedOnlyIds(params, clientArgs, casesClient),
    getAll: (params: GetAllArgs) => getAll(params, clientArgs),
    get: (params: GetArgs) => get(params, clientArgs),
    update: withUsageCounter(usageCounterByMethod.update, clientArgs, (params: UpdateArgs) =>
      update(params, clientArgs)
    ),
    addFile: withUsageCounter(usageCounterByMethod.addFile, clientArgs, (params: AddFileArgs) =>
      addFile(params, clientArgs, casesClient)
    ),
  };

  return Object.freeze(attachmentSubClient);
};
