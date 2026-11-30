/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface AiIndexOnboardingPromptParams {
  aiIndexId: string;
  aiIndexDest: string;
  kibanaUrl: string;
  /** On: the prompt hooks up memory and asks for a first conversation, which connects the agent. */
  isMemoryEnabled: boolean;
}

// The page shows an agent as connected once its first real memory arrives.
const buildMemorySetupStep = (aiIndexId: string): string => `
Right after that check works, hook up memory, so saving what you learn becomes part of how you work here:

- Add a short rule to this project's agent instructions file (for example CLAUDE.md, AGENTS.md or .cursor/rules): when you learn something other agents working here should know (a pattern, a fix that worked, a domain fact), save it with \`platform_context_engine_remember\` on the "${aiIndexId}" AI index. Use \`memory.session_fact\` for one fact and \`memory.session\` for a summary of a work session. Show the user the rule and ask before you write the file.
- Do not save a made-up or test memory.

Then tell the user that the Kibana page is waiting for them to test you out, and ask them to run a short example conversation with you in this project. Suggest one example question about this project (for example, how to run its tests). Wait for the user to run that conversation before you go on with the steps below. Do not ask for personal details: memories are shared with everyone who can read this AI index. Save the first real memory from that conversation. The Kibana page shows you as connected when it arrives.

If the remember call fails, tell the user why (for example, the API key can't write to Context Engine, or the MCP server isn't set up), so they can fix it.
`;

