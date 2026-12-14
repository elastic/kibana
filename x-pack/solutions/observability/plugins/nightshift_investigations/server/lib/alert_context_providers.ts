/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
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
    request: KibanaRequest;
  }) => Promise<AlertSnapshot>;
}

export const ALERT_CONTEXT_PROVIDER_TIMEOUT_MS = 10_000;

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error(`timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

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
      const duplicate = provider.ruleTypeIds.find((ruleTypeId) => providers.has(ruleTypeId));
      if (duplicate) {
        throw new Error(
          `An alert context provider is already registered for rule type ${duplicate}`
        );
      }
      provider.ruleTypeIds.forEach((ruleTypeId) => providers.set(ruleTypeId, provider));
    },
    has: (ruleTypeId) => providers.has(ruleTypeId),
    enrich: async ({ snapshot, alert, spaceId, request }) => {
      const { rule_type_id: ruleTypeId } = snapshot;
      const provider = providers.get(ruleTypeId);
      if (!provider) return snapshot;
      const controller = new AbortController();
      try {
        const context = await withTimeout(
          provider.provide({ alert, spaceId, request, signal: controller.signal }),
          ALERT_CONTEXT_PROVIDER_TIMEOUT_MS,
          () => controller.abort()
        );
        return context ? { ...snapshot, rule_type_context: truncate(context) } : snapshot;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logger.warn(`Alert context provider for rule type ${ruleTypeId} failed: ${reason}`);
        return snapshot;
      }
    },
  };
};
