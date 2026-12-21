/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pageContextAttachmentType, formatPageContext } from './page_context_attachment_type';

describe('pageContextAttachmentType', () => {
  it('rejects a url that is not http or https', () => {
    expect(
      pageContextAttachmentType.validate({ nightshiftUrl: 'ftp://k/app/nightshift' })
    ).toMatchObject({ valid: false });
    expect(pageContextAttachmentType.validate({ nightshiftUrl: 'not a url' })).toMatchObject({
      valid: false,
    });
  });

  it('rejects a missing or oversized url', () => {
    expect(pageContextAttachmentType.validate({})).toMatchObject({ valid: false });
    expect(pageContextAttachmentType.validate({ nightshiftUrl: 'a'.repeat(2049) })).toMatchObject({
      valid: false,
    });
    expect(
      pageContextAttachmentType.validate({ nightshiftUrl: 'http://k/app/nightshift' })
    ).toEqual({ valid: true, data: { nightshiftUrl: 'http://k/app/nightshift' } });
  });

  it('keeps the Nightshift link and the investigation instruction in the guidance', () => {
    const text = formatPageContext({ nightshiftUrl: 'http://k/app/nightshift' });
    expect(text).toContain('http://k/app/nightshift');
    expect(text).toContain('start an investigation');
  });
});
