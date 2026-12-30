/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const CODE_FENCE_LINE = /^[ \t]*(```|~~~).*(?:\r?\n|$)/gm;
const INLINE_CODE = /`([^`\n]+)`/g;
const IMAGE_OR_LINK = /!?\[([^\]]*)\]\([^)\s]*\)/g;
const BOLD = /(\*\*|__)(?=\S)([\s\S]*?\S)\1/g;
const ASTERISK_EMPHASIS = /\*(?=[^\s*])([^*\n]*[^\s*])\*/g;
// Underscore emphasis only counts at word boundaries, so snake_case words are left alone.
const UNDERSCORE_EMPHASIS = /(^|[^\w])_(?=[^\s_])([^_\n]*[^\s_])_(?![\w])/g;
const HEADING_MARKER = /^[ \t]{0,3}#{1,6}[ \t]+/gm;
const BLOCKQUOTE_MARKER = /^[ \t]{0,3}>[ \t]?/gm;
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm;

const CODE_PLACEHOLDER_PREFIX = '\uE000code';
const CODE_PLACEHOLDER = /\uE000code(\d+)\uE000/g;

/**
 * Removes markdown syntax so LLM-written text reads as plain text where rendering markdown is
 * not possible (e.g. inside a line-clamped card): inline code, bold, emphasis, links, headings,
 * list and quote markers, and code fences. Only the markers are dropped, never the words.
 */
export const stripMarkdown = (markdown: string): string => {
  // Code contents are literal: park them behind private-use placeholders so the other rules
  // cannot touch them.
  const codeSpans: string[] = [];
  const withoutCode = markdown
    .replace(CODE_FENCE_LINE, '')
    .replace(INLINE_CODE, (_match, code: string) => {
      codeSpans.push(code);
      return `${CODE_PLACEHOLDER_PREFIX}${codeSpans.length - 1}\uE000`;
    });

  return withoutCode
    .replace(IMAGE_OR_LINK, '$1')
    .replace(HEADING_MARKER, '')
    .replace(BLOCKQUOTE_MARKER, '')
    .replace(LIST_MARKER, '')
    .replace(BOLD, '$2')
    .replace(ASTERISK_EMPHASIS, '$1')
    .replace(UNDERSCORE_EMPHASIS, '$1$2')
    .replace(CODE_PLACEHOLDER, (_match, index: string) => codeSpans[Number(index)]);
};
