/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import { ALERTING_ERROR_CODES, type RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import { withAllProjectsRouting } from '@kbn/cps-server-utils';
import { escapeQuotes } from '@kbn/es-query';
import pLimit from 'p-limit';
import { uniq } from 'lodash';
import { deleteRules } from '../../../significant_events/rules/bulk_rule_operations';
import { compileMatchCountBreachQuery } from '../../../significant_events/rules/match_count_query_compiler';
import {
  METRIC_SERIES_GROUPING_FIELDS,
  METRIC_SERIES_RULE_TAG,
} from '../../../significant_events/rules/metric_series_contract';
import { getMetricSeriesRuleSchedule } from '../../../significant_events/rules/schedule';
import {
  BulkCreateRulesError,
  RULE_OWNERSHIP_TAG_PREFIXES,
  sourceIdFromOwnershipTag,
  toLegacyStreamTag,
  toSourceTag,
  type IRulesManagementClient,
  type RuleOwnershipTagPrefix,
  type SignificantEventsRuleDefinition,
} from './rules_management_client';

const FIND_PAGE_SIZE = 500;
const RULE_EXISTS_CONCURRENCY = 10;
const CONFLICT_UPDATE_CONCURRENCY = 10;

const isScheduleLimitError = (error: unknown): boolean =>
  isBoom(error) &&
  error.output.statusCode === 400 &&
  typeof error.data === 'object' &&
  error.data !== null &&
  'code' in error.data &&
  error.data.code === ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED;

export interface RulesAdapterV2Params {
  rulesClient: Pick<
    RulesClientApi,
    | 'createRule'
    | 'bulkCreateRules'
    | 'updateRule'
    | 'bulkDeleteRules'
    | 'bulkEnableRules'
    | 'bulkDisableRules'
    | 'findRules'
    | 'getTags'
    | 'ruleExists'
  >;
  cpsEnabled: boolean;
}

/**
 * Internal getTags size for ownership-tag enumeration. The HTTP tags route stays
 * capped at 20 for typeahead; server-side consumers may request up to 10000.
 */
const OWNED_SOURCE_TAGS_SIZE = 10000;

/**
 * Wraps alerting_v2 `RulesClientApi` to implement IRulesManagementClient.
 *
 * create/update handle their own 409/404 fallbacks internally so QueryRuleOrchestrator does not
 * need to know Alerting v2's retry semantics.
 */
export class RulesAdapterV2 implements IRulesManagementClient {
  private readonly rulesClient: RulesAdapterV2Params['rulesClient'];
  private readonly cpsEnabled: boolean;

  constructor({ rulesClient, cpsEnabled }: RulesAdapterV2Params) {
    this.rulesClient = rulesClient;
    this.cpsEnabled = cpsEnabled;
  }

  async createRule(id: string, definition: SignificantEventsRuleDefinition): Promise<void> {
    await this.rulesClient
      .createRule({
        data: { ...toV2CreateBody({ definition, cpsEnabled: this.cpsEnabled }), id },
      })
      .catch((error) => {
        if (isBoom(error) && error.output.statusCode === 409) {
          return this.updateRule(id, definition);
        }
        throw error;
      });
  }

  async bulkCreateRules(
    rules: Array<{ id: string; definition: SignificantEventsRuleDefinition }>
  ): Promise<{ createdIds: string[] }> {
    try {
      return await this.createRulesAndUpdateConflicts(rules, []);
    } catch (error) {
      if (!isScheduleLimitError(error)) {
        throw error;
      }

      const existingIds = new Set(await this.findExistingRuleIds(rules.map(({ id }) => id)));
      if (existingIds.size === 0) {
        throw error;
      }

      const rulesToCreate = rules.filter(({ id }) => !existingIds.has(id));
      const rulesToUpdate = rules.filter(({ id }) => existingIds.has(id));
      try {
        return await this.createRulesAndUpdateConflicts(rulesToCreate, rulesToUpdate);
      } catch (retryError) {
        if (retryError instanceof BulkCreateRulesError) {
          throw retryError;
        }
        throw new BulkCreateRulesError(
          retryError instanceof Error ? retryError : new Error(String(retryError)),
          [],
          rulesToUpdate.map(({ id }) => id),
          rulesToCreate.map(({ id }) => id)
        );
      }
    }
  }

  async updateRule(id: string, definition: SignificantEventsRuleDefinition): Promise<void> {
    await this.updateRuleWithoutFallback(id, definition).catch((error) => {
      if (isBoom(error) && error.output.statusCode === 404) {
        return this.createRuleWithoutFallback(id, definition);
      }
      throw error;
    });
  }

  async updateExistingRule(
    id: string,
    definition: SignificantEventsRuleDefinition
  ): Promise<boolean> {
    try {
      await this.updateRuleWithoutFallback(id, definition);
      return true;
    } catch (error) {
      if (isBoom(error) && error.output.statusCode === 404) {
        return false;
      }
      throw error;
    }
  }

  async bulkDeleteRules(ids: string[]): Promise<void> {
    const { failures } = await deleteRules(this.rulesClient, ids);
    if (failures.length > 0) {
      const detail = failures.map(({ id, message }) => `${id}: ${message}`).join('; ');
      throw new Error(`V2 bulk delete failed for ${failures.length} rule(s): ${detail}`);
    }
  }

  async setRulesEnabled(ids: string[], enabled: boolean): Promise<void> {
    if (ids.length === 0) return;
    const { errors } = enabled
      ? await this.rulesClient.bulkEnableRules({ ids })
      : await this.rulesClient.bulkDisableRules({ ids });
    const fatal = errors.filter((e) => e.error.code !== ALERTING_ERROR_CODES.RULE_NOT_FOUND);
    if (fatal.length > 0) {
      const action = enabled ? 'enable' : 'disable';
      const detail = fatal.map((e) => `${e.id}: ${e.error.message}`).join('; ');
      throw new Error(`V2 bulk ${action} failed for ${fatal.length} rule(s): ${detail}`);
    }
  }

  async findRuleEnabledStates(ids: string[]): Promise<Map<string, boolean>> {
    const enabledById = new Map<string, boolean>();
    for (let start = 0; start < ids.length; start += FIND_PAGE_SIZE) {
      const chunk = ids.slice(start, start + FIND_PAGE_SIZE);
      const { items } = await this.rulesClient.findRules({
        filter: chunk.map((id) => `id: "${id}"`).join(' or '),
        perPage: chunk.length,
      });
      items.forEach(({ id, enabled }) => enabledById.set(id, enabled));
    }
    return enabledById;
  }

  async findExistingRuleIds(ids: string[]): Promise<string[]> {
    const limit = pLimit(RULE_EXISTS_CONCURRENCY);
    const results = await Promise.all(
      ids.map((id) =>
        limit(async () => ({ id, exists: await this.rulesClient.ruleExists({ id }) }))
      )
    );

    return results.filter(({ exists }) => exists).map(({ id }) => id);
  }

  async findOwnedRuleIds(sourceId: string): Promise<string[]> {
    const perTag = await Promise.all(
      [toSourceTag(sourceId), toLegacyStreamTag(sourceId)].map((tag) => this.findRuleIdsByTag(tag))
    );
    return uniq(perTag.flat());
  }

  async findSourceIdsWithOwnedRules(): Promise<string[]> {
    const perPrefix = await Promise.all(
      RULE_OWNERSHIP_TAG_PREFIXES.map((prefix) => this.findTagsByPrefix(prefix))
    );
    return uniq(
      perPrefix
        .flat()
        .map(sourceIdFromOwnershipTag)
        .filter((sourceId): sourceId is string => sourceId !== undefined)
    );
  }

  async findSourceIdsWithRulesInState(
    sourceIds: readonly string[],
    enabled: boolean
  ): Promise<string[]> {
    const requested = new Set(sourceIds);
    const found = new Set<string>();
    // Two ownership tags per source, so each chunk filters on at most FIND_PAGE_SIZE tags.
    const sourcesPerChunk = FIND_PAGE_SIZE / 2;
    for (let start = 0; start < sourceIds.length; start += sourcesPerChunk) {
      const tagFilter = sourceIds
        .slice(start, start + sourcesPerChunk)
        .flatMap((sourceId) => [toSourceTag(sourceId), toLegacyStreamTag(sourceId)])
        .map((tag) => `metadata.tags: "${escapeQuotes(tag)}"`)
        .join(' or ');
      let page = 1;
      let seen = 0;
      while (true) {
        const { items, total } = await this.rulesClient.findRules({
          filter: `enabled: ${enabled} and (${tagFilter})`,
          perPage: FIND_PAGE_SIZE,
          page,
        });
        for (const { metadata } of items) {
          for (const tag of metadata.tags ?? []) {
            const sourceId = sourceIdFromOwnershipTag(tag);
            if (sourceId !== undefined && requested.has(sourceId)) {
              found.add(sourceId);
            }
          }
        }
        seen += items.length;
        if (items.length === 0 || seen >= total) break;
        page++;
      }
    }
    return [...found];
  }

  async findRuleIdsByTagPrefix(prefix: RuleOwnershipTagPrefix): Promise<string[]> {
    const tags = await this.findTagsByPrefix(prefix);
    const limit = pLimit(RULE_EXISTS_CONCURRENCY);
    const perTag = await Promise.all(tags.map((tag) => limit(() => this.findRuleIdsByTag(tag))));
    return uniq(perTag.flat());
  }

  /**
   * Tag buckets (not rule documents) that start with `prefix`. `getTags`'s
   * `search` is a substring match, so the prefix is re-checked client-side.
   */
  private async findTagsByPrefix(prefix: RuleOwnershipTagPrefix): Promise<string[]> {
    const tags = await this.rulesClient.getTags({
      search: prefix,
      kind: 'signal',
      size: OWNED_SOURCE_TAGS_SIZE,
    });
    return tags.filter((tag) => tag.startsWith(prefix));
  }

  private async findRuleIdsByTag(tag: string): Promise<string[]> {
    const ids: string[] = [];
    let page = 1;
    while (true) {
      const result = await this.rulesClient.findRules({
        filter: `metadata.tags: "${tag}"`,
        perPage: FIND_PAGE_SIZE,
        page,
      });
      for (const rule of result.items) {
        ids.push(rule.id);
      }
      if (result.items.length === 0 || ids.length >= result.total) break;
      page++;
    }
    return ids;
  }

  private async createRulesAndUpdateConflicts(
    rulesToCreate: Array<{ id: string; definition: SignificantEventsRuleDefinition }>,
    knownConflicts: Array<{ id: string; definition: SignificantEventsRuleDefinition }>
  ): Promise<{ createdIds: string[] }> {
    const definitionsById = new Map(
      [...rulesToCreate, ...knownConflicts].map(({ id, definition }) => [id, definition])
    );
    const { items: created, errors } =
      rulesToCreate.length === 0
        ? { items: [], errors: [] }
        : await this.rulesClient.bulkCreateRules({
            items: rulesToCreate.map(({ id, definition }) => ({
              ...toV2CreateBody({ definition, cpsEnabled: this.cpsEnabled }),
              id,
              enabled: true,
            })),
          });

    const createdIds = created.map(({ id }) => id);
    const conflicts = errors.filter(
      ({ error }) => error.code === ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS
    );
    const conflictIds: string[] = [
      ...knownConflicts.map(({ id }) => id),
      ...conflicts.map(({ id }) => id).filter((id) => id !== undefined),
    ];
    const fatal = errors.filter(
      ({ error }) => error.code !== ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS
    );
    if (fatal.length > 0) {
      const detail = fatal
        .map(({ id, error }) => `${id} [${error.code}]: ${error.message}`)
        .join('; ');
      throw new BulkCreateRulesError(
        new Error(`V2 bulk create failed for ${fatal.length} rule(s): ${detail}`),
        createdIds,
        conflictIds,
        fatal.map(({ id }) => id).filter((id) => id !== undefined)
      );
    }

    const limit = pLimit(CONFLICT_UPDATE_CONCURRENCY);
    const updateResults = await Promise.allSettled(
      conflictIds.map((id) =>
        limit(async () => {
          const definition = definitionsById.get(id);
          if (!definition) {
            throw new Error(`V2 bulk create returned a conflict for unknown rule "${id}"`);
          }
          await this.updateRuleWithoutFallback(id, definition);
        })
      )
    );

    const updateFailures: Array<{ id: string; cause: Error }> = [];
    for (const [index, result] of updateResults.entries()) {
      if (result.status === 'rejected') {
        const id = conflictIds[index];
        if (!id) {
          continue;
        }
        updateFailures.push({
          id,
          cause: result.reason instanceof Error ? result.reason : new Error(String(result.reason)),
        });
      }
    }
    const [firstUpdateFailure] = updateFailures;
    if (firstUpdateFailure) {
      throw new BulkCreateRulesError(
        firstUpdateFailure.cause,
        createdIds,
        conflictIds,
        updateFailures.map(({ id }) => id)
      );
    }

    return { createdIds };
  }

  private async updateRuleWithoutFallback(
    id: string,
    definition: SignificantEventsRuleDefinition
  ): Promise<void> {
    await this.rulesClient.updateRule({
      id,
      data: toV2UpdateBody({ definition, cpsEnabled: this.cpsEnabled }),
    });
  }

  /**
   * Create variant used by `updateRule`'s 404 branch. A 409 here means a concurrent
   * writer (re)created the rule between our `updateRule` 404 and this create — that's
   * fine, the rule exists now. Swallowing keeps this terminal and prevents the
   * create→409→update→404→create cycle the method name promises to avoid.
   */
  private async createRuleWithoutFallback(
    id: string,
    definition: SignificantEventsRuleDefinition
  ): Promise<void> {
    await this.rulesClient
      .createRule({
        data: { ...toV2CreateBody({ definition, cpsEnabled: this.cpsEnabled }), id },
      })
      .catch((error) => {
        if (isBoom(error) && error.output.statusCode === 409) {
          return;
        }
        throw error;
      });
  }
}

interface ToV2BodyParams {
  definition: SignificantEventsRuleDefinition;
  cpsEnabled: boolean;
}

function toV2BreachQuery({
  esqlQuery,
  timestampField,
  cpsEnabled,
}: {
  esqlQuery: string;
  timestampField: string;
  cpsEnabled: boolean;
}): string {
  const compiled = compileMatchCountBreachQuery(esqlQuery, timestampField);
  return cpsEnabled ? withAllProjectsRouting(compiled) : compiled;
}

function toV2CommonBody({ definition, cpsEnabled }: ToV2BodyParams) {
  const { every, lookback } = getMetricSeriesRuleSchedule();
  return {
    metadata: {
      name: definition.name,
      tags: [toSourceTag(definition.sourceId), METRIC_SERIES_RULE_TAG],
    },
    time_field: definition.timestampField,
    schedule: {
      every,
      lookback,
    },
    grouping: { fields: [...METRIC_SERIES_GROUPING_FIELDS] },
    query: {
      base: toV2BreachQuery({
        esqlQuery: definition.esqlQuery,
        timestampField: definition.timestampField,
        cpsEnabled,
      }),
    },
  };
}

function toV2CreateBody({ definition, cpsEnabled }: ToV2BodyParams) {
  return {
    kind: 'signal' as const,
    ...toV2CommonBody({ definition, cpsEnabled }),
  };
}

const toV2UpdateBody = toV2CommonBody;
