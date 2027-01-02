/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { estypes } from '@elastic/elasticsearch';
import { CORE_WEB_VITAL, type CoreWebVital } from '../../../common/core_web_vitals';
import {
  SESSIONS_HISTOGRAM_BUCKET_RATIO,
  SESSIONS_FRUSTRATION_VALUES,
  SESSIONS_JOURNEY_SIZE,
  toPagePath,
} from '../../../common/sessions';
import { DEVICE_DESKTOP_LABEL, DEVICE_MOBILE_LABEL } from '../../../common/otel_source_fields';
import type { SessionAttribute } from '../../../common/session_attribute_fields';
import { numberOr, stringOrNull, stringsOf } from '../../lib/helpers/values';
import type { SessionDocument, SessionHistogram, WebVitalSamples } from './sessions_index';
import {
  pageNameOfPageRef,
  pathOfPageRef,
  routeKeyOfPageRef,
  withoutRepeatedStart,
} from './page_ref';
import { attributeColumn } from './summary_queries';

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

export type EsqlRow = Record<string, estypes.FieldValue | estypes.FieldValue[]>;

/** The rows of an ES|QL response, keyed by column name. */
export const toEsqlRows = ({ columns, values }: estypes.EsqlEsqlResult): EsqlRow[] =>
  values.map((row) => Object.fromEntries(columns.map(({ name }, index) => [name, row[index]])));

const attributeOf = (row: EsqlRow, attribute: SessionAttribute): string | null =>
  stringOrNull(row[attributeColumn(attribute)]);

const MOBILE_DEVICE_LABELS: Record<string, string> = {
  true: DEVICE_MOBILE_LABEL,
  false: DEVICE_DESKTOP_LABEL,
};

/** The device model or type, else "Mobile" or "Desktop", as the Overview's device filter reads it. */
const deviceOf = (row: EsqlRow): string | null =>
  attributeOf(row, 'device') ?? MOBILE_DEVICE_LABELS[attributeOf(row, 'mobile') ?? ''] ?? null;

/** Distinct pages, up to the journey size, each named by `pageOf` from the pages' references. */
const distinctPages = (refs: string[], pageOf: (ref: string) => string | null): string[] =>
  refs.reduce<string[]>((pages, ref) => {
    const page = pageOf(ref);
    return page !== null && pages.length < SESSIONS_JOURNEY_SIZE && !pages.includes(page)
      ? [...pages, page]
      : pages;
  }, []);

/** Pages without repeats, from the page references the summary query returns in first-view order. */
const toJourney = (refs: string[]): string[] => distinctPages(refs, pageNameOfPageRef);

/** The journey's pages as Top pages names them: their route, or their path without one. */
const toJourneyRoutes = (refs: string[]): string[] => distinctPages(refs, routeKeyOfPageRef);

/** Up to `SESSIONS_FRUSTRATION_VALUES` distinct values, in the order of their signals. */
const distinctCapped = (values: string[]): string[] =>
  [...new Set(values)].slice(0, SESSIONS_FRUSTRATION_VALUES);

const toFrustrationPages = (urls: string[]): string[] =>
  distinctCapped(urls.flatMap((url) => toPagePath(url) ?? []));

// A navigation without a URL still ends the preceding visit. Keep its empty placeholder.
const urlsOf = (value: EsqlRow[string]): string[] =>
  (Array.isArray(value) ? value : [value]).filter((url): url is string => typeof url === 'string');

interface VisitStarts {
  urls: string[];
  starts: string[];
}

/**
 * EDOT logs full-page navigations at DOMContentLoaded, after the page may have thrown errors, so
 * the visit a page load opens starts at its `documentLoad` span, as in the session timeline: each
 * span goes to the nearest navigation after it, when that one is a page load of the same page. An
 * in-app navigation a router makes before DOMContentLoaded stays a visit of its own, after it.
 */
