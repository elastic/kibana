/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The release of iamcal/emoji-data, the dataset Slack's emoji shortcodes come from, that
 * `slack_emoji.json` is generated from. Renovate opens a pull request when a new release is out,
 * and CI's `slack_emoji_table.sh` quick check regenerates the table and commits it to that pull
 * request. Without CI, regenerate it with
 * `node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/generate_slack_emoji.js`.
 */
// renovate: datasource=github-tags depName=iamcal/emoji-data
export const EMOJI_DATA_VERSION = 'v16.0.0';
