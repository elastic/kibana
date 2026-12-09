/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { stripVersionQualifier } from '@kbn/std';
import {
  AI_POLICIES,
  getPolicyRuleId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { AI_POLICY_RISK_SETTING } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';

/**
 * The one thing AI security tells the risk engine: which rules to read as risk inputs, each by its ID and
 * the time it was created. The risk engine knows nothing else about them. A rule's events carry the
 * entities it names in the fields the Entity Store reads, and a numeric `risk_score`.
 */
export interface RiskInputRule {
  readonly ruleId: string;
  readonly createdAt: string;
}

/** The part of Universal Alerting's rules client this reads. */
export interface RuleCreationReader {
  getRules: (ids: string[]) => Promise<{
    items: ReadonlyArray<{ id: string; created_at: string }>;
    errors: ReadonlyArray<{ error: { code?: string } }>;
  }>;
}

/**
 * Whether the space's advanced setting counts policy findings in risk scores. The risk engine runs from
 * a task with no request, so it reads the space's `config` saved object, as the session job does.
 * Core names that object with the version minus its qualifier, so `9.7.0-SNAPSHOT` reads `config:9.7.0`.
 * A missing object is off. Any other failure is off too, with a warning.
 */
export const isPolicyRiskOn = async ({
  repository,
  namespace,
  kibanaVersion,
  logger,
}: {
  repository: Pick<ISavedObjectsRepository, 'get'>;
  namespace: string;
  kibanaVersion: string;
  logger: Pick<Logger, 'warn'>;
}): Promise<boolean> => {
  try {
    const config = await repository.get<Record<string, unknown>>(
      'config',
      stripVersionQualifier(kibanaVersion),
      {
        namespace: namespace === 'default' ? undefined : namespace,
      }
    );
    return config.attributes[AI_POLICY_RISK_SETTING] === true;
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
      logger.warn(`Could not read the policy risk setting, so it is off: ${error}`);
    }
    return false;
  }
};

/**
 * The space's policy rules that exist, with when each was created. A rule that isn't there yet is left
 * out. Any other failure to read throws, since a partial list must never read as "no findings".
 */
export const getPolicyRiskRules = async ({
  client,
  spaceId,
}: {
  client: RuleCreationReader;
  spaceId: string;
}): Promise<RiskInputRule[]> => {
  const ids = AI_POLICIES.map(({ id }) => getPolicyRuleId(id, spaceId));
  const { items, errors } = await client.getRules(ids);
  const failed = errors.filter(({ error }) => error.code !== 'RULE_NOT_FOUND');
  if (failed.length > 0) {
    throw new Error(
      `The policy rules could not be read: ${failed.map(({ error }) => error.code).join(', ')}`
    );
  }
  return items.map(({ id, created_at: createdAt }) => ({ ruleId: id, createdAt }));
};
