/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apdexSamples, apdexScore } from '../../../../common/apdex';
import { toPagePath } from '../../../../common/sessions';
import { toInferredApdexCounts } from '../../../lib/helpers/apdex';
import {
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_RAGE_CLICK,
} from '../../../../common/otel_data';
import type { FrustrationCounts } from '../../../../common/frustration';
import { emptyFrustration } from '../../../../common/frustration';
import { TOP_ROWS } from '../../../../common/top_rows';
import type {
  ApplicationUsage,
  Breakdowns,
  FrustratedElement,
  FrustratedPage,
  TopPage,
} from '../../../../common/types/usage';
import { firstBucketKey, getP75 } from '../../../lib/helpers/aggregations';
import type { UsageAggregations } from './search_response';

type Frustration = UsageAggregations['inEnvironment']['frustration'];
type PageSignals = UsageAggregations['inEnvironment']['pageSignals'];
type SegmentSignals = NonNullable<UsageAggregations['inEnvironment']['segmentSignals']>['browsers'];

const NO_PAGE_SIGNALS = {
  lcpP75Ms: null,
  inpP75Ms: null,
  clsP75: null,
  lcpSamples: null,
  inpSamples: null,
  clsSamples: null,
  jsErrors: null,
};

interface WeightAgg {
  value: number | null;
}

const weightOf = (weight?: WeightAgg): number => weight?.value ?? 0;

const roundedWeight = (weight?: WeightAgg): number => Math.round(weightOf(weight));

/** The web vitals and JS errors of each page, by the page's key. */
const toPageSignals = (pageSignals?: PageSignals) =>
  new Map(
    (pageSignals?.pages.buckets ?? []).map(({ key, lcp, inp, cls, jsErrors }) => [
      String(key),
      {
        lcpP75Ms: getP75(lcp.value),
        inpP75Ms: getP75(inp.value),
        clsP75: getP75(cls.value),
        lcpSamples: lcp.doc_count,
        inpSamples: inp.doc_count,
        clsSamples: cls.doc_count,
        jsErrors: roundedWeight(jsErrors.weight),
      },
    ])
  );

const NO_SEGMENT_SIGNALS = { lcpP75Ms: null, inpP75Ms: null, jsErrors: null };

/** The web vitals and JS errors of each segment, by the segment's name. */
const toSegmentSignals = (signals?: SegmentSignals) =>
  new Map(
    (signals?.buckets ?? []).map(({ key, lcp, inp, jsErrors }) => [
      String(key),
      {
        lcpP75Ms: getP75(lcp.value),
        inpP75Ms: getP75(inp.value),
        jsErrors: roundedWeight(jsErrors.weight),
      },
    ])
  );

const toBreakdowns = (logs?: UsageAggregations): Breakdowns => {
  const pageLoads = logs?.inEnvironment.pageLoads;
  const segments = logs?.inEnvironment.segmentSignals;
  const toItems = (
    buckets: Array<{ key: string | number; weight: WeightAgg }> = [],
    signals?: SegmentSignals
  ) => {
    const signalsOf = toSegmentSignals(signals);
    return buckets.map(({ key, weight }) => {
      return {
        name: String(key),
        pageLoads: roundedWeight(weight),
        ...(signalsOf.get(String(key)) ?? NO_SEGMENT_SIGNALS),
      };
    });
  };

  const regions = toItems(pageLoads?.regions?.buckets, segments?.regions);
  const cities = toItems(pageLoads?.cities?.buckets, segments?.cities);
  return {
    pageLoads: roundedWeight(pageLoads?.weight),
    browsers: toItems(pageLoads?.browsers?.buckets, segments?.browsers),
    operatingSystems: toItems(pageLoads?.operatingSystems?.buckets, segments?.operatingSystems),
    devices: toItems(pageLoads?.devices?.buckets, segments?.devices),
    countries: toItems(pageLoads?.countries?.buckets, segments?.countries),
    ...(regions.length > 0 ? { regions } : {}),
    ...(cities.length > 0 ? { cities } : {}),
  };
};

interface TypeBuckets {
  buckets: Array<{ key: string | number; weight: WeightAgg }>;
}

interface SessionsByWeightBuckets {
  buckets: Array<{ key: string | number; sessions: { value: number } }>;
}

const rawCountsOf = (byType: TypeBuckets | undefined, total: number): FrustrationCounts => {
  const countOf = (name: string) =>
    weightOf(byType?.buckets.find(({ key }) => key === name)?.weight);
  return {
    rageClicks: countOf(EVENT_RAGE_CLICK),
    deadClicks: countOf(EVENT_DEAD_CLICK),
    errorClicks: countOf(EVENT_ERROR_CLICK),
    total,
  };
};

const roundCounts = ({
  rageClicks,
  deadClicks,
  errorClicks,
  total,
}: FrustrationCounts): FrustrationCounts => ({
  rageClicks: Math.round(rageClicks),
  deadClicks: Math.round(deadClicks),
  errorClicks: Math.round(errorClicks),
  total: Math.round(total),
});

