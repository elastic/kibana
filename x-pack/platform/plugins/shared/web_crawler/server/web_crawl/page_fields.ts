/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeUrl } from './links';

export const MAX_INDEXED_HEADINGS = 25;
export const MAX_INDEXED_LINKS = 25;
const MAX_HEADING_LENGTH = 1024;
const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const CODE_FENCE = /^ {0,3}(```|~~~)/;

/** The first headings of a markdown document, without the ones inside code blocks. */
export const extractHeadings = (markdown: string): string[] => {
  const headings: string[] = [];
  let isInCodeBlock = false;
  let lineStart = 0;

  while (lineStart < markdown.length && headings.length < MAX_INDEXED_HEADINGS) {
    const newlineIndex = markdown.indexOf('\n', lineStart);
    const lineEnd = newlineIndex === -1 ? markdown.length : newlineIndex;
    const firstChar = markdown[lineStart];
    // Most lines are plain text, so only look closer at the ones that can be a heading or a fence
    if (firstChar === '#' || firstChar === ' ' || firstChar === '`' || firstChar === '~') {
      const line = markdown.slice(lineStart, Math.min(lineEnd, lineStart + MAX_HEADING_LENGTH));
      if (CODE_FENCE.test(line)) {
        isInCodeBlock = !isInCodeBlock;
      } else if (!isInCodeBlock) {
        const heading = HEADING.exec(line)?.[1];
        if (heading) {
          headings.push(heading);
        }
      }
    }
    lineStart = lineEnd + 1;
  }

  return headings;
};

/** The first links of a page as absolute URLs, to any site. */
export const collectIndexedLinks = (targets: Iterable<string>, pageUrl: string): string[] => {
  const links = new Set<string>();
  for (const target of targets) {
    if (links.size >= MAX_INDEXED_LINKS) {
      break;
    }
    const link = normalizeUrl(target, pageUrl, { isDiscovered: false });
    if (link) {
      links.add(link);
    }
  }
  return [...links];
};
