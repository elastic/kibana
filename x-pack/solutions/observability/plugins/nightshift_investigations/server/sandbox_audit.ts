/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AuditLogger, CoreAuditService } from '@kbn/core-security-server';
import type {
  FileMetadata,
  FinishSessionResult,
  ReadFileResult,
  RunCommandParams,
  RunCommandResult,
  SandboxPluginStart,
  SandboxRpcInfo,
  SandboxRpcResult,
  SandboxSession,
  WriteFileResult,
} from '@kbn/sandbox-plugin/server';
import { SandboxRpcError } from '@kbn/sandbox-plugin/server';

const PLUGIN_ID = 'nightshiftInvestigations';

/**
 * What issued a sandbox RPC. It is the context only this plugin has, and it is what lets an
 * incident responder follow one RPC from a tool call or a workflow step to the sandbox.
 */
export type SandboxCaller =
  | {
      type: 'tool';
      /** The Agent Builder tool, for example `nightshift_sandbox_bash`. */
      toolId: string;
      /** This call of the tool. */
      toolCallId: string;
    }
  | {
      type: 'workflow_step';
      /** The step type, for example `nightshift.obtainSandbox`. */
      stepType: string;
      /** The step's id within its workflow. */
      stepId: string;
      /** This run of the workflow. */
      workflowExecutionId?: string;
      /**
       * The fake request the step runs with. When the workflow runs as a service account, it is
       * what lets the audit event name the account, as it does for a tool call. A fake request
       * carries no authentication state, so a workflow that runs as a user is not named.
       */
      request?: KibanaRequest;
    }
  | {
      /** The pass over an investigation's workspace that proposes its findings. */
      type: 'findings_recorder';
    }
  | {
      /** An internal HTTP route in this plugin, for example releasing a sandbox session. */
      type: 'api';
      route: string;
    };

/**
 * A sandbox session whose every RPC is audited. It has the methods of {@link SandboxSession} and
 * resolves with the plain value, so the code that uses a session does not handle the RPC
 * fields. The audit event is written here, where the session is obtained, and a session cannot
 * be obtained without saying what it is for.
 */
export interface AuditedSandboxSession {
  /**
   * Identifies the pod session behind this view. A view is made per tool call or step, so a cache
   * keyed by session needs this, not the view. It is a token made for the session, not the session
   * itself, so it cannot be used to call the sandbox without an audit event.
   */
  readonly sessionKey: object;
  readonly isReset: boolean;
  runCommand(params: RunCommandParams): Promise<RunCommandResult>;
  readFiles(requests: Array<{ path: string; maxReadBytes?: number }>): Promise<ReadFileResult[]>;
  writeFiles(files: Array<{ path: string; content: Buffer }>): Promise<WriteFileResult[]>;
  mkdirs(paths: string[]): Promise<boolean[]>;
  statFiles(paths: string[]): Promise<FileMetadata[]>;
  finish(reason?: string): Promise<FinishSessionResult>;
}

/** The sandbox start contract of this plugin: every session it hands out is audited. */
export interface NightshiftSandboxStart {
  getSession(
    request: KibanaRequest,
    sessionId: string,
    caller: SandboxCaller
  ): AuditedSandboxSession;
  getSessionForSpace(
    spaceId: string,
    sessionId: string,
    caller: SandboxCaller
  ): AuditedSandboxSession;
}

/** Process-level RPCs run commands or tear down the sandbox; the others move files. */
const category = (method: string): 'process' | 'file' =>
  method.endsWith('/RunCommand') || method.endsWith('/FinishSession') ? 'process' : 'file';

/**
 * The ECS types of the operation, so a query for file writes (`creation` or `change`) finds the
 * sandbox writes. `WriteFiles` carries both: it creates the file or overwrites one, and only the
 * sandbox knows which.
 */
const types = (method: string): Array<'start' | 'deletion' | 'access' | 'creation' | 'change'> => {
  if (method.endsWith('/RunCommand')) return ['start'];
  if (method.endsWith('/FinishSession')) return ['deletion'];
  if (method.endsWith('/WriteFiles')) return ['creation', 'change'];
  if (method.endsWith('/Mkdirs')) return ['creation'];
  return ['access'];
};

/**
 * The audit event of one RPC.
 *
 * The proxy's request id is `sandbox.proxy_request_id`, not `http.request.id`. On Serverless the
 * audit pipeline writes Kibana's own request id to `http.request.id` and would overwrite it.
 * Kibana's debug log and sandbox-api use the same name, so one search finds every record of a call.
 */
