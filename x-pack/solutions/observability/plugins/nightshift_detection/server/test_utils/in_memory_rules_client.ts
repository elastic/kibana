/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import { ALERTING_ERROR_CODES, type RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import {
  parseDurationToMs,
  type BulkCreateRulesParams,
  type BulkResponse,
} from '@kbn/alerting-v2-schemas';

interface StoredRule {
  id: string;
  enabled: boolean;
  name: string;
  tags: string[];
  query: string;
  every: string;
}

const getRunsPerMinute = (every: string) => 60_000 / parseDurationToMs(every);

const scheduleBudgetError = () =>
  badRequest('Too many schedules', {
    code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
  });

/**
 * The rule operations the reconciler and the managed rule reader use, kept in memory so a second
 * run sees what the first one did.
 */
export class InMemoryRulesClient {
  public readonly rules = new Map<string, StoredRule>();
  /** Every create call, to count how often a rule was asked for. */
  public readonly createCalls: string[][] = [];

  constructor(
    private readonly options: {
      /** Ids whose create call fails as a whole, with the message given. */
      failCreateOf?: Map<string, string>;
      /** Creates and enables refused once the enabled rules would run more often than this a minute. */
      maxRunsPerMinute?: number;
      /** Ids Alerting finds invalid: like Alerting, a request with one of them is refused whole. */
      invalidRuleIds?: Set<string>;
      /** Ids whose delete fails, so the rule stays. */
      failDeleteOf?: Set<string>;
    } = {}
  ) {}

  public findRules: RulesClientApi['findRules'] = async ({
    filter = '',
    page = 1,
    perPage = 20,
  } = {}) => {
    const tag = /metadata\.tags: "(.*)"/.exec(filter)?.[1];
    const matching = [...this.rules.values()].filter(({ tags }) => !tag || tags.includes(tag));
    const items = matching.slice((page - 1) * perPage, page * perPage).map((rule) => ({
      id: rule.id,
      enabled: rule.enabled,
      schedule: { every: rule.every },
      created_at: '2026-11-20T00:00:00.000Z',
      metadata: { name: rule.name, tags: rule.tags },
    }));

    return { items, total: matching.length, page, per_page: perPage } as unknown as Awaited<
      ReturnType<RulesClientApi['findRules']>
    >;
  };

  public bulkCreateRules = async ({ items }: BulkCreateRulesParams) => {
    const ids = items.map(({ id }) => id ?? '');
    this.createCalls.push(ids);

    const failure = ids.map((id) => this.options.failCreateOf?.get(id)).find(Boolean);
    if (failure) {
      throw new Error(failure);
    }
    if (ids.some((id) => this.options.invalidRuleIds?.has(id))) {
      throw badRequest('Invalid rule data', { code: ALERTING_ERROR_CODES.INVALID_RULE_DATA });
    }

    const added = items
      .filter(({ enabled }) => enabled !== false)
      .map(({ schedule }) => schedule.every);
    if (!this.fitsBudget(added)) {
      throw scheduleBudgetError();
    }

    const created: Array<{ id: string }> = [];
    const errors: Array<{ index: number; id: string; error: { code: string; message: string } }> =
      [];
    items.forEach((item, index) => {
      const id = item.id ?? '';
      if (this.rules.has(id)) {
        errors.push({
          index,
          id,
          error: { code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS, message: 'exists' },
        });
        return;
      }
      this.rules.set(id, {
        id,
        enabled: item.enabled !== false,
        name: item.metadata.name,
        tags: item.metadata.tags ?? [],
        query: item.query.base,
        every: item.schedule.every,
      });
      created.push({ id });
    });

    return { items: created, errors } as unknown as Awaited<
      ReturnType<RulesClientApi['bulkCreateRules']>
    >;
  };

  public bulkDeleteRules = async ({ ids }: { ids: string[] }): Promise<BulkResponse> => {
    const { failDeleteOf = new Set<string>() } = this.options;
    const failing = ids.filter((id) => failDeleteOf.has(id));
    const response = this.applyToEach({
      ids: ids.filter((id) => !failDeleteOf.has(id)),
      apply: (id) => this.rules.delete(id),
    });

    return {
      ...response,
      errors: [
        ...response.errors,
        ...failing.map((id) => ({ id, error: { code: 'unavailable', message: 'delete failed' } })),
      ],
    } as unknown as BulkResponse;
  };

  /** Like Alerting, checks the schedule budget only when it turns on a single rule. */
  public enableRule = async ({ id }: { id: string }) => {
    const rule = this.rules.get(id);
    if (!rule) {
      throw notFound('not found', { code: ALERTING_ERROR_CODES.RULE_NOT_FOUND });
    }
    if (!rule.enabled && !this.fitsBudget([rule.every])) {
      throw scheduleBudgetError();
    }
    rule.enabled = true;

    return rule as unknown as Awaited<ReturnType<RulesClientApi['enableRule']>>;
  };

  public bulkDisableRules = async ({ ids }: { ids: string[] }): Promise<BulkResponse> =>
    this.applyToEach({ ids, apply: (id) => this.setEnabled({ id, enabled: false }) });

  private fitsBudget(addedEvery: string[]): boolean {
    const { maxRunsPerMinute } = this.options;
    if (maxRunsPerMinute === undefined) {
      return true;
    }
    const enabledEvery = [...this.rules.values()]
      .filter(({ enabled }) => enabled)
      .map(({ every }) => every);
    const runsPerMinute = [...enabledEvery, ...addedEvery].reduce(
      (sum, every) => sum + getRunsPerMinute(every),
      0
    );

    return runsPerMinute <= maxRunsPerMinute;
  }

  private setEnabled({ id, enabled }: { id: string; enabled: boolean }): boolean {
    const rule = this.rules.get(id);
    if (rule) {
      rule.enabled = enabled;
    }
    return rule !== undefined;
  }

  private applyToEach({
    ids,
    apply,
  }: {
    ids: string[];
    apply: (id: string) => boolean;
  }): BulkResponse {
    const missing = ids.filter((id) => !apply(id));
    return {
      affected_count: ids.length - missing.length,
      errors: missing.map((id) => ({
        id,
        error: { code: ALERTING_ERROR_CODES.RULE_NOT_FOUND, message: 'not found' },
      })),
    } as unknown as BulkResponse;
  }
}
