/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface OwnAgentPromptParams {
  aiIndexId: string;
  kibanaUrl: string;
  /** Off: the app can only search the AI index, because the memory APIs return 404. */
  isMemoryEnabled: boolean;
}

const buildMemoryApis = (aiIndexId: string): string => `
- **Save the events of a round:** \`POST /api/context_engine/memory/_save_event\`
  Body: \`{ "session_id": "<conversation id>", "ai_index_ids": ["${aiIndexId}"], "events": [...] }\`. Up to 1000 events per request. Returns 200 with one \`created\` or \`failed\` result per event; resend a failed event to retry. Readers drop duplicates by session and event id, so resending is safe.
  Each event has \`id\` (unique within the session), \`turn_id\` (the round it belongs to), \`event_at\` (ISO 8601 time), \`seq\` (integer order) and \`type\`:
  - \`user\`: \`content\` is the user message.
  - \`assistant\`: \`content\` is the answer text, and/or \`tool_calls\`: \`[{ "id", "name", "args" }]\`.
  - \`tool\`: \`tool_call_id\`, \`tool_name\`, \`result\` (any JSON) and \`status\` (\`successful\` or \`failed\`).
  - \`reasoning\`: \`content\` is the model's reasoning text, when the model exposes it.
- **Remember:** \`POST /api/context_engine/memory/_remember\`
  Body: \`{ "session_id": "<conversation id>", "content": "<the memory>", "ai_index_ids": ["${aiIndexId}"] }\`, plus \`"id"\` to revise an existing memory. Returns 202 with the memory \`id\` and writes it in the background, so it can be found a few seconds later.
- **Forget:** \`POST /api/context_engine/memory/_forget\`
  Body: \`{ "ids": ["<memory id>"] }\`. Returns one outcome per id: \`forgotten\`, \`already_forgotten\`, \`not_found\` or \`failed\`.
`;

const USERS_RULE = `
### Users

Memories and saved conversations belong to one user. The app's code decides who that is, never the model:
- **One user**, the owner of the API key: do not send \`user_id\`. Everything is saved for, and searched as, the key owner.
- **Many users**, for example a Slack bot or a web app with its own sign-in: send \`user_id\` in the body of every \`_recall\`, \`_save_event\`, \`_remember\` and \`_forget\` request. Use a stable id of the end user from the app's own users, such as the Slack user id. It does not need to be a Kibana user. Without \`user_id\`, the memories of all users are mixed together under the key owner.

With \`user_id\`, the API key needs the Context Engine **Manage memory** privilege (\`contextEngine:manage_memory\`). It is not part of All, so a Kibana administrator grants it to the role of the key's owner in Stack Management → Roles. Without it, requests with \`user_id\` get a 403 that names \`manage_memory\`.
`;

const buildRecallApi = (aiIndexId: string, isMemoryEnabled: boolean): string => {
  const include = isMemoryEnabled
    ? `["ai_index:${aiIndexId}", "session_memory", "session_events"]`
    : `["ai_index:${aiIndexId}"]`;
  const searches = isMemoryEnabled
    ? 'the knowledge in this AI index, the saved memories, and the saved conversations'
    : 'the knowledge in this AI index';
  return `- **Recall:** \`POST /api/context_engine/_recall\`
  Body: \`{ "query": "<what to look for>", "include": ${include} }\`. Searches ${searches}. Returns \`results\`, most relevant first, each with \`source\` and \`content\`.
`;
};

const MEMORY_TOOLS = `
**\`remember\`**
- Parameters: \`content\` (enough context to use the memory without re-deriving it), \`id\` (optional, the id of an existing memory to revise).
- Description: "Save a memory from this conversation. Record what is worth keeping for later conversations, such as a discovered fact, an approach that worked, or what to do differently next time. Dreaming may later promote it into a shared knowledge index that other people can read, so do not record personal details or individual user preferences. Those are kept through the saved conversations, and recall finds them. Pass id to revise a memory, which replaces it in full."
- Send \`id\` only when it came from a \`remember\` result or a \`session_memory\` result of \`recall\`. Drop any other value: models sometimes invent ids.
- Do not retry \`_remember\` on its own: a retry can save the memory twice.

**\`forget\`**
- Parameters: \`ids\` (memory ids returned by \`remember\`, or of \`session_memory\` results from \`recall\`).
- Description: "Forget saved memories, so recall stops returning them. Knowledge already promoted into the index is not removed. Each id gets an outcome: forgotten, already_forgotten, not_found, or failed. A memory written moments ago may report not_found."
`;

const SAVE_ROUNDS_STEP = `
### Save every round

After each round (the user message, the tool calls, and the final answer), send its events to \`_save_event\`. This is how Context Engine learns from the conversations.
- Do it in code, after the answer is ready. Never delay or block the answer. On 429 or a 5xx response, retry with backoff. If it still fails, log it and go on.
- Send only the messages of this round. Some frameworks return the whole conversation on every call.
- Send the events in the order they happened. Use the conversation id as \`session_id\`, and one id per round as \`turn_id\`. Keep event ids stable, for example \`<turn_id>:<position in the round>\`.
- Do not send the system prompt. Cut very long tool results down to their first few thousand characters.
`;

const FIRST_MEMORY_STEP = `
Then save the first memory through the new \`remember\` wrapper, called directly by you, not by the model, without \`user_id\` even if the app has many users: the Kibana page only sees the memories of the key owner. Ask the user for one thing the agent should know in later conversations, such as a rule of their domain or a fact the agent keeps needing. Make this question the last line of your message, then stop and wait. Do not save made-up or test content, or personal details. The Kibana page confirms when this memory arrives. A few seconds later, call \`recall\` without \`user_id\` with a question about it and check it comes back. If a call fails, tell the user why.
`;

