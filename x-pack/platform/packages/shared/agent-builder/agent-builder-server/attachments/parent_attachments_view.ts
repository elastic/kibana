/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type {
  AttachmentStateManager,
  CreateAttachmentStateManagerOptions,
} from './attachment_state_manager';
import { createAttachmentStateManager } from './attachment_state_manager';

/** The attachments of a thread's parent conversation: reads only, so a thread can never write them. */
export type ParentAttachmentsView = Pick<
  AttachmentStateManager,
  'get' | 'getAttachmentRecord' | 'getActive' | 'getDiff'
>;

/** Builds the read-only view a thread run gets over its parent's attachments. */
export const createParentAttachmentsView = (
  attachments: VersionedAttachment[],
  options: CreateAttachmentStateManagerOptions
): ParentAttachmentsView => {
  const manager = createAttachmentStateManager(attachments, options);

  return {
    get: (id, { version } = {}) => manager.get(id, { version }),
    getAttachmentRecord: (id) => manager.getAttachmentRecord(id),
    getActive: () => manager.getActive(),
    getDiff: (id, fromVersion, toVersion) => manager.getDiff(id, fromVersion, toVersion),
  };
};
