/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import type { ToolEventEmitter } from '@kbn/agent-builder-server';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import { MITRE_FRAMEWORKS_ENABLED_IN_CONSUMERS } from '@kbn/security-mitre-attack-common';
import { JsonOutputParser, OutputParserException } from '@langchain/core/output_parsers';
import type { RejectionCode, RuleCreationState } from '../state';
import { getPrebuiltRulesTags } from '../../utils/get_prebuilt_rules_tags';
import { getCustomRulesTags } from '../../utils/get_custom_rules_tags';
import { resolveMitreBucketsByFramework } from '../../../mitre/resolve_mitre_buckets';
import { RULE_METADATA_PROMPT } from './prompts';
import { isValidOutput } from './create_rule_name_and_description';
import { AI_RULE_CREATION_TAG } from './get_tags';
import { formatMitreMapping } from './add_mitre_mappings';
import {
  isValidSeverity,
  resolveRiskScore,
  sanitizeRiskScore,
} from './add_severity_and_risk_score';
import { parseAndValidateSchedule } from './add_schedule';

interface RuleMetadataResponse {
  name?: string;
  description?: string;
  tags?: unknown;
  tactics?: unknown;
  techniques?: unknown;
  severity?: string;
  risk_score?: unknown;
  interval?: string;
  lookback?: string;
}

const isString = (value: unknown): value is string => typeof value === 'string';

/** Keeps the well-formed tactics and techniques of the model's answer, so a malformed one cannot fail the draft. */
export const toMitreSelection = ({
  tactics,
  techniques,
}: Pick<RuleMetadataResponse, 'tactics' | 'techniques'>): {
  tactics: string[];
  techniques: Array<{ id: string; subtechnique?: string[] }>;
} => ({
  tactics: Array.isArray(tactics) ? tactics.filter(isString) : [],
  techniques: Array.isArray(techniques)
    ? techniques.flatMap((technique: unknown) => {
        if (typeof technique !== 'object' || technique === null) {
          return [];
        }
        const { id, subtechnique } = technique as Record<string, unknown>;
        if (!isString(id)) {
          return [];
        }
        return [
          {
            id,
            ...(Array.isArray(subtechnique) && { subtechnique: subtechnique.filter(isString) }),
          },
        ];
      })
    : [],
});

interface AddRuleMetadataNodeParams {
  model: InferenceChatModel;
  logger: Logger;
  savedObjectsClient: SavedObjectsClientContract;
  rulesClient: RulesClient;
  mitreDataClient?: MitreAttackDataClient;
  events?: ToolEventEmitter;
}

/**
 * Writes the name, description, tags, MITRE mapping, severity, risk score and schedule in one
 * model call, and checks each the way its own node does.
 */
export const addRuleMetadataNode = ({
  model,
  logger,
  savedObjectsClient,
  rulesClient,
  mitreDataClient,
  events,
}: AddRuleMetadataNodeParams) => {
  const chain = RULE_METADATA_PROMPT.pipe(model).pipe(new JsonOutputParser<RuleMetadataResponse>());

  return async (state: RuleCreationState) => {
    const { query } = state.rule;
    if (!query) {
      return { errors: ['Cannot generate rule metadata: ES|QL query is missing'] };
    }
    events?.reportProgress(
      'Generating rule name, description, tags, MITRE mapping and schedule...'
    );

    const warnings: string[] = [];
    const [tags, buckets] = await Promise.all([
      Promise.all([
        getPrebuiltRulesTags({ savedObjectsClient }),
        getCustomRulesTags({ rulesClient }),
      ]).then(
        ([prebuilt, custom]) => [...new Set([...prebuilt, ...custom])],
        (error) => {
          warnings.push(`Failed to fetch tags: ${error.message}`);
          return [] as string[];
        }
      ),
      resolveMitreBucketsByFramework(mitreDataClient, MITRE_FRAMEWORKS_ENABLED_IN_CONSUMERS).catch(
        () => ({})
      ),
    ]);

    // The JSON parser accepts a bare `null`.
    let result: RuleMetadataResponse | null;
    try {
      result = await chain.invoke({
        user_request: state.userQuery,
        esql_query: query,
        available_tags: tags.join(','),
      });
    } catch (error) {
      if (error instanceof OutputParserException) {
        return {
          rejectionReason: {
            code: 'INVALID_OUTPUT' as RejectionCode,
            message: 'Model returned malformed JSON for the rule metadata',
          },
        };
      }
      return { errors: [`Failed to generate rule metadata: ${error.message}`] };
    }

    if (!result || !isValidOutput(result)) {
      return {
        rejectionReason: {
          code: 'INVALID_OUTPUT' as RejectionCode,
          message: 'Generated rule name or description was empty or invalid',
        },
      };
    }

    const picked = Array.isArray(result.tags)
      ? result.tags.filter((tag): tag is string => typeof tag === 'string' && tags.includes(tag))
      : [];

    let threat: ReturnType<typeof formatMitreMapping> = [];
    if (Object.keys(buckets).length === 0) {
      warnings.push('Failed to add MITRE mappings: MITRE data is unavailable');
    } else {
      try {
        threat = formatMitreMapping(toMitreSelection(result), buckets);
      } catch (error) {
        warnings.push(`Failed to add MITRE mappings: ${error.message}`);
      }
    }

    const severity =
      typeof result.severity === 'string' && isValidSeverity(result.severity)
        ? result.severity
        : undefined;

    events?.reportProgress('Rule metadata generated');
    return {
      warnings,
      rule: {
        name: result.name,
        description: result.description,
        tags: [...picked, AI_RULE_CREATION_TAG],
        threat,
        ...(severity && {
          severity,
          risk_score: resolveRiskScore(severity, sanitizeRiskScore(result.risk_score)),
        }),
        ...parseAndValidateSchedule(
          { interval: result.interval, lookback: result.lookback },
          logger
        ),
      },
    };
  };
};
