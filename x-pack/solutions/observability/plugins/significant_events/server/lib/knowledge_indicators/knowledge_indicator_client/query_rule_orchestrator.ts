/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import { Parser } from '@elastic/esql';
import type { Logger } from '@kbn/core/server';
import type { QueryLink, StreamQuery } from '@kbn/significant-events-schema';
import { hasSameEsql, isFilterOnlyQuery } from '@kbn/streams-schema';
import { isExpirable, isExpired } from '@kbn/significant-events-schema';
import { computeRuleId } from '../helpers/compute_rule_id';
import {
  InstallQueriesError,
  RULE_INSTALL_CONCURRENCY,
  installQueries,
  toRuleDefinition,
  uninstallQueries,
  uninstallRuleIds,
} from './rule_orchestration';
import { queryFromLink } from './serializers';
import { KI_TYPE_QUERY } from '../fields';
import type { KIBulkOperation } from './types';
import type { IRulesManagementClient } from './rules/rules_management_client';
import type { IndicatorWriter } from './indicator_writer';
import type { IndicatorReader } from './indicator_reader';
import { canQueryBeRuleBacked } from '../../significant_events/alerting/significant_events_alerting_context';
import type { DiscoveryHandoverState } from '../../maintenance/discovery_handover_types';

export interface PromoteQueriesResult {
  promoted: number;
  /** Queries that are not filter-only, so no count series can be compiled. */
  skipped_ineligible: number;
}

const PROMOTE_SOURCE_CONCURRENCY = 3;

const EMPTY_PROMOTE_RESULT: PromoteQueriesResult = {
  promoted: 0,
  skipped_ineligible: 0,
};

interface RuleFailureDetails {
  cause: Error;
  createdIds: string[];
  conflictIds: string[];
  failedIds: string[];
}

const getInstallFailureDetails = (error: unknown): RuleFailureDetails => {
  if (error instanceof InstallQueriesError) {
    return error;
  }
  return {
    cause: error instanceof Error ? error : new Error(String(error)),
    createdIds: [],
    conflictIds: [],
    failedIds: [],
  };
};

const formatRuleFailureDetails = ({
  cause,
  createdIds,
  conflictIds,
  failedIds,
}: RuleFailureDetails): string =>
  `Created IDs: ${JSON.stringify(createdIds)}. Conflict IDs: ${JSON.stringify(
    conflictIds
  )}. Failed IDs: ${JSON.stringify(failedIds)}. Error: ${cause.message}`;

const parses = (esql: string): boolean => Parser.parse(esql).errors.length === 0;

export class QueryRuleOrchestrator {
  constructor(
    private readonly rulesManagementClient: IRulesManagementClient,
    private readonly logger: Logger,
    private readonly isSignificantEventsEnabled: boolean,
    private readonly writer: IndicatorWriter,
    private readonly reader: IndicatorReader,
    private readonly space: string,
    /**
     * False when Discovery is off (`xpack.significantEvents.discovery.enabled: false`): the
     * detection engine builds its own rules from the query links, so a link marked `rule_backed`
     * only means the query is watched. Rules that already exist are still removed with their query.
     */
    private readonly isRuleCreationEnabled: boolean = true,
    /**
     * False once Discovery is retired in this space and the detection engine watches it, so the KI
     * sync doesn't bring Discovery's rules back, and while the space is paused, since the pause owns
     * its rules. Temporary, like the handover.
     */
    private readonly isDiscoveryActive: () => Promise<boolean> = async () => true,
    /**
     * Where the space stands in the handover to the detection engine, so `reconcileSource` turns off
     * rules a retire or purge missed. Temporary, like the handover.
     */
    private readonly getDiscoveryHandoverState: () => Promise<DiscoveryHandoverState> = async () =>
      'active'
  ) {}

