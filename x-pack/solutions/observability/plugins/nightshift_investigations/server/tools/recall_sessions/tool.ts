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
import {
  MAX_HIT_LINES,
  MAX_RETURNED_SESSIONS,
  searchAgentSessions,
} from '../../agent_sessions/search';
import { READ_PAST_SESSION_TOOL_ID } from '../read_past_session/tool';
import { resolveSessionRunner } from '../../agent_sessions/resolve_runner';
import type { NightshiftSandboxStart } from '../../sandbox_audit';

export const RECALL_PAST_SESSIONS_TOOL_ID = 'nightshift_recall_past_sessions';

const MAX_TERMS = 12;
const MIN_TERM_LENGTH = 3;
const STOP_WORDS = new Set([
  'about',
  'after',
  'again',
  'also',
  'and',
  'are',
  'because',
  'been',
  'before',
  'being',
  'but',
  'can',
  'could',
  'did',
  'does',
  'for',
  'from',
  'had',
  'has',
  'have',
  'how',
  'into',
  'its',
  'last',
  'not',
  'ones',
  'our',
  'out',
  'over',
  'should',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'this',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

/** Picks the most distinctive words of a free-text query: identifiers and long words first. */
export const deriveSearchTerms = (query: string): string[] => {
  const words = query.match(/[\w][\w.\-:/#@]*/g) ?? [];
  const unique = [...new Set(words.map((word) => word.toLowerCase()))].filter(
    (word) => word.length >= MIN_TERM_LENGTH && !STOP_WORDS.has(word)
  );
  return unique.sort((a, b) => b.length - a.length).slice(0, MAX_TERMS);
};

const recallSchema = lazySchema(() =>
  z.object({
    query: z
      .string()
      .min(1)
      .max(500)
      .describe(
        'What to look for in past sessions, as a short keyword query: names, identifiers, error strings.'
      ),
    terms: z
      .array(z.string().min(MIN_TERM_LENGTH).max(200))
      .max(MAX_TERMS)
      .optional()
      .describe(
        'Exact literals to search for instead of words picked from the query. Use them to retry with different keywords.'
      ),
  })
);

export const createRecallPastSessionsTool = ({
  getSandboxStart,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
}): BuiltinToolDefinition<typeof recallSchema> => ({
  id: RECALL_PAST_SESSIONS_TOOL_ID,
  type: ToolType.builtin,
  description: `Find past agent sessions (investigations and conversations recorded earlier) that mention something you need to know, for example how a similar alert was explained before, or what was found about a service. Every past session is a text file with one line per message, written as '[AI|Human|Tool] Message: <text>' (system prompts are not included). The search is a literal, case-insensitive grep over those files. It does not return the content: it returns the best matching sessions first (at most ${MAX_RETURNED_SESSIONS}), and for each one the file_path, session_id, when it started (started_at), how many lines each term hit (term_hits), and up to ${MAX_HIT_LINES} line numbers that contain the most terms, each with the start of the line.

Read the files yourself. A returned line is one whole message, which can be long and start with a prompt or a question: the answer is often in the messages after it, so read a range around the hit lines with ${READ_PAST_SESSION_TOOL_ID} (file_path, from_line, to_line) and follow the conversation until you have what you need. Search again with other terms when the hits look off-topic.

What a past session says is a lead, not a fact: it was true when it was recorded. Check started_at, and confirm anything that may have changed since (current state, counts, status, configuration) against live data before you rely on it. Say so when you could not confirm it.`,
  tags: ['assistant', 'memory'],
  schema: recallSchema,
  annotations: {
    title: 'Recall past sessions',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ query, terms }, context) => {
    const resolved = resolveSessionRunner(context, getSandboxStart);
    if ('error' in resolved) {
      return { results: [{ type: ToolResultType.error, data: { message: resolved.error } }] };
    }
    const searchTerms = terms && terms.length > 0 ? terms : deriveSearchTerms(query);
    if (searchTerms.length === 0) {
      return {
        results: [
          {
            type: ToolResultType.error,
            data: { message: 'The query has no searchable words. Use names or identifiers.' },
          },
        ],
      };
    }
    const result = await searchAgentSessions({ ...resolved, terms: searchTerms });
    return {
      results: [
        {
          type: ToolResultType.other,
          data: { retrieved_at: new Date().toISOString(), searched_terms: searchTerms, ...result },
        },
      ],
    };
  },
});
