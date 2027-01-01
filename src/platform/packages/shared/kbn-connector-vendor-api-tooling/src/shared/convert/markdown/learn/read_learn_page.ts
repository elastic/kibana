/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface LearnHeading {
  readonly level: number;
  /** The heading without a leading section number (`1.3 `). */
  readonly title: string;
  readonly line: number;
}

export interface LearnPage {
  readonly lines: readonly string[];
  /** Headings outside code blocks, in order. */
  readonly headings: readonly LearnHeading[];
}

/** A run of lines, from `start` up to but not including `end`. */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface MarkdownTable {
  readonly header: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
}

const FENCE = /^\s*(```|~~~)\s*([\w-]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const SECTION_NUMBER = /^\d+(?:\.\d+)*\.?\s+/;

/** Splits a page into lines and finds its headings, ignoring `#` lines in code blocks. */
export const readLearnPage = (markdown: string): LearnPage => {
  const lines = markdown.split(/\r?\n/);
  const headings: LearnHeading[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      return;
    }
    const heading = fenced ? null : HEADING.exec(line);
    if (heading) {
      headings.push({
        level: heading[1].length,
        title: heading[2].replace(SECTION_NUMBER, ''),
        line: index,
      });
    }
  });
  return { lines, headings };
};

/** The lines of a heading's section: up to the next heading of its level or above. */
export const sectionOf = ({ lines, headings }: LearnPage, heading: LearnHeading): LineRange => {
  const next = headings.find(({ line, level }) => line > heading.line && level <= heading.level);
  return { start: heading.line + 1, end: next?.line ?? lines.length };
};

/** The lines under a heading, up to the next heading of any level. */
export const ownLinesOf = ({ lines, headings }: LearnPage, heading: LearnHeading): LineRange => {
  const next = headings.find(({ line }) => line > heading.line);
  return { start: heading.line + 1, end: next?.line ?? lines.length };
};

/** The headings within a range whose title matches. */
export const headingsIn = (
  { headings }: LearnPage,
  { start, end }: LineRange,
  title: RegExp
): LearnHeading[] =>
  headings.filter(({ line, title: text }) => line >= start && line < end && title.test(text));

/** The contents of the fenced code blocks within a range. */
export const codeBlocksIn = ({ lines }: LearnPage, { start, end }: LineRange): string[][] => {
  const blocks: string[][] = [];
  let current: string[] | undefined;
  for (let index = start; index < end; index++) {
    const line = lines[index];
    if (FENCE.test(line)) {
      if (current) {
        blocks.push(current);
        current = undefined;
      } else {
        current = [];
      }
    } else if (current) {
      current.push(line);
    }
  }
  return blocks;
};

// Cells are split on pipes that aren't escaped (`\|`).
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));

const SEPARATOR = /^\|?\s*:?-{3,}/;

/** The pipe tables within a range, outside code blocks. */
export const tablesIn = (page: LearnPage, { start, end }: LineRange): MarkdownTable[] => {
  const { lines } = page;
  const inCode = new Set<number>();
  let fenced = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      inCode.add(index);
    } else if (fenced) {
      inCode.add(index);
    }
  });
  const tables: MarkdownTable[] = [];
  let index = start;
  while (index < end) {
    const isTable =
      !inCode.has(index) &&
      lines[index].trim().startsWith('|') &&
      index + 1 < end &&
      SEPARATOR.test(lines[index + 1].trim());
    if (!isTable) {
      index++;
      continue;
    }
    const header = cellsOf(lines[index]);
    const rows: string[][] = [];
    index += 2;
    while (index < end && lines[index].trim().startsWith('|')) {
      rows.push(cellsOf(lines[index]));
      index++;
    }
    tables.push({ header, rows });
  }
  return tables;
};

/** The text of a range, lines joined with newlines. */
export const textIn = ({ lines }: LearnPage, { start, end }: LineRange): string =>
  lines.slice(start, end).join('\n');
