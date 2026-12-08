/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TextRange } from '../activity/rule_phrases';

/** Longer than this a prompt is cut. Below it the four-line limit decides what shows. */
export const PROMPT_CHARS = 600;
/** How much of the text before a matched phrase is kept when the cut would otherwise hide it. */
const LEAD_IN = 80;

export interface PromptExcerpt {
  readonly text: string;
  /** Where the excerpt starts in the prompt, for shifting the matched ranges. */
  readonly offset: number;
  readonly ranges: readonly TextRange[];
  readonly cutBefore: boolean;
  readonly cutAfter: boolean;
}

const wordStart = (text: string, from: number): number => {
  if (from <= 0) return 0;
  const space = text.slice(from).search(/\s/);
  return space === -1 ? from : from + space + 1;
};

const wordEnd = (text: string, to: number): number => {
  if (to >= text.length) return text.length;
  const space = text.lastIndexOf(' ', to);
  return space > to - 40 ? space : to;
};

/**
 * The part of a prompt a closed step shows. A short prompt is whole. A long one starts at its beginning, unless a phrase a
 * detection matched would be cut off, and then it starts a little before the phrase so the lines around it show.
 * `aroundMatch` forces that, for the case where the layout hid the phrase.
 */
export const getPromptExcerpt = (
  text: string,
  ranges: readonly TextRange[],
  aroundMatch = false
): PromptExcerpt => {
  if (text.length <= PROMPT_CHARS) {
    return { text, offset: 0, ranges, cutBefore: false, cutAfter: false };
  }
  const first = ranges[0];
  const hidden = !!first && first.end > PROMPT_CHARS;
  const start = first && (hidden || aroundMatch) ? wordStart(text, first.start - LEAD_IN) : 0;
  const end = wordEnd(text, Math.min(text.length, start + PROMPT_CHARS));
  const inside = ranges
    .filter((range) => range.end > start && range.start < end)
    .map((range) => ({
      start: Math.max(range.start, start) - start,
      end: Math.min(range.end, end) - start,
    }));
  return {
    text: text.slice(start, end),
    offset: start,
    ranges: inside,
    cutBefore: start > 0,
    cutAfter: end < text.length,
  };
};
