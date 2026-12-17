/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationWithPermissions } from '@kbn/agent-builder-common';
import type { KueryNode } from '@kbn/es-query';
import type { Readable } from 'stream';
import type { ReplaySubject } from 'rxjs';
import type { AttachmentType } from '../../../common';
import type { UnifiedAttachmentsFindQueryParams } from '../../../common/types/api';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import type { ChatExpansionMode } from '../../attachment_framework/chat_attachment_translator_registry';

/**
 * The arguments needed for creating a new attachment to a case.
 */
export interface AddArgs {
  /**
   * The case ID that this attachment will be associated with
   */
  caseId: string;
  /**
   * Unified payload. Public POST /comments converts first via
   * toUnifiedAttachmentRequest.
   */
  comment: UnifiedAttachmentPayload;
  /**
   * Overrides the attachmentType reported on the cases.attachmentsAdded workflow trigger.
   * Defaults to the type of `comment`.
   */
  triggerAttachmentType?: string;
  /**
   * Opt-in server-side expansion of a `chat` attachment into supported child attachments.
   * Defaults to `'none'`.
   */
  chatExpansionMode?: ChatExpansionMode;
}

export interface LiveChatAttachments {
  conversationId: string;
  attachments: NonNullable<ConversationWithPermissions['attachments']>;
}

export interface BulkCreateArgs {
  caseId: string;
  /**
   * Unified payloads only.
   */
  attachments: UnifiedAttachmentPayload[];
  /**
   * Controls server-side expansion of `chat` attachments into supported child attachments.
   * Defaults to `'none'`.
   */
  chatExpansionMode?: ChatExpansionMode;
  /**
   * Live attachment state of the conversation that is currently running (e.g. attachments that a
   * tool created in the same round and that are not persisted yet). When it matches a `chat`
   * attachment's conversation, it overrides the persisted attachments with the same id.
   */
  liveChatAttachments?: LiveChatAttachments;
}

/**
 * Parameters for deleting all comments of a case.
 */
export interface DeleteAllArgs {
  /**
   * The case ID to delete all attachments for
   */
  caseID: string;
}

/**
 * Parameters for deleting a file attachment.
 */
export interface BulkDeleteFileArgs {
  /**
   * The id of the case
   */
  caseId: string;
  /**
   * The ids of the file saved objects
   */
  fileIds: string[];
}

/**
 * Parameters for deleting multiple attachments of a case.
 */
export type BulkDeleteArgs = {
  /**
   * The id of the case
   */
  caseId: string;
  /**
   * Whether the attachments that the deleted types take along with them are removed too.
   * Defaults to true.
   */
  includeRelated?: boolean;
} & (
  | {
      /**
       * The saved object ids of the attachments to delete.
       */
      savedObjectIds: string[];
    }
  | {
      /**
       * The attachment type whose referenced ids are removed.
       */
      type: string;
      /**
       * The ids that attachments of `type` point at (alert ids, event ids, ...). An attachment
       * that references other ids too keeps them.
       */
      attachmentIds: string[];
    }
);

/**
 * Parameters for deleting a single attachment of a case.
 */
export interface DeleteArgs {
  /**
   * The case ID to delete an attachment from
   */
  caseID: string;
  /**
   * The attachment saved object id to delete
   */
  savedObjectId: string;
}

/**
 * Parameters for finding attachments of a case
 */
export interface FindAttachmentsArgs {
  /**
   * The case ID for finding associated attachments
   */
  caseID: string;
  /**
   * Optional parameters for filtering the returned attachments, including `type`
   */
  findQueryParams?: UnifiedAttachmentsFindQueryParams;
}

/**
 * Parameters for retrieving all attachments of a case
 */
export interface GetAllArgs {
  /**
   * The case ID to retrieve all attachments for
   */
  caseID: string;
}

export interface GetArgs {
  /**
   * The ID of the case to retrieve an attachment from
   */
  caseID: string;
  /**
   * The ID of the attachment to retrieve
   */
  savedObjectId: string;
}

export interface BulkGetArgs {
  caseID: string;
  /**
   * The saved object ids of the attachments
   */
  savedObjectIds: string[];
}

export interface GetAllDocumentsAttachedToCase {
  /**
   * The ID of the case to retrieve the alerts from
   */
  caseId: string;
  filter?: KueryNode;
  attachmentTypes?: AttachmentType[];
  /**
   * Extra unified attachment `type` values (e.g. `security.entity`) to include alongside
   * the alert/event types, so non-alert unified attachments participate in the query.
   */
  unifiedAttachmentTypes?: string[];
}

/**
 * Parameters for updating a single attachment
 */
export interface UpdateArgs {
  /**
   * The ID of the case that is associated with this attachment
   */
  caseID: string;
  /**
   * Unified payload. Public PATCH /comments converts first via
   * toUnifiedAttachmentPatchRequest.
   */
  updateRequest: UnifiedAttachmentPayload & { id: string; version: string };
}

export interface HapiReadableStream extends Readable {
  hapi: {
    filename: string;
    headers: Record<string, string>;
  };
}

/**
 * The arguments needed for attaching a file to a case.
 */
export interface AddFileArgs {
  /**
   * The case ID that this attachment will be associated with
   */
  caseId: string;
  /**
   * The file to upload
   */
  file: Readable;
  /**
   * The name of the file to upload
   */
  filename: string;
  /**
   * The mime type of the file to upload
   */
  mimeType?: string;
  /**
   * An observable that can be used to abort the upload at any time.
   */
  $abort?: ReplaySubject<unknown>;
}
