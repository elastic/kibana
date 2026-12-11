/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OpenFeatureEventEmitter,
  ProviderNotReadyError,
  ServerProviderEvents,
  type EvaluationContext,
  type EventDetails,
  type JsonValue,
  type Logger,
  type Provider,
  type ProviderMetadata,
  type ResolutionDetails,
  type TrackingEventDetails,
} from '@openfeature/server-sdk';

/**
 * Vendor-specific bits plugged into the {@link ProviderWrapper}.
 */
export interface ProviderAdapter<P extends Provider = Provider> {
  /** Name reported in the OpenFeature provider metadata. */
  name: string;
  /** Loads the vendor SDK and creates its OpenFeature provider. Use dynamic imports to keep unused SDKs unloaded. */
  load(): Promise<P>;
  /** Maps a Kibana flag key to the key used to evaluate it with the vendor. */
  toProviderFlagKey?(flagKey: string): string;
  /** Maps a vendor flag key, as reported by events and `getAllFlags`, back to the Kibana flag key. */
  fromProviderFlagKey?(providerFlagKey: string): string;
  /** Adapts Kibana's evaluation context to what the vendor expects. */
  transformContext?(context: EvaluationContext): EvaluationContext;
  /** Returns all the flag values keyed by the vendor flag keys, or `undefined` if they aren't available yet. */
  getAllFlags(
    provider: P,
    context: EvaluationContext
  ): Promise<Record<string, unknown> | undefined>;
  /**
   * Calls `onReady` once a provider that failed to initialize becomes ready.
   * Only needed for vendors that keep connecting in the background without emitting `PROVIDER_READY` when they recover.
   */
  onReadyAfterFailedInitialization?(provider: P, onReady: () => void): void;
}

const FORWARDED_AS_IS_EVENTS = [
  ServerProviderEvents.Ready,
  ServerProviderEvents.Error,
  ServerProviderEvents.Stale,
] as const;

/**
 * OpenFeature provider that lazily loads the vendor provider described by the {@link ProviderAdapter},
 * and maps Kibana's flag keys and evaluation context to the vendor's.
 */
export class ProviderWrapper<P extends Provider = Provider> implements Provider {
  public readonly runsOn = 'server';
  public readonly metadata: ProviderMetadata;
  public readonly events = new OpenFeatureEventEmitter();
  private provider?: P;
  private loadingProvider?: Promise<P>;
  private readonly toProviderFlagKey: (flagKey: string) => string;
  private readonly fromProviderFlagKey: (providerFlagKey: string) => string;
  private readonly transformContext: (context: EvaluationContext) => EvaluationContext;

  constructor(private readonly adapter: ProviderAdapter<P>) {
    this.metadata = { name: adapter.name };
    this.toProviderFlagKey = (flagKey) => adapter.toProviderFlagKey?.(flagKey) ?? flagKey;
    this.fromProviderFlagKey = (providerFlagKey) =>
      adapter.fromProviderFlagKey?.(providerFlagKey) ?? providerFlagKey;
    this.transformContext = (context) => adapter.transformContext?.(context) ?? context;
  }

  /**
   * OpenFeature calls it only once per provider instance, even if it fails.
   */
  public async initialize(context?: EvaluationContext): Promise<void> {
    const provider = await this.loadProvider();
    try {
      await provider.initialize?.(context && this.transformContext(context));
    } catch (error) {
      this.adapter.onReadyAfterFailedInitialization?.(provider, () =>
        this.events.emit(ServerProviderEvents.Ready)
      );
      throw error;
    }
  }

  public async onClose(): Promise<void> {
    await this.provider?.onClose?.();
  }

  public track(
    trackingEventName: string,
    context: EvaluationContext,
    trackingEventDetails: TrackingEventDetails
  ): void {
    this.provider?.track?.(trackingEventName, this.transformContext(context), trackingEventDetails);
  }

  public async resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: EvaluationContext,
    logger: Logger
  ): Promise<ResolutionDetails<boolean>> {
    return this.getProvider().resolveBooleanEvaluation(
      this.toProviderFlagKey(flagKey),
      defaultValue,
      this.transformContext(context),
      logger
    );
  }

  public async resolveStringEvaluation(
    flagKey: string,
    defaultValue: string,
    context: EvaluationContext,
    logger: Logger
  ): Promise<ResolutionDetails<string>> {
    return this.getProvider().resolveStringEvaluation(
      this.toProviderFlagKey(flagKey),
      defaultValue,
      this.transformContext(context),
      logger
    );
  }

  public async resolveNumberEvaluation(
    flagKey: string,
    defaultValue: number,
    context: EvaluationContext,
    logger: Logger
  ): Promise<ResolutionDetails<number>> {
    return this.getProvider().resolveNumberEvaluation(
      this.toProviderFlagKey(flagKey),
      defaultValue,
      this.transformContext(context),
      logger
    );
  }

  public async resolveObjectEvaluation<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
    context: EvaluationContext,
    logger: Logger
  ): Promise<ResolutionDetails<T>> {
    return this.getProvider().resolveObjectEvaluation(
      this.toProviderFlagKey(flagKey),
      defaultValue,
      this.transformContext(context),
      logger
    );
  }

  /**
   * Returns all the flag values keyed by the Kibana flag keys, or `undefined` if the provider isn't loaded yet.
   */
  public async getAllFlags(
    context: EvaluationContext
  ): Promise<Record<string, unknown> | undefined> {
    if (!this.provider) {
      return undefined;
    }
    const flags = await this.adapter.getAllFlags(this.provider, this.transformContext(context));
    if (!flags) {
      return undefined;
    }
    return Object.fromEntries(
      Object.entries(flags).map(([providerFlagKey, value]) => [
        this.fromProviderFlagKey(providerFlagKey),
        value,
      ])
    );
  }

  private getProvider(): P {
    if (!this.provider) {
      throw new ProviderNotReadyError(`The ${this.metadata.name} provider is not loaded yet`);
    }
    return this.provider;
  }

  private loadProvider(): Promise<P> {
    this.loadingProvider ??= this.adapter.load().then((provider) => {
      this.provider = provider;
      this.forwardEvents(provider);
      return provider;
    });
    return this.loadingProvider;
  }

  private forwardEvents(provider: P): void {
    FORWARDED_AS_IS_EVENTS.forEach((eventType) => {
      provider.events?.addHandler(eventType, (details) => this.events.emit(eventType, details));
    });
    provider.events?.addHandler(
      ServerProviderEvents.ConfigurationChanged,
      (details?: EventDetails<ServerProviderEvents.ConfigurationChanged>) => {
        this.events.emit(ServerProviderEvents.ConfigurationChanged, {
          ...details,
          flagsChanged: details?.flagsChanged?.map(this.fromProviderFlagKey),
        });
      }
    );
  }
}
