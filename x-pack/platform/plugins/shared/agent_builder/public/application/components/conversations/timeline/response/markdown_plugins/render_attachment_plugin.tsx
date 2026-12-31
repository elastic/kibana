/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
  ScreenContextAttachmentData,
} from '@kbn/agent-builder-common/attachments';
import {
  renderAttachmentElement,
  type RenderAttachmentElementAttributes,
} from '@kbn/agent-builder-common/tools/custom_rendering';
import type { AttachmentsService } from '../../../../../../services';
import type { ThreadParentAttachments } from '../../../../../hooks/threads/use_thread';
import { createTagParser } from './utils';
import { InlineAttachmentWithActions } from '../attachments/inline_attachment_with_actions';
import { AttachmentLoadingSkeleton } from '../attachments/attachment_loading_skeleton';
import { AttachmentUnavailable } from '../attachments/attachment_unavailable';
import { toInlineAttachment } from '../attachments/to_inline_attachment_props';

interface ResolveAttachmentVersionParams {
  explicitVersion: string | number | undefined;
  attachmentId: string;
  attachmentRefs: AttachmentVersionRef[] | undefined;
  attachment: VersionedAttachment;
}

/**
 * Resolves the version to use for an attachment.
 * Priority:
 * 1. Explicit version from tag attributes
 * 2. Version from cumulative attachment refs (highest version seen up to this round)
 * 3. Latest available version as fallback
 */
export const resolveAttachmentVersion = ({
  explicitVersion,
  attachmentId,
  attachmentRefs,
  attachment,
}: ResolveAttachmentVersionParams): number | undefined => {
  if (explicitVersion !== undefined) {
    const parsed =
      typeof explicitVersion === 'string' ? Number.parseInt(explicitVersion, 10) : explicitVersion;
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  const ref = attachmentRefs?.find((r) => r.attachment_id === attachmentId);
  if (ref) {
    return ref.version;
  }

  // Final fallback: use the latest version
  return attachment.versions.at(-1)?.version;
};

/**
 * Parser for <render_attachment> tags in markdown.
 * Converts HTML/text nodes containing render_attachment tags into structured AST nodes.
 */
export const renderAttachmentTagParser = createTagParser({
  tagName: renderAttachmentElement.tagName,
  getAttributes: (value, extractAttr) => ({
    attachmentId: extractAttr(value, renderAttachmentElement.attributes.attachmentId),
    version: extractAttr(value, renderAttachmentElement.attributes.version),
  }),
  createNode: (attributes, position) => ({
    type: renderAttachmentElement.tagName,
    attachmentId: attributes.attachmentId,
    version: attributes.version,
    position,
  }),
});

export interface RenderAttachmentProps extends RenderAttachmentElementAttributes {
  attachmentsService: AttachmentsService;
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  parentAttachments?: ThreadParentAttachments;
  /** True while the conversation's attachments may still arrive, so a missing id shows as loading. */
  isLoadingAttachments?: boolean;
  isSidebar: boolean;
  isStreaming: boolean;
  readOnly?: boolean;
  screenContext?: ScreenContextAttachmentData;
}

/**
 * Renders one <render_attachment> tag. Everything it reads comes in as props, so the component
 * type never changes and an attachment keeps its state when the conversation refetches.
 */
export const RenderAttachment = ({
  attachmentId,
  version: explicitVersion,
  attachmentsService,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  parentAttachments,
  isLoadingAttachments = false,
  isSidebar,
  isStreaming,
  readOnly,
  screenContext,
}: RenderAttachmentProps) => {
  if (!attachmentId || !conversationId) {
    return null;
  }

  const ownAttachment = conversationAttachments?.find((att) => att.id === attachmentId);

  const parentAttachment = ownAttachment
    ? undefined
    : parentAttachments?.attachments.find((att) => att.id === attachmentId);
  const attachment = ownAttachment ?? parentAttachment;
  const owningConversationId =
    parentAttachment && parentAttachments ? parentAttachments.conversationId : conversationId;

  if (isStreaming) {
    return <AttachmentLoadingSkeleton />;
  }

  if (!attachment) {
    const isStillLoading = isLoadingAttachments || Boolean(parentAttachments?.isLoading);
    return isStillLoading ? <AttachmentLoadingSkeleton /> : <AttachmentUnavailable />;
  }

  const versionToUse = resolveAttachmentVersion({
    explicitVersion,
    attachmentId,
    attachmentRefs,
    attachment,
  });

  if (versionToUse === undefined) {
    return null;
  }

  const inlineAttachment = toInlineAttachment(attachment, versionToUse);

  if (!inlineAttachment) {
    return null;
  }

  return (
    <InlineAttachmentWithActions
      attachment={inlineAttachment}
      conversationId={owningConversationId}
      attachmentsService={attachmentsService}
      isSidebar={isSidebar}
      screenContext={screenContext}
      readOnly={readOnly || Boolean(parentAttachment)}
    />
  );
};
