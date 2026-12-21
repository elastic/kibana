/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FileAttachmentPayloadSchema } from '../../../common/types/domain/attachment/file/v2';
import type { UnifiedAttachmentTypeSetup } from '../types';
import { FILE_ATTACHMENT_TYPE } from '../../../common/constants/attachments';

export const fileAttachmentType: UnifiedAttachmentTypeSetup = {
  id: FILE_ATTACHMENT_TYPE,
  schema: FileAttachmentPayloadSchema,
  // File attachments reference uploaded files by id and depend on the file SO
  // having been created out-of-band by the file upload flow. Workflow authors
  // cannot produce that id (or its `metadata.files[*]` mime/extension trio)
  // from YAML, so file is excluded from workflow steps.
  workflowSchema: false,
};