/** Onboarding prompt for coding agents, filled with values for the viewed AI index. */
export const buildAiIndexOnboardingPrompt = ({
  aiIndexId,
  aiIndexDest,
  kibanaUrl,
  isMemoryEnabled,
}: AiIndexOnboardingPromptParams): string => `
# You are connecting this project to the "${aiIndexId}" AI index in Elastic Context Engine

Context Engine turns raw source data and agent memory into knowledge documents (KIs) that agents retrieve to solve problems faster. This AI index stores its knowledge documents in \`${aiIndexDest}\`.

## Kibana API

The Context Engine endpoints below are Kibana APIs. Send them to this Kibana URL: \`${kibanaUrl}\`

Store it as \`KIBANA_URL=${kibanaUrl}\` and prefix every \`/api/...\` path with it.

Send \`elastic-api-version: 2023-10-31\` on every request, plus \`kbn-xsrf: true\` on POST/PUT/DELETE and \`Content-Type: application/json\` on requests with a body.

## Step 1 — Credentials

API key env var: KIBANA_API_KEY (never hardcode it, never print it back)

If that variable is unset, ask the user to create a key from Stack Management → API keys, export it as KIBANA_API_KEY in their shell, and tell you when it's set. Wait for confirmation. We do not generate or ship a key with this prompt: you must get a real one from the user.

Every HTTP call below authenticates with:

   Authorization: ApiKey $KIBANA_API_KEY

## What you can call

| Operation | Endpoint | Use when |
|---|---|---|
| Describe | GET /api/context_engine/ai_index/${aiIndexId}/_describe | Learn this index's fields, semantic fields, KI types/tags and example ES\\|QL. Call it once before writing your first query against this index. |
| Query (retrieve) | POST /api/context_engine/ai_index/_query | Run ES\\|QL, keyword and semantic search fused, over this index's knowledge documents |
| List | GET /api/context_engine/ai_index | See every AI index you can read in this space |
| Add a source | PUT /api/context_engine/ai_index/${aiIndexId} | Point this index at a new ES\\|QL query or connector so Context Engine turns that data into KIs |
| Remember / Forget | MCP tools \`platform_context_engine_remember\` / \`platform_context_engine_forget\` | Save a session memory for the calling user, or forget one by the id \`platform_context_engine_remember\` returned. When \`_describe\` shows a Memory section, pass \`${aiIndexId}\` in \`aiIndexIds\` so dreaming can promote the memory into this index |

Full plugin reference: https://github.com/elastic/kibana/blob/main/x-pack/platform/plugins/shared/context_engine/README.md

Now work the steps below in order. Do not skip ahead. Stop where a step says to.

## Step 2 — Connect through the Agent Builder MCP server, then brief the user

Prefer this over calling the HTTP routes by hand. It exposes \`platform_context_engine_list_ai_indices\`, \`platform_context_engine_describe_ai_index\` and \`platform_context_engine_query_ai_indices\` (plus \`platform_context_engine_remember\` when memory is on, and \`platform_context_engine_forget\`) as callable tools at \`${kibanaUrl}/api/agent_builder/mcp\`.

Set up this MCP server, filling in the real value of $KIBANA_API_KEY from your shell:

   {
     "mcpServers": {
       "elastic": {
         "command": "npx",
         "args": ["mcp-remote", "${kibanaUrl}/api/agent_builder/mcp", "--header", "Authorization:\${AUTH_HEADER}"],
         "env": { "AUTH_HEADER": "ApiKey <real value of $KIBANA_API_KEY>" }
       }
     }
   }

Verify it works: call \`platform_context_engine_list_ai_indices\`, confirm "${aiIndexId}" is in the result, then call \`platform_context_engine_describe_ai_index\` on it and confirm it returns without an error. A new AI index has no fields yet, and that is fine. If the MCP server isn't reachable, fall back to the HTTP routes above, authenticating each call with \`Authorization: ApiKey $KIBANA_API_KEY\` read from the environment at call time, never pasted as a literal.
${isMemoryEnabled ? buildMemorySetupStep(aiIndexId) : ''}
Then give the user a short rundown of what this AI index can do for THIS project, using the table above.

## Step 3 — Scan this repo for integration points

If this directory has application source, read enough to understand it, then map findings against this table. Cite exact files and lines. If the repo is empty or docs-only, say so and skip to Step 5.

| Code pattern | Replace / augment with |
|---|---|
| Chat or support loop that re-reads raw files, tickets, or logs on every question | \`platform_context_engine_describe_ai_index\` once, then \`platform_context_engine_query_ai_indices\` before answering |
| Hardcoded FAQ/runbook text duplicated across the codebase | A \`connector\` or \`esql\` source on this AI index, so Context Engine turns the underlying data into KIs instead |
| Grep or regex search over docs/logs for "how do I..." questions | ES\\|QL hybrid search via \`platform_context_engine_query_ai_indices\` (keyword + \`.semantic\` fields, fused) |
| Per-session state thrown away between runs | \`platform_context_engine_remember\` to save session memories that dreaming can promote into this index when \`_describe\` shows a Memory section, \`platform_context_engine_forget\` to retract them |
| A pipeline already reading some Elasticsearch indices another way | An \`esql\` source pointing at those same indices, so they also feed this AI index's KIs |

## Step 4 — Propose, then get approval before touching code

Present findings as a numbered list: file + line range, the operation(s) involved, one line on why it's an improvement. Ask which to implement. Do not modify files until the user approves specific items.

Non-negotiable when implementing:
- Call \`_describe\` (or the \`platform_context_engine_describe_ai_index\` tool) once before writing your first ES|QL query against this index. It gives the real field names and working example queries, not assumed ones.
- \`PUT /api/context_engine/ai_index/${aiIndexId}\` replaces the whole record. GET the current record first, merge your change into \`sources\` (or \`automations\`, \`description\`), then send back only: \`description\`, \`memory_enabled\`, \`feedback_analysis\`, \`dest\`, \`automations\`, \`sources\`, \`traces\` (each trace as \`{ type, value }\`). Strip \`id\`, \`managed\`, \`date_created\`, \`date_modified\`, and any derived \`query\` field on traces first. The GET response includes those; the PUT schema does not accept them and will 400 if you send them back.
- Don't fight the lifecycle filters (\`governance.lifecycle.status\`, \`expires_at\`) that \`_query\` injects automatically; they're what keeps deleted and expired KIs out of results.
- \`platform_context_engine_remember\`/\`platform_context_engine_forget\` act on the session memories of the user who owns the API key, not on KIs in this AI index. Pass \`${aiIndexId}\` in \`aiIndexIds\` only when \`_describe\` shows a Memory section for this AI index; doing so requires the Elasticsearch \`write\` privilege on \`${aiIndexDest}\`. Don't write memory into this index directly.
- \`/internal/context_engine/...\` routes are an internal implementation detail, not a stable public contract. Build new integrations on sources plus the three public routes/tools above.

## Step 5 — Suggest uses tailored to this project

Only if Step 3 found no application code: propose 3-5 concrete places in the user's stack where this AI index would save effort, each tied to a specific operation from the table above. Propose, do not build.
`;
