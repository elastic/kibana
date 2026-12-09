/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const FENCE_PATTERN = /^\s*(`{3,}|~{3,})/;
const DELIMITER_ROW_PATTERN = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const hasPipe = (line: string): boolean => line.includes('|');
const isBlank = (line: string): boolean => line.trim() === '';
const isDelimiterRow = (line: string): boolean => hasPipe(line) && DELIMITER_ROW_PATTERN.test(line);

/** The fence that is open after `line`, given the one that was open before it. */
const getOpenFence = (line: string, openFence: string | undefined): string | undefined => {
  const fence = FENCE_PATTERN.exec(line)?.[1];

  if (!fence) {
    return openFence;
  }

  if (!openFence) {
    return fence;
  }

  const closesFence = fence[0] === openFence[0] && fence.length >= openFence.length;
  return closesFence ? undefined : openFence;
};

/**
 * The markdown parser of `EuiMarkdownFormat` does not let a table interrupt a paragraph, so a
 * table that directly follows a line of text is rendered as raw text. LLMs often omit the blank
 * line, so this adds it before every table (a header row followed by a delimiter row) that
 * follows a non-blank line. Fenced code blocks are left untouched.
 */
export const ensureBlankLineBeforeTables = (markdown: string): string => {
  if (!hasPipe(markdown)) {
    return markdown;
  }

  const lines = markdown.split('\n');
  const output: string[] = [];
  let openFence: string | undefined;
  let isInsideTable = false;

  lines.forEach((line, index) => {
    openFence = getOpenFence(line, openFence);

    const startsTable =
      !openFence && hasPipe(line) && index + 1 < lines.length && isDelimiterRow(lines[index + 1]);
    const previous = output[output.length - 1];

    if (startsTable && !isInsideTable && previous !== undefined && !isBlank(previous)) {
      output.push('');
    }

    isInsideTable = !openFence && (startsTable || (isInsideTable && hasPipe(line)));
    output.push(line);
  });

  return output.join('\n');
};
