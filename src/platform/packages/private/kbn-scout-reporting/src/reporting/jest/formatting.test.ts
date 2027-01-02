/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MAX_TEST_TITLE_LENGTH,
  sanitizeTestTitle,
  stripStackFrames,
  truncateTitle,
} from './formatting';

describe('stripStackFrames', () => {
  it('removes stack frames from an error rendered in a test title', () => {
    const title = [
      'maps EntitiesNotFoundError: Entities not found: [missing]',
      '    at /opt/buildkite-agent/builds/bk-agent-1/elastic/kibana-on-merge/kibana/x-pack/link.test.ts:12:5',
      '    at Object.<anonymous> (/opt/buildkite-agent/builds/bk-agent-1/elastic/kibana-on-merge/kibana/node_modules/jest-circus/build/index.js:1:1)',
    ].join('\n');

    expect(stripStackFrames(title)).toBe(
      'maps EntitiesNotFoundError: Entities not found: [missing]'
    );
  });

  it('leaves titles without stack frames unchanged', () => {
    const title = 'rejects {"name": "at least one"}\nwith a newline';

    expect(stripStackFrames(title)).toBe(title);
  });
});

describe('truncateTitle', () => {
  it('caps titles longer than the limit', () => {
    expect(truncateTitle('x'.repeat(MAX_TEST_TITLE_LENGTH + 10))).toHaveLength(
      MAX_TEST_TITLE_LENGTH
    );
  });

  it('leaves titles within the limit unchanged', () => {
    const title = 'x'.repeat(MAX_TEST_TITLE_LENGTH);

    expect(truncateTitle(title)).toBe(title);
  });
});

describe('sanitizeTestTitle', () => {
  it('strips stack frames before capping the length', () => {
    const message = 'x'.repeat(MAX_TEST_TITLE_LENGTH - 10);
    const title = `${message}\n    at /opt/buildkite-agent/builds/bk-agent-1/kibana/file.test.ts:1:1`;

    expect(sanitizeTestTitle(title)).toBe(message);
  });

  it('caps long titles', () => {
    expect(sanitizeTestTitle('x'.repeat(MAX_TEST_TITLE_LENGTH + 10))).toHaveLength(
      MAX_TEST_TITLE_LENGTH
    );
  });
});
