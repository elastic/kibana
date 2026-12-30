/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { isoDateTime, z } from '@kbn/zod/v4';
import {
  OVERVIEW_KUERY_MAX_LENGTH,
  PAGE_FILTER_NAMES,
  URL_FILTER_NAMES,
  type OverviewFilterName,
} from '../../common/overview_filters';
import {
  decodeJourneyPath,
  decodeJourneyStep,
  DEFAULT_JOURNEY_DIRECTION,
  DEFAULT_JOURNEY_STEPS,
  DEFAULT_STEP_SUGGESTIONS,
  JOURNEY_COMPARISONS,
  JOURNEY_DIRECTIONS,
  MAX_JOURNEY_PATH_PARAM_LENGTH,
  MAX_JOURNEY_STEP_PARAM_LENGTH,
  MAX_JOURNEY_SESSION_STEPS,
  MAX_JOURNEY_STEPS,
  MAX_STEP_SUGGESTIONS,
  MIN_JOURNEY_STEPS,
} from '../../common/journeys';
import {
  DEFAULT_ATTRIBUTE_VALUES,
  DEFAULT_ATTRIBUTES,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
} from '../../common/attributes';
import { FILTERS_PARAM_MAX_LENGTH, type FiltersParamCodec } from '../../common/filters_param';
import { overviewFiltersParam } from '../../common/overview_filters_param';
import { environmentParam, serviceNameParam } from '../../common/param_schemas';
import { decodeTabFacets, TAB_FACETS_MAX_LENGTH, type FilterTab } from '../../common/tab_facets';
import { toElasticsearchTimeZone } from '../../common/time_zone';

const MAX_TIME_ZONE_LENGTH = 64;

export { serviceNameParam };

/** The params of a route over a time range and an optional environment. */
export const timeRangeShape = () => ({
  start: isoDateTime(),
  end: isoDateTime(),
  // All environments when left out.
  environment: environmentParam().optional(),
});

/** Whether the `start` of a query of `timeRangeShape` (and more) precedes its `end`. */
export const isStartBeforeEnd = ({ start, end }: { start: string; end: string }) =>
  Date.parse(start) < Date.parse(end);

/** Reported on `end` when `isStartBeforeEnd` fails. */
export const START_AFTER_END_ISSUE = {
  message: '`start` must be before `end`',
  path: ['end'],
};

// The offset `getUserTimeZone` falls back to when the browser can't name its time zone.
const UTC_OFFSET = /^[+-](0\d|1[0-4]):[0-5]\d$/;

/** The time zone the histogram buckets of a route line up with: a moment-timezone name or a UTC offset. */
export const timeZoneShape = () => ({
  timeZone: z
    .string()
    .max(MAX_TIME_ZONE_LENGTH)
    .refine((value) => UTC_OFFSET.test(value) || moment.tz.zone(value) !== null, {
      message: 'Unknown time zone',
    })
    .default('UTC')
    .transform(toElasticsearchTimeZone),
});

/** The query of a route over a time range and an optional environment; `start` precedes `end`. */
export const timeRangeQuery = () =>
  z.object(timeRangeShape()).refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

/**
 * A filters param: Kibana filters as rison (see `filters_param.ts`), as `codec` reads them. A param
 * that would need repairing, e.g. one with too many values, is rejected instead of answered with
 * other filters than it asked for; so is one with a filter in `unsupported`, which the route would
 * silently ignore.
 */
export const filtersParam = <TName extends string>(
  codec: FiltersParamCodec<TName>,
  unsupported: readonly TName[] = []
) =>
  z
    .string()
    .min(1)
    .max(FILTERS_PARAM_MAX_LENGTH)
    .refine((raw) => codec.issue(raw) === undefined, {
      error: ({ input }) => codec.issue(String(input)),
    })
    .refine((raw) => unsupported.every((name) => (codec.read(raw)[name] ?? []).length === 0), {
      message: `This route takes no filter on ${unsupported.join(', ')}`,
    })
    .optional();

/** A KQL query, which `kueryToQuery` translates; all the data when left out. */
export const kueryParam = () => z.string().min(1).max(OVERVIEW_KUERY_MAX_LENGTH).optional();

/**
 * The Overview's filters, each narrowing the data to its values, and its KQL query (over the stored
 * fields of the OTel indices); all the data when left out.
 */
export const overviewFiltersShape = (unsupported: readonly OverviewFilterName[] = []) => ({
  filters: filtersParam(overviewFiltersParam, unsupported),
  kuery: kueryParam(),
});

/** The params of a route over a time range, an optional environment and the Overview's filters. */
export const filteredTimeRangeShape = (unsupported: readonly OverviewFilterName[] = []) => ({
  ...timeRangeShape(),
  ...overviewFiltersShape(unsupported),
});

/** The query of a route over a time range, an optional environment and the Overview's filters. */
export const filteredTimeRangeQuery = () =>
  z.object(filteredTimeRangeShape()).refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

const tabFacetsParam = (tab: FilterTab) =>
  z
    .string()
    .max(TAB_FACETS_MAX_LENGTH)
    .transform((raw, ctx) => {
      const facets = decodeTabFacets(tab, raw);
      if (!facets) {
        ctx.addIssue({ code: 'custom', message: `Invalid ${tab} facets` });
        return z.NEVER;
      }
      return facets;
    })
    .optional();

