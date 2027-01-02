/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  hasSlackShortcode,
  replaceSlackEmoji,
  type SlackEmojiTable,
} from './src/replace_slack_emoji';
export { getLoadedSlackEmoji, loadSlackEmoji } from './src/load_slack_emoji';
