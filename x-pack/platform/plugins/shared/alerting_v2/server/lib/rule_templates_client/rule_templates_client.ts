/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { inject, injectable, optional } from 'inversify';
import { TAGS_RESPONSE_LIMIT } from '@kbn/alerting-v2-constants';
import type {
  FindRuleTemplatesResponse,
  FindRuleTemplatesSortField,
  RuleResponse,
  RuleTemplateResponse,
  RuleTemplateTagsParams,
} from '@kbn/alerting-v2-schemas';
import { RULE_TEMPLATE_SAVED_OBJECT_TYPE } from '../../../common/saved_object_types';
import { buildSoSearch } from '../build_so_search';
import { ALERTING_ERROR_CODES, ALERTING_LOG_CODES } from '../errors/error_codes';
import { getRuleTemplateNotFoundMessage } from '../errors/rule_template_error_messages';
import { RuleTemplateProviderRegistry } from '../rule_template_providers';
import { RulesClient } from '../rules_client';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import { RuleTemplateSavedObjectsClientToken } from './tokens';
import type {
  FindRuleTemplatesArgs,
  GetRuleTemplateArgs,
  InstallRuleTemplateArgs,
  RuleTemplateSavedObjectAttributes,
} from './types';
import {
  buildFindRuleTemplatesFilter,
  buildEngineV2Filter,
  buildRuleTemplateTagsAggregation,
  mapSortField,
  RULE_TEMPLATE_SEARCH_FIELDS,
  transformRuleTemplateSoAttributesToApiResponse,
} from './utils';

const DEFAULT_PAGE = 1;
const DEFAULT_PER_PAGE = 20;

const matchesProviderFilters = (
  template: RuleTemplateResponse,
  params: FindRuleTemplatesArgs
): boolean => {
  const { name, description, tags: templateTags = [] } = template.rule.metadata;

  if (params.tags?.length && !params.tags.some((tag) => templateTags.includes(tag))) {
    return false;
  }

  if (
    params.excludedTags?.length &&
    params.excludedTags.some((tag) => templateTags.includes(tag))
  ) {
    return false;
  }

  const trimmedSearch = params.search?.trim().toLowerCase();
  if (trimmedSearch) {
    const terms = trimmedSearch.split(/\s+/);
    // Match RULE_TEMPLATE_SEARCH_FIELDS (`rule.metadata.name`, `rule.metadata.description`).
    const haystack = `${name} ${description ?? ''}`.toLowerCase();
    if (!terms.every((term) => haystack.includes(term))) {
      return false;
    }
  }

  return true;
};

const compareCodePoints = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const getSortKey = (
  template: RuleTemplateResponse,
  sortField: FindRuleTemplatesSortField,
  sortOrder: 'asc' | 'desc'
): string | undefined => {
  if (sortField === 'tags') {
    const tags = template.rule.metadata.tags ?? [];
    if (tags.length === 0) {
      return undefined;
    }
    const sorted = [...tags].sort(compareCodePoints);
    return sortOrder === 'desc' ? sorted[sorted.length - 1] : sorted[0];
  }
  return template.rule.metadata.name;
};

const compareRuleTemplates = (
  a: RuleTemplateResponse,
  b: RuleTemplateResponse,
  sortField: FindRuleTemplatesSortField = 'name',
  sortOrder: 'asc' | 'desc' = 'asc'
): number => {
  const keyA = getSortKey(a, sortField, sortOrder);
  const keyB = getSortKey(b, sortField, sortOrder);

  // Match Elasticsearch's default `missing: '_last'` behavior.
  if (keyA === undefined && keyB === undefined) {
    return 0;
  }
  if (keyA === undefined) {
    return 1;
  }
  if (keyB === undefined) {
    return -1;
  }

  const dir = sortOrder === 'desc' ? -1 : 1;
  return compareCodePoints(keyA, keyB) * dir;
};

/**
 * Access to the alerting v2 rule templates installed by Fleet packages and
 * registered dynamically by Kibana plugins via `RuleTemplateProviderRegistry`.
 * Templates are never written through this API. The library UI reads them and
 * installs one by creating a rule from it, which records the template on the
 * new rule's `metadata.template`.
 */
