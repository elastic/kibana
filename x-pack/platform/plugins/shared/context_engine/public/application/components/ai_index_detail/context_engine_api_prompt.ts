/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Values for the prompts of the Connect agent tabs. */
export interface ConnectAgentPromptParams {
  aiIndexId: string;
  kibanaUrl: string;
  isMemoryEnabled: boolean;
}

/** How every Context Engine API request authenticates. */
export const API_HEADERS = `Every request sends \`Authorization: ApiKey <key>\` with the key from the \`KIBANA_API_KEY\` environment variable, plus \`elastic-api-version: 2023-10-31\`. POST requests also send \`kbn-xsrf: true\` and \`Content-Type: application/json\`.`;

export const INTERNAL_ROUTES_RULE =
  'Do not use `/internal/...` routes: they are not a stable contract.';

export const README_LINK =
  'https://github.com/elastic/kibana/blob/main/x-pack/platform/plugins/shared/context_engine/README.md';

/** The `_recall` endpoint, searching memories and conversations only when memory is on. */
export const buildRecallApi = (aiIndexId: string, isMemoryEnabled: boolean): string => {
  const include = isMemoryEnabled
    ? `["ai_index:${aiIndexId}", "session_memory", "session_events"]`
    : `["ai_index:${aiIndexId}"]`;
  const searches = isMemoryEnabled
    ? 'the knowledge in this AI index, the saved memories, and the saved conversations'
    : 'the knowledge in this AI index';
  return `- **Recall:** \`POST /api/context_engine/_recall\`
  Body: \`{ "query": "<what to look for>", "include": ${include} }\`. Searches ${searches}. Returns \`results\`, most relevant first, each with \`id\`, \`source\` and \`content\`.
`;
};

/** The `_remember` and `_forget` endpoints. */
export const buildRememberAndForgetApis = (aiIndexId: string, sessionId: string): string => `
- **Remember:** \`POST /api/context_engine/memory/_remember\`
  Body: \`{ "session_id": "${sessionId}", "content": "<the memory>", "ai_index_ids": ["${aiIndexId}"] }\`, plus \`"id"\` to revise an existing memory. Returns 202 with the memory \`id\` and writes it in the background, so it can be found a few seconds later.
- **Forget:** \`POST /api/context_engine/memory/_forget\`
  Body: \`{ "items": [{ "source": "session_memory", "id": "<memory id>" }, { "source": "ai_index:${aiIndexId}", "id": "<knowledge id>" }] }\`. Pass 1 to 100 pairs from \`_recall\`. The sources \`session_events\` and wildcards like \`ai_index:*\` are invalid.
  Forgetting a memory leaves promoted knowledge intact. Deleting a shared knowledge indicator removes it for everyone but leaves memories and conversations intact. The caller needs Elasticsearch access to read and modify the backing document.
  Returns one \`{ source, id, outcome }\` per unique pair. The outcome is \`forgotten\`, \`already_forgotten\`, \`not_found\` or \`failed\`. A failed result also includes \`error\`.
`;
