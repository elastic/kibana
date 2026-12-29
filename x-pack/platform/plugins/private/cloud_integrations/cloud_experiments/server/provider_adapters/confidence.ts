/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { Logger } from '@kbn/logging';
import {
  ErrorCode,
  FlagNotFoundError,
  ServerProviderEvents,
  type EvaluationContext,
} from '@openfeature/server-sdk';
import type {
  createConfidenceServerProvider,
  ProviderOptionsExt,
} from '@spotify-confidence/openfeature-server-provider-local/node';
import type { ProviderAdapter } from '../provider_wrapper';

type ConfidenceServerProvider = ReturnType<typeof createConfidenceServerProvider>;

export interface ConfidenceAdapterOptions {
  providerOptions: ProviderOptionsExt;
  /** Returns the context used to detect which flags changed after a state update. */
  getContext: () => EvaluationContext;
  logger: Logger;
}

/**
 * Each Kibana flag is stored as an individual Confidence flag, holding its value in this property.
 */
export const CONFIDENCE_VALUE_PROPERTY = 'value';

/**
 * Host serving the resolver state. It replies `304 Not Modified` while the state doesn't change.
 */
const STATE_CDN_HOSTNAME = 'confidence-resolver-state-cdn.spotifycdn.com';

/**
 * Kibana keys that can be encoded unambiguously. Allowing `-` would make keys like `myFlag` and `my--flag` collide.
 */
const ENCODABLE_FLAG_KEY = /^[A-Za-z0-9.]+$/;

/**
 * Confidence flag names only allow `[a-z0-9-]`, so dots are encoded as `---` and uppercase letters as `--` + lowercase.
 * Throws `FLAG_NOT_FOUND` for keys that can't be encoded, so they evaluate to their default values.
 */
export const toConfidenceFlagName = (flagKey: string): string => {
  if (!ENCODABLE_FLAG_KEY.test(flagKey)) {
    throw new FlagNotFoundError(
      `Flag key "${flagKey}" can't be represented in Confidence: only letters, digits and dots are supported`
    );
  }
  return flagKey.replaceAll('.', '---').replace(/[A-Z]/g, (char) => `--${char.toLowerCase()}`);
};

/**
 * Reverts {@link toConfidenceFlagName}.
 */
export const fromConfidenceFlagName = (flagName: string): string =>
  flagName.replace(/---|--([a-z])/g, (_match, char?: string) => (char ? char.toUpperCase() : '.'));

const getRequestUrl = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

const isStateRequest = (input: Parameters<typeof fetch>[0]): boolean =>
  new URL(getRequestUrl(input)).hostname === STATE_CDN_HOSTNAME;

/**
 * Confidence logs through the `debug` package, so its errors don't reach Kibana's logs unless `DEBUG=cnfd:*` is set.
 * It retries failed state fetches and keeps serving the last state, so only the first failure of a streak is logged.
 */
const createStateFetchMonitor = (logger: Logger) => {
  let isFailing = false;
  return {
    onSuccess: () => {
      if (isFailing) {
        isFailing = false;
        logger.info('Fetched the Confidence resolver state again');
      }
    },
    onFailure: (reason: string) => {
      if (!isFailing) {
        isFailing = true;
        logger.warn(`Failed to fetch the Confidence resolver state, retrying: ${reason}`);
      }
    },
  };
};

// Confidence doesn't export its `ErrorCode` enum, but its values match OpenFeature's.
const isProviderNotReady = (errorCode?: string): boolean =>
  errorCode === ErrorCode.PROVIDER_NOT_READY;

/**
 * Returns the values of all the flags, or `undefined` while the provider hasn't loaded a state yet.
 */
const resolveAllFlags = async (
  provider: ConfidenceServerProvider,
  context: EvaluationContext
): Promise<Record<string, unknown> | undefined> => {
  // `resolve` is public but undocumented (https://github.com/spotify/confidence-resolver/issues/724).
  // An empty list resolves all the flags, and `false` skips logging exposures.
  const { flags, errorCode, errorMessage } = await provider.resolve(context, [], false);
  if (isProviderNotReady(errorCode)) {
    return undefined;
  }
  if (errorCode) {
    throw new Error(`Failed to resolve Confidence flags: ${errorCode} ${errorMessage ?? ''}`);
  }
  return Object.fromEntries(
    Object.entries(flags).flatMap(([flagName, details]) => {
      const value = details?.value?.[CONFIDENCE_VALUE_PROPERTY];
      return value === undefined ? [] : [[flagName, value]];
    })
  );
};

const resolveInstalledStateFlags = async (
  provider: ConfidenceServerProvider,
  context: EvaluationContext
): Promise<Record<string, unknown>> => {
  const flags = await resolveAllFlags(provider, context);
  if (!flags) {
    throw new Error('Failed to resolve Confidence flags: the provider has no state');
  }
  return flags;
};

const getChangedFlags = (
  previous: Record<string, unknown>,
  current: Record<string, unknown>
): string[] =>
  [...new Set([...Object.keys(previous), ...Object.keys(current)])].filter(
    (flagName) => !isEqual(previous[flagName], current[flagName])
  );

