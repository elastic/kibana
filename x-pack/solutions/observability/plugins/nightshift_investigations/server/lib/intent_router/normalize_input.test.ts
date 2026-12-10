/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_NORMALIZED_INPUT_LENGTH, normalizeInput } from './normalize_input';

describe('normalizeInput', () => {
  it.each([
    ['the app label the Relay writes', '@elastic why is checkout slow?', 'why is checkout slow?'],
    ['raw user and special mentions', '<@U07ABC|dana> <!here> look into this', 'look into this'],
    [
      'links as their labels',
      'see <https://status.example.com/i/7|incident 7> and <https://x.example.com>',
      'see incident 7 and https://x.example.com',
    ],
    [
      'the thread context the Relay appends',
      'thoughts?\n\n<slack-context>\nChannel: C1\n[bot] Alerts: checkout-latency fired\n</slack-context>',
      'thoughts?',
    ],
    ['an email address that is not the app label', 'mail ops@elastic.co', 'mail ops@elastic.co'],
  ])('removes %s', (_label, raw, expected) => {
    expect(normalizeInput(raw)).toBe(expected);
  });

  it('caps the length', () => {
    expect(normalizeInput('a'.repeat(MAX_NORMALIZED_INPUT_LENGTH + 10))).toHaveLength(
      MAX_NORMALIZED_INPUT_LENGTH
    );
  });
});
