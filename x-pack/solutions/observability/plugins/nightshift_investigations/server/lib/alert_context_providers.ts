/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { MAX_RULE_TYPE_CONTEXT_LENGTH, type AlertSnapshot } from '../../common';
import type { AlertContextProvider } from '../types';

export interface AlertContextProviderRegistry {
  register: (provider: AlertContextProvider) => void;
  has: (ruleTypeId: string) => boolean;
  /** Adds the registered provider's context to a classic alert snapshot; never throws. */
  enrich: (params: {
    snapshot: AlertSnapshot;
    alert: Record<string, unknown>;
    spaceId: string;
  }) => Promise<AlertSnapshot>;
}

const truncate = (context: string): string =>
  context.length > MAX_RULE_TYPE_CONTEXT_LENGTH
    ? `${context.slice(0, MAX_RULE_TYPE_CONTEXT_LENGTH - 1)}…`
    : context;

export const createAlertContextProviderRegistry = (
  logger: Logger
): AlertContextProviderRegistry => {
  const providers = new Map<string, AlertContextProvider>();

  return {
    register: (provider) => {
      for (const ruleTypeId of provider.ruleTypeIds) {
        if (providers.has(ruleTypeId)) {
          throw new Error(
            `An alert context provider is already registered for rule type ${ruleTypeId}`
          );
        }
      }
      for (const ruleTypeId of provider.ruleTypeIds) providers.set(ruleTypeId, provider);
    },
    has: (ruleTypeId) => providers.has(ruleTypeId),
    enrich: async ({ snapshot, alert, spaceId }) => {
      const provider = providers.get(snapshot.rule_type_id);
      if (!provider) return snapshot;
      try {
        const context = await provider.provide({ alert, spaceId });
        return context ? { ...snapshot, rule_type_context: truncate(context) } : snapshot;
      } catch (error) {
        logger.warn(
          `Alert context provider for rule type ${snapshot.rule_type_id} failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return snapshot;
      }
    },
  };
};
