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

const EQL_COMMAND_START = /^\s*EQL\s+/i;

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

const skipWhitespace = (query: string, pos: number): number => {
  let next = pos;
  while (next < query.length && /\s/.test(query[next])) {
    next++;
  }
  return next;
};

/**
 * Reads an ES|QL string literal that starts at `pos`: `"..."` with backslash escapes, or
 * `"""..."""` without escapes.
 */
const readString = (query: string, pos: number): { value: string; end: number } | undefined => {
  if (query.startsWith('"""', pos)) {
    const close = query.indexOf('"""', pos + 3);
    return close === -1 ? undefined : { value: query.slice(pos + 3, close), end: close + 3 };
  }
  if (query[pos] !== '"') {
    return undefined;
  }
  let value = '';
  for (let i = pos + 1; i < query.length; i++) {
    const char = query[i];
    if (char === '\\' && i + 1 < query.length) {
      const escaped = query[++i];
      const replacements: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
      value += replacements[escaped] ?? escaped;
    } else if (char === '"') {
      return { value, end: i + 1 };
    } else {
      value += char;
    }
  }
  return undefined;
};

/**
 * Finds the end of the JSON object that starts at `pos`, skipping braces inside JSON strings.
 */
const findObjectEnd = (query: string, pos: number): number => {
  let depth = 0;
  let inString = false;
  for (let i = pos; i < query.length; i++) {
    const char = query[i];
    if (inString) {
      if (char === '\\') {
        i++;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return -1;
};

/**
 * Reads the `EQL` source command at the start of an ES|QL query. Returns undefined if the query
 * does not start with that command or the command cannot be read.
 */
export const parseEqlSourceQuery = (query: string | undefined): EqlSourceCommand | undefined => {
  const start = query?.match(EQL_COMMAND_START);
  if (query == null || start == null) {
    return undefined;
  }

  const indices: string[] = [];
  let pos = start[0].length;

  while (pos < query.length) {
    let index: string;
    if (query[pos] === '"') {
      // quoted index pattern, for example "<logs-{now/d}*>"
      const quoted = readString(query, pos);
      if (quoted == null) {
        return undefined;
      }
      index = quoted.value;
      pos = quoted.end;
    } else {
      const token = query.slice(pos).match(/^[^\s,"|]+/);
      if (token == null) {
        return undefined;
      }
      index = token[0];
      pos += index.length;
    }
    indices.push(index);

    // another index follows only after a comma; anything else is the EQL query string
    const separator = query.slice(pos).match(/^\s*,\s*/);
    if (separator == null) {
      break;
    }
    pos += separator[0].length;
  }

  const eql = readString(query, skipWhitespace(query, pos));
  if (indices.length === 0 || eql == null) {
    return undefined;
  }
  pos = eql.end;

  const metadata = query.slice(pos).match(/^\s*METADATA\s+[\w.]+(\s*,\s*[\w.]+)*/i);
  if (metadata != null) {
    pos += metadata[0].length;
  }
  const commandWithoutOptions = query.slice(0, pos).trim();

  let options: Record<string, unknown> = {};
  const withClause = query.slice(pos).match(/^\s*WITH\s*(?=\{)/i);
  if (withClause != null) {
    const objectStart = pos + withClause[0].length;
    const objectEnd = findObjectEnd(query, objectStart);
    if (objectEnd === -1) {
      return undefined;
    }
    try {
      options = JSON.parse(query.slice(objectStart, objectEnd));
    } catch (e) {
      return undefined;
    }
    pos = objectEnd;
  }

  const rest = query.slice(pos).trim();
  if (rest !== '' && !rest.startsWith('|')) {
    return undefined;
  }

  return { indices, eqlQuery: eql.value, options, commandWithoutOptions, rest };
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