export const documentFilteredTimeRangeQuery = () =>
  z
    .object(filteredTimeRangeShape(URL_FILTER_NAMES))
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

export const errorsTimeRangeQuery = () =>
  documentFilteredTimeRangeQuery().safeExtend({
    errorFacets: tabFacetsParam('errors'),
    includeFilterOptions: z.enum(['true', 'false']).optional(),
    includeImpact: z.union([z.boolean(), z.stringbool()]).optional(),
  });

export const networkTimeRangeQuery = () =>
  z
    .strictObject({
      ...timeRangeShape(),
      filters: filtersParam(overviewFiltersParam, [
        'device',
        'appVersion',
        'pageUrl',
        'pageContains',
      ]),
      networkFacets: tabFacetsParam('network'),
    })
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

/**
 * The query of a route over a time range, an optional environment and the Overview's filters but
 * those on a page: a journey reads every page of a session, which a page filter would leave out.
 */
export const journeyStepsTimeRangeQuery = () =>
  z
    .object(filteredTimeRangeShape(PAGE_FILTER_NAMES))
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

/** The query of the step suggestions route: the anchor picker's, and how many of each kind. */
export const stepSuggestionsTimeRangeQuery = () =>
  z
    .object({
      ...filteredTimeRangeShape(PAGE_FILTER_NAMES),
      size: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_STEP_SUGGESTIONS)
        .default(DEFAULT_STEP_SUGGESTIONS),
    })
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

/**
 * The query of the attributes route: `journeyStepsTimeRangeQuery`'s, since an attribute belongs to
 * a session, and how many attributes and values of each to list.
 */
export const attributesTimeRangeQuery = () =>
  z
    .object({
      ...filteredTimeRangeShape(PAGE_FILTER_NAMES),
      size: z.coerce.number().int().min(1).max(MAX_ATTRIBUTES).default(DEFAULT_ATTRIBUTES),
      values: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_ATTRIBUTE_VALUES)
        .default(DEFAULT_ATTRIBUTE_VALUES),
    })
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE);

/** A step as `encodeJourneyStep` encodes it, e.g. `page:/checkout`, read as the step it names. */
const journeyStepParam = () =>
  z
    .string()
    .max(MAX_JOURNEY_STEP_PARAM_LENGTH)
    .transform((raw, ctx) => {
      const step = decodeJourneyStep(raw);
      if (!step) {
        ctx.addIssue({ code: 'custom', message: 'Invalid journey step' });
        return z.NEVER;
      }
      return step;
    });

/** Nodes of a journey as `encodeJourneyPath` encodes them, read as the nodes they name. */
const journeyPathParam = () =>
  z
    .string()
    .max(MAX_JOURNEY_PATH_PARAM_LENGTH)
    .transform((raw, ctx) => {
      const path = decodeJourneyPath(raw);
      if (!path) {
        ctx.addIssue({ code: 'custom', message: 'Invalid journey path' });
        return z.NEVER;
      }
      return path;
    });

/** The query of the journey route: `journeyStepsTimeRangeQuery`'s and the journey's settings. */
export const journeyTimeRangeQuery = () =>
  z
    .object({
      ...filteredTimeRangeShape(PAGE_FILTER_NAMES),
      direction: z.enum(JOURNEY_DIRECTIONS).default(DEFAULT_JOURNEY_DIRECTION),
      // The session's entry, or its exit for a journey that ends with it, when left out.
      anchor: journeyStepParam().optional(),
      steps: z.coerce
        .number()
        .int()
        .min(MIN_JOURNEY_STEPS)
        .max(MAX_JOURNEY_STEPS)
        .default(DEFAULT_JOURNEY_STEPS),
      combineRepeated: z.union([z.boolean(), z.stringbool()]).default(true),
      // Clicks are steps too; otherwise only a click on the anchor's element, if it is one.
      includeClicks: z.union([z.boolean(), z.stringbool()]).default(false),
      // Only the sessions through each of these nodes; every session when left out.
      through: journeyPathParam().optional(),
      // The earlier time range to compare the journey with; none when left out.
      compareTo: z.enum(JOURNEY_COMPARISONS).optional(),
      // Only the sessions with at least, and at most, this many steps; any when left out.
      minSessionSteps: z.coerce.number().int().min(1).max(MAX_JOURNEY_SESSION_STEPS).optional(),
      maxSessionSteps: z.coerce.number().int().min(1).max(MAX_JOURNEY_SESSION_STEPS).optional(),
    })
    .refine(isStartBeforeEnd, START_AFTER_END_ISSUE)
    .refine(
      ({ minSessionSteps, maxSessionSteps }) =>
        minSessionSteps === undefined ||
        maxSessionSteps === undefined ||
        minSessionSteps <= maxSessionSteps,
      { message: 'minSessionSteps must not be more than maxSessionSteps' }
    );

/** The query of the route of one node of a journey: the journey's, and the node as a path of one. */
export const journeyStepTimeRangeQuery = () =>
  journeyTimeRangeQuery().safeExtend({
    node: journeyPathParam().refine((path) => path.length === 1, {
      message: 'A node is a path of one',
    }),
  });
