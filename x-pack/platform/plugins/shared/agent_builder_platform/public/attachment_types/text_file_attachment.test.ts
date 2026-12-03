/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { textFileAttachmentDefinition } from './text_file_attachment';

const makeAttachment = (name: string) => ({
  id: 'att-1',
  type: 'text_file',
  data: { file_id: 'file-1', name, mime_type: 'application/json', size: 42 },
});

describe('textFileAttachmentDefinition', () => {
  it('should use the file name as the label', () => {
    expect(textFileAttachmentDefinition.getLabel(makeAttachment('rules.json'))).toBe('rules.json');
  });

  it('should render with the document icon', () => {
    expect(textFileAttachmentDefinition.getIcon?.()).toBe('document');
  });

  it('should not provide a thumbnail', () => {
    expect(textFileAttachmentDefinition.getThumbnail).toBeUndefined();
  });
});