const visitStartsOf = (row: EsqlRow, visitUrls: string[]): VisitStarts => {
  const starts = stringsOf(row.visit_starts);
  const unchanged = { urls: visitUrls, starts };
  if (!row.load_navigations || !row.document_starts) return unchanged;

  const loads = new Set(stringsOf(row.load_navigations));
  const documentStarts = stringsOf(row.document_starts);
  const documentUrls = urlsOf(row.document_urls);
  if (documentStarts.length !== documentUrls.length) return unchanged;

  // Without a preceding navigation the span could belong to a truncated visit.
  const lastIndex = starts.length - 1;
  const navigations = starts.flatMap((start, index) =>
    loads.has(start) && index < lastIndex
      ? [{ at: Date.parse(start), page: pathOfPageRef(visitUrls[index]), index }]
      : []
  );
  const spans = documentStarts.map((start, index) => ({
    at: Date.parse(start),
    page: pathOfPageRef(documentUrls[index]),
    index,
  }));
  // Newest first, a navigation before the span of the same time
  const timeline = [
    ...navigations.map((entry) => ({ ...entry, isSpan: false })),
    ...spans.map((entry) => ({ ...entry, isSpan: true })),
  ].sort((a, b) => b.at - a.at || Number(a.isSpan) - Number(b.isSpan));

  const spanOfVisit = new Map<number, number>();
  let pending: (typeof navigations)[number] | undefined;
  for (const entry of timeline) {
    if (!entry.isSpan) {
      pending = entry;
    } else if (pending && pending.page === entry.page) {
      spanOfVisit.set(pending.index, entry.index);
      pending = undefined;
    }
  }
  if (spanOfVisit.size === 0) return unchanged;

  const visits = starts.map((start, index) => ({
    url: visitUrls[index],
    start: documentStarts[spanOfVisit.get(index) ?? -1] ?? start,
  }));
  if (visits.some(({ start }) => Number.isNaN(Date.parse(start)))) return unchanged;
  // A visit moved to its span's time goes after the in-app navigations in between.
  visits.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return { urls: visits.map(({ url }) => url), starts: visits.map(({ start }) => start) };
};

/**
 * Match each issue to the latest visit at or before it, with visits ordered newest first. The
 * visits are page references, and the page of an issue is named by `pageOf`: its path by default.
 */
export const toIssuePages = (
  issueTimes: unknown,
  visitUrls: string[],
  visitStarts: unknown,
  visitCount = visitUrls.length,
  pageOf: (ref: string) => string | null = pathOfPageRef
): string[] => {
  const starts = (Array.isArray(visitStarts) ? visitStarts : [visitStarts]).map((start) =>
    typeof start === 'string' ? Date.parse(start) : NaN
  );
  if (visitUrls.length === 0 || starts.length !== visitUrls.length || starts.some(Number.isNaN)) {
    return [];
  }
  const times = (Array.isArray(issueTimes) ? issueTimes : [issueTimes]).flatMap((time) =>
    typeof time === 'string' && !Number.isNaN(Date.parse(time)) ? [Date.parse(time)] : []
  );
  return distinctCapped(
    times.flatMap((time) => {
      const index = starts.findIndex((start) => start <= time);
      // An issue before navigation belongs to the first page, unless that visit was truncated.
      if (index < 0 && visitCount > starts.length) {
        return [];
      }
      return pageOf(visitUrls[index < 0 ? starts.length - 1 : index]) ?? [];
    })
  );
};

const byVital = <T>(valueOf: (vital: CoreWebVital) => T): Record<CoreWebVital, T> => ({
  lcp: valueOf(CORE_WEB_VITAL.lcp),
  inp: valueOf(CORE_WEB_VITAL.inp),
  cls: valueOf(CORE_WEB_VITAL.cls),
  fcp: valueOf(CORE_WEB_VITAL.fcp),
  ttfb: valueOf(CORE_WEB_VITAL.ttfb),
});

const toWebVitalSamples = (row: EsqlRow, vital: CoreWebVital): WebVitalSamples => {
  const samples = numberOr(row[`${vital}_samples`], 0);
  const good = numberOr(row[`${vital}_good`], 0);
  const upToNeedsImprovement = numberOr(row[`${vital}_up_to_needs_improvement`], 0);
  return {
    count: samples,
    good,
    needs_improvement: upToNeedsImprovement - good,
    poor: samples - upToNeedsImprovement,
  };
};

