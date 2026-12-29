/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { isActionSupportedForAuthType } from '@kbn/connector-specs';
import type { ProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { PaginatedOperation } from '../../emulator/engine/pagination_descriptor';
import type { Responder } from '../../emulator/contract/types';
import type { ContractContext } from '../contract/create_contract_context';
import { createContractContext } from '../contract/create_contract_context';
import type { VendorApiFixtures } from '../../shared/common/fixtures';
import { toResponseFixtures } from '../../shared/common/fixtures';
import {
  authTypeIdsOf,
  fixturesConfigOf,
  generateFixtureInputs,
  sampleConfig,
} from '../record/fixture_inputs';
import type { MatchedOperation } from '../../shared/common/matched_operation';
import { operationLabel } from '../../shared/common/matched_operation';
import { recordedActionsOf } from '../contract/recorded_actions';
import type { ResponseCheckMode, ResponseHandlingFinding } from './response_findings';
import { createOptOuts, discoverOperations, httpOperationOf, MAX_REQUESTS } from './checked_action';
import { JSON_HEADERS } from '../../emulator/contract/json_headers';
import type { ActionUnderCheck, Baseline, OpenedContext, OpenOptions } from './checked_action';
import { checkBoundary } from './check_boundary';
import { checkPagination } from './check_pagination';
import { checkErrors } from './check_errors';

const ALL_MODES: readonly ResponseCheckMode[] = ['boundary', 'pagination', 'errors'];

export interface CheckResponseHandlingOptions {
  readonly connector: ConnectorSpec;
  /** The vendor specs by source name, as in the manifest's `sources`. */
  readonly specs: Readonly<Record<string, OpenApiDocument | ProtocolSpec>>;
  readonly fixtures?: VendorApiFixtures;
  /** The paginated operations, from the manifest's `pagination` descriptors. */
  readonly pagination?: readonly PaginatedOperation[];
  /** The operations the manifest recorded, which win over the same path in other sources. */
  readonly preferredOperations?: ReadonlyArray<MatchedOperation>;
  readonly config?: Readonly<Record<string, unknown>>;
  /** The auth type to run under; defaults to the first one each action sends a request under. */
  readonly authType?: string;
  /** Defaults to all of them. */
  readonly modes?: readonly ResponseCheckMode[];
  /**
   * Runs instead of the checks for each of these actions, with the action's inputs and how to
   * open it; the other actions are skipped.
   */
  readonly visit?: {
    readonly actions: readonly string[];
    readonly run: (action: string, underCheck: ActionUnderCheck) => Promise<void>;
  };
}

// Handlers that retry a 429 or a 5xx back off with real timers (Slack waits up to 60s), so delays
// are scaled down while the checks run. Not to nothing: MCP clients time out their requests with
// the same timers, and must still get the emulator's answer first.
const TIMER_SCALE = 100;

let scaledRuns = 0;
let unscaledSetTimeout: typeof setTimeout | undefined;

// Runs that overlap share one patch, which the last to finish removes.
const withScaledTimers = async <T>(run: () => Promise<T>): Promise<T> => {
  if (scaledRuns++ === 0) {
    const original = global.setTimeout;
    unscaledSetTimeout = original;
    global.setTimeout = ((
      handler: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => original(handler, Math.ceil((delay ?? 0) / TIMER_SCALE), ...args)) as typeof setTimeout;
  }
  try {
    return await run();
  } finally {
    if (--scaledRuns === 0 && unscaledSetTimeout) {
      global.setTimeout = unscaledSetTimeout;
    }
  }
};

// Answers every request over the limit with a 500, which ends a handler that retries or pages
// without end, since the client rejects it.
const capRequests = (respond?: Responder) => {
  let requests = 0;
  let exceeded = false;
  const capped: Responder = async (operation, request, context) => {
    requests++;
    if (requests > MAX_REQUESTS) {
      exceeded = true;
      return {
        statusCode: 500,
        headers: JSON_HEADERS,
        body: { error: `The handler sent more than ${MAX_REQUESTS} requests` },
      };
    }
    return respond ? respond(operation, request, context) : context.next();
  };
  return { respond: capped, exceeded: () => exceeded };
};

/**
 * Runs each action of a connector against responses that the default recording leaves out, and
 * reports the handlers that mishandle them:
 *
 * - `boundary`: responses at the schema's bounds (longest strings, fullest arrays, last enum
 *   values) must not make the handler throw;
 * - `pagination`: against collections of no items, one, exactly one page and several pages,
 *   handlers that page must stop, and return every item (a handler that sends a single request
 *   is taken to leave paging to the caller, and may stop at that page);
 * - `errors`: 400, 401, 429 and 500, and every other error status an operation declares, must
 *   make the handler fail with an explanatory error, not crash or return a result. A 404 is left
 *   out for `read` actions, which may answer it with a result.
 *
 * Each action runs under the first auth type it sends a request under, and its operations are
 * found with every generated input. Fixture `responses` aren't served to the boundary and
 * pagination runs, as they would take precedence over the responses those perturb, unless the
 * action needs them to run: then only the responses they don't cover are perturbed, and a check
 * with nothing left to perturb is reported as skipped.
 *
 * An action opts out of a mode with a reason in its fixture's `responseChecks`, which is reported
 * once the mode finds nothing to opt out of.
 */
export const checkResponseHandling = (
  options: CheckResponseHandlingOptions
): Promise<ResponseHandlingFinding[]> => withScaledTimers(() => runChecks(options));

/**
 * Opens each of the actions the way the checks do, under the auth type it sends a request under
 * and with the inputs generated for it, and hands it to `run`.
 */
export const visitActions = (
  options: Omit<CheckResponseHandlingOptions, 'modes' | 'visit'>,
  actions: readonly string[],
  run: (action: string, underCheck: ActionUnderCheck) => Promise<void>
): Promise<void> =>
  withScaledTimers(async () => {
    await runChecks({ ...options, visit: { actions, run } });
  });

// An auth type may refuse the action before it sends a request, as Gmail's `ears` does with
// every write action, so the first one the action sends a request under is the one to run.
const selectAuthType = async (
  open: (authType: string) => Promise<ContractContext>,
  action: string,
  input: unknown,
  authTypes: readonly string[]
): Promise<string> => {
  let fallback: string | undefined;
  let creationError: unknown;
  for (const candidate of authTypes) {
    let probe: ContractContext;
    try {
      probe = await open(candidate);
    } catch (error) {
      creationError ??= error;
      continue;
    }
    fallback ??= candidate;
    await probe.runAction(action, input).catch(() => undefined);
    if (probe.emulator.calls.some(({ token }) => !token)) {
      return candidate;
    }
  }
  if (fallback === undefined) {
    throw creationError instanceof Error ? creationError : new Error(String(creationError));
  }
  return fallback;
};

const runChecks = async ({
  connector,
  specs,
  fixtures = {},
  pagination = [],
  preferredOperations,
  config,
  authType,
  modes = ALL_MODES,
  visit,
}: CheckResponseHandlingOptions): Promise<ResponseHandlingFinding[]> => {
  const findings: ResponseHandlingFinding[] = [];
  const connectorConfig = config ?? (await sampleConfig(connector, fixturesConfigOf(fixtures)));
  const authTypes = authType === undefined ? authTypeIdsOf(connector) : [authType];

  const actions = recordedActionsOf(connector);
  for (const action of Object.keys(actions).sort()) {
    if (visit && !visit.actions.includes(action)) {
      continue;
    }
    const fixture = fixtures[action] ?? {};
    // A reason opts the action out of the whole check, which still runs, so that a reason the
    // action no longer needs is reported; `{ reason, operations }` opts out of only those.
    const run = async (
      mode: ResponseCheckMode,
      check: () => Promise<ResponseHandlingFinding[]>
    ): Promise<void> => {
      const found = await check();
      if (typeof fixture.responseChecks?.[mode] !== 'string') {
        findings.push(...found);
      } else if (found.length === 0) {
        findings.push({ kind: 'unused-opt-out', action, check: mode });
      }
    };
    const { inputs } = await generateFixtureInputs(actions[action], fixture.input);
    if (inputs.length === 0) {
      continue;
    }
    const openUnder = async (
      selectedAuthType: string,
      { respond: inner, sampling, collectionSize, overrides = true }: OpenOptions = {}
    ): Promise<OpenedContext> => {
      const { respond, exceeded } = capRequests(inner);
      const context = await createContractContext({
        connector,
        authType: selectedAuthType,
        config: { ...connectorConfig, ...fixture.config },
        specs,
        fixtures: overrides ? toResponseFixtures(fixture.responses) : [],
        pagination,
        sampling,
        collectionSize,
        respond,
        preferredOperations,
        // As when recording, a broken operation no action calls doesn't stop the others.
        invalidSchemas: 'skip',
      });
      return { ...context, exceeded };
    };
    const supported = authTypes.filter((id) => isActionSupportedForAuthType(actions[action], id));
    if (supported.length === 0) {
      continue;
    }
    const selected = await selectAuthType(openUnder, action, inputs[0], supported);
    const open = (options?: OpenOptions) => openUnder(selected, options);
    const hasOverrides = (fixture.responses?.length ?? 0) > 0;
    const baselineOf = async (input: unknown): Promise<Baseline | undefined> => {
      const runs = async (overrides: boolean) =>
        (await open({ overrides })).runAction(action, input).then(
          () => true,
          () => false
        );
      if (await runs(false)) {
        return { overrides: false, overridden: new Set(), allOverridden: false };
      }
      if (!hasOverrides) {
        return undefined;
      }
      const { runAction, emulator } = await open();
      const works = await runAction(action, input).then(
        () => true,
        () => false
      );
      if (!works) {
        return undefined;
      }
      const vendorCalls = emulator.calls.filter(
        ({ token, protocolMessage }) => !token && !protocolMessage
      );
      return {
        overrides: true,
        overridden: new Set(
          vendorCalls
            .filter(({ responseSource }) => responseSource === 'fixture')
            .map(httpOperationOf)
            .filter((operation): operation is MatchedOperation => operation !== undefined)
            .map(operationLabel)
        ),
        allOverridden:
          vendorCalls.length > 0 &&
          vendorCalls.every(({ responseSource }) => responseSource === 'fixture'),
      };
    };
    const underCheck: ActionUnderCheck = { action, inputs, open, baselineOf };
    if (visit) {
      await visit.run(action, underCheck);
      continue;
    }

    if (modes.includes('boundary')) {
      await run('boundary', () => checkBoundary(underCheck));
    }
    if (!modes.includes('pagination') && !modes.includes('errors')) {
      continue;
    }
    const discovered = await discoverOperations(underCheck);
    const optOuts = createOptOuts(action, fixture);
    if (modes.includes('pagination')) {
      await run('pagination', async () => [
        ...(await checkPagination(underCheck, discovered, pagination, optOuts)),
        ...optOuts.unused('pagination'),
      ]);
    }
    if (modes.includes('errors')) {
      const { scope } = actions[action];
      await run('errors', async () => [
        ...(await checkErrors(underCheck, discovered, scope, optOuts)),
        ...optOuts.unused('errors'),
      ]);
    }
  }
  return findings;
};
