/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Helpers for ES|QL queries that start with the `EQL` source command:
 *
 *   EQL <index>[, <index>] "<eql query>" [METADATA ...] [WITH {...}] [| ...]
 *
 * SPIKE: Kibana's ES|QL parser does not know the `EQL` command yet (it returns no commands for
 * such a query), so these helpers read the head of the query by hand. Replace them with the
 * parser once it supports the command.
 */

// Whitespace or an ES|QL comment. Each comment is matched to its own end, so that the text of a
// comment is never taken for a part of the command.
const GAP = String.raw`(?:\s|\/\/[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/)`;

const EQL_COMMAND_START = new RegExp(`^${GAP}*EQL${GAP}+`, 'i');

export interface EqlSourceCommand {
  /** index patterns the EQL query runs against */
  indices: string[];
  /** the EQL query, unescaped */
  eqlQuery: string;
  /** options of the `WITH { ... }` clause, empty if there is none */
  options: Record<string, unknown>;
  /** the `EQL` command up to, but not including, its `WITH` clause */
  commandWithoutOptions: string;
  /** everything after the `EQL` command: empty, or the pipes that follow it */
  rest: string;
}

/**
 * true if the ES|QL query uses the `EQL` source command
 */
export const isEqlSourceQuery = (query: string | undefined): boolean =>
  query != null && EQL_COMMAND_START.test(query);

const TRIPLE_QUOTED_STRING = /^"""([\s\S]*?)"""/;
const QUOTED_STRING = /^"((?:[^"\\]|\\[\s\S])*)"/;
const ESCAPED_CHARACTER = /\\([\s\S])/g;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

const UNQUOTED_INDEX = /^[^\s,"|]+/;
const INDEX_SEPARATOR = new RegExp(`^${GAP}*,${GAP}*`);
const GAPS = new RegExp(`^${GAP}*`);
const METADATA_CLAUSE = new RegExp(`^${GAP}*METADATA${GAP}+[\\w.]+(${GAP}*,${GAP}*[\\w.]+)*`, 'i');
const WITH_KEYWORD = new RegExp(`^${GAP}*WITH${GAP}*(?=\\{)`, 'i');
const JSON_STRING_OR_BRACE = /"(?:[^"\\]|\\[\s\S])*"|[{}]/g;

/**
 * Reads the ES|QL string literal at the start of `text`: `"..."` with backslash escapes, or
 * `"""..."""` without escapes. `length` is the length of the literal, quotes included.
 */
const readString = (text: string): { value: string; length: number } | undefined => {
  const tripleQuoted = text.match(TRIPLE_QUOTED_STRING);
  if (tripleQuoted != null) {
    return { value: tripleQuoted[1], length: tripleQuoted[0].length };
  }

  const quoted = text.match(QUOTED_STRING);
  if (quoted != null) {
    const value = quoted[1].replace(ESCAPED_CHARACTER, (_, char) => ESCAPES[char] ?? char);
    return { value, length: quoted[0].length };
  }

  return undefined;
};

/**
 * Reads the JSON object at the start of `text`. Braces inside JSON strings do not open or close
 * an object. `length` is the length of the object in `text`.
 */
const readJsonObject = (
  text: string
): { value: Record<string, unknown>; length: number } | undefined => {
  let depth = 0;
  for (const { 0: token, index } of text.matchAll(JSON_STRING_OR_BRACE)) {
    if (token === '{') {
      depth++;
    }
    if (token === '}' && --depth === 0) {
      try {
        return { value: JSON.parse(text.slice(0, index + 1)), length: index + 1 };
      } catch (e) {
        return undefined;
      }
    }
  }
  return undefined;
};

/**
 * Reads the `EQL` source command at the start of an ES|QL query. Returns undefined if the query
 * does not start with that command or the command cannot be read.
 */
export const parseEqlSourceQuery = (query: string | undefined): EqlSourceCommand | undefined => {
  if (query == null) {
    return undefined;
  }

  // the part of the query that is not read yet
  let rest = query;
  const take = (pattern: RegExp): string | undefined => {
    const match = rest.match(pattern)?.[0];
    rest = rest.slice(match?.length ?? 0);
    return match;
  };
  const takeString = (): string | undefined => {
    const string = readString(rest);
    rest = rest.slice(string?.length ?? 0);
    return string?.value;
  };

  if (take(EQL_COMMAND_START) == null) {
    return undefined;
  }

  // index patterns, quoted (for example "<logs-{now/d}*>") or not, separated by commas
  const indices: string[] = [];
  do {
    const index = takeString() ?? take(UNQUOTED_INDEX);
    if (index == null) {
      return undefined;
    }
    indices.push(index);
  } while (take(INDEX_SEPARATOR) != null);

  take(GAPS);
  const eqlQuery = takeString();
  if (eqlQuery == null) {
    return undefined;
  }

  take(METADATA_CLAUSE);
  const commandWithoutOptions = query.slice(0, query.length - rest.length).trim();

  let options: Record<string, unknown> = {};
  if (take(WITH_KEYWORD) != null) {
    const json = readJsonObject(rest);
    if (json == null) {
      return undefined;
    }
    options = json.value;
    rest = rest.slice(json.length);
  }

  take(GAPS);
  rest = rest.trim();
  if (rest !== '' && !rest.startsWith('|')) {
    return undefined;
  }

  return { indices, eqlQuery, options, commandWithoutOptions, rest };
};

/**
 * Returns the index patterns of an `EQL` source command, or an empty list if the query does not
 * start with that command or the command cannot be read.
 */
export const getIndexListFromEqlSourceQuery = (query: string | undefined): string[] =>
  parseEqlSourceQuery(query)?.indices ?? [];

/**
 * Sets the `size` option of the `EQL` source command (how many events or sequences the EQL
 * engine returns, 10 by default), unless the query sets it already. Returns the query unchanged
 * if the command cannot be read.
 */
export const setEqlSourceQuerySize = (query: string, size: number): string => {
  const command = parseEqlSourceQuery(query);
  if (command == null || command.options.size != null) {
    return query;
  }
  const options = JSON.stringify({ ...command.options, size });

  return `${command.commandWithoutOptions} WITH ${options}${
    command.rest ? ` ${command.rest}` : ''
  }`;
};

/**
 * true if the query runs an EQL sequence (or sample) query through the `EQL` source command. Such
 * a query returns several rows for each match, and the ES|QL rule type builds a shell alert and
 * building-block alerts from them.
 */
export const isEqlSequenceSourceQuery = (query: string | undefined): boolean => {
  const eqlQuery = parseEqlSourceQuery(query)?.eqlQuery;
  if (eqlQuery == null) {
    return false;
  }

  const withoutComments = eqlQuery.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  return /^\s*(sequence|sample)\b/i.test(withoutComments);
};
