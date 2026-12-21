/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toReadableText } from './readable_message_text';

const AGENT = '[@Elastic AI Agent](mention://elastic-ai-agent?kind=agent)';

describe('toReadableText', () => {
  it('turns a mention into its label', () => {
    expect(toReadableText(`${AGENT}, can you help?`)).toBe('@Elastic AI Agent, can you help?');
  });

  it('turns commands and attachment links into their labels', () => {
    expect(
      toReadableText('Run [/Summarize](skill://skill-1) on [my file.md](text://my%20file.md?id=1)')
    ).toBe('Run /Summarize on my file.md');
  });

  it('keeps a space before an attachment name linked right after the text', () => {
    expect(toReadableText('the graph.[a.md](text://a.md?id=1)')).toBe('the graph. a.md');
  });

  it('copies an attachment name with brackets from the link path', () => {
    expect(toReadableText('see [report1.pdf](binary://report%5B1%5D.pdf?id=1)')).toBe(
      'see report[1].pdf'
    );
  });

  it('keeps escaped brackets in a label readable', () => {
    expect(toReadableText('[@dashboard/a \\[b\\]](sml://entry-1)')).toBe('@dashboard/a [b]');
  });

  it('leaves ordinary links and text alone', () => {
    const text = 'See [docs](https://elastic.co), thanks';
    expect(toReadableText(text)).toBe(text);
  });
});
