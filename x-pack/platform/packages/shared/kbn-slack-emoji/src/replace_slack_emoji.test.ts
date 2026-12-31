/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasSlackShortcode, replaceSlackEmoji } from './replace_slack_emoji';
import { getLoadedSlackEmoji, loadSlackEmoji } from './load_slack_emoji';

describe('replaceSlackEmoji', () => {
  const table = new Map([
    ['large_orange_circle', '🟠'],
    ['white_check_mark', '✅'],
    ['thumbsup', '👍'],
    ['skin-tone-2', '🏻'],
    ['fire', '🔥'],
    ['female-technologist', '👩\u200D💻'],
    ['skin-tone-4', '🏽'],
    ['v', '✌\uFE0F'],
  ]);

  it('replaces standard shortcodes with their emoji', () => {
    expect(replaceSlackEmoji(':large_orange_circle: deploy :white_check_mark:', table)).toBe(
      '🟠 deploy ✅'
    );
  });

  it('drops names the table does not have, such as custom workspace emoji', () => {
    expect(replaceSlackEmoji(':cloud-analytics-alert-prod: failed', table)).toBe('failed');
  });

  it('replaces a run of shortcodes, such as an emoji and its skin tone', () => {
    expect(replaceSlackEmoji('nice :thumbsup::skin-tone-2:', table)).toBe('nice 👍🏻');
  });

  it('puts a skin tone on the person in a joined emoji, not after it', () => {
    expect(replaceSlackEmoji(':female-technologist::skin-tone-4:', table)).toBe('👩🏽\u200D💻');
    expect(replaceSlackEmoji(':v::skin-tone-4:', table)).toBe('✌🏽');
  });

  it('drops a skin tone after a dropped name or after another tone', () => {
    expect(replaceSlackEmoji(':custom::skin-tone-4: x', table)).toBe('x');
    expect(replaceSlackEmoji(':thumbsup::skin-tone-2::skin-tone-4:', table)).toBe('👍🏻');
  });

  it('leaves colons between letters or digits alone', () => {
    expect(replaceSlackEmoji('at 10:30:45 on node:fire:1', table)).toBe(
      'at 10:30:45 on node:fire:1'
    );
  });

  it('leaves shortcodes inside code spans as written', () => {
    expect(replaceSlackEmoji('run `:fire:` or ```:x:``` :fire:', table)).toBe(
      'run `:fire:` or ```:x:``` 🔥'
    );
  });

  it('drops every shortcode with an empty table, leaving no gaps', () => {
    expect(replaceSlackEmoji(':fire: | :custom: | Kibana', new Map())).toBe('| | Kibana');
  });
});

describe('hasSlackShortcode', () => {
  it('finds a shortcode outside code spans', () => {
    expect(hasSlackShortcode(':large_orange_circle: | Kibana')).toBe(true);
    expect(hasSlackShortcode('run `:fire:` at 10:30:45')).toBe(false);
  });

  it('gives the same answer when called repeatedly', () => {
    expect([1, 2, 3].map(() => hasSlackShortcode('deploy :fire:'))).toEqual([true, true, true]);
  });
});

describe('loadSlackEmoji', () => {
  it('loads the generated table once', async () => {
    expect(getLoadedSlackEmoji()).toBeUndefined();
    const table = await loadSlackEmoji();
    expect(getLoadedSlackEmoji()).toBe(table);
    expect(table.get('large_orange_circle')).toBe('🟠');
    expect(table.get('constructor')).toBeUndefined();
    await expect(loadSlackEmoji()).resolves.toBe(table);
  });
});
