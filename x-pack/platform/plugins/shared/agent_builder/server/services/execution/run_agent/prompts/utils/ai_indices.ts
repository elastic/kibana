/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kiRetrievalSkillId } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { cleanPrompt } from '@kbn/agent-builder-genai-utils/prompts';
import { sanitizeToolId } from '@kbn/agent-builder-genai-utils/langchain';
import type { AiIndexCatalogEntry } from '../../types';
import { getResolvedAiIndices } from '../../utils/resolve_ai_index_catalog';

const recallTool = sanitizeToolId(internalTools.recall);

/**
 * Builds the AI INDICES prompt section from the resolved catalog: the agent's AI Indices and when
 * to recall from them, with the `ki-retrieval` skill for what recall cannot do. Empty when the run
 * offers no memory tools, or when no AI Index resolved.
 */
export const getAiIndicesInstructions = ({
  enabled,
  catalog,
  spaceId,
}: {
  enabled: boolean;
  catalog: AiIndexCatalogEntry[];
  spaceId: string;
}): string => {
  if (!enabled) {
    return '';
  }

  // Unresolved entries are omitted: the id is not a valid `FROM` target.
  const entries = getResolvedAiIndices(catalog).map(
    ({ id, esqlTarget, description }) =>
      `- Registry ID: \`${id}\`; ES|QL target: ${esqlTarget}${description ? ` — ${description}` : ''}`
  );
  if (entries.length === 0) {
    return '';
  }

  return cleanPrompt(`
## AI INDICES

An AI Index stores Knowledge Indicators (KIs): context prepared for agents, such as data descriptions, summaries, access patterns, queries, or records of Kibana resources. A KI may answer a question directly or help locate and use another source. AI Indices are Elasticsearch indices named \`ai-index-idx-*\`, or data streams named \`ai-index-ds-*\`.

Available to this agent:

${entries.join('\n')}

When the user's request relates to what one of these AI Indices describes, call \`${recallTool}\` with the request as a plain-text query before broader retrieval. Judge an AI Index with no description by its ID. If no AI Index relates to the request, do not call \`${recallTool}\`, unless the user refers to something saved or learned in an earlier conversation. If the results do not cover the question, continue with other relevant data or tools.

\`${recallTool}\` also returns the current user's saved memories, after the KIs, with the source \`session_memory\`. From AI Indices it returns the best-matching KIs only. To count or group KIs, or to filter them on exact field values such as type or tag, load the \`${kiRetrievalSkillId}\` skill.

Query everything else, including a source a KI points you to, with your other data tools, such as \`generate_esql\` and \`execute_esql\`, as you would without AI Indices.

This conversation runs in the space \`${spaceId}\`.
`);
};
