/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getLatestVersion, type AttachmentVersionRef } from '@kbn/agent-builder-common/attachments';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { generateXmlTree, type XmlNode } from '@kbn/agent-builder-genai-utils/tools/utils';

const OWN_ATTACHMENTS_NOTE = 'Use attachment_read(attachment_id) to access content.';
const PARENT_ATTACHMENTS_NOTE = `These attachments belong to the parent conversation and are read-only. Use ${internalTools.getParentAttachment}(attachment_id) to access content.`;

/**
 * Formats attachment metadata (id/type/version/estimated tokens/description) as XML.
 * Returns `''` for an empty list. `fromParent` marks them as a thread's parent's, read with the
 * parent read tool.
 */
export const formatAttachmentsMetadata = (
  attachmentRefs: AttachmentVersionRef[],
  attachmentStateManager: Pick<AttachmentStateManager, 'getAttachmentRecord'>,
  { fromParent = false }: { fromParent?: boolean } = {}
): string => {
  if (attachmentRefs.length === 0) {
    return '';
  }

  const attachmentElements: XmlNode[] = attachmentRefs.flatMap((attachmentRef) => {
    const attachment = attachmentStateManager.getAttachmentRecord(attachmentRef.attachment_id);
    if (!attachment) {
      return [];
    }
    const attachmentVersion =
      attachment.versions.find((aVer) => aVer.version === attachmentRef.version) ??
      getLatestVersion(attachment);
    if (!attachmentVersion) {
      return [];
    }

    return [
      {
        tagName: 'attachment',
        attributes: {
          attachment_id: attachment.id,
          type: attachment.type,
          operation: attachmentRef.operation,
          actor: attachmentRef.actor,
          version: attachmentVersion.version,
          estimated_tokens: attachmentVersion.estimated_tokens,
          description: attachment.description,
        },
      } satisfies XmlNode,
    ];
  });

  if (attachmentElements.length === 0) {
    return '';
  }

  return generateXmlTree(
    {
      tagName: 'attachments',
      attributes: {
        count: attachmentElements.length,
        ...(fromParent ? { source: 'parent_conversation' } : {}),
      },
      children: [
        {
          tagName: 'note',
          children: [fromParent ? PARENT_ATTACHMENTS_NOTE : OWN_ATTACHMENTS_NOTE],
        },
        ...attachmentElements,
      ],
    },
    { escapeContent: false }
  );
};
