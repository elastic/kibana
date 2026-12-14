/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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

/** The part of an rxjs `Observable` the space gate needs. */
interface BooleanSubscribable {
  subscribe(next: (value: boolean) => void): unknown;
}

export interface NightshiftSpaceGate {
  /** Follows `nightshift.multiSpace.enabled`, so a flag change applies to the next check. */
  followMultiSpaceFlag(multiSpaceEnabled$: BooleanSubscribable): void;
  /** Whether Nightshift runs in the space, given the latest flag value. */
  isSupportedSpace(spaceId: string | undefined): boolean;
}

/**
 * A space check for code that cannot await the feature flag, such as installers and route
 * factories. Reads the default space only until the flag has been read, so it fails closed.
 */
export const createNightshiftSpaceGate = (): NightshiftSpaceGate => {
  let multiSpaceEnabled = false;
  return {
    followMultiSpaceFlag: (multiSpaceEnabled$) => {
      multiSpaceEnabled$.subscribe((value) => {
        multiSpaceEnabled = value;
      });
    },
    isSupportedSpace: (spaceId) => isNightshiftSupportedSpace(spaceId, { multiSpaceEnabled }),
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
