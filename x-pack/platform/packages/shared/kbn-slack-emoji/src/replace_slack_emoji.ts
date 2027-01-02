/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Standard emoji by the shortcode name Slack uses, such as `large_orange_circle`. */
export type SlackEmojiTable = ReadonlyMap<string, string>;

/**
 * Code spans, left as written, or a run of shortcodes such as `:thumbsup::skin-tone-2:`. A run
 * stands apart from letters and digits on both sides, so `10:30:45` or `a:b:c` is not one.
 */
const SHORTCODE_RUN =
  /(```[\s\S]*?```|`[^`\n]+`)|(?<![\p{L}\p{N}])((?::[a-z0-9_+'-]{1,100}:)+)(?![\p{L}\p{N}])/gu;
const SHORTCODE = /:([^:]+):/g;
const SKIN_TONE = /^skin-tone-[2-6]$/;

/**
 * Puts a skin tone right after the emoji's first code point, where Unicode places it, so
 * `👩‍💻` with `🏽` becomes `👩🏽‍💻` and not `👩‍💻🏽`. A variation selector there is dropped.
 */
const applySkinTone = (emoji: string, tone: string): string => {
  const [first, ...rest] = Array.from(emoji);
  return `${first}${tone}${(rest[0] === '\uFE0F' ? rest.slice(1) : rest).join('')}`;
};

/**
 * A run of shortcodes as emoji. A skin tone applies to the emoji right before it. It is dropped
 * after a dropped name or after another tone, so it never shows as a stray swatch.
 */
const resolveRun = (run: string, table: SlackEmojiTable): string => {
  const resolved: string[] = [];
  let previous: 'emoji' | 'toned' | 'dropped' | undefined;
  for (const [, name] of run.matchAll(SHORTCODE)) {
    const emoji = table.get(name);
    if (SKIN_TONE.test(name) && previous !== undefined) {
      if (previous === 'emoji' && emoji !== undefined) {
        const last = resolved.length - 1;
        resolved[last] = applySkinTone(resolved[last], emoji);
        previous = 'toned';
      }
    } else if (emoji === undefined) {
      previous = 'dropped';
    } else {
      resolved.push(emoji);
      previous = 'emoji';
    }
  }
  return resolved.join('');
};

/** Whether `text` has a Slack emoji shortcode outside code spans. */
export const hasSlackShortcode = (text: string): boolean => {
  for (const [, , run] of text.matchAll(SHORTCODE_RUN)) {
    if (run !== undefined) return true;
  }
  return false;
};

/**
 * One line of display text with Slack emoji shortcodes replaced by their emoji from `table`. A name
 * the table does not have, such as a custom workspace emoji, has no Unicode form, so it is dropped
 * rather than shown as raw text, and the gap it leaves is collapsed.
 */
export const replaceSlackEmoji = (text: string, table: SlackEmojiTable): string =>
  text
    .replace(SHORTCODE_RUN, (match, code: string | undefined, run: string | undefined) =>
      code !== undefined || run === undefined ? match : resolveRun(run, table)
    )
    .replace(/\s+/g, ' ')
    .trim();
