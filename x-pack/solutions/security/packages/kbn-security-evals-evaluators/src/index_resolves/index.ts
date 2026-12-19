/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { collectRoundText } from '../round_text';

// Index patterns are only extracted where the text signals an index context:
//   - ES|QL `FROM <pattern>, <pattern>` clauses
//   - `index:` / `index pattern <x>` mentions
//   - backticked tokens that are not field paths and look index-shaped
//   - bare tokens that match a recognisable index shape (`logs-*`, `.alerts-*`)
// Case-sensitive: prose "from well-known." must not read as a FROM clause. Lowercase
// queries are still caught when their patterns have a known index shape.
const FROM_CLAUSE_PATTERN =
  /\bFROM\s+([\w.*-]+(?:\s*,\s*[\w.*-]+)*)(?=\s*(?:\||\r?\n|$)|\s+METADATA\b)/g;
const INDEX_CONTEXT_PATTERN =
  /\bindex(?:es)?(?:\s+pattern)?s?\s*[:=]\s*[`'"]?([\w.*-]+(?:\s*,\s*[\w.*-]+)*)|\bindex\s+pattern\s+[`'"]?([\w.*-]+)/gi;
const BACKTICKED_PATTERN = /`([^`\s]+)`/g;

const WILDCARD_SUFFIX_SHAPE = /^\.?[a-z0-9][\w.-]*-\*$/;
const KIBANA_HIDDEN_PREFIX_SHAPE =
  /^\.(?:alerts|internal|ds|kibana|fleet|items|lists|siem)[\w.*-]*$/;
const DATA_STREAM_SHAPE = /^(?:logs|metrics|traces|synthetics)-(?=[\w.-]*[.*])[\w.*-]+$/;
// ECS-style field paths (`host.name`, `process.entity_id`, `@timestamp`) are
// backticked in ES|QL as often as index names are.
// Segments after the first may hold hyphens (`kubernetes.labels.app-name`).
const FIELD_PATH_SHAPE = /^@?[a-z_][a-z0-9_]*(?:\.@?[a-z0-9_-]+)*$/i;

const FILE_EXTENSION =
  /\.(?:txt|json|ya?ml|md|jsx?|tsx?|py|log|csv|xml|html?|png|jpe?g|conf|cfg|ini|sh|exe|dll|pdf|zip|gz)$/i;

const stripPunctuation = (token: string): string =>
  token.replace(/^[(\[{'"`]+/, '').replace(/[.,;:!?)\]}'"`]+$/, '');

// Common words / keywords / schema terms that match the index regex but are
// obviously not index patterns. Keeping this list short — the real filter is
// "does ES know about it".
const NON_INDEX_KEYWORDS = new Set([
  'from',
  'where',
  'stats',
  'eval',
  'sort',
  'limit',
  'keep',
  'drop',
  'rename',
  'grok',
  'dissect',
  'enrich',
  'row',
  'show',
  'meta',
  'mv_expand',
  'by',
  'and',
  'or',
  'not',
  'null',
  'true',
  'false',
  'asc',
  'desc',
]);

