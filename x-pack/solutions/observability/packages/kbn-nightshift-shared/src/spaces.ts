/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable, Subscription } from 'rxjs';
import { catchError, connectable, firstValueFrom, of, ReplaySubject } from 'rxjs';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

/**
 * Without `nightshift.multiSpace.enabled`, Nightshift runs in one space per deployment: the
 * default space. Its service accounts are shared by every space, while its bound workflows,
 * workload bindings and Agent Builder agents are installed per space.
 */
export const NIGHTSHIFT_SUPPORTED_SPACE_ID = DEFAULT_SPACE_ID;

/**
 * Lets Nightshift be set up and run in every space, not only the default one. Read with a `false`
 * fallback, so deployments that can't reach LaunchDarkly stay on the default space. Defined in the
 * elastic/kibana-feature-flags repository; set it locally with `feature_flags.overrides`.
 */
export const NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG = 'nightshift.multiSpace.enabled';

/** True in a space where Nightshift is shown, enabled and runnable. */
export const isNightshiftSupportedSpace = (
  spaceId: string | undefined,
  { multiSpaceEnabled }: { multiSpaceEnabled: boolean }
): boolean =>
  spaceId !== undefined && (multiSpaceEnabled || spaceId === NIGHTSHIFT_SUPPORTED_SPACE_ID);

/** Shared wording for every server-side refusal outside the default space. */
export const NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE = `Nightshift is only available in the "${NIGHTSHIFT_SUPPORTED_SPACE_ID}" space.`;

export interface NightshiftSpaceGate {
  /**
   * Follows `nightshift.multiSpace.enabled`, so a flag change applies to the next check. A later
   * call replaces the earlier source instead of adding another subscriber.
   */
  followMultiSpaceFlag(multiSpaceEnabled$: Observable<boolean>): void;
  /**
   * Whether Nightshift runs in the space. The default space answers right away; any other space
   * waits for the first flag value, so a check right after a restart does not refuse a space the
   * flag allows.
   */
  isSupportedSpace(spaceId: string | undefined): Promise<boolean>;
}

/**
 * A space check that follows the multi-space flag. The flag is read as soon as it is followed and
 * then kept current, so only a check before the first value waits. Before the flag is followed,
 * and after a flag read error, only the default space is supported.
 */
export const createNightshiftSpaceGate = (): NightshiftSpaceGate => {
  let multiSpaceEnabled$: Observable<boolean> | undefined;
  let connection: Subscription | undefined;

  return {
    followMultiSpaceFlag: (flag$) => {
      connection?.unsubscribe();
      const latest$ = connectable(flag$.pipe(catchError(() => of(false))), {
        connector: () => new ReplaySubject<boolean>(1),
        resetOnDisconnect: false,
      });
      connection = latest$.connect();
      multiSpaceEnabled$ = latest$;
    },
    isSupportedSpace: async (spaceId) => {
      if (spaceId === undefined || spaceId === NIGHTSHIFT_SUPPORTED_SPACE_ID) {
        return spaceId !== undefined;
      }
      return isNightshiftSupportedSpace(spaceId, {
        multiSpaceEnabled: multiSpaceEnabled$ ? await firstValueFrom(multiSpaceEnabled$) : false,
      });
    },
  };
};

/**
 * Whether a route endpoint must be refused outside the Nightshift space.
 *
 * Writes are gated, because they are what binds deployment-wide identities — service accounts,
 * workflows and agents — to a space. Reads stay open everywhere, so a space set up on an earlier
 * build can still be looked at, and `exemptEndpoints` — `'<METHOD> <path>'`, the same shape as
 * `endpoint` — keeps the few writes that undo such a setup reachable there as well.
 */
export const isNightshiftSpaceGatedEndpoint = (
  endpoint: string,
  exemptEndpoints: ReadonlySet<string> = new Set()
): boolean => {
  const [method] = endpoint.split(' ');
  return method !== 'GET' && !exemptEndpoints.has(endpoint);
};
