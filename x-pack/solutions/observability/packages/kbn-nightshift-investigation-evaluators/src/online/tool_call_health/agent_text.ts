/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface AgentText {
  /** Where the agent reads it, for explanations. */
  source: string;
  text: string;
}

/** Shortest name worth looking up; shorter ones match too much by chance. */
const MIN_NAME_LENGTH = 3;

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const codeSpanCache = new WeakMap<AgentText, string>();

const stripBackticks = (span: string): string => {
  let start = 0;
  let end = span.length;
  while (start < end && span[start] === '`') {
    start++;
  }
  while (end > start && span[end - 1] === '`') {
    end--;
  }
  return span.slice(start, end);
};

/**
 * Code blocks and inline code: where a name is something to run, read or set, rather than a word
 * in prose.
 */
const codeSpans = (entry: AgentText): string => {
  const cached = codeSpanCache.get(entry);
  if (cached !== undefined) {
    return cached;
  }
  const blocks = entry.text.match(/```[\s\S]*?```/g) ?? [];
  const inline = entry.text.replace(/```[\s\S]*?```/g, '').match(/`[^`\n]{1,400}`/g) ?? [];
  const spans = [...blocks, ...inline].map(stripBackticks).join('\n');
  codeSpanCache.set(entry, spans);
  return spans;
};

/**
 * The sources whose code mentions `name`. With `asCommand`, only where it is run as a command,
 * so `python` in "the `python` package" doesn't count for a missing `python` command. With
 * `asPath`, only the whole path or a directory of it, so `ref.md` isn't in `ref.md.bak`.
 */
export const findInText = (
  texts: readonly AgentText[],
  name: string,
  { asCommand = false, asPath = false }: { asCommand?: boolean; asPath?: boolean } = {}
): string[] => {
  if (name.length < MIN_NAME_LENGTH) {
    return [];
  }
  const word = escapeRegExp(name);
  const pattern = asCommand
    ? new RegExp(`(?:^|[|;&(]|\\$\\(|&&)\\s*${word}(?![A-Za-z0-9_.-])`, 'm')
    : new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_${asPath ? '.-' : ''}])`);
  return texts.filter((entry) => pattern.test(codeSpans(entry))).map(({ source }) => source);
};

const WARNING_WORDS =
  /\b(?:reserved|never|avoid|not|no|don't|instead|cannot|can't|isn't|aren't)\b/i;

/**
 * The sources that warn about `word` in the clause that names it, such as "`first` and `last`
 * are reserved". A query that fails at a word our text only uses, such as `LIMIT`, isn't warned
 * about.
 */
export const findWarningsAbout = (texts: readonly AgentText[], word: string): string[] => {
  if (word.length < MIN_NAME_LENGTH) {
    return [];
  }
  const quoted = new RegExp(`\`${escapeRegExp(word)}\``, 'i');
  return texts
    .filter(({ text }) =>
      text.split(/[;\n]|\.\s/).some((clause) => quoted.test(clause) && WARNING_WORDS.test(clause))
    )
    .map(({ source }) => source);
};
