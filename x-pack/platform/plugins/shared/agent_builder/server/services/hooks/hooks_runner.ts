/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core/server';
import { createHooksExecutionError, createRequestAbortedError } from '@kbn/agent-builder-common';
import { withTimeout } from '@kbn/std';
import type {
  CycleHookDefinition,
  HookContext,
  HookRegistration,
  HooksServiceStart,
} from '@kbn/agent-builder-server';
import {
  applyHookResultByLifecycle,
  HookExecutionMode,
  HookLifecycle,
} from '@kbn/agent-builder-server';
import {
  isHooksExecutionError,
  isWorkflowAbortedError,
  isWorkflowExecutionError,
} from '@kbn/agent-builder-common/base/errors';
import { orderBy } from 'lodash';

/** Default maximum execution time for a hook when timeout is not configured (5 minutes). */
const DEFAULT_HOOK_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

/** After hooks run in reverse order so they nest like LangChain (last before = first after). */
const AFTER_EVENTS: HookLifecycle[] = [
  HookLifecycle.afterToolCall,
  HookLifecycle.afterExecution,
  HookLifecycle.afterExecutionFailure,
];

const isAfterEvent = (event: HookLifecycle): boolean => AFTER_EVENTS.includes(event);

const normalizeHookError = <E extends HookLifecycle>(
  hookLifecycle: E,
  hook: Pick<HookRegistration<E>, 'id' | 'mode'>,
  err: unknown
) => {
  if (isHooksExecutionError(err) || isWorkflowAbortedError(err) || isWorkflowExecutionError(err)) {
    return err;
  }

  return createHooksExecutionError(
    err instanceof Error ? err.message : String(err),
    hookLifecycle,
    hook.id,
    hook.mode
  );
};

export interface CreateHooksRunnerDeps {
  logger: Logger;
  /** Returns all hook registrations for a given lifecycle (no filtering by mode). */
  getHooksForLifecycle: (lifecycle: HookLifecycle) => Array<HookRegistration<HookLifecycle>>;
  /** Returns the cycle hook definitions in registration order. */
  getCycleHooks: () => CycleHookDefinition[];
  /**
   * Runs `fn` with a request authenticated as the service account the agent is bound to. The
   * credential lasts until `fn` settles. Without it, a non-blocking hook keeps the execution's own
   * request, which can no longer authenticate once the execution has returned. Only hooks that set
   * `requiresServiceAccountRequest` get it.
   */
  withAgentServiceAccountRequest?: <T>(
    params: { agentId: string; runAs: string; request: KibanaRequest },
    fn: (request: KibanaRequest) => Promise<T>
  ) => Promise<T>;
}

function getRelevantHooks<E extends HookLifecycle>(
  getHooksForLifecycle: CreateHooksRunnerDeps['getHooksForLifecycle'],
  lifecycle: E,
  mode: HookExecutionMode,
  _context: HookContext<E>
): Array<HookRegistration<E>> {
  const hooks = getHooksForLifecycle(lifecycle) as Array<HookRegistration<E>>;
  const filtered = hooks.filter((h) => h.mode === mode);
  const sorted = orderBy(filtered, [(h) => h.priority ?? 0], ['desc']);
  return isAfterEvent(lifecycle) ? sorted.reverse() : sorted;
}

/**
 * Factory that creates the hooks runner (run function).
 * It runs blocking hooks first, then non-blocking hooks.
 */
export function createHooksRunner(deps: CreateHooksRunnerDeps): HooksServiceStart {
  const { logger, getHooksForLifecycle, getCycleHooks, withAgentServiceAccountRequest } = deps;
  const getRelevant = <E extends HookLifecycle>(
    lifecycle: E,
    mode: HookExecutionMode,
    context: HookContext<E>
  ) => getRelevantHooks(getHooksForLifecycle, lifecycle, mode, context);

  const runBlocking = async <E extends HookLifecycle>(
    lifecycle: E,
    context: HookContext<E>
  ): Promise<HookContext<E>> => {
    const hooks = getRelevant(lifecycle, HookExecutionMode.blocking, context);
    let currentContext: HookContext<E> = context;

    for (const hook of hooks) {
      if ('abortSignal' in currentContext && currentContext.abortSignal?.aborted) {
        throw createRequestAbortedError('Request aborted while executing hooks', {
          hookLifecycle: lifecycle,
          hookId: hook.id,
        });
      }

      try {
        const timeoutMs =
          hook.mode === HookExecutionMode.blocking && 'timeout' in hook
            ? (hook.timeout ?? DEFAULT_HOOK_TIMEOUT_MS)
            : DEFAULT_HOOK_TIMEOUT_MS;
        const timed = await withTimeout({
          promise: (async () => hook.handler(currentContext))(),
          timeoutMs,
        });
        if (timed.timedout) {
          throw createHooksExecutionError(
            `Hook execution timed out after ${timeoutMs}ms`,
            lifecycle,
            hook.id,
            hook.mode
          );
        }
        currentContext = applyHookResultByLifecycle[lifecycle](currentContext, timed.value);
      } catch (err) {
        throw normalizeHookError(lifecycle, hook, err);
      }
    }

    return currentContext;
  };

  /**
   * A non-blocking hook runs after the execution has returned, so the execution's request may no
   * longer authenticate. When the hook asks for it and the execution ran as a bound service account,
   * the hook gets a request for that account instead, valid until the hook settles.
   */
  const runWithOwnRequest = <E extends HookLifecycle, R>(
    context: HookContext<E>,
    run: (context: HookContext<E>) => R | Promise<R>
  ): Promise<R> => {
    const { agentId, runAs, request } = context as {
      agentId?: string;
      runAs?: string;
      request?: KibanaRequest;
    };
    if (!withAgentServiceAccountRequest || !agentId || !runAs || !request) {
      return Promise.resolve(run(context));
    }
    return withAgentServiceAccountRequest({ agentId, runAs, request }, async (scopedRequest) =>
      run({ ...context, request: scopedRequest })
    );
  };

  const runNonBlocking = <E extends HookLifecycle>(lifecycle: E, context: HookContext<E>): void => {
    const hooks = getRelevant(lifecycle, HookExecutionMode.nonBlocking, context);
    for (const hook of hooks) {
      // Fire-and-forget. Must never throw to the caller.
      Promise.resolve()
        .then(() =>
          'requiresServiceAccountRequest' in hook && hook.requiresServiceAccountRequest
            ? runWithOwnRequest(context, (ctx) => hook.handler(ctx))
            : hook.handler(context)
        )
        .catch((err) => {
          const normalized = normalizeHookError(lifecycle, hook, err);
          logger.error(`Non-blocking hook "${hook.id}" failed: ${normalized.message}`);
        });
    }
  };

  const run: HooksServiceStart['run'] = async <E extends HookLifecycle>(
    lifecycle: E,
    context: HookContext<E>
  ): Promise<HookContext<E>> => {
    const updated = await runBlocking(lifecycle, context);
    runNonBlocking(lifecycle, updated);
    return updated;
  };

  return { run, listCycleHooks: getCycleHooks };
}