const rawSessionsOf = (sessionsByWeight?: SessionsByWeightBuckets): number =>
  (sessionsByWeight?.buckets ?? []).reduce(
    (total, { key, sessions }) => total + sessions.value * Number(key),
    0
  );

const toFrustratedElements = (frustration?: Frustration): FrustratedElement[] => {
  return (frustration?.elements.buckets ?? []).map(
    ({ key, weight, byType, sessionsByWeight, tagName, topPage }) => {
      return {
        cssSelector: String(key),
        tagName: firstBucketKey(tagName),
        ...roundCounts(rawCountsOf(byType, weightOf(weight))),
        sessions: Math.round(rawSessionsOf(sessionsByWeight)),
        topPage: toPagePath(firstBucketKey(topPage)),
      };
    }
  );
};

/** Folds the URL buckets, which keep the origin, into paths; a path's sessions are the largest of its buckets. */
const toFrustratedPages = (frustration?: Frustration): FrustratedPage[] => {
  const pages = new Map<string, FrustratedPage>();
  for (const { key, weight, byType, sessionsByWeight } of frustration?.pages.buckets ?? []) {
    const page = toPagePath(String(key));
    if (page === null) {
      continue;
    }
    const counts = rawCountsOf(byType, weightOf(weight));
    const sessions = rawSessionsOf(sessionsByWeight);
    const known = pages.get(page);
    pages.set(page, {
      page,
      rageClicks: (known?.rageClicks ?? 0) + counts.rageClicks,
      deadClicks: (known?.deadClicks ?? 0) + counts.deadClicks,
      errorClicks: (known?.errorClicks ?? 0) + counts.errorClicks,
      total: (known?.total ?? 0) + counts.total,
      sessions: Math.max(known?.sessions ?? 0, sessions),
    });
  }
  return [...pages.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP_ROWS)
    .map(({ page, sessions, ...counts }) => ({
      page,
      ...roundCounts(counts),
      sessions: Math.round(sessions),
    }));
};

type UsageMetrics = UsageAggregations['inEnvironment'];

/**
 * A routed page with no web vitals or JS errors among the pages that have them, when every such page
 * was counted: none measured, not unknown.
 */
const NO_MEASURED_SIGNALS = {
  lcpP75Ms: null,
  inpP75Ms: null,
  clsP75: null,
  lcpSamples: 0,
  inpSamples: 0,
  clsSamples: 0,
  jsErrors: 0,
};

/**
 * The pages with the most views, full page loads and in-app route changes together, each with its
 * load time, web vitals and JS errors. A page named by its URL has no known vitals: they carry the
 * route of their page and no URL.
 */
const toTopPages = (metrics?: UsageMetrics): TopPage[] => {
  const pageSignals = toPageSignals(metrics?.pageSignals);
  // A page outside the routes with the most signals has unknown ones, unless every route was counted
  const allSignalsCounted = (metrics?.pageSignals?.pages.sum_other_doc_count ?? 0) === 0;
  const missingSignalsOf = (routed: boolean) =>
    routed && allSignalsCounted ? NO_MEASURED_SIGNALS : NO_PAGE_SIGNALS;
  return (metrics?.pageViews?.pages.buckets ?? []).map(
    ({ key, pageLoads, routeChanges, routed }) => {
      const url = String(key);
      const apdexCounts = toInferredApdexCounts(pageLoads.apdex);
      return {
        url,
        pageLoads: roundedWeight(pageLoads.weight),
        routeChanges: roundedWeight(routeChanges.weight),
        loadTimeP75Ms: getP75(pageLoads.loadTime),
        apdex: apdexScore(apdexCounts),
        apdexSamples: apdexSamples(apdexCounts),
        ...(pageSignals.get(url) ?? missingSignalsOf(routed.doc_count > 0)),
      };
    }
  );
};

/**
 * What users load and do; missing aggregations (indices that do not exist) map to empty lists and
 * `null` percentiles.
 */
export const toUsage = (logs?: UsageAggregations): ApplicationUsage => {
  const metrics = logs?.inEnvironment;
  return {
    topPages: toTopPages(metrics),
    breakdowns: toBreakdowns(logs),
    hasCountryVitals: (metrics?.segmentSignals?.countries.buckets ?? []).some(
      ({ lcp, inp }) => lcp.doc_count > 0 || inp.doc_count > 0
    ),
    topClicks: (metrics?.clicks.selectors.buckets ?? []).map(({ key, weight, tagName }) => {
      return {
        cssSelector: String(key),
        tagName: firstBucketKey(tagName),
        count: roundedWeight(weight),
      };
    }),
    totalClicks: roundedWeight(metrics?.clicks.weight),
    frustration: metrics
      ? {
          ...roundCounts(
            rawCountsOf(metrics.frustration.byType, weightOf(metrics.frustration.weight))
          ),
          sessions: Math.round(rawSessionsOf(metrics.frustration.sessionsByWeight)),
        }
      : { ...emptyFrustration(), sessions: 0 },
    frustratedElements: toFrustratedElements(metrics?.frustration),
    frustratedPages: toFrustratedPages(metrics?.frustration),
  };
};
