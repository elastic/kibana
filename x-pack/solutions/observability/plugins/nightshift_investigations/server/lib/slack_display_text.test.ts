/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadSlackEmoji } from '@kbn/slack-emoji';
import { toSlackDisplayText, truncateAtWord } from './slack_display_text';

describe('toSlackDisplayText', () => {
  it('shows a Slack alert title with emoji and without the custom emoji', async () => {
    expect(
      toSlackDisplayText(
        ':cloud-analytics-alert-prod: | :large_orange_circle: | *Kibana ECH migration failed*',
        await loadSlackEmoji()
      )
    ).toBe('| 🟠 | Kibana ECH migration failed');
  });

  it('returns an empty string when the message is only custom emoji', async () => {
    expect(toSlackDisplayText(':party-parrot: :custom-thing:', await loadSlackEmoji())).toBe('');
  });
});

describe('truncateAtWord', () => {
  it('keeps text within the limit as is', () => {
    expect(truncateAtWord('Kibana ECH migration', 20)).toBe('Kibana ECH migration');
  });

  it('cuts at the last whole word that fits', () => {
    expect(truncateAtWord('Kibana ECH migration failed', 20)).toBe('Kibana ECH…');
  });

  it('keeps the last word when the cut falls right after it', () => {
    expect(truncateAtWord('Kibana ECH migration failed', 21)).toBe('Kibana ECH migration…');
  });

  it('cuts inside a single word longer than the limit without splitting an emoji', () => {
    expect(truncateAtWord('abcdefghij', 5)).toBe('abcd…');
    expect(truncateAtWord('abc🟠def', 5)).toBe('abc…');
  });
});
