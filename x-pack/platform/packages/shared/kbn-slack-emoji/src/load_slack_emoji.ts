/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackEmojiTable } from './replace_slack_emoji';

let loading: Promise<SlackEmojiTable> | undefined;

/**
 * Loads the Slack emoji table once. It is imported on demand, so a browser bundle only downloads
 * it when a page has a shortcode to replace. A failed load is retried on the next call.
 */
export const loadSlackEmoji = (): Promise<SlackEmojiTable> => {
  loading ??= import('./slack_emoji.json').then(
    ({ default: { emoji } }): SlackEmojiTable => new Map(Object.entries(emoji)),
    (error: unknown) => {
      loading = undefined;
      throw error;
    }
  );
  return loading;
};
