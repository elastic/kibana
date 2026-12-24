/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { SLO_BURN_RATE_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import type { CreateSLOInput } from '@kbn/slo-schema';
import { CORE_WEB_VITAL_THRESHOLDS, type CoreWebVital } from './core_web_vitals';
import { EVENT_EXCEPTION, EVENT_NAVIGATION, EVENT_WEB_VITAL, OTEL_LOGS_INDEX } from './otel_data';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_URL_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from './otel_source_fields';
import { MOBILE_SESSIONS_READ_PATTERN, SESSIONS_INDEX_PATTERN, toPagePath } from './sessions';

/** Tags every SLO written from a template, to find them among the SLOs of the space. */
export const DIGITAL_EXPERIENCE_SLO_TAG = 'digital-experience-slo' as const;
const SLO_TEMPLATE_TAG_PREFIX = `${DIGITAL_EXPERIENCE_SLO_TAG}:template:`;
const SLO_APPLICATION_TAG_PREFIX = `${DIGITAL_EXPERIENCE_SLO_TAG}:application:`;
const SLO_PAGE_TAG_PREFIX = `${DIGITAL_EXPERIENCE_SLO_TAG}:page:`;

export const SLO_VITAL_TEMPLATE_IDS = [
  'lcp',
  'inp',
  'cls',
  'ttfb',
  'fcp',
] as const satisfies readonly CoreWebVital[];
export type SloVitalTemplateId = (typeof SLO_VITAL_TEMPLATE_IDS)[number];

/** Read the session summaries, which outlive the raw events (see `SESSIONS_LOOKBACK_DAYS`). */
export const SLO_SESSION_TEMPLATE_IDS = [
  'error_free_sessions',
  'frustration_free_sessions',
  'crash_free_sessions',
] as const;
export type SloSessionTemplateId = (typeof SLO_SESSION_TEMPLATE_IDS)[number];

export const SLO_TEMPLATE_IDS = [
  ...SLO_VITAL_TEMPLATE_IDS,
  'error_free_page_views',
  ...SLO_SESSION_TEMPLATE_IDS,
] as const;
export type SloTemplateId = (typeof SLO_TEMPLATE_IDS)[number];

export const isSloTemplateId = (value: string): value is SloTemplateId =>
  (SLO_TEMPLATE_IDS as readonly string[]).includes(value);

export const isSloVitalTemplate = (templateId: SloTemplateId): templateId is SloVitalTemplateId =>
  (SLO_VITAL_TEMPLATE_IDS as readonly string[]).includes(templateId);

export const isSloSessionTemplate = (
  templateId: SloTemplateId
): templateId is SloSessionTemplateId =>
  (SLO_SESSION_TEMPLATE_IDS as readonly string[]).includes(templateId);

/** The templates of mobile applications, which have sessions and crashes but no pages or vitals. */
export const isMobileSloTemplate = (templateId: SloTemplateId): boolean =>
  templateId === 'crash_free_sessions';

export const SLO_TARGETS = [0.95, 0.99] as const;
export type SloTarget = (typeof SLO_TARGETS)[number];
export const DEFAULT_SLO_TARGET: SloTarget = 0.95;

export const SLO_TIME_WINDOW = { duration: '30d', type: 'rolling' } as const;

/** The whole application, one page, or one SLO instance per page. */
export const SLO_SCOPES = ['application', 'page', 'groupByPage'] as const;
export type SloScope = (typeof SLO_SCOPES)[number];

/**
 * A grouped SLO keeps a state document and a time series per page, so past this many pages the
 * template warns before it creates one.
 */
export const SLO_GROUP_BY_PAGE_WARNING_COUNT = 25;

/** Tags are plain strings, so a page is only tagged when its tag stays short. */
export const SLO_MAX_PAGE_TAG_LENGTH = 200;
/** The SLO API bounds a name at 256 characters. */
export const SLO_MAX_NAME_LENGTH = 256;

/**
 * The session summaries are rewritten as a session goes on, and their `start_time` stays put. The
 * SLO's transform finds changed documents by `updated_at`, which every rewrite moves, a late crash
 * report's included, and so counts each session once, as it last was, in the minute it started.
 * Waiting a few minutes keeps it from reading a summary the task is about to rewrite.
 */
const SESSION_SLO_SETTINGS = { syncField: 'updated_at', syncDelay: '5m' } as const;
const SESSION_TIMESTAMP_FIELD = 'start_time';
const SESSION_SERVICE_NAME_FIELD = 'service.name';
const SESSION_ENTRY_PAGE_FIELD = 'entry_page';
const SESSION_ID_FIELD = 'session.id';
/** The page route the SLO groups its instances by; pages without a route fall in one group. */
export const SLO_GROUP_BY_PAGE_FIELD = SOURCE_URL_TEMPLATE_FIELD;

/** KQL treats these as syntax, even in a quoted string: the quote and the backslash. */
export const kqlQuote = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const and = (clauses: readonly string[]): string => clauses.filter(Boolean).join(' and ');

/** A value as an unquoted KQL term, where `*` is a wildcard and the other operators are text. */
const kqlEscapeTerm = (value: string): string =>
  value.replace(/[\\():<>"*{}]/g, (character) => `\\${character}`);

/**
 * The events on a page, which is its route, or its URL without the query string, as the Overview's
 * page filter reads one (`pageOfUrl`). A URL with a query matches by prefix, which only an unquoted
 * term can do, and KQL has no escape for the space that would end one: a page with a space is a
 * URL that was not encoded, and matches whole.
 */
const pageClause = (page: string): string => {
  const exact = [SOURCE_URL_TEMPLATE_FIELD, SOURCE_URL_FIELD].map(
    (field) => `${field}: ${kqlQuote(page)}`
  );
  const withSuffix = /\s/.test(page)
    ? []
    : ['?', '#'].map((separator) => `${SOURCE_URL_FIELD}: ${kqlEscapeTerm(page)}${separator}*`);
  return `(${[...exact, ...withSuffix].join(' or ')})`;
};

export interface SloTemplateInput {
  templateId: SloTemplateId;
  serviceName: string;
  /** Share of good events, 95% or 99%. */
  target?: SloTarget;
  /** `application` when unset. Not for mobile, which has no pages. */
  scope?: SloScope;
  /** The page of the `page` scope: a route, or a URL; the entry page of a session SLO. */
  pageUrl?: string;
  /** The value a vital must stay at or under to be good; the vital's good threshold when unset. */
  threshold?: number;
  /** A descriptive default is generated when omitted. */
  name?: string;
}

/** The value a sample of this vital is good at or below, as Google's Core Web Vitals define it. */
export const getSloVitalDefaultThreshold = (vital: SloVitalTemplateId): number =>
  CORE_WEB_VITAL_THRESHOLDS[vital].good;

export const getSloTemplateLabel = (templateId: SloTemplateId): string => {
  switch (templateId) {
    case 'lcp':
    case 'inp':
    case 'cls':
    case 'ttfb':
    case 'fcp':
      return i18n.translate('xpack.digitalExperience.slos.template.vitalLabel', {
        defaultMessage: 'Good {vital}',
        values: { vital: templateId.toUpperCase() },
      });
    case 'error_free_page_views':
      return i18n.translate('xpack.digitalExperience.slos.template.errorFreePageViewsLabel', {
        defaultMessage: 'Error-free page views',
      });
    case 'error_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.template.errorFreeSessionsLabel', {
        defaultMessage: 'Error-free sessions',
      });
    case 'frustration_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.template.frustrationFreeSessionsLabel', {
        defaultMessage: 'Frustration-free sessions',
      });
    case 'crash_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.template.crashFreeSessionsLabel', {
        defaultMessage: 'Crash-free sessions',
      });
  }
};

