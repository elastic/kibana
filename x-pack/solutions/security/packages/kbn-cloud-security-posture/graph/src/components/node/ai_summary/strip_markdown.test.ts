/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stripMarkdown } from './strip_markdown';

describe('stripMarkdown', () => {
  it('returns plain text untouched', () => {
    expect(stripMarkdown('CORP\\jdoe_admin is critical risk, up 31.0.')).toBe(
      'CORP\\jdoe_admin is critical risk, up 31.0.'
    );
  });

  it('removes inline code backticks', () => {
    expect(stripMarkdown('Risk is `Extreme Impact` today')).toBe('Risk is Extreme Impact today');
  });

  it('removes bold markers', () => {
    expect(stripMarkdown('A **critical** and __severe__ issue')).toBe(
      'A critical and severe issue'
    );
  });

  it('removes emphasis markers', () => {
    expect(stripMarkdown('An *important* and _notable_ change')).toBe(
      'An important and notable change'
    );
  });

  it('keeps snake_case words, ids and arithmetic asterisks', () => {
    const text = 'user_name logged in as host_a_b via _internal_id and 2 * 3 * 4 times';
    expect(stripMarkdown(text)).toBe(text);
  });

  it('keeps underscores and asterisks inside inline code contents', () => {
    expect(stripMarkdown('Ran `rm *.log_old_*` once')).toBe('Ran rm *.log_old_* once');
  });

  it('replaces links with their label', () => {
    expect(stripMarkdown('See [the alert](https://example.com/a?b=1) now')).toBe(
      'See the alert now'
    );
  });

  it('replaces images with their alt text', () => {
    expect(stripMarkdown('Chart ![risk trend](https://example.com/c.png) here')).toBe(
      'Chart risk trend here'
    );
  });

  it('removes heading markers', () => {
    expect(stripMarkdown('## Overview\nBody')).toBe('Overview\nBody');
  });

  it('removes bullet and numbered list markers', () => {
    expect(stripMarkdown('- one\n* two\n+ three\n1. four\n2) five')).toBe(
      'one\ntwo\nthree\nfour\nfive'
    );
  });

  it('removes blockquote markers', () => {
    expect(stripMarkdown('> quoted')).toBe('quoted');
  });

  it('removes code fences and keeps their content', () => {
    expect(stripMarkdown('Before\n```json\n{"a": 1}\n```\nAfter')).toBe('Before\n{"a": 1}\nAfter');
  });

  it('handles several markers in one text', () => {
    expect(
      stripMarkdown('# Summary\n- **Host** `web_01` is [critical](https://x.y)\n- _done_')
    ).toBe('Summary\nHost web_01 is critical\ndone');
  });

  it('returns an empty string for an empty input', () => {
    expect(stripMarkdown('')).toBe('');
  });
});
