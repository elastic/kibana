/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { clampSlackText } from '@elastic/isomer-sdk/slack';

const MAX_LEAD_LENGTH = 200;

/** Matches a leading Markdown list marker. */
export const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** Collapses whitespace, including line breaks, to single spaces. */
export const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** Cuts before a Markdown table row that does not fit, at the last sentence end that fits, or clamps when that would drop over half of `max`. */
export const truncateAtSentence = (value: string, max: number): string => {
  if (value.length <= max) {
    return value;
  }
  const fitting = value.slice(0, max);
  const lastLine = fitting.lastIndexOf('\n');
  if (lastLine > 0 && /^\s*\|/.test(fitting.slice(lastLine + 1))) {
    return `${fitting.slice(0, lastLine)}\n\n…`;
  }
  const end = Math.max(
    fitting.lastIndexOf('. '),
    fitting.lastIndexOf('! '),
    fitting.lastIndexOf('? ')
  );
  return end > max / 2 ? fitting.slice(0, end + 1) : clampSlackText(value, max);
};

/** Splits off the first sentence. When the lead is clamped, `rest` is the whole text. */
export const splitLead = (text: string): { lead: string; rest: string } => {
  const trimmed = text.trim();
  const unlisted = trimmed.replace(LIST_ITEM, '');
  const [firstLine] = unlisted.split('\n');
  const sentence = /^(.+?[.!?])(?=\s+[A-Z`*_]|$)/.exec(firstLine)?.[1] ?? firstLine;
  const lead = clampSlackText(sentence, MAX_LEAD_LENGTH);
  return {
    lead,
    rest: lead === sentence ? unlisted.slice(sentence.length).trim() : trimmed,
  };
};

// shortcut: drops only links, code and strong emphasis; move to an SDK helper when one is exported.
export const plainMarkdown = (value: string): string =>
  value
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2');
