/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { EvaluatorDefinition } from '../types';
import { collectRoundText } from '../round_text';

const ESQL_BLOCK_PATTERN = /```(?:esql|ES\|QL|esql-query)\s*\n([\s\S]*?)```/gi;
// Inline ES|QL: starts with FROM and runs over lines that continue with `|`; it ends at
// a line that does not, a fence or end of input, so trailing prose is not compiled.
// Case-sensitive and the source list stays on one line, so prose "from last week" followed
// by a markdown table is not read as a query.
const INLINE_ESQL_PATTERN =
  /\bFROM[ \t]+[\w.*, \t-]+(?:\r?\n[ \t]*)?\|[\s\S]*?(?=\n(?![ \t]*\|)|```|$)/g;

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
  INLINE_ESQL_PATTERN.lastIndex = 0;
  m = INLINE_ESQL_PATTERN.exec(unfenced);
  while (m) {
    const q = m[0].trim();
    if (q) queries.add(q);
    m = INLINE_ESQL_PATTERN.exec(unfenced);
  }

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
  rawQuery: string
): Promise<QueryCheckResult> => {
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
  async evaluate({ round, trace }) {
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

    if (!trace) {
      return { scores: [], notApplicable: { reason: 'No Elasticsearch access without a trace' } };
    }

    const checked = await Promise.all(
      queries.slice(0, MAX_QUERIES).map((q) => verifyQuery(trace.esClient, q))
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
          )} skipped (Elasticsearch error other than 400/404, or cap)`,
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