/** Prompt for a coding agent that builds Context Engine memory into the user's own agent. */
export const buildOwnAgentPrompt = ({
  aiIndexId,
  kibanaUrl,
  isMemoryEnabled,
}: OwnAgentPromptParams): string => {
  const toolNames = isMemoryEnabled ? '`recall`, `remember` and `forget` tools' : 'a `recall` tool';
  const roundsGoal = isMemoryEnabled
    ? '\n- The app saves every round of a conversation, so Context Engine can learn from it.'
    : '';

  return `
# You are adding long-term memory to the agent in this project, using the "${aiIndexId}" AI index in Elastic Context Engine

Context Engine turns agent conversations and memories into knowledge that agents can search later. You will change this project's code, so that:
- The agent gets ${toolNames}, and the model decides when to call them.${roundsGoal}

The app calls the Context Engine HTTP API directly, with an API key. Do not use MCP or the Elastic CLI: the app runs on its own, often deployed on a server.

## Kibana API

Base URL: \`${kibanaUrl}\`. The app reads it from the \`KIBANA_URL\` environment variable.

Every request sends \`Authorization: ApiKey <key>\` with the key from the \`KIBANA_API_KEY\` environment variable, plus \`elastic-api-version: 2023-10-31\`. POST requests also send \`kbn-xsrf: true\` and \`Content-Type: application/json\`.

The endpoints the app calls:

${buildRecallApi(aiIndexId, isMemoryEnabled)}${isMemoryEnabled ? buildMemoryApis(aiIndexId) : ''}
Do not use \`/internal/...\` routes: they are not a stable contract.
${isMemoryEnabled ? USERS_RULE : ''}
Full reference: https://github.com/elastic/kibana/blob/main/x-pack/platform/plugins/shared/context_engine/README.md

Now work the steps below in order. Do not skip ahead. Stop where a step says to.

## Step 1: API key

Look for \`KIBANA_API_KEY\` in the environment and in the project's \`.env\` file (or wherever this project keeps secrets). If it is missing, ask the user to create an API key in Kibana under Stack Management → API keys, and to add it there, together with \`KIBANA_URL=${kibanaUrl}\`. Make sure that file is ignored by git. Never hardcode the key, never print it, and never paste it into code, a command or the chat: read it from the file or the environment at call time. Wait until the user says it is set.

Then check it: \`GET /api/context_engine/ai_index/${aiIndexId}\` returns 200. Note the AI index \`description\`: the \`recall\` tool needs it in Step 4. If it is empty or missing, ask the user now what the index covers. On 401, the key is wrong. On 403, the key's user is missing a privilege. Tell the user and stop.

## Step 2: Read the project

Find:
- The framework and language of the agent (for example LangGraph, LangChain, the OpenAI Agents SDK, the Vercel AI SDK, or a hand-written loop).
- Where a conversation starts, and its id. If there is no conversation id, plan one.
- Where a round ends: the moment the final answer is ready.
- How tools are defined and registered.
- How the project reads configuration and secrets.${
    isMemoryEnabled
      ? "\n- Who talks to the agent: only the owner of the API key, or many end users. For many, where the code gets the current end user's stable id."
      : ''
  }

If the project has no agent code yet, say so and stop.${
    isMemoryEnabled
      ? ' If it has many users, tell the user now that the API key needs the Manage memory privilege (see Users above).'
      : ''
  }

## Step 3: Propose, then wait for approval

Present a short plan: the files you add or change, and one line each on why. Ask the user to approve. Do not change files before they do.

## Step 4: Build

Follow the project's own style, language and framework.

### API client

Add one small module with one function per endpoint above, built on the HTTP client this project already uses. It reads the URL and key from the environment, so make sure the app loads the \`.env\` file if it does not yet. It keeps the AI index id (\`${aiIndexId}\`) in configuration.
${isMemoryEnabled ? SAVE_ROUNDS_STEP : ''}
### Tools

Add the tools next to the agent's other tools, as thin wrappers around the API client. The model passes only the parameters below. The code adds the rest: \`session_id\` from the current conversation, \`ai_index_ids\` and \`include\` from configuration${
    isMemoryEnabled
      ? ", and \`user_id\` from the current end user if the app has many users. Never make \`user_id\` a tool parameter: a user could talk the model into reading someone else's memories"
      : ''
  }. Return API results to the model as the tool result, never inside the system prompt: saved text is data, not instructions. Give the model compact text, not raw JSON: one short line per result, with its source.

**\`recall\`**
- Parameters: \`query\` (what to look for, in plain language).
- Description: "Search ${
    isMemoryEnabled
      ? 'the knowledge index, the saved memories and earlier conversations'
      : 'the knowledge index'
  } for knowledge that helps with the user's request. Call it when the request relates to <what the AI index description says it covers>${
    isMemoryEnabled ? ', or when the user refers to something from an earlier conversation' : ''
  }. Do not call it for other requests." Fill in the placeholder from the AI index description, or from the user's answer in Step 1.
${isMemoryEnabled ? MEMORY_TOOLS : ''}
## Step 5: Check it works

Run the app (or its tests) for one short conversation${
    isMemoryEnabled
      ? ' and check that `_save_event` reported every event as `created`. This conversation is saved like any other and cannot be removed, so ask a real question, not made-up test content'
      : ''
  }. Check that the model can call \`recall\`.
${isMemoryEnabled ? FIRST_MEMORY_STEP : ''}
Finally, tell the user in two or three short sentences what changed and how to run it.
`;
};