@injectable()
export class RuleTemplatesClient {
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(RuleTemplateSavedObjectsClientToken)
    private readonly savedObjectsClient: SavedObjectsClientContract,
    @inject(LoggerServiceToken) logger: LoggerServiceContract,
    @inject(RulesClient) private readonly rulesClient: RulesClient,
    @optional()
    @inject(RuleTemplateProviderRegistry)
    private readonly providerRegistry?: RuleTemplateProviderRegistry
  ) {
    this.logger = logger.forSubsystem('ruleTemplateClient');
  }

  public async findRuleTemplates(
    params: FindRuleTemplatesArgs = {}
  ): Promise<FindRuleTemplatesResponse> {
    const page = params.page ?? DEFAULT_PAGE;
    const perPage = params.perPage ?? DEFAULT_PER_PAGE;
    const search = buildSoSearch(params.search);

    const sortField = params.sortField ?? 'name';
    const sortOrder = params.sortOrder ?? 'asc';
    const providerTemplates = await this.resolveProviderTemplates();
    const matchedProviders = providerTemplates.filter((template) =>
      matchesProviderFilters(template, params)
    );

    const commonFindParams = {
      type: RULE_TEMPLATE_SAVED_OBJECT_TYPE,
      filter: buildFindRuleTemplatesFilter(params.tags, params.excludedTags),
      sortField: mapSortField(sortField),
      sortOrder,
      ...(search
        ? {
            search,
            searchFields: RULE_TEMPLATE_SEARCH_FIELDS,
            defaultSearchOperator: 'AND' as const,
          }
        : {}),
    };

    let items: RuleTemplateResponse[];
    let total: number;

    if (matchedProviders.length === 0) {
      const res = await this.savedObjectsClient.find<RuleTemplateSavedObjectAttributes>({
        ...commonFindParams,
        page,
        perPage,
      });

      items = res.saved_objects.flatMap((so) => {
        const item = this.tryTransformRuleTemplate(so.id, so.attributes);
        return item ? [item] : [];
      });
      total = res.total;
    } else {
      const start = (page - 1) * perPage;
      const end = start + perPage;

      const res = await this.savedObjectsClient.find<RuleTemplateSavedObjectAttributes>({
        ...commonFindParams,
        page: 1,
        perPage: Math.min(10000, end),
      });

      const providerIds = new Set(matchedProviders.map(({ id }) => id));
      let overlapCount = 0;
      const soItems = res.saved_objects.flatMap((so) => {
        if (providerIds.has(so.id)) {
          overlapCount += 1;
          return [];
        }
        const item = this.tryTransformRuleTemplate(so.id, so.attributes);
        return item ? [item] : [];
      });

      const merged = [...matchedProviders, ...soItems].sort((a, b) =>
        compareRuleTemplates(a, b, sortField, sortOrder)
      );

      items = merged.slice(start, end);
      total = matchedProviders.length + res.total - overlapCount;
    }

    const ruleCounts = await this.tryGetRuleCounts(items.map(({ id }) => id));

    return {
      items: ruleCounts
        ? items.map((item) => ({ ...item, rule_count: ruleCounts[item.id] ?? 0 }))
        : items,
      total,
      page,
      per_page: perPage,
    };
  }

  public async getRuleTemplate({ id }: GetRuleTemplateArgs): Promise<RuleTemplateResponse> {
    const providerTemplates = await this.resolveProviderTemplates();
    const providerMatch = providerTemplates.find((template) => template.id === id);
    if (providerMatch) {
      return providerMatch;
    }

    const so = await this.getRuleTemplateSo(id);
    const item = this.tryTransformRuleTemplate(so.id, so.attributes);
    if (!item) {
      // Exists but unusable by the v2 engine (classic alerting template or
      // schema drift) — treat as not found.
      throw this.ruleTemplateNotFound(id);
    }
    return item;
  }

  /** Creates a rule from `data` and records the template it was installed from. */
  public async installRuleTemplate({ id, data }: InstallRuleTemplateArgs): Promise<RuleResponse> {
    // Fails with 404 when the template is missing or unusable, so a rule is
    // never attributed to a template that cannot be read back.
    await this.getRuleTemplate({ id });

    return this.rulesClient.createRule({ data, options: { template: { id } } });
  }

  public async getTags({ search }: RuleTemplateTagsParams = {}): Promise<string[]> {
    const [result, providerTemplates] = await Promise.all([
      this.savedObjectsClient.find<RuleTemplateSavedObjectAttributes>({
        type: RULE_TEMPLATE_SAVED_OBJECT_TYPE,
        perPage: 0,
        filter: buildEngineV2Filter(),
        aggs: buildRuleTemplateTagsAggregation(search),
      }),
      this.resolveProviderTemplates(),
    ]);

    const aggregations = result.aggregations as
      | { tags?: { buckets: Array<{ key: string; doc_count?: number }> } }
      | undefined;

    const soBuckets = aggregations?.tags?.buckets ?? [];
    if (providerTemplates.length === 0) {
      return soBuckets.map(({ key }) => key);
    }

    const tagCounts = new Map<string, number>();
    for (const { key, doc_count: docCount } of soBuckets) {
      tagCounts.set(key, (tagCounts.get(key) ?? 0) + (docCount ?? 1));
    }

    for (const template of providerTemplates) {
      for (const tag of new Set(template.rule.metadata.tags ?? [])) {
        if (search && !tag.startsWith(search)) {
          continue;
        }
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }

    return Array.from(tagCounts.entries())
      .sort(([tagA, countA], [tagB, countB]) => countB - countA || compareCodePoints(tagA, tagB))
      .slice(0, TAGS_RESPONSE_LIMIT)
      .map(([tag]) => tag);
  }

  private async resolveProviderTemplates(): Promise<RuleTemplateResponse[]> {
    if (!this.providerRegistry) {
      return [];
    }
    return this.providerRegistry.resolveAll(
      { savedObjectsClient: this.savedObjectsClient },
      this.logger
    );
  }

  /**
   * The count is supplementary, so a failure is logged and the templates are listed
   * without `rule_count` rather than failing the whole listing.
   */
  private async tryGetRuleCounts(templateIds: string[]): Promise<Record<string, number> | null> {
    try {
      return await this.rulesClient.getRuleCountsByTemplateId(templateIds);
    } catch (e) {
      this.logger.warn({
        message: 'Failed to count the rules created from each rule template',
        code: ALERTING_LOG_CODES.RULE_TEMPLATE_RULE_COUNT_FAILED,
        error: e,
      });
      return null;
    }
  }

  private async getRuleTemplateSo(id: string) {
    try {
      return await this.savedObjectsClient.get<RuleTemplateSavedObjectAttributes>(
        RULE_TEMPLATE_SAVED_OBJECT_TYPE,
        id
      );
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        throw this.ruleTemplateNotFound(id);
      }
      throw e;
    }
  }

  /**
   * Transforms stored attributes into the API response. Returns null and logs
   * when validation fails so callers can omit the item (find) or map to 404 (get).
   */
  private tryTransformRuleTemplate(
    id: string,
    attributes: RuleTemplateSavedObjectAttributes
  ): RuleTemplateResponse | null {
    try {
      return transformRuleTemplateSoAttributesToApiResponse(id, attributes);
    } catch (e) {
      this.logger.warn({
        message: 'Rule template failed schema validation',
        code: ALERTING_LOG_CODES.RULE_TEMPLATE_VALIDATION_FAILED,
        labels: { rule_template_id: id },
        error: e,
      });
      return null;
    }
  }

  private ruleTemplateNotFound(id: string): Boom.Boom {
    return Boom.notFound(getRuleTemplateNotFoundMessage(id), {
      code: ALERTING_ERROR_CODES.RULE_TEMPLATE_NOT_FOUND,
      details: { rule_template_id: id },
    });
  }
}
