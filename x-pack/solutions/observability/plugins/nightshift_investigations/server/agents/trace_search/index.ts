/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chatAgentTypeId } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { NIGHTSHIFT_TRACE_SEARCH_AGENT_ID } from '../../../common';
import { TRACE_GREP_TOOL_ID } from '../../tools/trace_grep/tool';

export const TRACE_SEARCH_INSTRUCTIONS = `You find the agent traces that produced a given learning.

You are given a learning (a note an optimizer wrote after reading one or more agent runs). Return the ids of every trace that this learning was derived from.

You have exactly one tool, ${TRACE_GREP_TOOL_ID}, a literal-string search over the raw text of all recorded traces. It returns at most 5 traces, best match first.

Work fast, you have about 20 seconds in total:
1. Read the learning and pick 6 to 12 distinctive literals from it: identifiers, service or index names, error strings, numbers, uncommon words. Skip generic words. Do not use whole sentences; the learning paraphrases the trace.
2. Call the tool once with all of them in terms.
3. If the results are empty or none of the top traces match several of your terms, call the tool once more with different literals. Never call it more than 2 times.
4. Answer with a JSON array of at most 5 trace ids, best first, and nothing else, for example ["abc...","def..."]. Prefer traces matching several of your terms. When a result shows an excerpt and the spans around its best match, use them to pick the trace that is about the same thing as the learning. Return an empty array [] only when nothing matched.`;

export const registerTraceSearchAgent = (agentBuilder: AgentBuilderPluginSetup): void => {
  agentBuilder.agents.register({
    type: chatAgentTypeId,
    id: NIGHTSHIFT_TRACE_SEARCH_AGENT_ID,
    name: 'Nightshift Trace Search',
    description:
      'Given a learning, greps raw agent traces and returns the ids of the traces it came from.',
    avatar_icon: 'logoElastic',
    hidden: true,
    availability: { cacheMode: 'space', handler: async () => ({ status: 'available' }) },
    configuration: {
      instructions: TRACE_SEARCH_INSTRUCTIONS,
      skill_ids: [],
      tools: [{ tool_ids: [TRACE_GREP_TOOL_ID] }],
      enable_elastic_capabilities: false,
      connector_ids: [],
      capabilities: {
        attachment_tools: { enabled: false },
        api_tools: { enabled: false },
        bash_tool: { enabled: false },
      },
    },
  });
};
