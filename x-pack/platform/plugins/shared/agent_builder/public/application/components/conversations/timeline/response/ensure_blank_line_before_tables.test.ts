/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ensureBlankLineBeforeTables } from './ensure_blank_line_before_tables';

const table = '| PR | Title |\n|---|---|\n| a | b |';

describe('ensureBlankLineBeforeTables', () => {
  it('adds a blank line between a paragraph and a table', () => {
    expect(ensureBlankLineBeforeTables(`Open (3)\n${table}`)).toBe(`Open (3)\n\n${table}`);
  });

  it('adds a blank line after bold text and headings', () => {
    expect(ensureBlankLineBeforeTables(`**Open (3)**\n${table}`)).toBe(`**Open (3)**\n\n${table}`);
    expect(ensureBlankLineBeforeTables(`## Open\n${table}`)).toBe(`## Open\n\n${table}`);
  });

  it('supports aligned delimiter rows and tables without outer pipes', () => {
    const aligned = '| a | b |\n|:--|--:|\n| 1 | 2 |';
    const bare = 'a | b\n--- | ---\n1 | 2';

    expect(ensureBlankLineBeforeTables(`Text\n${aligned}`)).toBe(`Text\n\n${aligned}`);
    expect(ensureBlankLineBeforeTables(`Text\n${bare}`)).toBe(`Text\n\n${bare}`);
  });

  it('leaves content that already has a blank line unchanged', () => {
    const content = `Open (3)\n\n${table}`;
    expect(ensureBlankLineBeforeTables(content)).toBe(content);
  });

  it('leaves a table at the start of the content unchanged', () => {
    expect(ensureBlankLineBeforeTables(table)).toBe(table);
  });

  it('does not touch the rows of a table', () => {
    const content = `Text\n\n${table}\n| c | d |\nAfter`;
    expect(ensureBlankLineBeforeTables(content)).toBe(content);
  });

  it('handles several tables', () => {
    expect(ensureBlankLineBeforeTables(`A\n${table}\n\nB\n${table}`)).toBe(
      `A\n\n${table}\n\nB\n\n${table}`
    );
  });

  it('does not touch fenced code blocks', () => {
    const fenced = `\`\`\`md\nText\n${table}\n\`\`\``;
    expect(ensureBlankLineBeforeTables(fenced)).toBe(fenced);

    const tilde = `~~~\nText\n${table}\n~~~`;
    expect(ensureBlankLineBeforeTables(tilde)).toBe(tilde);
  });

  it('resumes after a fenced code block closes', () => {
    expect(ensureBlankLineBeforeTables(`\`\`\`\ncode\n\`\`\`\nText\n${table}`)).toBe(
      `\`\`\`\ncode\n\`\`\`\nText\n\n${table}`
    );
  });

  it('adds a blank line after a text line that contains a pipe', () => {
    expect(ensureBlankLineBeforeTables(`Name | Value\n${table}`)).toBe(`Name | Value\n\n${table}`);
  });

  it('ignores text with pipes that is not a table', () => {
    const content = 'a | b\nplain line\n---';
    expect(ensureBlankLineBeforeTables(content)).toBe(content);
  });

  it('keeps an incomplete table that is still streaming as is', () => {
    const content = 'Open (3)\n| PR | Title |';
    expect(ensureBlankLineBeforeTables(content)).toBe(content);
  });

  it('returns content without pipes unchanged', () => {
    expect(ensureBlankLineBeforeTables('Hello\nworld')).toBe('Hello\nworld');
  });
});
