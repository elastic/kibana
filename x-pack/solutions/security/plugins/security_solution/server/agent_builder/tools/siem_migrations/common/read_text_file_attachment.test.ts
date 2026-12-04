/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AttachmentType,
  type TextFileAttachmentData,
  type VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import type {
  AttachmentSnapshot,
  AttachmentStateManager,
} from '@kbn/agent-builder-server/attachments';
import { createToolHandlerContext, createToolTestMocks } from '../../../__mocks__/test_helpers';
import { readTextFileAttachment } from './read_text_file_attachment';

const ATTACHMENT_ID = 'att-1';

const FILE_DATA: TextFileAttachmentData = {
  file_id: 'file-1',
  name: 'rules.json',
  mime_type: 'application/json',
  size: 42,
};

const textFileSnapshot = (data: TextFileAttachmentData = FILE_DATA): AttachmentSnapshot => ({
  id: ATTACHMENT_ID,
  version: 1,
  type: AttachmentType.textFile,
  data: { version: 1, data, created_at: '2026-01-01T00:00:00.000Z', content_hash: 'hash' },
});

const textFileRecord = ({ active = true }: { active?: boolean } = {}): VersionedAttachment => ({
  id: ATTACHMENT_ID,
  type: AttachmentType.textFile,
  versions: [],
  current_version: 1,
  active,
});

describe('readTextFileAttachment', () => {
  const { mockRequest, mockEsClient, mockLogger } = createToolTestMocks();
  let mockAttachments: jest.Mocked<AttachmentStateManager>;
  const context = { request: mockRequest, spaceId: 'default' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAttachments = createToolHandlerContext(mockRequest, mockEsClient, mockLogger)
      .attachments as jest.Mocked<AttachmentStateManager>;
    mockAttachments.getAttachmentRecord.mockReturnValue(textFileRecord());
    mockAttachments.get.mockReturnValue(textFileSnapshot());
    mockAttachments.readContent.mockResolvedValue('file content');
  });

  const readFile = () =>
    readTextFileAttachment(mockAttachments, ATTACHMENT_ID, context, {
      expectedMimeType: 'application/json',
      expectedText: 'a JSON file',
    });

  it('should return the content of a matching text file', async () => {
    const result = await readFile();

    expect(result).toEqual({ ok: true, content: 'file content', fileName: 'rules.json' });
    expect(mockAttachments.readContent).toHaveBeenCalledWith(ATTACHMENT_ID, context);
  });

  it('should refuse an attachment that is not an uploaded file', async () => {
    mockAttachments.get.mockReturnValue({ ...textFileSnapshot(), type: AttachmentType.text });

    const result = await readFile();

    expect(result).toEqual({ ok: false, error: `No uploaded file with id ${ATTACHMENT_ID}` });
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
  });

  it('should refuse a removed file', async () => {
    mockAttachments.getAttachmentRecord.mockReturnValue(textFileRecord({ active: false }));

    const result = await readFile();

    expect(result).toEqual({ ok: false, error: `No uploaded file with id ${ATTACHMENT_ID}` });
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
  });

  it('should refuse a file of another type without downloading it', async () => {
    mockAttachments.get.mockReturnValue(
      textFileSnapshot({ ...FILE_DATA, name: 'rules.txt', mime_type: 'text/plain' })
    );

    const result = await readFile();

    expect(result).toEqual({ ok: false, error: 'rules.txt is not a JSON file.' });
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
  });

  it('should report a read failure with the file name', async () => {
    mockAttachments.readContent.mockRejectedValue(new Error('download failed'));

    const result = await readFile();

    expect(result).toEqual({ ok: false, error: 'Failed to read rules.json: download failed' });
  });
});