const formatPercent = (target: number): string => `${Math.round(target * 10000) / 100}%`;

/** What the SLO promises, in the words the SLO details page shows under its name. */
const getSloDescription = ({
  templateId,
  target,
  threshold,
}: {
  templateId: SloTemplateId;
  target: number;
  threshold: number;
}): string => {
  const percent = formatPercent(target);
  switch (templateId) {
    case 'lcp':
    case 'inp':
    case 'cls':
    case 'ttfb':
    case 'fcp':
      return i18n.translate('xpack.digitalExperience.slos.description.vital', {
        defaultMessage: '{percent} of {vital} samples are at or under {threshold}, over 30 days.',
        values: {
          percent,
          vital: templateId.toUpperCase(),
          threshold: templateId === 'cls' ? String(threshold) : `${threshold} ms`,
        },
      });
    case 'error_free_page_views':
      return i18n.translate('xpack.digitalExperience.slos.description.errorFreePageViews', {
        defaultMessage:
          '{percent} of page views are not followed by a JavaScript exception, over 30 days.',
        values: { percent },
      });
    case 'error_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.description.errorFreeSessions', {
        defaultMessage: '{percent} of sessions have no JavaScript error, over 30 days.',
        values: { percent },
      });
    case 'frustration_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.description.frustrationFreeSessions', {
        defaultMessage: '{percent} of sessions have no rage, dead or error click, over 30 days.',
        values: { percent },
      });
    case 'crash_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.description.crashFreeSessions', {
        defaultMessage: '{percent} of sessions have no crash, over 30 days.',
        values: { percent },
      });
  }
};

