/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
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

    const settled = await Promise.allSettled(
      Array.from(this.providers.values()).map(async (provider) => ({
        providerId: provider.id,
        templates: await provider.getTemplates(context),
      }))
    );

    const resolved: RuleTemplateResponse[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        resolved.push(...outcome.value.templates);
      } else {
        logger?.warn({
          code: ALERTING_LOG_CODES.RULE_TEMPLATE_PROVIDER_FAILED,
          message: 'Failed to resolve rule templates from provider',
          error: outcome.reason,
        });
      }
    }
    return resolved;
  }
}
