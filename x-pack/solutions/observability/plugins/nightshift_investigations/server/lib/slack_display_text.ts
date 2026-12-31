/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSlackPlainText } from '@kbn/connector-specs';
import slackEmoji from './slack_emoji/slack_emoji.json';

/** Standard emoji by the shortcode name Slack uses, such as `large_orange_circle`. */
const EMOJI_BY_NAME: ReadonlyMap<string, string> = new Map(Object.entries(slackEmoji.emoji));

/**
 * Code spans, left as written, or a run of shortcodes such as `:thumbsup::skin-tone-2:`. A run
 * stands apart from letters and digits on both sides, so `10:30:45` or `a:b:c` is not one.
 */
const SHORTCODE_RUN =
  /(```[\s\S]*?```|`[^`\n]+`)|(?<![\p{L}\p{N}])((?::[a-z0-9_+'-]{1,100}:)+)(?![\p{L}\p{N}])/gu;
const SHORTCODE = /:([^:]+):/g;

const ELLIPSIS = '…';

/**
 * Replaces Slack emoji shortcodes with their emoji. Custom workspace emoji have no Unicode form
 * and their images are not available here, so they are dropped rather than shown as raw text.
 */
export const replaceSlackEmoji = (text: string): string =>
  text.replace(SHORTCODE_RUN, (match, code: string | undefined, run: string | undefined) =>
    code !== undefined || run === undefined
      ? match
      : run.replace(SHORTCODE, (_, name: string) => EMOJI_BY_NAME.get(name) ?? '')
  );

/** Slack message text as one readable line, with emoji in place of their shortcodes. */
export const toSlackDisplayText = (text: string | undefined): string =>
  replaceSlackEmoji(toSlackPlainText(text)).replace(/\s+/g, ' ').trim();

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