export const getDefaultSloName = ({
  templateId,
  serviceName,
  scope = 'application',
  pageUrl,
}: Pick<SloTemplateInput, 'templateId' | 'serviceName' | 'scope' | 'pageUrl'>): string => {
  const label = getSloTemplateLabel(templateId);
  if (scope === 'page' && pageUrl) {
    return i18n.translate('xpack.digitalExperience.slos.defaultName.page', {
      defaultMessage: '{label} on {page} ({serviceName})',
      values: { label, page: pageUrl, serviceName },
    });
  }
  if (scope === 'groupByPage') {
    return i18n.translate('xpack.digitalExperience.slos.defaultName.groupByPage', {
      defaultMessage: '{label} by page ({serviceName})',
      values: { label, serviceName },
    });
  }
  return i18n.translate('xpack.digitalExperience.slos.defaultName.application', {
    defaultMessage: '{label} ({serviceName})',
    values: { label, serviceName },
  });
};

/** The tags that find the SLO again, from the application, the template and the page it covers. */
export const getSloTags = ({
  templateId,
  serviceName,
  scope = 'application',
  pageUrl,
}: Pick<SloTemplateInput, 'templateId' | 'serviceName' | 'scope' | 'pageUrl'>): string[] => {
  const tags: string[] = [
    DIGITAL_EXPERIENCE_SLO_TAG,
    `${SLO_TEMPLATE_TAG_PREFIX}${templateId}`,
    `${SLO_APPLICATION_TAG_PREFIX}${serviceName}`,
  ];
  if (scope === 'page' && pageUrl && pageUrl.length <= SLO_MAX_PAGE_TAG_LENGTH) {
    tags.push(`${SLO_PAGE_TAG_PREFIX}${pageUrl}`);
  }
  return tags;
};

/** The tag the SLOs of one application carry, to list only its SLOs. */
export const getSloApplicationTag = (serviceName: string): string =>
  `${SLO_APPLICATION_TAG_PREFIX}${serviceName}`;

export const getSloPageTag = (pageUrl: string): string => `${SLO_PAGE_TAG_PREFIX}${pageUrl}`;

/** Whether a page is short enough to be told apart by its tag; a longer one is not scoped to. */
export const canScopeSloToPage = (pageUrl: string): boolean =>
  pageUrl.length > 0 && pageUrl.length <= SLO_MAX_PAGE_TAG_LENGTH;

export const parseSloTemplateId = (tags: readonly string[]): SloTemplateId | null => {
  const tag = tags.find((candidate) => candidate.startsWith(SLO_TEMPLATE_TAG_PREFIX));
  const id = tag?.slice(SLO_TEMPLATE_TAG_PREFIX.length);
  return id !== undefined && isSloTemplateId(id) ? id : null;
};

export const parseSloApplication = (tags: readonly string[]): string | null => {
  const tag = tags.find((candidate) => candidate.startsWith(SLO_APPLICATION_TAG_PREFIX));
  return tag === undefined ? null : tag.slice(SLO_APPLICATION_TAG_PREFIX.length);
};

export const parseSloPage = (tags: readonly string[]): string | null => {
  const tag = tags.find((candidate) => candidate.startsWith(SLO_PAGE_TAG_PREFIX));
  return tag === undefined ? null : tag.slice(SLO_PAGE_TAG_PREFIX.length);
};

interface SloIndicatorQuery {
  index: string;
  timestampField: string;
  filter: string;
  good: string;
}

const vitalSampleFilter = (vital: SloVitalTemplateId): string =>
  and([
    `${SOURCE_EVENT_NAME_FIELD}: ${kqlQuote(EVENT_WEB_VITAL)}`,
    // EDOT Browser sends the names in upper case, and other sources in lower case.
    `(${[vital, vital.toUpperCase()]
      .map((name) => `${SOURCE_WEB_VITAL_NAME_FIELD}: ${kqlQuote(name)}`)
      .join(' or ')})`,
  ]);

