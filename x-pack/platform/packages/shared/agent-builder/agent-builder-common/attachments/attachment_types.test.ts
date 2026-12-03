/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_TEXT_FILE_BYTES,
  getCanonicalTextFileMime,
  getTextFileExtension,
  textFileAttachmentDataSchema,
} from './attachment_types';

const validData = {
  file_id: 'file-abc',
  name: 'rules.json',
  mime_type: 'application/json',
  size: 1024,
};

describe('textFileAttachmentDataSchema', () => {
  it('should accept rules.json under 10 MB', () => {
    const result = textFileAttachmentDataSchema.safeParse(validData);
    expect(result.success).toBe(true);
  });

  it('should reject names containing a path separator', () => {
    for (const name of ['../rules.json', 'a/rules.json', 'a\\rules.json']) {
      const result = textFileAttachmentDataSchema.safeParse({ ...validData, name });
      expect(result.success).toBe(false);
    }
  });

  it('should reject an unsupported extension', () => {
    for (const name of ['rules.csv', 'rules.exe']) {
      const result = textFileAttachmentDataSchema.safeParse({ ...validData, name });
      expect(result.success).toBe(false);
    }
  });

  it('should accept config.yaml as application/yaml', () => {
    const result = textFileAttachmentDataSchema.safeParse({ ...validData, name: 'config.yaml' });
    expect(result.success).toBe(true);
    expect(getCanonicalTextFileMime('config.yaml')).toBe('application/yaml');
  });

  it('should reject config.yml', () => {
    const result = textFileAttachmentDataSchema.safeParse({ ...validData, name: 'config.yml' });
    expect(result.success).toBe(false);
  });

  it('should reject files above 10 MB', () => {
    const result = textFileAttachmentDataSchema.safeParse({
      ...validData,
      size: MAX_TEXT_FILE_BYTES + 1,
    });
    expect(result.success).toBe(false);
  });

  it('should map .NDJSON to application/x-ndjson regardless of case', () => {
    expect(getTextFileExtension('events.NDJSON')).toBe('ndjson');
    expect(getCanonicalTextFileMime('events.NDJSON')).toBe('application/x-ndjson');
  });
});
