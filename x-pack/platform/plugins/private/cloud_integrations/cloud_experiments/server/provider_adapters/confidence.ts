/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { Logger } from '@kbn/logging';
import {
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
 * Only used to detect state updates, see {@link emitConfigurationChangedOnStateUpdates}.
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

const isStateResponse = (input: Parameters<typeof fetch>[0], response: Response): boolean =>
  response.status === 200 && new URL(getRequestUrl(input)).hostname === STATE_CDN_HOSTNAME;

const resolveAllFlags = async (
  provider: ConfidenceServerProvider,
  context: EvaluationContext
): Promise<Record<string, unknown>> => {
  // `resolve` is public but undocumented (https://github.com/spotify/confidence-resolver/issues/724).
  // An empty list resolves all the flags, and `false` skips logging exposures.
  const { flags, errorCode, errorMessage } = await provider.resolve(context, [], false);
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
 * Whenever the state CDN returns a new state, this compares the values resolved for the current context
 * before and after the update, and emits the event with the flags that changed.
 * It relies on internals: the poller calling `this.updateState()`, and `options.fetch` performing the CDN requests.
 */
const emitConfigurationChangedOnStateUpdates = (
  provider: ConfidenceServerProvider,
  { getContext, logger }: Pick<ConfidenceAdapterOptions, 'getContext' | 'logger'>,
  hasFetchedState: { current: boolean }
): void => {
  let snapshot: { context: EvaluationContext; flags: Record<string, unknown> } | undefined;
  // Set when a new state was installed but its flags couldn't be compared yet.
  let isDetectionPending = false;
  const updateState = provider.updateState.bind(provider);

  const resolveSnapshot = async (context: EvaluationContext) => {
    try {
      return { context, flags: await resolveAllFlags(provider, context) };
    } catch (error) {
      logger.warn(`Failed to resolve the flags before the state update: ${error}`);
      return undefined;
    }
  };

  // Errors are logged rather than rethrown: Confidence would consider the state update failed and retry it.
  provider.updateState = async (signal) => {
    hasFetchedState.current = false;
    const currentContext = getContext();
    if (snapshot && !isDetectionPending && !isEqual(snapshot.context, currentContext)) {
      // If it fails, keep the previous snapshot: comparing under its context is still accurate.
      snapshot = (await resolveSnapshot(currentContext)) ?? snapshot;
    }
    await updateState(signal);
    if (!hasFetchedState.current && !isDetectionPending) return;
    // Compare both states under the same context, so context changes aren't mistaken for state changes.
    const context = snapshot?.context ?? currentContext;
    try {
      const flags = await resolveAllFlags(provider, context);
      const flagsChanged = snapshot && getChangedFlags(snapshot.flags, flags);
      snapshot = { context, flags };
      isDetectionPending = false;
      if (flagsChanged?.length) {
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
    const { fetch: fetchFn = fetch } = providerOptions;
    const provider = createProvider({
      ...providerOptions,
      // Overriding the `fetch` option to detect state updates, refer to {@link emitConfigurationChangedOnStateUpdates}.
      fetch: async (input, init) => {
        const response = await fetchFn(input, init);
        if (isStateResponse(input, response)) {
          hasFetchedState.current = true;
        }
        return response;
      },
    });
    emitConfigurationChangedOnStateUpdates(provider, { getContext, logger }, hasFetchedState);
    return provider;
  },
  toProviderFlagKey: (flagKey) => `${toConfidenceFlagName(flagKey)}.${CONFIDENCE_VALUE_PROPERTY}`,
  fromProviderFlagKey: fromConfidenceFlagName,
  getAllFlags: resolveAllFlags,
});
