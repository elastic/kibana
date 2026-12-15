/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fileAttachmentType } from './file';
import { FileAttachmentPayloadSchema } from '../../../common/types/domain/attachment/file/v2';
import { FILE_ATTACHMENT_TYPE } from '../../../common/constants/attachments';

describe('fileAttachmentType', () => {
  it('registers with the unified registry using the v2 zod payload schema', () => {
    expect(fileAttachmentType.id).toBe(FILE_ATTACHMENT_TYPE);
    expect(fileAttachmentType.schema).toBe(FileAttachmentPayloadSchema);
  });
});
