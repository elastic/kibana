/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Regenerates src/slack_emoji.json from the iamcal/emoji-data release pinned in
 * src/emoji_data_version.ts.
 * Usage: node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js
 */

require('@kbn/setup-node-env');
require('./generate_slack_emoji_cli');
