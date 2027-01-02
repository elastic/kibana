/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The release of iamcal/emoji-data, the dataset Slack's emoji shortcodes come from, that
 * `slack_emoji.json` is generated from, and the commit its tag points to. The table is downloaded
 * by commit, which cannot be moved the way a tag can. Renovate updates both when a new release is
 * out, and CI's `slack_emoji_table.sh` quick check regenerates the table and commits it to that
 * pull request. Without CI, regenerate it with
 * `node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js`.
 */
// renovate: datasource=github-tags depName=iamcal/emoji-data
export const EMOJI_DATA_VERSION = 'v16.0.0';
export const EMOJI_DATA_COMMIT = '2771d0b1b3af25c069086e68e38f901c3dda8bdf';
