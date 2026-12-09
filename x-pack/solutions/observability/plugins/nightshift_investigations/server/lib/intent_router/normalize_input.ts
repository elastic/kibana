/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const MAX_NORMALIZED_INPUT_LENGTH = 2000;

// The Slack Relay appends the thread as `\n\n<slack-context>…</slack-context>` and escapes the
// tag inside quoted messages, so the first occurrence starts the appended block.
const RELAY_THREAD_CONTEXT = /\n\n<slack-context>[\s\S]*$/u;
// The Relay labels the app's own mention `@elastic`.
const APP_MENTION_LABEL = /(^|\s)@elastic\b/giu;
const USER_MENTION = /<@[A-Z0-9]+(?:\|[^>]*)?>/gu;
const SPECIAL_MENTION = /<!(?:here|channel|everyone)(?:\|[^>]*)?>/gu;
const SUBTEAM_MENTION = /<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/gu;
const LABELED_LINK = /<(?:https?|mailto):[^|>]+\|([^>]+)>/gu;
const BARE_LINK = /<((?:https?|mailto):[^|>]+)>/gu;

/**
 * Reduces a Slack mention to the text every decider classifies: no mention tokens, links as
 * their labels, no thread context appended by the Relay, collapsed whitespace, bounded length.
 */
export const normalizeInput = (raw: string): string =>
  raw
    .replace(RELAY_THREAD_CONTEXT, '')
    .replace(USER_MENTION, ' ')
    .replace(SPECIAL_MENTION, ' ')
    .replace(SUBTEAM_MENTION, (_match, label: string | undefined) => (label ? ` ${label} ` : ' '))
    .replace(APP_MENTION_LABEL, '$1')
    .replace(LABELED_LINK, '$1')
    .replace(BARE_LINK, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_NORMALIZED_INPUT_LENGTH);