const getIndicatorQuery = ({
  templateId,
  serviceName,
  scope,
  pageUrl,
  threshold,
}: {
  templateId: SloTemplateId;
  serviceName: string;
  scope: SloScope;
  pageUrl?: string;
  threshold: number;
}): SloIndicatorQuery => {
  const page = scope === 'page' && pageUrl ? pageUrl : undefined;

  if (isSloSessionTemplate(templateId)) {
    const sessionScope = and([
      `${SESSION_SERVICE_NAME_FIELD}: ${kqlQuote(serviceName)}`,
      page ? `${SESSION_ENTRY_PAGE_FIELD}: ${kqlQuote(toPagePath(page) ?? page)}` : '',
    ]);
    // Every summary has a session id, so this selects the sessions of the application.
    const filter = and([`${SESSION_ID_FIELD}: *`, sessionScope]);
    switch (templateId) {
      case 'error_free_sessions':
        return {
          index: SESSIONS_INDEX_PATTERN,
          timestampField: SESSION_TIMESTAMP_FIELD,
          filter,
          good: 'js_error_count: 0',
        };
      case 'frustration_free_sessions':
        return {
          index: SESSIONS_INDEX_PATTERN,
          timestampField: SESSION_TIMESTAMP_FIELD,
          filter,
          good: 'not frustration_count > 0',
        };
      case 'crash_free_sessions':
        return {
          index: MOBILE_SESSIONS_READ_PATTERN,
          timestampField: SESSION_TIMESTAMP_FIELD,
          filter,
          good: 'not native_crash_count > 0',
        };
    }
  }

  const eventScope = and([
    `${SOURCE_SERVICE_NAME_FIELD}: ${kqlQuote(serviceName)}`,
    page ? pageClause(page) : '',
  ]);

  if (isSloVitalTemplate(templateId)) {
    return {
      index: OTEL_LOGS_INDEX,
      timestampField: '@timestamp',
      filter: and([vitalSampleFilter(templateId), eventScope]),
      good: `${SOURCE_WEB_VITAL_VALUE_FIELD} <= ${threshold}`,
    };
  }

  // Page views and JavaScript exceptions are both logs; a page view is good unless it is an
  // exception, so the share is the page views among them.
  return {
    index: OTEL_LOGS_INDEX,
    timestampField: '@timestamp',
    filter: and([
      `(${SOURCE_EVENT_NAME_FIELD}: ${kqlQuote(EVENT_NAVIGATION)} or ${SOURCE_EVENT_NAME_FIELD}: ${kqlQuote(
        EVENT_EXCEPTION
      )})`,
      eventScope,
    ]),
    good: `not ${SOURCE_EVENT_NAME_FIELD}: ${kqlQuote(EVENT_EXCEPTION)}`,
  };
};

export interface BuiltSlo {
  slo: CreateSLOInput;
  /** The tags, repeated on the burn-rate rule. */
  tags: string[];
}

/**
 * The `sli.kql.custom` SLO of a template, with the occurrences budgeting method over 30 days. A
 * page scope narrows the events to the page; a grouped one makes one instance of the SLO per page.
 */
export const buildSlo = (input: SloTemplateInput): BuiltSlo => {
  const { templateId, serviceName, pageUrl } = input;
  const scope: SloScope = isMobileSloTemplate(templateId)
    ? 'application'
    : (input.scope ?? 'application');
  const target = input.target ?? DEFAULT_SLO_TARGET;
  const threshold =
    input.threshold !== undefined && Number.isFinite(input.threshold)
      ? input.threshold
      : isSloVitalTemplate(templateId)
        ? getSloVitalDefaultThreshold(templateId)
        : 0;
  const query = getIndicatorQuery({ templateId, serviceName, scope, pageUrl, threshold });
  const tags = getSloTags({ templateId, serviceName, scope, pageUrl });
  const groupByField = isSloSessionTemplate(templateId)
    ? SESSION_ENTRY_PAGE_FIELD
    : SLO_GROUP_BY_PAGE_FIELD;

  return {
    tags,
    slo: {
      name: (
        input.name?.trim() || getDefaultSloName({ templateId, serviceName, scope, pageUrl })
      ).slice(0, SLO_MAX_NAME_LENGTH),
      description: getSloDescription({ templateId, target, threshold }),
      indicator: {
        type: 'sli.kql.custom',
        params: {
          index: query.index,
          timestampField: query.timestampField,
          filter: query.filter,
          good: query.good,
          total: '',
        },
      },
      budgetingMethod: 'occurrences',
      objective: { target },
      timeWindow: { ...SLO_TIME_WINDOW },
      tags,
      ...(scope === 'groupByPage' ? { groupBy: [groupByField] } : {}),
      ...(isSloSessionTemplate(templateId) ? { settings: { ...SESSION_SLO_SETTINGS } } : {}),
    },
  };
};

