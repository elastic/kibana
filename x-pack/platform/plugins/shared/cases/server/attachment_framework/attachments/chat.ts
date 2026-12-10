/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatAttachmentPayloadSchema } from '../../../common/types/domain/attachment/chat/v2';
import { CHAT_ATTACHMENT_TYPE } from '../../../common/constants/attachments';
import type { UnifiedAttachmentTypeSetup } from '../types';

export const chatAttachmentType: UnifiedAttachmentTypeSetup = {
  id: CHAT_ATTACHMENT_TYPE,
  schema: ChatAttachmentPayloadSchema,
};