const LOG_BUCKET_RATIO = Math.log(SESSIONS_HISTOGRAM_BUCKET_RATIO);

/**
 * The bucket a sample falls in: the nearest power of the bucket ratio, to 4 significant digits,
 * which keeps the stored values short. A sample that is not positive, like a CLS of 0, is its own.
 */
const bucketOf = (sample: number): number =>
  sample > 0
    ? Number(
        (
          SESSIONS_HISTOGRAM_BUCKET_RATIO ** Math.round(Math.log(sample) / LOG_BUCKET_RATIO)
        ).toPrecision(4)
      )
    : sample;

/**
 * A session's samples as a histogram, `undefined` without any. A session that had more samples
 * (`total`) than the summary keeps has its counts scaled up to them.
 */
export const toHistogram = (samples: unknown, total: number): SessionHistogram | undefined => {
  const counts = new Map<number, number>();
  (Array.isArray(samples) ? samples : [samples]).forEach((sample) => {
    if (typeof sample === 'number' && Number.isFinite(sample)) {
      const bucket = bucketOf(sample);
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
  });
  if (counts.size === 0) {
    return undefined;
  }
  const buckets = [...counts].sort(([a], [b]) => a - b);
  const kept = buckets.reduce((sum, [, bucketCount]) => sum + bucketCount, 0);
  const scale = total > kept ? total / kept : 1;
  return {
    values: buckets.map(([value]) => value),
    counts: buckets.map(([, bucketCount]) => Math.max(1, Math.round(bucketCount * scale))),
  };
};

const withHistogram = (histogram: SessionHistogram | undefined) => (histogram ? { histogram } : {});

/** Each vital's histogram, leaving out the vitals without samples. */
const toVitalHistograms = (row: EsqlRow): SessionDocument['web_vital_histograms'] =>
  Object.fromEntries(
    Object.entries(
      byVital((vital) => toHistogram(row[`${vital}_values`], numberOr(row[`${vital}_samples`], 0)))
    ).filter(([, histogram]) => histogram !== undefined)
  );

/** The document id of a session: the same id can be reused by another application. */
export const sessionDocumentId = (serviceName: string, sessionId: string): string =>
  createHash('sha256')
    .update(JSON.stringify([serviceName, sessionId]))
    .digest('base64url');

/** The lowercased values, without repeats, that a search of the summaries matches. */
export const searchValues = (values: Array<string | null>): string[] => [
  ...new Set(values.flatMap((value) => (value ? [value.toLowerCase()] : []))),
];

/** One summary per row of the summary query, with its journey, entry and exit page. */
export const toSessionDocuments = (rows: EsqlRow[]): SessionDocument[] =>
  rows.flatMap((row) => {
    const serviceName = stringOrNull(row.service);
    const sessionId = stringOrNull(row.session);
    const startTime = stringOrNull(row.start_time);
    const endTime = stringOrNull(row.end_time);
    if (!serviceName || !sessionId || !startTime || !endTime) {
      return [];
    }
    const pageRefs = withoutRepeatedStart(stringsOf(row.pages), stringsOf(row.loaded_pages));
    const journey = toJourney(pageRefs);
    const journeyRoutes = toJourneyRoutes(pageRefs);
    const rowVisitUrls = urlsOf(row.visit_urls);
    const { urls: visitUrls, starts: visitStarts } = visitStartsOf(row, rowVisitUrls);
    const visitCount = numberOr(row.visit_count, rowVisitUrls.length);
    const [lastUrl] = stringsOf(row.exit);
    const lastPage = lastUrl ? pageNameOfPageRef(lastUrl) : null;
    const lastRoute = lastUrl ? routeKeyOfPageRef(lastUrl) : null;
    const pageViewCount = numberOr(row.page_view_count, 0);
    const durationMs = Math.max(0, Date.parse(endTime) - Date.parse(startTime));
    const user = attributeOf(row, 'user');
    const browser = attributeOf(row, 'browser');
    const os = attributeOf(row, 'os');
    const countryIso = attributeOf(row, 'countryIso');
    const city = attributeOf(row, 'city');
    const entryPage = journey[0] ?? lastPage;
    // The exit page is the one viewed last, journey or not.
    const exitPage = lastPage ?? journey[journey.length - 1] ?? null;
    const entryRoute = journeyRoutes[0] ?? lastRoute;
    const exitRoute = lastRoute ?? journeyRoutes[journeyRoutes.length - 1] ?? null;

    return [
      {
        session: { id: sessionId, sampling_rate: numberOr(row.sampling_rate, 1) },
        service: { name: serviceName, version: attributeOf(row, 'appVersion') },
        start_time: startTime,
        end_time: endTime,
        duration_ms: Number.isFinite(durationMs) ? durationMs : 0,
        event_count: numberOr(row.event_count, 0),
        page_view_count: pageViewCount,
        page_load_count: numberOr(row.page_load_count, 0),
        click_count: numberOr(row.click_count, 0),
        js_error_count: numberOr(row.js_error_count, 0),
        load_time: {
          p75: numberOr(row.load_time_p75, null),
          count: numberOr(row.load_time_samples, 0),
          ...withHistogram(toHistogram(row.load_time_values, numberOr(row.load_time_samples, 0))),
        },
        rage_click_count: numberOr(row.rage_click_count, 0),
        dead_click_count: numberOr(row.dead_click_count, 0),
        error_click_count: numberOr(row.error_click_count, 0),
        frustration_count: numberOr(row.frustration_count, 0),
        frustration_targets: distinctCapped(stringsOf(row.frustration_targets)),
        frustration_pages: toFrustrationPages(stringsOf(row.frustration_urls)),
        js_error_pages: toIssuePages(row.js_error_times, visitUrls, visitStarts, visitCount),
        failed_request_pages: toIssuePages(
          row.failed_request_times,
          visitUrls,
          visitStarts,
          visitCount
        ),
        http_request_count: numberOr(row.http_request_count, 0),
        http_failed_request_count: numberOr(row.http_failed_request_count, 0),
        http_request_duration: {
          sum_ms: numberOr(row.http_request_duration_sum, 0) / NANOSECONDS_PER_MILLISECOND,
          count: numberOr(row.http_timed_request_count, 0),
        },
        // Bounced when the visit never left the page it landed on: the pages it saw, not the
        // page views, which a browser can report several of for one page. The journey is capped
        // at the first URLs, so the exit page, which is not, has the last word. A session with no
        // captured page isn't a bounce: there was none to leave.
        bounced: journey.length === 1 && exitPage === entryPage,
        has_replay: numberOr(row.replay_start_count, 0) > 0,
        entry_page: entryPage,
        exit_page: exitPage,
        journey,
        // The same pages named as Top pages groups them, to attribute the sessions to its rows
        entry_route: entryRoute,
        exit_route: exitRoute,
        journey_routes: journeyRoutes,
        js_error_routes: toIssuePages(
          row.js_error_times,
          visitUrls,
          visitStarts,
          visitCount,
          routeKeyOfPageRef
        ),
        failed_request_routes: toIssuePages(
          row.failed_request_times,
          visitUrls,
          visitStarts,
          visitCount,
          routeKeyOfPageRef
        ),
        environment: attributeOf(row, 'environment'),
        user: { key: user },
        user_agent: {
          browser,
          browser_version: attributeOf(row, 'browserVersion'),
          os,
          device: deviceOf(row),
        },
        geo: { country_iso: countryIso, region: attributeOf(row, 'region'), city },
        web_vitals: byVital((vital) => numberOr(row[`${vital}_p75`], null)),
        web_vital_samples: byVital((vital) => toWebVitalSamples(row, vital)),
        web_vital_histograms: toVitalHistograms(row),
        search: searchValues([
          sessionId,
          user,
          browser,
          os,
          countryIso,
          city,
          exitPage,
          ...journey,
        ]),
      },
    ];
  });