  async syncQueries(
    sourceId: string,
    queries: StreamQuery[],
    options?: { currentLinks?: QueryLink[] }
  ): Promise<void> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping syncQueries for source "${sourceId}" because significant events feature is disabled.`
      );
      return;
    }

    const currentLinks =
      options?.currentLinks ??
      (await this.reader.getSourceToQueryLinksMap([sourceId], { includeExpired: true }))[sourceId];
    const currentByQueryId = new Map(currentLinks.map((link) => [link.query.id, link]));
    const nextIds = new Set(queries.map((q) => q.id));

    const toCreate: QueryLink[] = [];
    const toUpdate: QueryLink[] = [];
    const demotedIneligible: QueryLink[] = [];
    const allNext: Array<{ query: StreamQuery; rule_backed: boolean; rule_id: string }> = [];

    for (const query of queries) {
      const current = currentByQueryId.get(query.id);
      const ruleId = computeRuleId(this.space, sourceId, query.id, query.esql.query);
      const ruleBacked = canQueryBeRuleBacked(query.esql.query);
      if (!current) {
        const link: QueryLink = {
          source_id: sourceId,
          rule_backed: ruleBacked,
          rule_id: ruleId,
          query,
        };
        if (ruleBacked) toCreate.push(link);
        allNext.push({ query, rule_backed: ruleBacked, rule_id: ruleId });
      } else if (!current.rule_backed) {
        // Preserve intentionally unbacked queries; promotion is explicit via promoteQueries.
        allNext.push({
          query,
          rule_backed: false,
          rule_id: current.rule_id,
        });
      } else if (!ruleBacked) {
        demotedIneligible.push(current);
        allNext.push({ query, rule_backed: false, rule_id: current.rule_id });
      } else if (!hasSameEsql(current.query.esql.query, query.esql.query)) {
        const link: QueryLink = {
          source_id: sourceId,
          rule_backed: true,
          rule_id: ruleId,
          query,
        };
        toCreate.push(link); // breaking change → recreate
        allNext.push({ query, rule_backed: true, rule_id: ruleId });
      } else {
        const link: QueryLink = { ...current, query };
        toUpdate.push(link);
        allNext.push({ query, rule_backed: true, rule_id: current.rule_id });
      }
    }

    const toUninstall = currentLinks.filter(
      (link) =>
        (link.rule_backed && !nextIds.has(link.query.id)) ||
        toCreate.some((c) => c.query.id === link.query.id && link.rule_backed) ||
        demotedIneligible.some((d) => d.query.id === link.query.id)
    );

    let createdIds: string[] = [];
    let conflictIds: string[] = [];
    try {
      if (await this.createsRules()) {
        ({ createdIds, conflictIds } = await installQueries(
          this.rulesManagementClient,
          toCreate,
          toUpdate
        ));
      } else if (this.isRuleCreationEnabled && toUpdate.length > 0) {
        await this.updateExistingRules(toUpdate);
      }
    } catch (installError) {
      const failure = getInstallFailureDetails(installError);
      this.logger.error(
        `installQueries failed during syncQueries for source "${sourceId}". ${formatRuleFailureDetails(
          failure
        )}`
      );
      if (failure.createdIds.length > 0) {
        await uninstallRuleIds(this.rulesManagementClient, failure.createdIds).catch(
          (compensateError) => {
            this.logger.error(
              `Failed to compensate after installQueries failure for source "${sourceId}": ${
                compensateError instanceof Error ? compensateError.message : String(compensateError)
              }`
            );
          }
        );
      }
      throw failure.cause;
    }

    // Append revisions for every next query and a tombstone for every
    // current link that's no longer in the input set.
    const operations: KIBulkOperation[] = [];
    for (const next of allNext) {
      operations.push({
        index: {
          query: {
            ...next.query,
            rule_backed: next.rule_backed,
            rule_id: next.rule_id,
          },
        },
      });
    }
    for (const link of currentLinks) {
      if (!nextIds.has(link.query.id)) {
        operations.push({ delete: { type: KI_TYPE_QUERY, id: link.query.id } });
      }
    }

    try {
      await this.writer.bulk(sourceId, operations);
    } catch (storageError) {
      const failure = {
        cause: storageError instanceof Error ? storageError : new Error(String(storageError)),
        createdIds,
        conflictIds,
        failedIds: [],
      };
      this.logger.error(
        `Storage append failed after rule install for source "${sourceId}". ${formatRuleFailureDetails(
          failure
        )}`
      );
      if (createdIds.length > 0) {
        await uninstallRuleIds(this.rulesManagementClient, createdIds).catch((compensateError) => {
          this.logger.error(
            `Failed to compensate after bulk failure for source "${sourceId}": ${
              compensateError instanceof Error ? compensateError.message : String(compensateError)
            }`
          );
        });
      }
      throw storageError;
    }

    // The KI revision now points to the newly installed rules, so stale and replaced rules
    // can be removed without risking a stored query that references a deleted rule.
    await uninstallQueries(this.rulesManagementClient, toUninstall);
  }

  async upsertQuery(sourceId: string, query: StreamQuery): Promise<void> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping upsertQuery for source "${sourceId}" because significant events feature is disabled.`
      );
      return;
    }

    const { [sourceId]: currentLinks } = await this.reader.getSourceToQueryLinksMap([sourceId], {
      includeExpired: true,
    });
    const currentByQueryId = new Map(currentLinks.map((link) => [link.query.id, link]));
    const existing = currentByQueryId.get(query.id);

    const scopedLinks = currentLinks.filter((l) => l.rule_backed || l.query.id === query.id);

    if (!existing) {
      await this.syncQueries(sourceId, [...scopedLinks.map(queryFromLink), query], {
        currentLinks: scopedLinks,
      });
      return;
    }
    // Generation metadata does not travel on the upsert wire contract, so preserve it rather
    // than dropping it on a metadata-only update (e.g. a durability toggle).
    const next: StreamQuery = {
      ...query,
      category: query.category ?? existing.query.category,
      features: query.features ?? existing.query.features,
    };
    await this.syncQueries(
      sourceId,
      scopedLinks.map((l) => (l.query.id === query.id ? next : queryFromLink(l))),
      { currentLinks: scopedLinks }
    );
  }

  async deleteQuery(sourceId: string, queryId: string): Promise<void> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping deleteQuery for source "${sourceId}" because significant events feature is disabled.`
      );
      return;
    }

    const { [sourceId]: currentLinks } = await this.reader.getSourceToQueryLinksMap([sourceId], {
      includeExpired: true,
    });
    const target = currentLinks.find((link) => link.query.id === queryId);
    if (!target) {
      return;
    }

    if (target.rule_backed) {
      await uninstallQueries(this.rulesManagementClient, [target]);
    }
    await this.writer.bulk(sourceId, [{ delete: { type: KI_TYPE_QUERY, id: queryId } }]);
  }

  async setSourceRulesEnabled(sourceId: string, enabled: boolean): Promise<void> {
    // Once Discovery is retired in the space its rules stay off: enabling a source, or the KI
    // sync aligning rules with an enabled source, must not undo the retire.
    if (enabled && !(await this.isDiscoveryStillActive())) {
      return;
    }
    const ids = await this.rulesManagementClient.findOwnedRuleIds(sourceId);
    await this.rulesManagementClient.setRulesEnabled(ids, enabled);
  }

  async deleteOwnedRules(sourceId: string): Promise<void> {
    const ids = await this.rulesManagementClient.findOwnedRuleIds(sourceId);
    await this.rulesManagementClient.bulkDeleteRules(ids);
  }

  async deleteAllQueries(sourceId: string): Promise<void> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping deleteAllQueries for source "${sourceId}" because significant events feature is disabled.`
      );
      return;
    }

    const { [sourceId]: currentLinks } = await this.reader.getSourceToQueryLinksMap([sourceId], {
      includeExpired: true,
    });
    const ruleBacked = currentLinks.filter((link) => link.rule_backed);
    if (ruleBacked.length > 0) {
      await uninstallQueries(this.rulesManagementClient, ruleBacked);
    }
    if (currentLinks.length === 0) {
      return;
    }
    await this.writer.bulk(
      sourceId,
      currentLinks.map((link) => ({
        delete: { type: KI_TYPE_QUERY, id: link.query.id },
      }))
    );
  }

  async promoteQueries(sourceId: string, queryIds: string[]): Promise<PromoteQueriesResult> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(`Skipping promoteQueries because significant events feature is disabled.`);
      return EMPTY_PROMOTE_RESULT;
    }

    const { [sourceId]: links } = await this.reader.getSourceToQueryLinksMap([sourceId]);
    const idSet = new Set(queryIds);
    const candidates = links.filter((link) => idSet.has(link.query.id) && !link.rule_backed);

    const eligible: QueryLink[] = [];
    const skipped: QueryLink[] = [];
    for (const link of candidates) {
      const target = canQueryBeRuleBacked(link.query.esql.query) ? eligible : skipped;
      target.push(link);
    }

    const skippedIneligible = skipped.length;
    if (skippedIneligible > 0) {
      this.logger.info(
        `Skipping ${skippedIneligible} queries that are not filter-only from promotion for source "${sourceId}".`
      );
    }

    const toPromote = eligible.map((link) => ({
      ...link,
      rule_backed: true,
      rule_id: computeRuleId(this.space, sourceId, link.query.id, link.query.esql.query),
    }));

    if (toPromote.length === 0) {
      return { promoted: 0, skipped_ineligible: skippedIneligible };
    }

    let createdIds: string[] = [];
    let conflictIds: string[] = [];
    try {
      if (await this.createsRules()) {
        ({ createdIds, conflictIds } = await installQueries(
          this.rulesManagementClient,
          toPromote,
          []
        ));
      }
    } catch (installError) {
      const failure = getInstallFailureDetails(installError);
      this.logger.error(
        `installQueries failed during promoteQueries for source "${sourceId}". ${formatRuleFailureDetails(
          failure
        )}`
      );
      if (failure.createdIds.length > 0) {
        await uninstallRuleIds(this.rulesManagementClient, failure.createdIds).catch(
          (compensateError) => {
            this.logger.error(
              `Failed to compensate after installQueries failure for source "${sourceId}": ${
                compensateError instanceof Error ? compensateError.message : String(compensateError)
              }`
            );
          }
        );
      }
      throw failure.cause;
    }

    try {
      await this.writer.bulk(
        sourceId,
        toPromote.map((link) => ({
          index: {
            query: {
              ...queryFromLink(link),
              rule_backed: true,
              rule_id: link.rule_id,
            },
          },
        }))
      );
    } catch (storageError) {
      const failure = {
        cause: storageError instanceof Error ? storageError : new Error(String(storageError)),
        createdIds,
        conflictIds,
        failedIds: [],
      };
      this.logger.error(
        `Storage append failed after installing rules for source "${sourceId}". ${formatRuleFailureDetails(
          failure
        )}`
      );
      if (createdIds.length > 0) {
        await uninstallRuleIds(this.rulesManagementClient, createdIds).catch((compensateError) => {
          this.logger.error(
            `Failed to compensate — orphaned rules may remain for source "${sourceId}": ${
              compensateError instanceof Error ? compensateError.message : String(compensateError)
            }`
          );
        });
      }
      throw storageError;
    }

    return {
      promoted: toPromote.length,
      skipped_ineligible: skippedIneligible,
    };
  }

  /**
   * Promotes unbacked queries across sources. `sourceIds` is the set of sources
   * the caller knows to exist; links pointing at any other source are skipped so
   * a stale KI cannot install a rule for a source that is gone.
   */
  async promoteUnbackedQueries({
    queryIds,
    minSeverityScore,
    sourceIds,
    promote = (sourceId, ids) => this.promoteQueries(sourceId, ids),
  }: {
    queryIds?: string[];
    minSeverityScore?: number;
    sourceIds: string[];
    promote?: (sourceId: string, ids: string[]) => Promise<PromoteQueriesResult>;
  }): Promise<PromoteQueriesResult> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping promoteUnbackedQueries because significant events feature is disabled.`
      );
      return EMPTY_PROMOTE_RESULT;
    }

    const candidates = await this.reader.getPromotableUnbackedQueries({ minSeverityScore });

    let toPromote = candidates;
    if (queryIds && queryIds.length > 0) {
      const requestedIds = new Set(queryIds);
      toPromote = candidates.filter((link) => requestedIds.has(link.query.id));
    }

    const bySource = new Map<string, string[]>();
    for (const link of toPromote) {
      const group = bySource.get(link.source_id) ?? [];
      group.push(link.query.id);
      bySource.set(link.source_id, group);
    }

    const knownSourceIds = new Set(sourceIds);
    const promotableEntries = [...bySource].filter(([sourceId]) => {
      if (knownSourceIds.has(sourceId)) return true;
      this.logger.warn(`Skipping promotion for source ${sourceId}: missing or disabled`);
      return false;
    });

    // Each source may wait for its write lease, so promote a few at a time rather than one after another.
    const limiter = pLimit(PROMOTE_SOURCE_CONCURRENCY);
    // A failing source must not stop the others, so wait for every source before surfacing the first failure.
    const settled = await Promise.allSettled(
      promotableEntries.map(([sourceId, ids]) => limiter(() => promote(sourceId, ids)))
    );
    const results: PromoteQueriesResult[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'rejected') throw outcome.reason;
      results.push(outcome.value);
    }

    return results.reduce<PromoteQueriesResult>(
      (totals, result) => ({
        promoted: totals.promoted + result.promoted,
        skipped_ineligible: totals.skipped_ineligible + result.skipped_ineligible,
      }),
      { ...EMPTY_PROMOTE_RESULT }
    );
  }

  async deleteQueries(
    sourceId: string,
    queryIds: string[],
    options?: { currentLinks?: QueryLink[] }
  ): Promise<{ deleted: number }> {
    if (queryIds.length === 0) return { deleted: 0 };
    const currentLinks =
      options?.currentLinks ??
      (await this.reader.getSourceToQueryLinksMap([sourceId], { includeExpired: true }))[sourceId];
    const idSet = new Set(queryIds);
    const targets = currentLinks.filter((link) => idSet.has(link.query.id));
    if (targets.length === 0) return { deleted: 0 };
    const ruleBacked = targets.filter((link) => link.rule_backed);
    if (ruleBacked.length > 0) {
      await uninstallQueries(this.rulesManagementClient, ruleBacked);
    }
    await this.writer.bulk(
      sourceId,
      targets.map((link) => ({ delete: { type: KI_TYPE_QUERY, id: link.query.id } }))
    );
    return { deleted: targets.length };
  }

  findSourceIdsWithOwnedRules(): Promise<string[]> {
    return this.rulesManagementClient.findSourceIdsWithOwnedRules();
  }

  findSourceIdsWithRulesInState(sourceIds: readonly string[], enabled: boolean): Promise<string[]> {
    return this.rulesManagementClient.findSourceIdsWithRulesInState(sourceIds, enabled);
  }

  findOwnedRuleIds(sourceId: string): Promise<string[]> {
    return this.rulesManagementClient.findOwnedRuleIds(sourceId);
  }

  async reconcileSource(
    sourceId: string
  ): Promise<{ tombstoned: number; orphanRulesDeleted: number }> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(
        `Skipping reconcileSource for source "${sourceId}" because significant events feature is disabled.`
      );
      return { tombstoned: 0, orphanRulesDeleted: 0 };
    }

    // includeExpired: expired queries still need their rule uninstalled/tombstoned.
    const [{ hits }, links, foundRuleIds] = await Promise.all([
      this.reader.getFeatures(sourceId),
      this.reader.getQueryLinks([sourceId], { ruleUnbacked: 'include', includeExpired: true }),
      this.rulesManagementClient.findOwnedRuleIds(sourceId),
    ]);

    // First, so a delete below that fails can't leave a handed-over space's rules running.
    const ownedRuleIds = await this.removeHandedOverRules(sourceId, foundRuleIds);

    const unparseableIds = links
      .filter((link) => !parses(link.query.esql.query))
      .map((link) => link.query.id);
    if (unparseableIds.length > 0) {
      this.logger.warn(
        `Source "${sourceId}" has queries the ES|QL parser rejects, left untouched: ${JSON.stringify(
          unparseableIds
        )}`
      );
    }

    const liveSlugs = new Set(hits.map((f) => f.id));
    const candidateIds = links
      .filter((link) => {
        const esql = link.query.esql.query;
        // Rule-backed and durable ones go too. Unparseable ones stay: the bundled parser can lag
        // behind the Elasticsearch grammar.
        if (parses(esql) && !isFilterOnlyQuery(esql)) return true;
        if (!isExpirable(link)) return false;
        if (isExpired(link.expires_at)) return true;
        return link.query.features?.some(({ id }) => !liveSlugs.has(id));
      })
      .map((link) => link.query.id);
    const candidateIdSet = new Set(candidateIds);

    const backedLinks = links.filter((link) => link.rule_backed);
    const ownedRuleIdSet = new Set(ownedRuleIds);
    const keepSet = new Set(backedLinks.map((l) => l.rule_id).filter(Boolean));

    const orphans = ownedRuleIds.filter((id) => !keepSet.has(id));
    let orphanRulesDeleted = 0;
    if (orphans.length > 0) {
      await uninstallRuleIds(this.rulesManagementClient, orphans);
      orphanRulesDeleted = orphans.length;
    }

    // A watched query can lose its rule out of band, or have none because rule creation was off
    // when it was written. The rule id comes from the query, so the rule is created again rather
    // than the query dropped. Not while rule creation is off, nor once Discovery is retired here.
    const missingRuleLinks = backedLinks.filter(
      (link) => !ownedRuleIdSet.has(link.rule_id) && !candidateIdSet.has(link.query.id)
    );
    if (missingRuleLinks.length > 0 && (await this.createsRules())) {
      await this.recreateMissingRules(sourceId, missingRuleLinks);
    }

    const { deleted } = await this.deleteQueries(sourceId, candidateIds, {
      currentLinks: links,
    });

    return { tombstoned: deleted, orphanRulesDeleted };
  }

  /**
   * The daily KI sync is the backstop for rules a retire or purge missed, such as one an older node
   * wrote during a rolling deploy or one a user turned back on by hand: in a retired space it
   * disables them, in a purged one it deletes them. A space still retiring is left to retire and
   * its reassert. Returns the rule ids still there. Temporary: goes away with the legacy
   * Significant Events cleanup.
   */
  private async removeHandedOverRules(sourceId: string, ruleIds: string[]): Promise<string[]> {
    if (ruleIds.length === 0) {
      return ruleIds;
    }
    const state = await this.readHandoverState();
    if (state === 'retired') {
      await this.disableEnabledRules(sourceId, ruleIds);
    } else if (state === 'purged') {
      await this.deleteHandedOverRules(sourceId, ruleIds);
      return [];
    }
    return ruleIds;
  }

  /** The space's handover state, or `undefined` when it can't be read, so nothing is turned off. */
  private async readHandoverState(): Promise<DiscoveryHandoverState | undefined> {
    try {
      return await this.getDiscoveryHandoverState();
    } catch (error) {
      this.logger.warn(
        `Skipping the cleanup of Discovery's rules in space "${
          this.space
        }": could not read its handover state: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }

  private async disableEnabledRules(sourceId: string, ruleIds: string[]): Promise<void> {
    const enabledById = await this.rulesManagementClient.findRuleEnabledStates(ruleIds);
    const enabledIds = ruleIds.filter((id) => enabledById.get(id) === true);
    if (enabledIds.length === 0) {
      return;
    }
    await this.rulesManagementClient.setRulesEnabled(enabledIds, false);
    this.logger.info(
      `Disabled ${enabledIds.length} rule(s) of source "${sourceId}" found enabled after Discovery was retired in space "${
        this.space
      }": ${JSON.stringify(enabledIds)}`
    );
  }

  /**
   * Deletes with the caller's rules client. When the delete fails, for instance because the caller
   * may not delete rules, the rules are disabled so they stop running, and the delete error is
   * thrown so the sync run records the failure.
   */
  private async deleteHandedOverRules(sourceId: string, ruleIds: string[]): Promise<void> {
    try {
      await this.rulesManagementClient.bulkDeleteRules(ruleIds);
    } catch (deleteError) {
      await this.rulesManagementClient.setRulesEnabled(ruleIds, false).catch((disableError) => {
        this.logger.error(
          `Failed to disable the rules of source "${sourceId}" left after Discovery was purged in space "${
            this.space
          }": ${disableError instanceof Error ? disableError.message : String(disableError)}`
        );
      });
      throw deleteError;
    }
    this.logger.info(
      `Deleted ${ruleIds.length} rule(s) of source "${sourceId}" left after Discovery was purged in space "${
        this.space
      }": ${JSON.stringify(ruleIds)}`
    );
  }

  /**
   * Whether rules are created for watched queries in this space: not while rule creation is off,
   * nor once Discovery is retired here, so a retire or purge isn't undone by the next KI sync or
   * KI generation. An unreadable handover state counts as retired.
   */
  private async createsRules(): Promise<boolean> {
    return this.isRuleCreationEnabled && (await this.isDiscoveryStillActive());
  }

  /** Whether Discovery may create rules in this space now. An unreadable state counts as no. */
  private async isDiscoveryStillActive(): Promise<boolean> {
    try {
      return await this.isDiscoveryActive();
    } catch (error) {
      this.logger.warn(
        `Treating Discovery as retired in space "${this.space}": could not read its handover state: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return false;
    }
  }

  /**
   * Keeps the rules that exist in line with their queries while the space allows no new rule
   * (paused, or Discovery retired). Uses the update that creates nothing, so a rule deleted in the
   * meantime, by a purge for instance, stays deleted. Fails only once every update has settled,
   * so none still runs after the source write lease is released.
   */
  private async updateExistingRules(links: QueryLink[]): Promise<void> {
    const limiter = pLimit(RULE_INSTALL_CONCURRENCY);
    const results = await Promise.allSettled(
      links.map((link) =>
        limiter(() =>
          this.rulesManagementClient.updateExistingRule(link.rule_id, toRuleDefinition(link))
        )
      )
    );
    const failures = links.flatMap((link, index) => {
      const result = results[index];
      return result?.status === 'rejected' ? [{ id: link.rule_id, reason: result.reason }] : [];
    });
    const [firstFailure] = failures;
    if (firstFailure) {
      const { reason } = firstFailure;
      throw new InstallQueriesError(
        reason instanceof Error ? reason : new Error(String(reason)),
        [],
        [],
        failures.map(({ id }) => id)
      );
    }
  }

  private async recreateMissingRules(sourceId: string, links: QueryLink[]): Promise<void> {
    try {
      const { createdIds } = await installQueries(this.rulesManagementClient, links, []);
      this.logger.info(
        `Recreated ${createdIds.length} of ${links.length} missing rule(s) for watched queries of source "${sourceId}"`
      );
    } catch (error) {
      // The next sync tries again; the queries stay watched meanwhile.
      this.logger.warn(
        `Failed to recreate missing rules for watched queries of source "${sourceId}": ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  async demoteQueries(sourceId: string, queryIds: string[]): Promise<{ demoted: number }> {
    if (!this.isSignificantEventsEnabled) {
      this.logger.debug(`Skipping demoteQueries because significant events feature is disabled.`);
      return { demoted: 0 };
    }

    const { [sourceId]: links } = await this.reader.getSourceToQueryLinksMap([sourceId], {
      includeExpired: true,
    });
    const idSet = new Set(queryIds);
    const toDemote = links.filter((link) => link.rule_backed && idSet.has(link.query.id));

    if (toDemote.length === 0) {
      return { demoted: 0 };
    }

    await uninstallQueries(this.rulesManagementClient, toDemote);

    await this.writer.bulk(
      sourceId,
      toDemote.map((link) => ({
        index: {
          query: {
            ...queryFromLink(link),
            rule_backed: false,
            rule_id: link.rule_id,
          },
        },
      }))
    );

    return { demoted: toDemote.length };
  }
}
