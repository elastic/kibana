/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { replaceSlackEmoji, toSlackDisplayText, truncateAtWord } from './slack_display_text';

describe('replaceSlackEmoji', () => {
  it('replaces standard shortcodes with their emoji', () => {
    expect(replaceSlackEmoji(':large_orange_circle: deploy :white_check_mark:')).toBe(
      '🟠 deploy ✅'
    );
  });

  it('drops custom workspace emoji, which have no Unicode form', () => {
    expect(replaceSlackEmoji(':cloud-analytics-alert-prod: failed')).toBe(' failed');
  });

  it('replaces a run of shortcodes, such as an emoji and its skin tone', () => {
    expect(replaceSlackEmoji('nice :thumbsup::skin-tone-2:')).toBe('nice 👍🏻');
  });

  it('leaves colons between letters or digits alone', () => {
    expect(replaceSlackEmoji('at 10:30:45 on node:fire:1')).toBe('at 10:30:45 on node:fire:1');
  });

  it('leaves shortcodes inside code spans as written', () => {
    expect(replaceSlackEmoji('run `:fire:` or ```:x:``` :fire:')).toBe(
      'run `:fire:` or ```:x:``` 🔥'
    );
  });

  it('does not read object prototype keys as emoji', () => {
    expect(replaceSlackEmoji(':constructor: :tostring:')).toBe(' ');
  });
});

describe('toSlackDisplayText', () => {
  it('shows a Slack alert title with emoji and without the custom emoji', () => {
    expect(
      toSlackDisplayText(
        ':cloud-analytics-alert-prod: | :large_orange_circle: | *Kibana ECH migration failed*'
      )
    ).toBe('| 🟠 | Kibana ECH migration failed');
  });

  it('returns an empty string when the message is only custom emoji', () => {
    expect(toSlackDisplayText(':party-parrot: :custom-thing:')).toBe('');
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
