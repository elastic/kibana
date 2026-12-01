/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Fields whose value holds a headless agent's prompt: the agent's own command line, which a
 * child process sees as its parent's.
 */
export const PROMPT_FIELDS: readonly string[] = [
  'process.parent.command_line',
  'process.command_line',
];

export interface RulePhrase {
  /** The pattern as the rule writes it, such as `*ignore previous instructions*`. */
  readonly pattern: string;
  readonly regex: RegExp;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const QUOTED = /"((?:[^"\\]|\\.)*)"/g;

/**
 * A wildcard pattern as a case-insensitive expression for the text it matches, without the
 * leading and trailing `*` so the match covers only the phrase. Undefined for a pattern that
 * would match anything.
 */
export const toPhraseRegExp = (pattern: string): RegExp | undefined => {
  const core = pattern.replace(/^\*+|\*+$/g, '');
  if (!core.replace(/[*?]/g, '').trim()) return undefined;
  const source = core
    .split('*')
    .map((part) => part.split('?').map(escapeRegExp).join('.'))
    .join('[\\s\\S]*?');
  return new RegExp(source, 'gi');
};

/**
 * The wildcard phrases a rule's query matches against a prompt field, from EQL or KQL written as
 * `<field> : ("*a*", "*b*")`, `<field> : "*a*"` or with `like~` or `like`. Anything else, such as
 * ML, ES|QL or a query on other fields, gives none: the highlight only shows what a rule says
 * outright.
 */
export const extractRulePhrases = (
  query: string | undefined,
  fields: readonly string[] = PROMPT_FIELDS
): RulePhrase[] => {
  if (!query) return [];
  const fieldPattern = fields.map(escapeRegExp).join('|');
  const clause = new RegExp(
    `(?:^|[\\s(])(?:${fieldPattern})\\s*(?::|like~|like)\\s*(\\((?:[^()"]|"(?:[^"\\\\]|\\\\.)*")*\\)|"(?:[^"\\\\]|\\\\.)*")`,
    'gi'
  );
  const phrases = new Map<string, RulePhrase>();
  for (const [, values] of query.matchAll(clause)) {
    for (const [, raw] of values.matchAll(QUOTED)) {
      const pattern = raw.replace(/\\(.)/g, '$1');
      const regex = toPhraseRegExp(pattern);
      if (regex && !phrases.has(pattern)) phrases.set(pattern, { pattern, regex });
    }
  }
  return [...phrases.values()];
};

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** Where any of the phrases occur in the text, overlaps merged, in order. */
export const findPhraseRanges = (text: string, phrases: readonly RulePhrase[]): TextRange[] => {
  const ranges: TextRange[] = [];
  for (const { regex } of phrases) {
    for (const match of text.matchAll(new RegExp(regex.source, 'gi'))) {
      if (match[0].length > 0 && match.index !== undefined) {
        ranges.push({ start: match.index, end: match.index + match[0].length });
      }
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  return ranges.reduce<TextRange[]>((merged, range) => {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push(range);
    }
    return merged;
  }, []);
};
