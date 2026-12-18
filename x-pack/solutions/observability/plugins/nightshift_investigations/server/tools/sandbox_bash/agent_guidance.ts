/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Text the investigation agent reads about its sandbox. The online evals import it too, to tell
 * whether a name the agent used and the sandbox didn't have came from our own guidance.
 */

import { CONNECTOR_DOCS } from './connector_docs';

export const SANDBOX_BASH_TOOL_DESCRIPTION =
  'Execute a bash command inside a sandboxed container. Use this to run shell commands, scripts, or any computation that requires a shell environment. Python 3 is available as `python` (via /home/appuser/.venv/bin/python). The default working directory is /workspace. To call an external service through a Kibana connector, read /workspace/connectors.md and pass the connector id as `connector_id`: the connector credentials are then available to that single command as CONNECTOR_* environment variables (e.g. `curl -H "Authorization: $CONNECTOR_HEADER_AUTHORIZATION" "$CONNECTOR_CONFIG_<KEY>/..."`).';

/** The start of `/workspace/connectors.md`, before the list of the agent's connectors. */
export const CONNECTOR_MANIFEST_INTRO: readonly string[] = [
  '# Sandbox Connectors',
  '',
  'Connector credentials are never stored in this sandbox. To use a connector, pass its id as the',
  '`connector_id` parameter of the bash tool. For that single command only, the environment contains:',
  '',
  '- `CONNECTOR_ID`, `CONNECTOR_TYPE`',
  '- `CONNECTOR_CONFIG_<KEY>` for each connector setting',
  '- `CONNECTOR_HEADER_<NAME>` for each normalized authentication header (e.g. `CONNECTOR_HEADER_AUTHORIZATION`)',
  '',
  'Keys are upper-cased with non-alphanumerics replaced by `_`. Discover the names available for a connector with:',
  '```bash',
  'env | grep ^CONNECTOR_ | cut -d= -f1',
  '```',
  'Then call the service directly, e.g.:',
  '```bash',
  'curl -sS -H "Authorization: $CONNECTOR_HEADER_AUTHORIZATION" "$CONNECTOR_CONFIG_<KEY>/..."',
  '```',
  'Never print, log, or write credential values to files; they are redacted from command output.',
  'Only the connectors listed below can be requested.',
];

/** The end of `/workspace/connectors.md`, after the list of the agent's connectors. */
export const CONNECTOR_MANIFEST_GUIDES: readonly string[] = [
  '',
  '---',
  '',
  '# Service guides',
  '',
  'API recipes and how to authenticate through a connector, or without credentials where the',
  'service allows it. Read one when you need that service.',
  '',
  ...CONNECTOR_DOCS.map(({ service, path }) => `- ${service}: \`${path}\``),
];
