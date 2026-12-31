/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSlackPlainText } from '@kbn/connector-specs';
import { replaceSlackEmoji, type SlackEmojiTable } from '@kbn/slack-emoji';

const ELLIPSIS = '…';

/** Slack message text as one readable line, with emoji in place of their shortcodes. */
export const toSlackDisplayText = (text: string | undefined, emoji: SlackEmojiTable): string =>
  replaceSlackEmoji(toSlackPlainText(text), emoji).replace(/\s+/g, ' ').trim();

/** Cuts `text` to at most `maxLength` characters, ending on a whole word followed by an ellipsis. */
export const truncateAtWord = (text: string, maxLength: number): string => {
  if (text.length <= maxLength) {
    return text;
  }
  const kept = text.slice(0, maxLength - ELLIPSIS.length);
  const endsOnWord = /\s/.test(text.charAt(kept.length));
  const lastSpace = kept.search(/\s\S*$/);
  if (endsOnWord || lastSpace > 0) {
    return `${(endsOnWord ? kept : kept.slice(0, lastSpace)).trimEnd()}${ELLIPSIS}`;
  }
  // One word longer than the limit: cut inside it, but not between the halves of an emoji.
  return `${kept.replace(/[\uD800-\uDBFF]$/, '')}${ELLIPSIS}`;
};
