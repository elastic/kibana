/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';

export const TRACE_GREP_TOOL_ID = 'nightshift_trace_grep';

/**
 * The trace corpus lives in an index where each span is one document: `trace_id` (keyword) and
 * `text` (wildcard), the span's attributes flattened to `key: value` lines. The `wildcard` field
 * type is built for grep-style `*substring*` lookups, so a search is answered by the index
 * instead of scanning every span in the tool. The recall eval sets `NIGHTSHIFT_TRACE_GREP_INDEX`
 * to a frozen corpus so the run's own live traces, which contain the learning being searched
 * for, are never searched.
 */
const getTracesIndex = (): string =>
  process.env.NIGHTSHIFT_TRACE_GREP_INDEX || 'traces-agent_builder.otel-*';
const TEXT_FIELD = 'text';
const MIN_TERM_LENGTH = 3;
const MAX_TERM_LENGTH = 200;
const MAX_TERMS = 20;
export const MAX_RETURNED_TRACES = 5;
const MAX_SPAN_HITS = 10_000;

const traceGrepSchema = lazySchema(() =>
  z.object({
    terms: z
      .array(z.string().min(MIN_TERM_LENGTH).max(MAX_TERM_LENGTH))
      .min(1)
      .max(MAX_TERMS)
      .describe(
        `Literal strings to find, matched case-insensitively anywhere in the text of a span. A span matches when it contains at least one of the terms. Each term needs at least ${MIN_TERM_LENGTH} characters.`
      ),
    max_traces: z
      .number()
      .int()
      .min(1)
      .max(MAX_RETURNED_TRACES)
      .optional()
      .describe(`Maximum number of traces to return. Defaults to ${MAX_RETURNED_TRACES}.`),
  })
);

/** Escapes the characters that are special in a wildcard query value. */
const escapeWildcard = (term: string): string => term.replace(/[\\*?]/g, '\\$&');

const matchedTermIndexes = (matched: string[] | Record<string, number> | undefined): number[] =>
  (Array.isArray(matched) ? matched : Object.keys(matched ?? {})).map((name) =>
    Number(name.slice(1))
  );

export const createTraceGrepTool = (): BuiltinToolDefinition<typeof traceGrepSchema> => ({
  id: TRACE_GREP_TOOL_ID,
  type: ToolType.builtin,
  description: `Grep raw agent traces. Searches the text of every span (prompts, model messages, tool calls and tool results) of every recorded agent run for literal strings, and returns the ids of the traces that match, best first. A trace ranks higher the more of your terms it contains.

Use distinctive literals (identifiers, service names, error strings, numbers) rather than whole sentences: the text you search for was usually paraphrased or only partly present in the trace. Pass several terms at once; search again with different terms when results look weak. At most ${MAX_RETURNED_TRACES} traces are returned.`,
  tags: ['investigation'],
  schema: traceGrepSchema,
  annotations: {
    title: 'Trace grep',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ terms, max_traces: maxTraces }, { esClient }) => {
    const uniqueTerms = [...new Set(terms.map((term) => term.trim()).filter(Boolean))];
    const response = await esClient.asCurrentUser.search<{ trace_id?: string }>({
      index: getTracesIndex(),
      size: MAX_SPAN_HITS,
      track_total_hits: false,
      _source: ['trace_id'],
      query: {
        bool: {
          minimum_should_match: 1,
          should: uniqueTerms.map((term, index) => ({
            wildcard: {
              [TEXT_FIELD]: {
                value: `*${escapeWildcard(term)}*`,
                case_insensitive: true,
                _name: `t${index}`,
              },
            },
          })),
        },
      },
    });

    const byTrace = new Map<string, { terms: Set<number>; spans: number }>();
    for (const hit of response.hits.hits) {
      const traceId = hit._source?.trace_id;
      if (!traceId) continue;
      const entry = byTrace.get(traceId) ?? { terms: new Set<number>(), spans: 0 };
      entry.spans++;
      for (const index of matchedTermIndexes(hit.matched_queries)) entry.terms.add(index);
      byTrace.set(traceId, entry);
    }

    const limit = maxTraces ?? MAX_RETURNED_TRACES;
    const traces = [...byTrace.entries()]
      .sort(([, a], [, b]) => b.terms.size - a.terms.size || b.spans - a.spans)
      .slice(0, limit)
      .map(([traceId, { terms: matched, spans }]) => ({
        trace_id: traceId,
        matched_terms: [...matched].sort((a, b) => a - b).map((index) => uniqueTerms[index]),
        matching_spans: spans,
      }));

    return {
      results: [
        {
          type: ToolResultType.other,
          data: {
            total_matching_traces: byTrace.size,
            returned: traces.length,
            ...(response.hits.hits.length >= MAX_SPAN_HITS
              ? {
                  warning: 'Too many matching spans; results are partial. Use more specific terms.',
                }
              : {}),
            traces,
          },
        },
      ],
    };
  },
});
