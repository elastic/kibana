/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMOJI_DATA_COMMIT, EMOJI_DATA_VERSION } from './emoji_data_version';
import slackEmoji from './slack_emoji.json';

const REGENERATE =
  'node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js';

describe('slack_emoji.json', () => {
  it('is generated from the pinned iamcal/emoji-data release', () => {
    const { version, commit } = slackEmoji;
    if (version !== EMOJI_DATA_VERSION || commit !== EMOJI_DATA_COMMIT) {
      throw new Error(
        `slack_emoji.json was generated from iamcal/emoji-data ${version} (${commit}), but ${EMOJI_DATA_VERSION} (${EMOJI_DATA_COMMIT}) is pinned. CI regenerates it on pull requests; to do it yourself, run: ${REGENERATE}`
      );
    }
  });

  it('maps Slack shortcode names to emoji', () => {
    const { emoji } = slackEmoji;
    expect(emoji).toMatchObject({
      large_orange_circle: '🟠',
      white_check_mark: '✅',
      rotating_light: '🚨',
      thumbsup: '👍',
      '+1': '👍',
      'skin-tone-2': '🏻',
      melting_face: '🫠',
    });
  });
});