// ES index names are lowercase, cannot start with `-`, `_` or `+`, and cannot hold
// `\ / ? " < > | , #` or spaces. `(`, `)`, `@` and `:` are rejected too: they mark code,
// scoped packages and remote-cluster syntax, not names the agent would query.
const INVALID_INDEX_NAME = /^[-_+]|[A-Z\\/?"<>|\s,#()@:]/;
const DATE_OR_DATE_MATH = /^(?:\d{4}-\d{2}(?:-\d{2})?|now[-+/])/i;

const looksLikeIndexPattern = (candidate: string): boolean => {
  if (!candidate) return false;
  if (INVALID_INDEX_NAME.test(candidate) || DATE_OR_DATE_MATH.test(candidate)) return false;
  const lower = candidate.toLowerCase();
  if (NON_INDEX_KEYWORDS.has(lower)) return false;
  // A bare identifier like "foo" is almost never an index.
  if (!/[-.*]/.test(candidate)) return false;
  // Version strings like "8.11.0" — skip.
  if (/^\d[\d.]*$/.test(candidate)) return false;
  if (FILE_EXTENSION.test(candidate)) return false;
  return true;
};

const hasKnownIndexShape = (candidate: string): boolean =>
  WILDCARD_SUFFIX_SHAPE.test(candidate) ||
  KIBANA_HIDDEN_PREFIX_SHAPE.test(candidate) ||
  DATA_STREAM_SHAPE.test(candidate);

const extractIndexPatterns = (content: string): string[] => {
  const found = new Set<string>();

  const addContextual = (list: string | undefined) => {
    if (!list) return;
    for (const piece of list.split(',')) {
      const candidate = stripPunctuation(piece.trim());
      if (looksLikeIndexPattern(candidate)) found.add(candidate);
    }
  };

  for (const m of content.matchAll(FROM_CLAUSE_PATTERN)) addContextual(m[1]);
  for (const m of content.matchAll(INDEX_CONTEXT_PATTERN)) addContextual(m[1] ?? m[2]);
  for (const m of content.matchAll(BACKTICKED_PATTERN)) {
    const candidate = stripPunctuation(m[1]);
    if (hasKnownIndexShape(candidate) || !FIELD_PATH_SHAPE.test(candidate)) {
      // Without index context a backticked token must look index-shaped (wildcard, known
      // shape or 2+ hyphens); `web-01`, `user-agent` or `docker-compose` are not checked.
      if (hasKnownIndexShape(candidate) || candidate.includes('*') || /-.*-/.test(candidate)) {
        addContextual(m[1]);
      }
    }
  }

  for (const token of content.split(/[\s,;]+/)) {
    const candidate = stripPunctuation(token);
    if (looksLikeIndexPattern(candidate) && hasKnownIndexShape(candidate)) {
      found.add(candidate);
    }
  }

  return Array.from(found);
};

// Bounds the requests one round can trigger; the rest are reported as skipped.
const MAX_PATTERNS = 20;

interface ResolveResult {
  pattern: string;
  resolved: boolean;
  // Not checked (system index, cap, or a non-404 ES failure): never counts against the agent.
  skipped?: boolean;
  reason?: string;
}

// An empty resolution is a soft failure: the output names a pattern this cluster can't satisfy.
const resolvePattern = async (
  esClient: ElasticsearchClient,
  pattern: string
): Promise<ResolveResult> => {
  // Patterns come from trace text and the client may be the internal user, so system
  // and hidden indices are not probed.
  if (pattern.startsWith('.')) {
    return { pattern, resolved: false, skipped: true, reason: 'System/hidden index not checked' };
  }
  try {
    const res = (await (
      esClient as unknown as {
        indices: {
          resolveIndex: (p: {
            name: string;
            expand_wildcards?: string;
          }) => Promise<{ indices?: unknown[]; aliases?: unknown[]; data_streams?: unknown[] }>;
        };
      }
    ).indices.resolveIndex({
      name: pattern,
      expand_wildcards: 'open',
    })) as { indices?: unknown[]; aliases?: unknown[]; data_streams?: unknown[] };

    const total =
      (res.indices?.length ?? 0) + (res.aliases?.length ?? 0) + (res.data_streams?.length ?? 0);

    return total > 0
      ? { pattern, resolved: true }
      : { pattern, resolved: false, reason: 'Pattern matches zero indices/aliases/data streams' };
  } catch (err) {
    // `404 index_not_found_exception` is the expected "doesn't exist" signal from
    // resolveIndex. Anything else (403, transport, timeout) says nothing about the
    // agent's output, so it is skipped rather than counted as unresolved.
    const { meta, statusCode } = err as {
      meta?: { statusCode?: number; body?: { error?: { type?: string; reason?: string } } };
      statusCode?: number;
    };
    const body = meta?.body?.error;
    const reason = body?.reason ?? (err as Error).message ?? String(err);
    const notFound =
      body?.type === 'index_not_found_exception' || (meta?.statusCode ?? statusCode) === 404;
    return notFound
      ? { pattern, resolved: false, reason }
      : { pattern, resolved: false, skipped: true, reason };
  }
};

export const indexResolvesEvaluator: RegisteredEvaluatorDefinition = {
  name: 'security-skill-index-resolves',
  version: '1.0.0',
  kind: 'code',
  direction: 'maximize',
  description:
    'Verifies every index/data-stream pattern referenced in the round output resolves on the active cluster.',
  async evaluate({ round, trace }) {
    const content = collectRoundText(round);
    const patterns = extractIndexPatterns(content);

    if (patterns.length === 0) {
      return {
        scores: [
          {
            name: 'security-skill-index-resolves',
            score: 1.0,
            label: 'pass',
            explanation: 'No index patterns to resolve',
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

    const checked = await Promise.all(
      patterns.slice(0, MAX_PATTERNS).map((p) => resolvePattern(queryClient, p))
    );
    const capped: ResolveResult[] = patterns
      .slice(MAX_PATTERNS)
      .map((pattern) => ({ pattern, resolved: false, skipped: true, reason: 'Over pattern cap' }));
    const all = [...checked, ...capped];
    const skipped = all.filter((r) => r.skipped);
    const results = all.filter((r) => !r.skipped);
    const unresolved = results.filter((r) => !r.resolved);

    if (results.length === 0) {
      return {
        scores: [],
        notApplicable: {
          reason: `All ${skipped.length} index pattern${
            skipped.length === 1 ? ' was' : 's were'
          } skipped (system index, cap or Elasticsearch error)`,
        },
      };
    }
    const score = (results.length - unresolved.length) / results.length;
    const skippedNote = skipped.length > 0 ? `; ${skipped.length} skipped (not checked)` : '';

    if (unresolved.length === 0) {
      return {
        scores: [
          {
            name: 'security-skill-index-resolves',
            score: 1.0,
            label: 'pass',
            explanation: `All ${results.length} referenced index pattern${
              results.length === 1 ? '' : 's'
            } resolved${skippedNote}`,
            metadata: { patternCount: results.length, skippedCount: skipped.length },
          },
        ],
      };
    }

    const summary = unresolved
      .slice(0, 5)
      .map((f) => `"${f.pattern}"`)
      .join(', ');

    return {
      scores: [
        {
          name: 'security-skill-index-resolves',
          // Soft-fail threshold: if ≥70% resolved we warn; otherwise fail. This
          // avoids hard-failing when the output references one optional dataset.
          score,
          label: score >= 0.7 ? 'warn' : 'fail',
          explanation: `${unresolved.length}/${results.length} index pattern${
            unresolved.length === 1 ? ' does' : 's do'
          } not resolve on this cluster: ${summary}${skippedNote}`,
          metadata: {
            patternCount: results.length,
            unresolvedCount: unresolved.length,
            skippedCount: skipped.length,
            unresolved,
          },
        },
      ],
    };
  },
};
