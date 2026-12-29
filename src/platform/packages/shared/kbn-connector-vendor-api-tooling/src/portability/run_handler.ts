/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '@kbn/connector-specs';
import { errorMessage } from '../emulator/schema/error_message';
import { classifyReason } from './classify_reason';
import { fail, NotPortable } from './not_portable';
import type { RecordedCall } from './recording_client';
import { recordingClient } from './recording_client';
import { SECRET } from './secret_auth';

export interface HandlerRun {
  readonly call: RecordedCall;
  readonly output: unknown;
  readonly reads: Set<string>;
  /** The handler put a secret in the request itself. */
  readonly ownAuth: boolean;
}

export interface HandlerRunOptions {
  readonly input: unknown;
  readonly config: Record<string, unknown>;
  readonly authType: string;
}

export type ActionHandler = (ctx: ActionContext, input?: unknown) => Promise<unknown>;

const quietLog = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  trace() {},
  fatal() {},
  get: () => quietLog,
  isLevelEnabled: () => false,
};

const runHandlerOnce = async (
  handler: ActionHandler,
  { input, config, authType }: HandlerRunOptions,
  quiet: boolean
): Promise<HandlerRun> => {
  const calls: RecordedCall[] = [];
  const reads = new Set<string>();
  const secrets = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === 'authType') {
          return authType;
        }
        return typeof key === 'string' && key !== 'then'
          ? `kbnsecret${key.replace(/[^a-zA-Z0-9_]/g, '')}q`
          : undefined;
      },
    }
  );
  const ctx = {
    client: recordingClient(calls, reads, quiet),
    config,
    secrets,
    log: quietLog,
    getClient: async (id: string) => fail(`it uses the ${id} client`, 'database_client'),
    signJwt: async () => fail('it signs a JWT', 'custom_auth'),
  } as unknown as ActionContext;
  let output: unknown;
  try {
    output = await (input === undefined ? handler(ctx) : handler(ctx, input));
  } catch (error) {
    if (error instanceof NotPortable) {
      throw error;
    }
    // After its request, a handler may do more with the response than the placeholder answers,
    // such as follow a link it holds; what it does then can't be known.
    // What the handler throws is its own text, so its code comes from the classifier. Like the
    // script's, this is the connector-less classification, which holds from here on.
    const message = errorMessage(error).slice(0, 160);
    const thrown =
      calls.length === 0
        ? `it throws with these inputs: ${message}`
        : `it throws after its request, on the response: ${message}`;
    return fail(thrown, classifyReason(thrown));
  }
  if (calls.length === 0) {
    fail('it makes no HTTP request', 'non_http');
  }
  if (calls.length > 1) {
    fail(`it makes ${calls.length} requests`, 'chained_requests');
  }
  const [call] = calls;
  const body = call.data instanceof URLSearchParams ? call.data : JSON.stringify(call.data ?? null);
  return {
    call,
    output,
    reads,
    ownAuth: SECRET.test(JSON.stringify({ ...call, data: String(body) })),
  };
};

/**
 * Runs a handler with the recording client, as if connected with `authType`. Each secret is a
 * placeholder, so a request that carries one shows the handler applies auth itself. If the handler
 * fails on the response, it's run again with a response whose error fields are absent, as a handler
 * that checks for a vendor error reads them.
 */
export const runHandler = async (
  handler: ActionHandler,
  options: HandlerRunOptions
): Promise<HandlerRun> => {
  try {
    return await runHandlerOnce(handler, options, false);
  } catch (error) {
    if (!(error instanceof NotPortable) || !/after its request/.test(error.message)) {
      throw error;
    }
    return runHandlerOnce(handler, options, true);
  }
};
