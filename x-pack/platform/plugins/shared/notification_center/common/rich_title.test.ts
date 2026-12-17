/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bold, richTitle } from './rich_title';
import { notificationWriteSchema } from './notification_schema';

describe('richTitle', () => {
  it('builds a plain title and styled segments', () => {
    expect(richTitle`assigned you to a case ${bold('Phishing')} today`).toEqual({
      title: 'assigned you to a case Phishing today',
      title_segments: [
        { text: 'assigned you to a case ' },
        { text: 'Phishing', style: 'bold' },
        { text: ' today' },
      ],
    });
  });

  it('omits segments when nothing is styled', () => {
    expect(richTitle`plain ${'value'}`).toEqual({ title: 'plain value' });
  });
});

describe('title_segments validation', () => {
  const base = {
    notification_id: 'id',
    namespace: 'cases',
    type: 'x',
    title: 'a b',
  };
  it('rejects segments that do not join to the title', () => {
    const result = notificationWriteSchema.safeParse({
      ...base,
      title_segments: [{ text: 'a' }, { text: 'c', style: 'bold' }],
    });
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error('expected title_segments validation to fail');
    }
    expect(JSON.stringify(result.error.issues)).toContain('title_segments');
  });
});
