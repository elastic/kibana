/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, Walker, isBinaryExpression, isColumn, isStringLiteral } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';
import qs from 'query-string';
import {
  getBreachEsqlQuery,
  getRecoverEsqlQuery,
  type RuleResponse,
} from '@kbn/alerting-v2-schemas';
import { SERVICE_ENVIRONMENT } from '@kbn/apm-types';
import { readDigitalExperienceViewArtifact } from './alert_artifact';
import { getAlertTemplateDefaults } from './alert_templates';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from './feature';
import { MOBILE_FIELDS } from './mobile/fields';
import { readOverviewFilters } from './overview_filters_param';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_WEB_VITALS,
  MOBILE_FREEZE_KINDS,
  RELEASE_REGRESSION_METRICS,
  getAlertTemplateComparison,
  type AlertGroupByField,
  type AlertTemplateId,
  type CreateAlertRuleInput,
} from './types/alerts';

const STRING = '"((?:[^"\\\\]|\\\\.)*)"';
const NUMBER = '(-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)';

const ESQL_UNESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t' };

const unescapeEsqlString = (value: string): string =>
  value.replace(/\\(.)/g, (_, char: string) => ESQL_UNESCAPES[char] ?? char);

const TEMPLATE_MARKERS: ReadonlyArray<[AlertTemplateId, RegExp]> = [
  ['release_regression', /\brelease_metric\s*=/],
  [
    'web_vital',
    /PERCENTILE\(\s*TO_DOUBLE\(\s*attributes\.browser\.web_vital\.value\s*\)\s*,\s*75\s*\)/,
  ],
  ['js_error_rate', /\bnav_views\s*=\s*COUNT\(/],
  ['error_group_spike', /\berror_group\s*=\s*SHA256\(/],
  ['traffic_drop', /\bis_current_half\s*=/],
  ['mobile_crash_free_sessions', /\bcrashed_sessions\s*=\s*COUNT_DISTINCT\(/],
  ['mobile_freeze_rate', /\baffected\s*=\s*COUNT_DISTINCT\(\s*entity_id\s*\)/],
];

const VIEW_URL_PATTERN = new RegExp(`\\bview_url\\s*=\\s*CONCAT\\(\\s*${STRING}`);
const THRESHOLD_PATTERN = new RegExp(`\\bthreshold\\s*=\\s*${NUMBER}`);
const BY_PATTERN = /\bBY\s+application\s*=\s*[\w.`]+((?:\s*,\s*\w+)*)/;
const VITAL_PATTERN = new RegExp(
  `TO_LOWER\\(\\s*TO_STRING\\(\\s*attributes\\.browser\\.web_vital\\.name\\s*\\)\\s*\\)\\s*==\\s*${STRING}`
);
const FREEZE_KIND_PATTERN = new RegExp(
  `\\bis_freeze\\s*=\\s*\\(?\\s*TO_STRING\\([^)]*\\)\\s*==\\s*${STRING}`
);
const SESSIONS_METRIC_PATTERN =
  /\bvalue\s*=\s*COUNT_DISTINCT\(\s*session_id\s*\)\s+WHERE\s+is_current_half/;
const ERROR_TYPE_PATTERN = new RegExp(`\\bexception_type\\s*==\\s*${STRING}`);
const ERROR_GROUP_PATTERN = /\berror_group\s*==\s*"([0-9a-f]{64})"/;
const SERVICE_NAME_PATTERN = new RegExp(
  `(?:resource\\.attributes\\.)?service\\.name\\s*==\\s*${STRING}`
);
const MIN_SAMPLES_PATTERN = /\bWHERE\s+samples\s*>=\s*(\d+)\s+(?:AND|OR)\s+value\b/gi;
const LIMIT_PATTERN = /\|\s*LIMIT\s+(\d+)/gi;
const RECOVERY_PATTERN = new RegExp(`\\|\\s*WHERE\\s+value\\s*(<=|>=)\\s*${NUMBER}\\s*$`, 'i');

/**
 * The first `field == "value"` among `expressions`, as `mobileDocumentConditions` writes it.
 */
const readStringEquality = (
  expressions: ReadonlyArray<unknown>,
  field: string
): string | undefined => {
  for (const expression of expressions) {
    if (!isBinaryExpression(expression) || expression.name !== '==') {
      continue;
    }
    const [left, right] = expression.args;
    if (isColumn(left) && left.name === field && isStringLiteral(right)) {
      return right.valueUnquoted;
    }
  }
};

interface QueryScope {
  osName?: string;
  release?: string;
  environment?: string;
}

/** Reads a rule's mobile OS/release and environment scope from its parsed `WHERE` conditions. */
const readQueryScope = (query: string): QueryScope => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) {
    return {};
  }
  const whereCommands = Walker.matchAll(root, {
    type: 'command',
    name: 'where',
  }) as ESQLCommand[];
  const equalities = whereCommands.flatMap((command) =>
    Walker.matchAll(command, { type: 'function', name: '==' })
  );
  const osName = readStringEquality(equalities, MOBILE_FIELDS.osName);
  const release = readStringEquality(equalities, MOBILE_FIELDS.serviceVersion);
  const environment = readStringEquality(equalities, SERVICE_ENVIRONMENT);
  return {
    ...(osName ? { osName } : {}),
    ...(release ? { release } : {}),
    ...(environment ? { environment } : {}),
  };
};

const lastMatch = (query: string, pattern: RegExp): string | undefined =>
  [...query.matchAll(pattern)].at(-1)?.[1];

const toNumber = (value: string | undefined): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const readTemplateId = (query: string): AlertTemplateId | undefined =>
  TEMPLATE_MARKERS.find(([, marker]) => marker.test(query))?.[0];

interface ViewUrlParts {
  serviceName: string;
  params: Record<string, string>;
}

/** Parses a Digital Experience view URL (from the rule artifact or legacy `view_url` ES|QL). */
const parseViewPath = (rawUrl: string): ViewUrlParts | undefined => {
  const url = rawUrl.replace(/[?&]rangeFrom=$/, '');
  const appPrefix = `/app/${DIGITAL_EXPERIENCE_FEATURE_ID}/`;
  const appIndex = url.indexOf(appPrefix);
  if (appIndex === -1) {
    return undefined;
  }
  const appPath = url.slice(appIndex + appPrefix.length);
  const queryIndex = appPath.indexOf('?');
  const encodedServiceName = (queryIndex === -1 ? appPath : appPath.slice(0, queryIndex)).split(
    '/'
  )[0];
  try {
    const serviceName = decodeURIComponent(encodedServiceName);
    if (!serviceName) {
      return undefined;
    }
    const parsed = queryIndex === -1 ? {} : qs.parse(appPath.slice(queryIndex + 1));
    const params = Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    );
    return { serviceName, params };
  } catch {
    return undefined;
  }
};

/** The application and page state embedded in a legacy rule's `view_url` ES|QL expression. */
const readViewUrl = (query: string): ViewUrlParts | undefined => {
  const literal = VIEW_URL_PATTERN.exec(query)?.[1];
  return literal === undefined ? undefined : parseViewPath(unescapeEsqlString(literal));
};

const readGroupBy = (query: string): AlertGroupByField[] => {
  const columns = (BY_PATTERN.exec(query)?.[1] ?? '').split(',').map((column) => column.trim());
  return ALERT_GROUP_BY_FIELDS.filter((field) => columns.includes(field));
};

const readRecoveryThreshold = (
  templateId: AlertTemplateId,
  recoveryQuery: string | undefined
): number | undefined => {
  const match = recoveryQuery === undefined ? null : RECOVERY_PATTERN.exec(recoveryQuery);
  if (!match) {
    return undefined;
  }
  const expected = getAlertTemplateComparison(templateId) === 'gt' ? '<=' : '>=';
  return match[1] === expected ? toNumber(match[2]) : undefined;
};

/**
 * Reads a Digital Experience rule's template settings back from its breach and recovery
 * queries (plus optional `digital_experience.view` artifact `viewPath`), or `null` when
 * the query is not one a template builds.
 */
export const parseAlertRuleQuery = (
  query: string,
  recoveryQuery?: string,
  viewPath?: string
): CreateAlertRuleInput | null => {
  const templateId = readTemplateId(query);
  if (templateId === undefined) {
    return null;
  }
  const viewUrl = (viewPath ? parseViewPath(viewPath) : undefined) ?? readViewUrl(query);
  const queryScope = readQueryScope(query);
  const serviceName = viewUrl?.serviceName ?? alertServiceNameFromQuery(query);
  if (!serviceName) {
    return null;
  }
  const params = viewUrl?.params ?? {};
  const environment = params.environment ?? queryScope.environment;
  const threshold = toNumber(THRESHOLD_PATTERN.exec(query)?.[1]);
  if (templateId === 'release_regression') {
    const selected = /\brelease_metric\s*=\s*"([^"]+)"/.exec(query)?.[1];
    const metric = RELEASE_REGRESSION_METRICS.find((candidate) => candidate === selected);
    return metric
      ? { templateId, serviceName, metric, threshold, environment: params.environment }
      : null;
  }
  // Error group spikes have no sample floor in their query.
  const minSamples =
    templateId === 'error_group_spike'
      ? getAlertTemplateDefaults(templateId).minSamples
      : toNumber(lastMatch(query, MIN_SAMPLES_PATTERN));
  const groupBy = readGroupBy(query);
  const maxGroups = toNumber(lastMatch(query, LIMIT_PATTERN));
  const base = {
    serviceName,
    ...(environment ? { environment } : {}),
    ...(threshold !== undefined ? { threshold } : {}),
    ...(minSamples !== undefined ? { minSamples } : {}),
    ...(groupBy.length > 0 ? { groupBy } : {}),
    ...(maxGroups !== undefined ? { maxGroups } : {}),
  };
  const recoveryThreshold = readRecoveryThreshold(templateId, recoveryQuery);
  const withRecovery = recoveryThreshold !== undefined ? { recoveryThreshold } : {};
  const filters = params.filters ? readOverviewFilters(params.filters) : {};
  const withFilters = {
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    ...(params.kuery ? { kuery: params.kuery } : {}),
  };
  const mobileScope = {
    ...(queryScope.osName ? { osName: queryScope.osName } : {}),
    ...(queryScope.release ? { release: queryScope.release } : {}),
  };

  switch (templateId) {
    case 'web_vital': {
      const vital = ALERT_WEB_VITALS.find(
        (known) => known === unescapeEsqlString(VITAL_PATTERN.exec(query)?.[1] ?? '')
      );
      return vital === undefined
        ? null
        : { templateId, ...base, ...withRecovery, vital, ...withFilters };
    }
    case 'js_error_rate':
      return { templateId, ...base, ...withRecovery, ...withFilters };
    case 'error_group_spike': {
      const errorType = ERROR_TYPE_PATTERN.exec(query)?.[1];
      const errorGroupId = ERROR_GROUP_PATTERN.exec(query)?.[1];
      return {
        templateId,
        ...base,
        ...withRecovery,
        ...(errorType !== undefined ? { errorType: unescapeEsqlString(errorType) } : {}),
        ...(errorGroupId !== undefined ? { errorGroupId } : {}),
        ...withFilters,
      };
    }
    case 'traffic_drop':
      return {
        templateId,
        ...base,
        ...withRecovery,
        metric: SESSIONS_METRIC_PATTERN.test(query) ? 'sessions' : 'page_loads',
        ...withFilters,
      };
    case 'mobile_crash_free_sessions':
      return { templateId, ...base, ...withRecovery, ...mobileScope };
    case 'mobile_freeze_rate': {
      const freezeKind = MOBILE_FREEZE_KINDS.find(
        (known) => known === unescapeEsqlString(FREEZE_KIND_PATTERN.exec(query)?.[1] ?? '')
      );
      return freezeKind === undefined
        ? null
        : { templateId, ...base, ...withRecovery, freezeKind, ...mobileScope };
    }
  }
};

/** {@link parseAlertRuleQuery} for a stored rule. */
export const parseAlertRule = (
  rule: Pick<RuleResponse, 'query' | 'recovery' | 'artifacts'>
): CreateAlertRuleInput | null =>
  parseAlertRuleQuery(
    getBreachEsqlQuery(rule.query),
    getRecoverEsqlQuery(rule.query, rule.recovery),
    readDigitalExperienceViewArtifact(rule.artifacts)?.view_path
  );

/** Extracts the application service name from a Digital Experience rule query, even if edited. */
export const alertServiceNameFromQuery = (query: string): string | null => {
  const fromViewUrl = readViewUrl(query)?.serviceName;
  if (fromViewUrl) {
    return fromViewUrl;
  }
  const match = SERVICE_NAME_PATTERN.exec(query)?.[1];
  return match ? unescapeEsqlString(match) : null;
};
