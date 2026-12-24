/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BasicPrettyPrinter, Parser, Walker, type ESQLAstItem } from '@elastic/esql';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { parseAlertRuleQuery } from '../../../common/alert_rule_query';
import { buildAlertRuleData, getAlertTemplateDefaults } from '../../../common/alert_templates';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../common/otel_source_fields';
import {
  getAlertTemplateComparison,
  type AlertHistoryResponse,
  type AlertHistorySignal,
  type AlertRuleSummary,
  type CreateAlertRuleInput,
} from '../../../common/types/alerts';
import type { MobilePlatform } from '../../../common/types/applications';

export interface RecommendationScope {
  serviceName: string;
  environment?: string;
  isMobile: boolean;
  platforms?: readonly MobilePlatform[];
}

const templates = {
  lcp: { templateId: 'web_vital', vital: 'lcp' },
  inp: { templateId: 'web_vital', vital: 'inp' },
  js: { templateId: 'js_error_rate' },
  traffic: { templateId: 'traffic_drop', metric: 'sessions' },
  crash: { templateId: 'mobile_crash_free_sessions' },
  anr: { templateId: 'mobile_freeze_rate', freezeKind: 'anr' },
  hang: { templateId: 'mobile_freeze_rate', freezeKind: 'hang' },
} as const;

export interface Recommendation {
  signal: AlertHistorySignal;
  input: CreateAlertRuleInput;
  values: Array<number | null>;
  threshold: number;
  selected: boolean;
  adjusted: boolean;
}

const signalsFor = ({ isMobile, platforms }: RecommendationScope): AlertHistorySignal[] => {
  if (!isMobile) return ['lcp', 'inp', 'js', 'traffic'];
  if (platforms?.includes('android')) return ['crash', 'anr'];
  return platforms?.includes('ios') ? ['crash', 'hang'] : ['crash'];
};

const matches = (rule: CreateAlertRuleInput, signal: AlertHistorySignal) => {
  if (rule.templateId !== templates[signal].templateId || rule.groupBy?.length) return false;
  if ('filters' in rule && rule.filters) return false;
  if ('osName' in rule && rule.osName) return false;
  if ('release' in rule && rule.release) return false;
  switch (rule.templateId) {
    case 'web_vital':
      return rule.vital === signal;
    case 'traffic_drop':
      return rule.metric === 'sessions';
    case 'mobile_freeze_rate':
      return rule.freezeKind === signal;
    default:
      return true;
  }
};

type ExistingRule = Pick<AlertRuleSummary, 'id' | 'name' | 'query' | 'enabled' | 'viewPath'>;

const measurementFields = new Set<string>([
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
]);

const scopePredicates = (expression: ESQLAstItem): string[] => {
  if (Array.isArray(expression)) return expression.flatMap(scopePredicates);
  if (expression.type === 'function' && expression.name === 'and') {
    return expression.args.flatMap(scopePredicates);
  }
  const columns = Walker.findAll(expression, (node) => node.type === 'column');
  if (columns.length && columns.every((column) => measurementFields.has(column.name))) return [];
  return [BasicPrettyPrinter.expression(expression)];
};

// A template's measurement logic can evolve independently of its application and filters.
const documentScope = (query: string): string | undefined => {
  const { root, errors } = Parser.parse(query);
  if (errors.length) return;
  const predicates: string[] = [];
  for (const command of root.commands) {
    if (command.name === 'stats') return JSON.stringify(predicates.sort());
    if (command.name === 'where') {
      predicates.push(...command.args.flatMap(scopePredicates));
    } else if (command.name !== 'eval') {
      predicates.push(BasicPrettyPrinter.command(command));
    }
  }
};

