/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { Logger as CoreLogger } from '@kbn/core-di';
import { inject, injectable } from 'inversify';
import { DetectionEngineSystemClient, ScopeSpaceId } from '../engine/tokens';
import { getStrategyTag, MANAGED_RULE_TAG } from './rule_identity';
import { DetectionRulesClient } from './tokens';

/** Rules read per page; Alerting v2 caps a find at 500 per page. */
const FIND_PAGE_SIZE = 500;
/**
 * Saved objects count matches only up to 10,000 and cannot page past them, so a list that reaches
 * this many may be incomplete. Reconciling an incomplete list would leave the rest unmanaged.
 */
const MAX_LISTED_RULES = 10_000;
/** Rows one read of `.rule-events` returns at most. */
export const MAX_ROWS = 10_000;

/** A rule the engine manages, as far as reconciling and reading it needs. */
export interface ManagedRule {
  id: string;
  name: string;
  enabled: boolean;
  /** How often the rule runs, as a duration such as `5m`. */
  every: string;
  tags: string[];
}

/** Lists the rules the engine manages in the scope's space, and reads what they wrote. */
@injectable()
export class ManagedRuleReader {
  constructor(
    @inject(DetectionRulesClient) private readonly rulesClient: Pick<RulesClientApi, 'findRules'>,
    @inject(DetectionEngineSystemClient) private readonly esClient: ElasticsearchClient,
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(ScopeSpaceId) private readonly spaceId: string
  ) {}

  /** Every managed rule of the space, or only those of one strategy. */
  public async listManaged({ strategy }: { strategy?: string } = {}): Promise<ManagedRule[]> {
    const tag = strategy === undefined ? MANAGED_RULE_TAG : getStrategyTag(strategy);
    const rules: ManagedRule[] = [];

    // Page by page: the next page is asked for only once the previous one came back short of the total.
    for (let page = 1; ; page++) {
      const { items, total } = await this.rulesClient.findRules({
        filter: `metadata.tags: "${tag}"`,
        perPage: FIND_PAGE_SIZE,
        page,
      });
      if (total >= MAX_LISTED_RULES) {
        throw new Error(
          `The space has ${MAX_LISTED_RULES} or more rules tagged [${tag}], more than the engine reads.`
        );
      }
      rules.push(
        ...items.map(({ id, enabled, schedule, metadata }) => ({
          id,
          name: metadata.name,
          enabled,
          every: schedule.every,
          tags: metadata.tags ?? [],
        }))
      );

      if (items.length === 0 || rules.length >= total) {
        return rules;
      }
    }
  }

  /**
   * Runs `commands` over the signal documents of the scope's space in `.rule-events` that one of
   * `writers` wrote since `writtenFrom` (epoch milliseconds, on `@timestamp`, the time the document
   * was indexed), and returns at most {@link MAX_ROWS} rows as objects keyed by column. The space,
   * writer and time filter come first and cannot be dropped, so a strategy reads only its own
   * space. Read with the engine's system client: `.rule-events` is not the account's to read.
   *
   * `.rule-events` maps `data` as `flattened`, so `commands` read its leaves with `FIELD_EXTRACT`.
   */
  public async queryRuleEvents({
    writers,
    writtenFrom,
    commands,
    abortSignal,
  }: {
    /**
     * A source, and for a source other rules write to as well, such as `internal`, the rules whose
     * documents to read: any rule in the space can write data that looks like the engine's.
     */
    writers: Array<{ source: string; ruleIds?: string[] }>;
    writtenFrom: number;
    /** ES|QL commands, without the leading pipe. */
    commands: string[];
    abortSignal?: AbortSignal;
  }): Promise<Array<Record<string, unknown>>> {
    // An empty `IN ()` does not parse, and a writer with no rule wrote nothing to read.
    const ofWriters = writers
      .filter(({ ruleIds }) => ruleIds === undefined || ruleIds.length > 0)
      .map(({ source, ruleIds }) =>
        ruleIds === undefined
          ? esql.exp`source == ${esql.str(source)}`
          : esql.exp`(source == ${esql.str(source)} AND ${esql.col(['rule', 'id'])} IN (${ruleIds.map(
              (id) => esql.str(id)
            )}))`
      );
    if (ofWriters.length === 0) {
      return [];
    }
    const { spaceId } = this;
    const timestamp = esql.col('@timestamp');
    const ofAnyWriter = ofWriters.reduce((left, right) => esql.exp`${left} OR ${right}`);
    const head = esql.from([ALERT_EVENTS_DATA_STREAM]).where`type == ${esql.str(
      'signal'
    )} AND space_id == ${esql.str(spaceId)} AND (${ofAnyWriter}) AND ${timestamp} >= TO_DATETIME(${esql.int(
      writtenFrom
    )})`;
    const query = [head.print('basic'), ...commands, `LIMIT ${MAX_ROWS}`].join('\n| ');

    // Partial results are refused, so a shard failure never reads as a quiet space.
    const { columns, values } = await this.esClient.esql.query(
      { query, allow_partial_results: false },
      { signal: abortSignal }
    );
    if (values.length >= MAX_ROWS) {
      this.logger.warn(
        `A read of .rule-events in space [${spaceId}] stopped at ${MAX_ROWS} rows; the rest is not read.`
      );
    }
    return values.map((row) =>
      Object.fromEntries(columns.map(({ name }, index) => [name, row[index]]))
    );
  }
}
