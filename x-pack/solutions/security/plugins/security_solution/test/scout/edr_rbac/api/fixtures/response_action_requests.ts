/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CANCEL_ROUTE,
  EXECUTE_ROUTE,
  GET_FILE_ROUTE,
  GET_PROCESSES_ROUTE,
  ISOLATE_HOST_ROUTE_V2,
  KILL_PROCESS_ROUTE,
  MEMORY_DUMP_ROUTE,
  RUN_SCRIPT_ROUTE,
  SCAN_ROUTE,
  SUSPEND_PROCESS_ROUTE,
  UNISOLATE_HOST_ROUTE_V2,
  UPLOAD_ROUTE,
} from '../../../../../common/endpoint/constants';
import {
  RESPONSE_ACTION_API_COMMANDS_NAMES,
  type ResponseActionsApiCommandNames,
} from '../../../../../common/endpoint/service/response_actions/constants';

export interface ResponseActionRequest {
  readonly command: ResponseActionsApiCommandNames;
  readonly path: string;
  readonly body: Record<string, unknown> | Buffer;
  /** Empty except for `upload`, whose route accepts `multipart/form-data` only. */
  readonly headers: Readonly<Record<string, string>>;
}

interface RequestTemplate {
  readonly path: string;
  readonly extraBody: Readonly<Record<string, unknown>>;
}

const UPLOAD_FILE_NAME = 'scout_upload.txt';
const UPLOAD_FILE_CONTENT = 'scout';

/**
 * Minimal bodies that pass each route's schema, so the request reaches the endpoint authz check.
 * `runscript` and `cancel` need an explicit `agent_type`: their `parameters` schema is chosen from
 * it, and the field's default does not apply there. `memory-dump` needs it too: its route handler
 * reports the command as disabled for any other agent type, a missing one included.
 */
const REQUEST_TEMPLATES: Readonly<Record<ResponseActionsApiCommandNames, RequestTemplate>> = {
  isolate: { path: ISOLATE_HOST_ROUTE_V2, extraBody: {} },
  unisolate: { path: UNISOLATE_HOST_ROUTE_V2, extraBody: {} },
  'kill-process': { path: KILL_PROCESS_ROUTE, extraBody: { parameters: { pid: 123 } } },
  'suspend-process': { path: SUSPEND_PROCESS_ROUTE, extraBody: { parameters: { pid: 123 } } },
  'running-processes': { path: GET_PROCESSES_ROUTE, extraBody: {} },
  'get-file': { path: GET_FILE_ROUTE, extraBody: { parameters: { path: '/tmp/scout' } } },
  execute: { path: EXECUTE_ROUTE, extraBody: { parameters: { command: 'ls' } } },
  upload: { path: UPLOAD_ROUTE, extraBody: { parameters: {} } },
  scan: { path: SCAN_ROUTE, extraBody: { parameters: { path: '/tmp/scout' } } },
  runscript: {
    path: RUN_SCRIPT_ROUTE,
    extraBody: { agent_type: 'endpoint', parameters: { scriptId: 'scout-script-id' } },
  },
  cancel: {
    path: CANCEL_ROUTE,
    extraBody: { agent_type: 'endpoint', parameters: { id: 'scout-action-id' } },
  },
  'memory-dump': {
    path: MEMORY_DUMP_ROUTE,
    extraBody: { agent_type: 'endpoint', parameters: { type: 'kernel' } },
  },
};

/**
 * Hand-built because the Scout `apiClient` sends a Buffer as-is and has no form-data helper. Every
 * non-file field is JSON-encoded, which is how the route schema reads multipart text fields.
 */
const toMultipartBody = (
  fields: Readonly<Record<string, unknown>>
): { body: Buffer; contentType: string } => {
  const boundary = `----scout-${Date.now().toString(16)}`;
  const parts = Object.entries(fields).map(
    ([name, value]) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${JSON.stringify(
        value
      )}\r\n`
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${UPLOAD_FILE_NAME}"\r\n` +
      `Content-Type: text/plain\r\n\r\n${UPLOAD_FILE_CONTENT}\r\n`
  );
  parts.push(`--${boundary}--\r\n`);

  return {
    body: Buffer.from(parts.join(''), 'utf8'),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
};

const buildRequest = (
  command: ResponseActionsApiCommandNames,
  endpointId: string
): ResponseActionRequest => {
  const { path, extraBody } = REQUEST_TEMPLATES[command];
  const fields = { endpoint_ids: [endpointId], ...extraBody };

  if (command !== 'upload') {
    return { command, path, body: fields, headers: {} };
  }

  const { body, contentType } = toMultipartBody(fields);

  return { command, path, body, headers: { 'Content-Type': contentType } };
};

/** One request per response action API command, all aimed at `endpointId`. */
export const responseActionRequests = (endpointId: string): readonly ResponseActionRequest[] =>
  RESPONSE_ACTION_API_COMMANDS_NAMES.map((command) => buildRequest(command, endpointId));
