/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InsightsProvider } from '../types';

export class ProviderRegistry {
  private readonly providers = new Map<string, InsightsProvider>();
  private sealed = false;

  register(provider: InsightsProvider): void {
    const { id, metrics } = provider;
    if (this.sealed) {
      throw new Error(
        `Change history insights provider [${id}] must be registered during plugin setup`
      );
    }
    if (!id) {
      throw new Error('Change history insights provider id must not be empty');
    }
    if (this.providers.has(id)) {
      throw new Error(`Change history insights provider [${id}] is already registered`);
    }
    const metricIds = new Set<string>();
    for (const { id: metricId } of metrics) {
      if (metricIds.has(metricId)) {
        throw new Error(
          `Change history insights provider [${id}] defines metric [${metricId}] more than once`
        );
      }
      metricIds.add(metricId);
    }
    this.providers.set(id, provider);
  }

  get(id: string): InsightsProvider | undefined {
    return this.providers.get(id);
  }

  list(): readonly InsightsProvider[] {
    return [...this.providers.values()];
  }

  seal(): void {
    this.sealed = true;
  }
}
