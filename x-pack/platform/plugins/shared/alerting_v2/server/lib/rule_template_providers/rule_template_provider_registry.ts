/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import { ruleTemplateResponseSchema, type RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import type { LoggerServiceContract } from '../services/logger_service/logger_service';
import type { RuleTemplateProvider, RuleTemplateProviderContext } from './types';

/**
 * Registry of plugin-supplied alerting v2 rule template providers.
 * Solution plugins register providers during `setup()`; `RuleTemplatesClient`
 * resolves them per request alongside Fleet-installed saved object templates.
 */
@injectable()
export class RuleTemplateProviderRegistry {
  private readonly providers = new Map<string, RuleTemplateProvider>();

  public register(provider: RuleTemplateProvider): void {
    if (this.providers.has(provider.id)) {
      throw new Error(`Rule template provider "${provider.id}" is already registered`);
    }
    this.providers.set(provider.id, provider);
  }

  public async resolveAll(
    context: RuleTemplateProviderContext,
    logger?: LoggerServiceContract
  ): Promise<RuleTemplateResponse[]> {
    if (this.providers.size === 0) {
      return [];
    }

    const providers = Array.from(this.providers.values());
    const settled = await Promise.allSettled(
      providers.map((provider) => provider.getTemplates(context))
    );

    const resolved: RuleTemplateResponse[] = [];
    const seenIds = new Set<string>();

    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i];
      const provider = providers[i];

      if (outcome.status === 'rejected') {
        logger?.warn({
          code: ALERTING_LOG_CODES.RULE_TEMPLATE_PROVIDER_FAILED,
          message: 'Failed to resolve rule templates from provider',
          labels: { resource: provider.id },
          error: outcome.reason,
        });
        continue;
      }

      for (const candidate of outcome.value) {
        const parsed = ruleTemplateResponseSchema.safeParse(candidate);
        if (!parsed.success) {
          const candidateId =
            typeof candidate?.id === 'string' && candidate.id.length > 0 ? candidate.id : undefined;
          logger?.warn({
            code: ALERTING_LOG_CODES.RULE_TEMPLATE_VALIDATION_FAILED,
            message: 'Rule template from provider failed schema validation',
            labels: {
              resource: provider.id,
              ...(candidateId ? { rule_template_id: candidateId } : {}),
            },
            error: parsed.error,
          });
          continue;
        }

        if (seenIds.has(parsed.data.id)) {
          logger?.warn({
            code: ALERTING_LOG_CODES.RULE_TEMPLATE_PROVIDER_FAILED,
            message: 'Duplicate rule template id returned by provider; skipping duplicate',
            labels: { resource: provider.id, rule_template_id: parsed.data.id },
          });
          continue;
        }

        seenIds.add(parsed.data.id);
        resolved.push(parsed.data);
      }
    }
    return resolved;
  }
}