const auditEvent = (rpc: SandboxRpcInfo, caller: SandboxCaller, spaceId?: string) => {
  const outcome: 'success' | 'failure' = rpc.statusCode === 'OK' ? 'success' : 'failure';
  return {
    message: `Sandbox RPC ${rpc.method} finished with gRPC status ${rpc.statusCode}`,
    event: {
      action: 'sandbox_rpc',
      category: [category(rpc.method)],
      type: types(rpc.method),
      outcome,
      duration: rpc.durationNs,
    },
    kibana: {
      ...(spaceId ? { space_id: spaceId } : {}),
      sandbox_caller:
        caller.type === 'tool'
          ? {
              plugin_id: PLUGIN_ID,
              type: 'tool',
              id: caller.toolId,
              execution_id: caller.toolCallId,
            }
          : caller.type === 'workflow_step'
            ? {
                plugin_id: PLUGIN_ID,
                type: 'workflow_step',
                id: caller.stepType,
                ...(caller.workflowExecutionId ? { execution_id: caller.workflowExecutionId } : {}),
              }
            : caller.type === 'api'
              ? { plugin_id: PLUGIN_ID, type: 'api', id: caller.route }
              : { plugin_id: PLUGIN_ID, type: 'findings_recorder', id: 'final_pass' },
    },
    ...(caller.type === 'workflow_step' ? { labels: { step_id: caller.stepId } } : {}),
    sandbox: {
      conversation_id: rpc.conversationId,
      ...(rpc.requestId ? { proxy_request_id: rpc.requestId } : {}),
    },
    rpc: {
      method: rpc.method,
      status_code: rpc.statusCode,
    },
  };
};

const sessionKeys = new WeakMap<SandboxSession, object>();

/** The token that stands for a session in {@link AuditedSandboxSession.sessionKey}: one per session. */
const sessionKeyOf = (session: SandboxSession): object => {
  const existing = sessionKeys.get(session);
  if (existing) return existing;
  const key = {};
  sessionKeys.set(session, key);
  return key;
};

/**
 * Wraps a sandbox session so every RPC writes one audit event, whether it succeeds or fails, and
 * resolves with the plain value. An RPC that fails without reaching sandbox-api, such as a refused
 * connection, still writes one: it has no request id but has the status.
 */
export const auditedSandboxSession = ({
  session,
  audit,
  caller,
  spaceId,
  logger,
}: {
  session: SandboxSession;
  audit: AuditLogger;
  caller: SandboxCaller;
  spaceId?: string;
  logger: Logger;
}): AuditedSandboxSession => {
  const record = (rpc: SandboxRpcInfo) => {
    if (!audit.enabled) return;
    // An audit failure must not fail the sandbox call, but it must not pass unnoticed either. The
    // request-scoped logger writes asynchronously, so its failure is a rejection, not a throw.
    const warn = (err: unknown) =>
      logger.warn(
        `Failed to write the audit event of a sandbox RPC: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    try {
      Promise.resolve(audit.log(auditEvent(rpc, caller, spaceId))).catch(warn);
    } catch (err) {
      warn(err);
    }
  };

  const audited = async <T>(call: () => Promise<SandboxRpcResult<T>>): Promise<T> => {
    try {
      const { value, rpc } = await call();
      record(rpc);
      return value;
    } catch (err) {
      if (err instanceof SandboxRpcError) record(err.rpc);
      throw err;
    }
  };

  return {
    sessionKey: sessionKeyOf(session),
    get isReset() {
      return session.isReset;
    },
    runCommand: (params) => audited(() => session.runCommand(params)),
    readFiles: (requests) => audited(() => session.readFiles(requests)),
    writeFiles: (files) => audited(() => session.writeFiles(files)),
    mkdirs: (paths) => audited(() => session.mkdirs(paths)),
    statFiles: (paths) => audited(() => session.statFiles(paths)),
    finish: (reason) => audited(() => session.finish(reason)),
  };
};

/**
 * Adds auditing to the sandbox start contract. A request-scoped audit logger attaches the user, or
 * the service account that runs an investigation, to every event. A workflow step names a service
 * account only when its workflow has a fake request registered as one; otherwise its events carry
 * the space and the workflow instead.
 */
export const createAuditedSandboxStart = ({
  sandboxStart,
  audit,
  logger,
}: {
  sandboxStart: Pick<SandboxPluginStart, 'getSession' | 'getSessionForSpace'>;
  audit: CoreAuditService;
  logger: Logger;
}): NightshiftSandboxStart => ({
  getSession: (request, sessionId, caller) =>
    auditedSandboxSession({
      session: sandboxStart.getSession(request, sessionId),
      audit: audit.asScoped(request),
      caller,
      logger,
    }),
  getSessionForSpace: (spaceId, sessionId, caller) =>
    auditedSandboxSession({
      session: sandboxStart.getSessionForSpace(spaceId, sessionId),
      audit:
        caller.type === 'workflow_step' && caller.request
          ? audit.asScoped(caller.request)
          : audit.withoutRequest,
      caller,
      spaceId,
      logger,
    }),
});
