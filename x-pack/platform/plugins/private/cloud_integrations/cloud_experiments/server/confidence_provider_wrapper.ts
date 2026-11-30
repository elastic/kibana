/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EvaluationContext,
  JsonValue,
  Provider,
  ProviderMetadata,
  ResolutionDetails,
  TrackingEventDetails,
} from '@openfeature/server-sdk';
import {
  createConfidenceServerProvider,
  type ProviderOptionsExt,
} from '@spotify-confidence/openfeature-server-provider-local/node';

type ConfidenceServerProvider = ReturnType<typeof createConfidenceServerProvider>;

/**
 * Each Kibana flag is stored as an individual Confidence flag, holding its value in this property.
 */
export const CONFIDENCE_VALUE_PROPERTY = 'value';

/**
 * Confidence flag names only allow `[a-z0-9-]`, so dots are encoded as `---` and uppercase letters as `--` + lowercase.
 */
export const toConfidenceFlagName = (flagKey: string): string =>
  flagKey.replaceAll('.', '---').replace(/[A-Z]/g, (char) => `--${char.toLowerCase()}`);

/**
 * Reverts {@link toConfidenceFlagName}.
 */
export const fromConfidenceFlagName = (flagName: string): string =>
  flagName.replace(/---|--([a-z])/g, (_match, char?: string) => (char ? char.toUpperCase() : '.'));

const toConfidenceFlagKey = (flagKey: string): string =>
  `${toConfidenceFlagName(flagKey)}.${CONFIDENCE_VALUE_PROPERTY}`;

/**
 * Wraps the Confidence local provider to map Kibana's flag keys to Confidence's naming constraints.
 */
export class ConfidenceProviderWrapper implements Provider {
  public readonly runsOn = 'server';
  public readonly metadata: ProviderMetadata;
  public readonly events: ConfidenceServerProvider['events'];
  private readonly provider: ConfidenceServerProvider;

  constructor(options: ProviderOptionsExt) {
    this.provider = createConfidenceServerProvider(options);
    this.metadata = this.provider.metadata;
    this.events = this.provider.events;
  }

  public async initialize(context?: EvaluationContext): Promise<void> {
    await this.provider.initialize(context);
  }

  public async onClose(): Promise<void> {
    await this.provider.onClose();
  }

  public track(
    trackingEventName: string,
    context?: EvaluationContext,
    trackingEventDetails?: TrackingEventDetails
  ): void {
    this.provider.track(trackingEventName, context, trackingEventDetails);
  }

  public async resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: EvaluationContext
  ): Promise<ResolutionDetails<boolean>> {
    return this.provider.resolveBooleanEvaluation(
      toConfidenceFlagKey(flagKey),
      defaultValue,
      context
    );
  }

  public async resolveStringEvaluation(
    flagKey: string,
    defaultValue: string,
    context: EvaluationContext
  ): Promise<ResolutionDetails<string>> {
    return this.provider.resolveStringEvaluation(
      toConfidenceFlagKey(flagKey),
      defaultValue,
      context
    );
  }

  public async resolveNumberEvaluation(
    flagKey: string,
    defaultValue: number,
    context: EvaluationContext
  ): Promise<ResolutionDetails<number>> {
    return this.provider.resolveNumberEvaluation(
      toConfidenceFlagKey(flagKey),
      defaultValue,
      context
    );
  }

  public async resolveObjectEvaluation<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
    context: EvaluationContext
  ): Promise<ResolutionDetails<T>> {
    return this.provider.resolveObjectEvaluation(
      toConfidenceFlagKey(flagKey),
      defaultValue,
      context
    );
  }

  /**
   * Resolves all the flags available to the client without logging any exposures.
   */
  public async getAllFlags(context: EvaluationContext): Promise<Record<string, unknown>> {
    const { flags, errorCode, errorMessage } = await this.provider.resolve(context, [], false);
    if (errorCode) {
      throw new Error(`Failed to resolve Confidence flags: ${errorCode} ${errorMessage ?? ''}`);
    }
    return Object.fromEntries(
      Object.entries(flags).flatMap(([flagName, details]) => {
        const value = details?.value?.[CONFIDENCE_VALUE_PROPERTY];
        return value === undefined ? [] : [[fromConfidenceFlagName(flagName), value]];
      })
    );
  }
}
