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
import { isEmpty, scoreRules, techniquesOf, toSearchTerms } from './score_rules';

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
const INSTALLABLE_FIELDS = [
  'description',
  'query',
  'language',
  'filters',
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
  score: Math.round(score * 10) / 10,
});

/** Reads every page, one at a time, so a review holds at most one slot of a route. */
const readAll = async (read: (page: number) => Promise<Page>): Promise<RuleResponse[]> => {
  const rules: RuleResponse[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { rules: batch, total: count } = await read(page);
    rules.push(...batch);
    total = count;
    if (batch.length === 0 || rules.length >= total) {
      return rules;
    }
  }
  throw new Error(`Read ${rules.length} of ${total} rules, too many to score`);
};

const readInstalled = (contextManager: ContextManager): Promise<RuleResponse[]> =>
  readAll(async (page) => {
    const { body } = await contextManager.callKibanaApi<{ data?: RuleResponse[]; total?: number }>({
      method: 'GET',
      path: DETECTION_ENGINE_RULES_URL_FIND,
      query: { per_page: PAGE_SIZE, page },
      headers: { 'elastic-api-version': '2023-10-31' },
    });
    return { rules: body.data ?? [], total: body.total ?? 0 };
  });

// The route serves a few requests at a time and answers the rest with 429.
const readInstallablePage = (contextManager: ContextManager, page: number): Promise<Page> =>
  pRetry(
    async () => {
      try {
        const { body } = await contextManager.callKibanaApi<{
          rules?: RuleResponse[];
          total?: number;
        }>({
          method: 'POST',
          path: REVIEW_RULE_INSTALLATION_URL,
          body: { page, per_page: PAGE_SIZE, fields: INSTALLABLE_FIELDS },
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
      const installedRules = await readInstalled(contextManager);
      const installableRules = await readAll((page) => readInstallablePage(contextManager, page));
      // One corpus for both, so a word is equally rare in each list.
      const corpus = [...installedRules, ...installableRules];
      const installed = scoreRules(installedRules, terms, corpus);
      const installable = scoreRules(installableRules, terms, corpus);
      return {
        output: {
          candidates: [
            ...installed
              .slice(0, input.limit)
              .map(({ rule, score }) => toCandidate(rule, true, score)),
            ...installable
              .slice(0, input.limit)
              .map(({ rule, score }) => toCandidate(rule, false, score)),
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