/**
 * Where to look at what an SLO counted as bad: the Sessions tab filtered to the sessions with the
 * error or frustration, the Crashes tab for a mobile application, or the Overview narrowed by the
 * samples over a vital's threshold. The Sessions list has no query of its own, and a summary holds
 * a session's vitals as one value, so the samples are looked at on the Overview, which has.
 */
export interface SloBreachLink {
  tab: 'overview' | 'sessions' | 'errors' | 'crashes';
  /** Params of the locator: the Overview's KQL, or the Sessions list's filters. */
  params: { kuery?: string; withJsErrors?: boolean; withFrustration?: boolean; entryPage?: string };
}

export const getSloBreachLink = ({
  templateId,
  threshold,
  pageUrl,
}: {
  templateId: SloTemplateId;
  threshold?: number;
  pageUrl?: string;
}): SloBreachLink => {
  switch (templateId) {
    case 'lcp':
    case 'inp':
    case 'cls':
    case 'ttfb':
    case 'fcp': {
      const limit = threshold ?? getSloVitalDefaultThreshold(templateId);
      return {
        tab: 'overview',
        params: {
          kuery: and([
            vitalSampleFilter(templateId),
            `${SOURCE_WEB_VITAL_VALUE_FIELD} > ${limit}`,
            pageUrl ? pageClause(pageUrl) : '',
          ]),
        },
      };
    }
    case 'error_free_page_views':
      return { tab: 'errors', params: pageUrl ? { kuery: pageClause(pageUrl) } : {} };
    case 'error_free_sessions':
      return {
        tab: 'sessions',
        params: {
          withJsErrors: true,
          ...(pageUrl ? { entryPage: toPagePath(pageUrl) ?? pageUrl } : {}),
        },
      };
    case 'frustration_free_sessions':
      return {
        tab: 'sessions',
        params: {
          withFrustration: true,
          ...(pageUrl ? { entryPage: toPagePath(pageUrl) ?? pageUrl } : {}),
        },
      };
    case 'crash_free_sessions':
      return { tab: 'crashes', params: {} };
  }
};

export interface SloBurnRateWindow {
  id: string;
  burnRateThreshold: number;
  maxBurnRateThreshold: number;
  longWindow: { value: number; unit: 'm' | 'h' };
  shortWindow: { value: number; unit: 'm' | 'h' };
  actionGroup: string;
}

/**
 * The SLO plugin's default burn-rate windows of a 30-day SLO: a fast burn pages, a slow one opens
 * a ticket. The maximum of a window is how many times the budget can burn in its long window.
 */
export const getSloBurnRateWindows = (): SloBurnRateWindow[] => [
  {
    id: 'critical',
    burnRateThreshold: 14.4,
    maxBurnRateThreshold: 720,
    longWindow: { value: 1, unit: 'h' },
    shortWindow: { value: 5, unit: 'm' },
    actionGroup: 'slo.burnRate.alert',
  },
  {
    id: 'high',
    burnRateThreshold: 6,
    maxBurnRateThreshold: 120,
    longWindow: { value: 6, unit: 'h' },
    shortWindow: { value: 30, unit: 'm' },
    actionGroup: 'slo.burnRate.high',
  },
  {
    id: 'medium',
    burnRateThreshold: 3,
    maxBurnRateThreshold: 30,
    longWindow: { value: 24, unit: 'h' },
    shortWindow: { value: 120, unit: 'm' },
    actionGroup: 'slo.burnRate.medium',
  },
  {
    id: 'low',
    burnRateThreshold: 1,
    maxBurnRateThreshold: 10,
    longWindow: { value: 72, unit: 'h' },
    shortWindow: { value: 360, unit: 'm' },
    actionGroup: 'slo.burnRate.low',
  },
];

/** The body of the request that creates the burn-rate rule of a created SLO. */
export const buildBurnRateRuleBody = ({
  sloId,
  name,
  tags,
}: {
  sloId: string;
  name: string;
  tags: readonly string[];
}) => ({
  params: { sloId, windows: getSloBurnRateWindows() },
  consumer: 'slo',
  schedule: { interval: '1m' },
  tags: [...tags],
  name: i18n.translate('xpack.digitalExperience.slos.burnRateRuleName', {
    defaultMessage: '{name} burn rate',
    values: { name },
  }),
  rule_type_id: SLO_BURN_RATE_RULE_TYPE_ID,
  actions: [],
  enabled: true,
});