export const getRuleCoverage = (
  scope: RecommendationScope,
  existing: readonly ExistingRule[]
): { missing: AlertHistorySignal[]; disabled: ExistingRule[] } => {
  const { serviceName } = scope;
  const environment = scope.environment === ENVIRONMENT_ALL_VALUE ? undefined : scope.environment;
  const rules = existing.flatMap((rule) => {
    const parsed = parseAlertRuleQuery(rule.query, undefined, rule.viewPath);
    return parsed && parsed.serviceName === serviceName && parsed.environment === environment
      ? [{ rule, parsed }]
      : [];
  });
  // Check enabled rules first so we can stop parsing as soon as a signal is covered.
  rules.sort((a, b) => Number(b.rule.enabled) - Number(a.rule.enabled));
  const matchingRule = (signal: AlertHistorySignal) => {
    const candidates = rules.filter(({ parsed }) => matches(parsed, signal));
    if (!candidates.length) return;
    const { query } = buildAlertRuleData({ ...templates[signal], serviceName, environment });
    const expected = documentScope(query.base);
    if (!expected) return;
    return candidates.find(({ rule }) => documentScope(rule.query) === expected)?.rule;
  };
  const missing: AlertHistorySignal[] = [];
  const disabled: ExistingRule[] = [];
  for (const signal of signalsFor(scope)) {
    const matching = matchingRule(signal);
    if (!matching) {
      missing.push(signal);
    } else if (!matching.enabled) {
      disabled.push(matching);
    }
  }
  return { missing, disabled };
};

export const getRecommendations = (
  { serviceName, environment }: RecommendationScope,
  missing: readonly AlertHistorySignal[],
  series: AlertHistoryResponse['series']
): Recommendation[] =>
  missing.map((signal) => {
    const input = { ...templates[signal], serviceName, environment };
    const defaults = getAlertTemplateDefaults(input.templateId, {
      vital: input.templateId === 'web_vital' ? input.vital : undefined,
      freezeKind: input.templateId === 'mobile_freeze_rate' ? input.freezeKind : undefined,
    });
    const values = series[signal] ?? [];
    const observed = values.filter((value): value is number => value !== null);
    let threshold = defaults.threshold;
    let selected = signal !== 'traffic';
    // Require coverage on every day so a short burst cannot define a normal week.
    const perDay = 24 * 4;
    const enoughHistory =
      observed.length >= 7 * perDay * 0.8 &&
      Array.from({ length: 7 }, (_, day) => day * perDay).every((start) =>
        values.slice(start, start + perDay).some((value) => value !== null)
      );
    if (enoughHistory) {
      // A bucket without session documents is a quiet interval, not a missing vital sample.
      const sorted = (signal === 'traffic' ? values.map((value) => value ?? 0) : observed).sort(
        (a, b) => a - b
      );
      const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
      if (signal === 'traffic') {
        const floor = Math.floor(percentile(0.1) / 2);
        selected = floor >= defaults.threshold;
        if (selected) threshold = floor;
      } else if (signal === 'lcp' || signal === 'inp') {
        const step = signal === 'lcp' ? 100 : 10;
        threshold = Math.max(threshold, Math.ceil(percentile(0.99) / step) * step);
      }
    }
    return {
      signal,
      input,
      threshold,
      values,
      selected,
      adjusted: threshold !== defaults.threshold,
    };
  });

export const previewEpisodes = (
  signal: AlertHistorySignal,
  values: Array<number | null>,
  threshold: number
): { count?: number; latestBreach: boolean } => {
  const below = getAlertTemplateComparison(templates[signal].templateId) === 'lt';
  let lastEvaluated = -1;
  let active = false;
  let count = 0;
  for (const [i, value] of values.entries()) {
    if (signal === 'traffic') {
      // The rule keeps its last state when both halves of the lookback lack traffic.
      if (i === 0 || ((values[i - 1] ?? 0) < 1 && (value ?? 0) < threshold)) continue;
    } else if (value === null) {
      active = false;
      continue;
    }
    lastEvaluated = i;
    const breach = below ? (value ?? 0) < threshold : (value ?? 0) > threshold;
    if (breach && !active) count++;
    active = breach;
  }
  return {
    count: lastEvaluated >= 0 ? count : undefined,
    latestBreach: active && lastEvaluated === values.length - 1,
  };
};
