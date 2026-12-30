/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pRetry, { AbortError } from 'p-retry';
import { createServerStepDefinition, KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';
import { REVIEW_RULE_INSTALLATION_URL } from '../../../../common/api/detection_engine/prebuilt_rules/urls';
import { DETECTION_ENGINE_RULES_URL_FIND } from '../../../../common/constants';
import {
  findCoverageCandidatesStepCommonDefinition,
  type CoverageCandidate,
  type findCoverageCandidatesInputSchema,
} from '../../../../common/workflows/step_types/find_coverage_candidates_step/find_coverage_candidates_step_common';
import { toApiExecutionError } from '../../utils/to_api_execution_error';
import {
  installableByIds,
  installableFilter,
  installedByIds,
  installedFilter,
} from './build_filters';
import {
  isEmpty,
  matchRule,
  scoreMatch,
  techniquesOf,
  toCorpus,
  toSearchTerms,
  type Corpus,
  type RuleMatch,
  type SearchTerms,
} from './score_rules';

type ContextManager = StepHandlerContext<
  typeof findCoverageCandidatesInputSchema
>['contextManager'];

interface Page {
  rules: RuleResponse[];
  total: number;
}

const PAGE_SIZE = 500;
// 20,000 rules. A partial list would be judged as complete, so past this the step fails.
const MAX_PAGES = 40;
const RETRIES = 5;
// 97% of prebuilt queries fit whole. A cut one can hide a condition, so it ends with "…".
const QUERY_LENGTH = 4000;
const DESCRIPTION_LENGTH = 1000;
const FILTERS_LENGTH = 1000;
const CONDITIONS_LENGTH = 1000;
const INSTALLABLE_FIELDS = [
  'description',
  'query',
  'language',
  'filters',
  'threshold',
  'new_terms_fields',
  'history_window_start',
  'threat_index',
  'threat_mapping',
  'machine_learning_job_id',
  'anomaly_threshold',
  'threat',
  'related_integrations',
  'index',
  'data_view_id',
  'version',
];

const cut = (text: string | undefined, length: number): string | undefined =>
  text && text.length > length ? `${text.slice(0, length)}…` : text;

const textOf = (rule: RuleResponse, key: 'query' | 'language' | 'data_view_id') => {
  const value = key in rule ? (rule as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : undefined;
};

/** What a rule type matches on besides its query: a threshold, new terms, a threat mapping or an ML job. */
const conditionsOf = (rule: RuleResponse): string | undefined => {
  const conditions =
    rule.type === 'threshold'
      ? { threshold: rule.threshold }
      : rule.type === 'new_terms'
        ? {
            new_terms_fields: rule.new_terms_fields,
            history_window_start: rule.history_window_start,
          }
        : rule.type === 'threat_match'
          ? { threat_index: rule.threat_index, threat_mapping: rule.threat_mapping }
          : rule.type === 'machine_learning'
            ? {
                machine_learning_job_id: rule.machine_learning_job_id,
                anomaly_threshold: rule.anomaly_threshold,
              }
            : undefined;
  return conditions && cut(JSON.stringify(conditions), CONDITIONS_LENGTH);
};

const filtersOf = (rule: RuleResponse): string | undefined =>
  'filters' in rule && Array.isArray(rule.filters) && rule.filters.length > 0
    ? cut(JSON.stringify(rule.filters), FILTERS_LENGTH)
    : undefined;

const toCandidate = (rule: RuleResponse, installed: boolean, score: number): CoverageCandidate => ({
  rule_id: rule.rule_id,
  ...(installed && { id: rule.id, enabled: rule.enabled }),
  name: rule.name,
  installed,
  version: rule.version,
  type: rule.type,
  language: textOf(rule, 'language'),
  index: 'index' in rule ? rule.index : undefined,
  data_view_id: textOf(rule, 'data_view_id'),
  integrations: rule.related_integrations?.map(({ package: name }) => name),
  techniques: techniquesOf(rule),
  description: cut(rule.description, DESCRIPTION_LENGTH) ?? '',
  query: cut(textOf(rule, 'query'), QUERY_LENGTH),
  filters: filtersOf(rule),
  conditions: conditionsOf(rule),
  score: Math.round(score * 10) / 10,
});

type ReadPage = (page: number, filter: string, perPage: number) => Promise<Page>;

/**
 * Reads every page the filter returns, one at a time, so a review holds at most one slot of a
 * route and one page in memory. Each rule is reduced to its match. A rule installed between two
 * pages can shift onto both, so it is kept once.
 */
const readMatches = async (
  read: ReadPage,
  filter: string,
  terms: SearchTerms
): Promise<Map<string, RuleMatch>> => {
  const matches = new Map<string, RuleMatch>();
  let seen = 0;
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { rules, total: count } = await read(page, filter, PAGE_SIZE);
    rules.forEach((rule) => matches.set(rule.rule_id, matchRule(rule, terms)));
    seen += rules.length;
    total = count;
    if (rules.length === 0 || seen >= total) {
      return matches;
    }
  }
  throw new Error(`Read ${seen} of ${total} rules, too many to score`);
};

const rank = (matches: Map<string, RuleMatch>, corpus: Corpus) =>
  [...matches]
    .map(([ruleId, match]) => ({ ruleId, score: scoreMatch(match, corpus) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);

/** Reads the whole rules for the best scored ids, in score order. */
const readBest = async (
  read: ReadPage,
  byIds: (ids: string[]) => string,
  best: Array<{ ruleId: string; score: number }>
): Promise<Array<{ rule: RuleResponse; score: number }>> => {
  if (best.length === 0) {
    return [];
  }
  const { rules } = await read(1, byIds(best.map(({ ruleId }) => ruleId)), best.length);
  const byId = new Map(rules.map((rule) => [rule.rule_id, rule]));
  return best.flatMap(({ ruleId, score }) => {
    const rule = byId.get(ruleId);
    return rule ? [{ rule, score }] : [];
  });
};

const readInstalledPage =
  (contextManager: ContextManager): ReadPage =>
  async (page, filter, perPage) => {
    const { body } = await contextManager.callKibanaApi<{ data?: RuleResponse[]; total?: number }>({
      method: 'GET',
      path: DETECTION_ENGINE_RULES_URL_FIND,
      // A filter scores every hit the same, so pages need a sort to stay stable.
      query: { per_page: perPage, page, filter, sort_field: 'name', sort_order: 'asc' },
      headers: { 'elastic-api-version': '2023-10-31' },
    });
    return { rules: body.data ?? [], total: body.total ?? 0 };
  };

// The route serves a few requests at a time and answers the rest with 429.
const readInstallablePage =
  (contextManager: ContextManager): ReadPage =>
  (page, filter, perPage) =>
    pRetry(
      async () => {
        try {
          const { body } = await contextManager.callKibanaApi<{
            rules?: RuleResponse[];
            total?: number;
          }>({
            method: 'POST',
            path: REVIEW_RULE_INSTALLATION_URL,
            body: {
              page,
              per_page: perPage,
              filter: { term: filter },
              fields: INSTALLABLE_FIELDS,
              sort: [{ field: 'name', order: 'asc' }],
            },
            headers: { 'elastic-api-version': '1' },
          });
          return { rules: body.rules ?? [], total: body.total ?? 0 };
        } catch (error) {
          throw error instanceof KibanaApiCallError && error.status === 429
            ? error
            : new AbortError(error);
        }
      },
      { retries: RETRIES, minTimeout: 500, randomize: true }
    );

export const findCoverageCandidatesStepDefinition = createServerStepDefinition({
  ...findCoverageCandidatesStepCommonDefinition,
  handler: async ({ input, contextManager }) => {
    const terms = toSearchTerms(input);
    // An empty list would read as "nothing covers the gap" and start a rule draft.
    if (isEmpty(terms)) {
      throw new ExecutionError({
        type: 'NoSearchTerms',
        message: 'The gap has no search terms: no technique id and no meaningful word',
      });
    }

    try {
      const readInstalled = readInstalledPage(contextManager);
      const readInstallable = readInstallablePage(contextManager);
      const installedMatches = await readMatches(readInstalled, installedFilter(terms), terms);
      const installableMatches = await readMatches(
        readInstallable,
        installableFilter(terms),
        terms
      );
      // One corpus for both, so a word is equally rare in each list.
      const corpus = toCorpus(
        [...installedMatches.values(), ...installableMatches.values()],
        terms
      );
      const installed = rank(installedMatches, corpus);
      const installable = rank(installableMatches, corpus);
      const bestInstalled = await readBest(
        readInstalled,
        installedByIds,
        installed.slice(0, input.limit)
      );
      const bestInstallable = await readBest(
        readInstallable,
        installableByIds,
        installable.slice(0, input.limit)
      );
      return {
        output: {
          candidates: [
            ...bestInstalled.map(({ rule, score }) => toCandidate(rule, true, score)),
            ...bestInstallable.map(({ rule, score }) => toCandidate(rule, false, score)),
          ],
          installed_total: installed.length,
          installable_total: installable.length,
        },
      };
    } catch (error) {
      throw toApiExecutionError(error, 'find coverage candidates');
    }
  },
});