/**
 * Confidence doesn't emit `CONFIGURATION_CHANGED` when it receives a new state
 * (https://github.com/spotify/confidence-resolver/issues/724). Remove this workaround once it does.
 * It relies on internals: the poller calling `this.updateState()`, and `options.fetch` performing the CDN requests.
 *
 * How it works: we keep a snapshot of the flag values. When a new state arrives, we resolve the flags
 * again and emit the ones whose value is different from the snapshot.
 *
 * The snapshot must contain the same values that subscribers have. Subscribers get new values in two ways:
 * - When the context changes, core re-evaluates all the subscribed flags (using the state installed at that moment).
 * - When we emit `CONFIGURATION_CHANGED`, core re-evaluates the flags in the event.
 * That's why the snapshot is refreshed when the context changes, and not only when the state changes.
 */
const emitConfigurationChangedOnStateUpdates = (
  provider: ConfidenceServerProvider,
  { getContext, logger }: Pick<ConfidenceAdapterOptions, 'getContext' | 'logger'>,
  hasFetchedState: { current: boolean }
): void => {
  // The flag values that subscribers have, and the context used to resolve them.
  let snapshot: { context: EvaluationContext; flags: Record<string, unknown> } | undefined;
  // Set when a new state was installed but its flags couldn't be compared yet.
  let isDetectionPending = false;
  let installedStates = 0;
  const updateState = provider.updateState.bind(provider);

  const resolveSnapshot = async (context: EvaluationContext) => {
    try {
      return { context, flags: await resolveInstalledStateFlags(provider, context) };
    } catch (error) {
      logger.warn(`Failed to resolve the flags before the state update: ${error}`);
      return undefined;
    }
  };

  // Errors are logged rather than rethrown: Confidence would consider the state update failed and retry it.
  provider.updateState = async (signal) => {
    hasFetchedState.current = false;
    // 1. If the context changed, refresh the snapshot now: after fetching, the old state is gone.
    //    Skip it while a comparison is pending, so the changes of that pending state are still emitted.
    const contextBeforeUpdate = getContext();
    if (snapshot && !isDetectionPending && !isEqual(snapshot.context, contextBeforeUpdate)) {
      snapshot = (await resolveSnapshot(contextBeforeUpdate)) ?? snapshot;
    }
    // 2. Fetch the state. If it didn't change (the CDN responds 304), there's nothing to compare.
    await updateState(signal);
    if (hasFetchedState.current) installedStates++;
    if (!hasFetchedState.current && !isDetectionPending) return;
    // 3. Compare the new values with the snapshot.
    try {
      const context = getContext();
      const flags = await resolveInstalledStateFlags(provider, context);
      const previousSnapshot = snapshot;
      snapshot = { context, flags };
      isDetectionPending = false;
      // The first state has no snapshot: PROVIDER_READY announces it.
      // A later state without a snapshot can't be compared, so core reevaluates all the flags.
      if (!previousSnapshot) {
        if (installedStates > 1) provider.events.emit(ServerProviderEvents.ConfigurationChanged);
        return;
      }
      // If the context changed since the snapshot was taken, we can't tell which flags changed.
      // Without `flagsChanged`, core reevaluates all of them.
      if (!isEqual(previousSnapshot.context, context)) {
        provider.events.emit(ServerProviderEvents.ConfigurationChanged);
        return;
      }
      const flagsChanged = getChangedFlags(previousSnapshot.flags, flags);
      if (flagsChanged.length) {
        provider.events.emit(ServerProviderEvents.ConfigurationChanged, { flagsChanged });
      }
    } catch (error) {
      isDetectionPending = true;
      logger.warn(`Failed to detect the flags changed by the latest state update: ${error}`);
    }
  };
};

/**
 * Adapter for Confidence's local (in-process) resolver.
 */
export const createConfidenceAdapter = ({
  providerOptions,
  getContext,
  logger,
}: ConfidenceAdapterOptions): ProviderAdapter<ConfidenceServerProvider> => ({
  name: 'Confidence',
  load: async () => {
    const { createConfidenceServerProvider: createProvider } =
      await import('@spotify-confidence/openfeature-server-provider-local/node');
    const hasFetchedState = { current: false };
    const stateFetchMonitor = createStateFetchMonitor(logger);
    const { fetch: fetchFn = fetch } = providerOptions;
    const provider = createProvider({
      ...providerOptions,
      // Overriding the `fetch` option to detect state updates (refer to {@link emitConfigurationChangedOnStateUpdates}),
      // and to log failed state fetches.
      fetch: async (input, init) => {
        if (!isStateRequest(input)) {
          return fetchFn(input, init);
        }
        try {
          const response = await fetchFn(input, init);
          if (response.status === 200) {
            hasFetchedState.current = true;
          }
          if (response.ok || response.status === 304) {
            stateFetchMonitor.onSuccess();
          } else {
            stateFetchMonitor.onFailure(`HTTP ${response.status}`);
          }
          return response;
        } catch (error) {
          if (!init?.signal?.aborted) {
            stateFetchMonitor.onFailure(`${error}`);
          }
          throw error;
        }
      },
    });
    emitConfigurationChangedOnStateUpdates(provider, { getContext, logger }, hasFetchedState);
    return provider;
  },
  toProviderFlagKey: (flagKey) => `${toConfidenceFlagName(flagKey)}.${CONFIDENCE_VALUE_PROPERTY}`,
  fromProviderFlagKey: fromConfidenceFlagName,
  getAllFlags: resolveAllFlags,
});
