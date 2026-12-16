/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { EvaluatorDefinition } from '../types';
import { collectRoundText } from '../round_text';
import { parseSources } from './parse_worker';

const ESQL_BLOCK_PATTERN = /```(?:esql|ES\|QL|esql-query)\s*\n([\s\S]*?)```/gi;
// Inline ES|QL: starts with FROM and runs over lines that continue with `|`; it ends at
// a line that does not, a fence or end of input, so trailing prose is not compiled.
// Case-sensitive and the source list stays on one line, so prose "from last week" followed
// by a markdown table is not read as a query. The list starts on a non-blank character and
// is bounded, so whitespace runs and repeated `FROM`s cannot be rescanned quadratically.
const INLINE_ESQL_PATTERN =
  /\bFROM[ \t]+[\w.*,-][\w.*, \t-]{0,2000}?(?:\r?\n[ \t]*)?\|[\s\S]*?(?=\n(?![ \t]*\|)|```|$)/g;

// Only spans that open with a source command are queries; other spans (`host.name`) are
// field names and must stay part of the surrounding query text.
const INLINE_QUERY_SPAN_PATTERN = /`((?:FROM|TS|METRICS)\b[^`\n]*)`/g;
const MAX_QUERY_LENGTH = 2000;
// The parser is superlinear on long operator runs and deep nesting, so cheap screens skip
// such input before it reaches the parse worker: 50+ chained operators or NOTs, paren nesting
// deeper than 6, or over 600 operator characters. The worker's cut-off is the real bound, so
// depth 6 only filters the extremes while chains like TO_LOWER(SUBSTRING(TRIM(CONCAT(..)))) are
// still checked. One evaluation also shares a parse budget.
const PARSER_HAZARD_PATTERN = /(?:[-+*/]\s*){50,}|(?:\bNOT\s+){50,}/i;
const MAX_OPERATOR_CHARS = 600;
const MAX_PAREN_DEPTH = 6;
const PARSE_BUDGET_MS = 2000;

// Parens inside string literals count too: over-skipping is safe.
const exceedsParenDepth = (query: string): boolean => {
  let depth = 0;
  for (let i = 0; i < query.length; i++) {
    const ch = query.charCodeAt(i);
    if (ch === 40 && ++depth > MAX_PAREN_DEPTH) return true;
    if (ch === 41 && depth > 0) depth--;
  }
  return false;
};
// A dot that starts a name (not `host.name` or `1.5`): used when the parser finds no source.
const DOT_NAME_PATTERN = /(?:^|[^\w])\.[A-Za-z_*-]/;

const isHiddenSource = (name: string): boolean =>
  name
    .replace(/^("""|"|`)([\s\S]*)\1$/, '$2')
    .split(',')
    .some((piece) => {
      const source = piece
        .trim()
        .replace(/::.*$/, '')
        .replace(/^[^:]*:/, '');
      return source.startsWith('.') || source.startsWith('<');
    });

// The client may be the internal user, so queries that read system/hidden indices are not
// run, as index-resolves does. Sources come from the ES|QL parser in a worker (subqueries, FORK
// and LOOKUP JOIN included). On a syntax error the partial tree decides when it holds sources;
// otherwise any dot-prefixed name skips the query, so a source cannot hide behind an error.
// Anything that cannot be checked safely (size, hazards, worker timeout or failure) is skipped.
const needsSkipForSources = async (
  query: string,
  onIssue: (message: string) => void
): Promise<boolean> => {
  if (query.length > MAX_QUERY_LENGTH || PARSER_HAZARD_PATTERN.test(query)) return true;
  if (exceedsParenDepth(query)) return true;
  if ((query.match(/[-+*/]/g)?.length ?? 0) > MAX_OPERATOR_CHARS) return true;
  const parsed = await parseSources(query, onIssue);
  if (!parsed) return true;
  const { sources, hasErrors } = parsed;
  if (hasErrors && sources.length === 0) return DOT_NAME_PATTERN.test(query);
  return sources.some(isHiddenSource);
};

const extractEsqlQueries = (content: string): string[] => {
  const queries = new Set<string>();

  ESQL_BLOCK_PATTERN.lastIndex = 0;
  let m = ESQL_BLOCK_PATTERN.exec(content);
  while (m) {
    const q = m[1].trim();
    if (q) queries.add(q);
    m = ESQL_BLOCK_PATTERN.exec(content);
  }

  // Fenced queries are already collected; scanning them again would add a variant with a
  // different shape that the Set cannot dedupe.
  const unfenced = content.replace(ESQL_BLOCK_PATTERN, '\n\n');
  // Query spans are matched on their own so the closing backtick and the prose after it never
  // become part of the query; other backticks (field names) are left in place.
  const addInline = (text: string) => {
    for (const match of text.matchAll(INLINE_ESQL_PATTERN)) {
      const q = match[0].trim();
      if (q) queries.add(q);
    }
  };
  for (const span of unfenced.matchAll(INLINE_QUERY_SPAN_PATTERN)) addInline(span[1]);
  addInline(unfenced.replace(INLINE_QUERY_SPAN_PATTERN, '\n'));

  return Array.from(queries);
};

interface QueryCheckResult {
  query: string;
  ok: boolean;
  // Not verified (ES unreachable, 403, timeout, over cap): never counts against the agent.
  skipped?: boolean;
  error?: string;
}

/**
 * Verifies an ES|QL query parses by asking ES to execute it with LIMIT 0
 * appended. A trailing LIMIT 0 is valid after any earlier LIMIT, so it is
 * always appended and no rows are transferred.
 */
const verifyQuery = async (
  esClient: ElasticsearchClient,
  rawQuery: string,
  skipSource: boolean
): Promise<QueryCheckResult> => {
  if (skipSource) {
    return {
      query: rawQuery,
      ok: false,
      skipped: true,
      error: 'Source not checked (system/hidden or unparseable)',
    };
  }
  // On its own line so a trailing `//` comment cannot swallow it.
  const query = `${rawQuery}\n| LIMIT 0`;

  try {
    await (
      esClient as unknown as {
        transport: {
          request: (p: { method: string; path: string; body: unknown }) => Promise<unknown>;
        };
      }
    ).transport.request({
      method: 'POST',
      path: '/_query',
      body: { query },
    });
    return { query: rawQuery, ok: true };
  } catch (err) {
    // ES errors for bad syntax or missing indices come back as ResponseError
    // with the human-readable message in `.meta.body.error.reason`.
    const message =
      (err as { meta?: { body?: { error?: { reason?: string } } } }).meta?.body?.error?.reason ??
      (err as Error).message ??
      String(err);
    // Only a 400 (parse/verification) or 404 (missing index) judges the query itself.
    const { meta, statusCode } = err as { meta?: { statusCode?: number }; statusCode?: number };
    const status = meta?.statusCode ?? statusCode;
    const judged = status === 400 || status === 404;
    return { query: rawQuery, ok: false, skipped: !judged, error: message };
  }
};

// Bounds the requests one round can trigger; the rest are reported as skipped.
const MAX_QUERIES = 20;

const plural = (count: number, singular: string, pluralForm: string): string =>
  count === 1 ? singular : pluralForm;

export const esqlCompileEvaluator: EvaluatorDefinition = {
  name: 'esql-compile',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'maximize',
  description:
    'Executes each ES|QL query in the round output with LIMIT 0 to verify it parses and the referenced indices/columns exist.',
  async evaluate({ round, trace, log }) {
    const content = collectRoundText(round);
    const queries = extractEsqlQueries(content);

    if (queries.length === 0) {
      return {
        scores: [
          {
            name: 'esql-compile',
            score: 1.0,
            label: 'pass',
            explanation: 'No ES|QL queries to compile',
          },
        ],
      };
    }

    const queryClient = trace?.queryClient;
    if (!queryClient) {
      return {
        scores: [],
        notApplicable: { reason: 'No requester-scoped Elasticsearch client available' },
      };
    }

    // Source checks run first and sequentially; the budget bounds the time one evaluation
    // spends in them, and queries past it are skipped unchecked.
    let parseMs = 0;
    const toVerify = queries.slice(0, MAX_QUERIES);
    const skipSource: boolean[] = [];
    for (const q of toVerify) {
      if (parseMs > PARSE_BUDGET_MS) {
        skipSource.push(true);
        continue;
      }
      const start = Date.now();
      skipSource.push(await needsSkipForSources(q, (message) => log.debug(message)));
      parseMs += Date.now() - start;
    }
    const checked = await Promise.all(
      toVerify.map((q, i) => verifyQuery(queryClient, q, skipSource[i]))
    );
    const capped: QueryCheckResult[] = queries
      .slice(MAX_QUERIES)
      .map((query) => ({ query, ok: false, skipped: true, error: 'Over query cap' }));
    const all = [...checked, ...capped];
    const skippedCount = all.filter((r) => r.skipped).length;
    const results = all.filter((r) => !r.skipped);
    if (results.length === 0) {
      return {
        scores: [],
        notApplicable: {
          reason: `All ${skippedCount} ES|QL ${plural(
            skippedCount,
            'query was',
            'queries were'
          )} skipped (system/hidden or unparseable source, Elasticsearch error other than 400/404, or cap)`,
        },
      };
    }
    const skippedNote = skippedCount > 0 ? `; ${skippedCount} skipped (not verified)` : '';
    const failed = results.filter((r) => !r.ok);
    const score = (results.length - failed.length) / results.length;

    if (failed.length === 0) {
      return {
        scores: [
          {
            name: 'esql-compile',
            score: 1.0,
            label: 'pass',
            explanation: `All ${results.length} ES|QL ${plural(
              results.length,
              'query',
              'queries'
            )} compiled successfully${skippedNote}`,
            metadata: { queryCount: results.length, skippedCount },
          },
        ],
      };
    }

    const summary = failed
      .slice(0, 3)
      .map((f) => `"${f.query.slice(0, 60)}${f.query.length > 60 ? '…' : ''}": ${f.error}`)
      .join('; ');

    return {
      scores: [
        {
          name: 'esql-compile',
          score,
          label: score >= 0.7 ? 'warn' : 'fail',
          explanation: `${failed.length}/${results.length} ES|QL ${plural(
            failed.length,
            'query',
            'queries'
          )} failed to compile: ${summary}${skippedNote}`,
          metadata: {
            queryCount: results.length,
            failedCount: failed.length,
            skippedCount,
            failures: failed,
          },
        },
      ],
    };
  },
};
