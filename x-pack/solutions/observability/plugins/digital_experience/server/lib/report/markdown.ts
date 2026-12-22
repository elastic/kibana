/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Building blocks for a report as email Markdown, which the email connector renders to HTML and
 * sends as the plain-text part as well. They are not tied to any report: a report type builds its
 * summary from them.
 */

/** A status shown as a marker, which reads in the rendered HTML and in the plain-text part alike. */
export const TONE_MARKERS = {
  good: '🟢',
  needsImprovement: '🟡',
  poor: '🔴',
} as const;

// Intraword underscores (e.g. `checkout_web`) aren't emphasis in GFM, so leave them unescaped for
// the email connector's plain-text part. Escape `|` as well so table cells stay intact.
const MARKDOWN_SPECIAL_CHARS = /[\\*~`[\]()!<>|]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;

/** Escapes untrusted text, like an application name, and drops its line breaks. */
export const escapeMarkdown = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').replace(MARKDOWN_SPECIAL_CHARS, '\\$&');

// Trusted i18n labels (like "Page load time (p75)") keep parentheses unescaped for plain-text
// email readability, while still stripping line breaks and escaping table column separators.
/** Escapes a trusted label for a table cell. */
export const escapeTableCell = (value: string): string =>
  value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');

// Parentheses and whitespace break Markdown `[text](url)` syntax even when percent-encoded earlier.
export const escapeMarkdownUrl = (url: string): string =>
  url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');

/** `[text](url)`, with the URL made safe for the link syntax. */
export const markdownLink = (text: string, url: string): string =>
  `[${text}](${escapeMarkdownUrl(url)})`;

/**
 * Text in monospace, like a route, with what would end the span or the table cell removed or
 * escaped: line breaks and backticks, and the backslashes and pipes the cell syntax reads.
 */
export const markdownCode = (value: string): string =>
  `\`${value
    .replace(/[\r\n`]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')}\``;

/** A heading with an optional marker in front of its text. */
export const markdownHeading = (level: 2 | 3, text: string, marker?: string): string =>
  `${'#'.repeat(level)} ${marker ? `${marker} ` : ''}${text.replace(/[\r\n]+/g, ' ')}`;

/** A quoted line, for a verdict that should stand out from the paragraphs around it. */
export const markdownCallout = ({
  marker,
  title,
  details,
}: {
  marker: string;
  title: string;
  details: string;
}): string => `> ${marker} **${title}** ${details}`;

/** A table of cells that are already escaped. */
export const markdownTable = (headers: string[], rows: string[][]): string => {
  const formatRow = (cells: string[]): string => `| ${cells.join(' | ')} |`;
  return [formatRow(headers), formatRow(headers.map(() => '---')), ...rows.map(formatRow)].join(
    '\n'
  );
};
