/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray, uniq } from 'lodash';
import type { StartType } from '../../../common/mobile/app_starts';
import { HANG_DURATION_BINS, type HangDurationBin } from '../../../common/mobile/freezes';
import { MOBILE_OS_NAMES, type MobilePlatform } from '../../../common/otel_data';
import { MAX_SCREEN_NAME_LENGTH, codePointLength } from '../../../common/filter_lengths';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import type { MobileSessionDocument } from './mobile_sessions_index';
import type { MobileSessionAttribute } from './mobile_summary_queries';
import { searchValues, type EsqlRow } from './summary_documents';
import { attributeColumn } from './summary_queries';

/** Keeps a summary small even when an app sends a screen name per record. */
const MAX_SCREEN_NAMES_PER_SUMMARY = 100;

const attributeOf = (row: EsqlRow, attribute: MobileSessionAttribute): string | null =>
  stringOrNull(row[attributeColumn(attribute)]);

/** The platform by `os.name`. */
export const platformOf = (os: string | null): MobilePlatform | null => {
  if (MOBILE_OS_NAMES.android.some((name) => name === os)) {
    return 'android';
  }
  if (MOBILE_OS_NAMES.ios.some((name) => name === os)) {
    return 'ios';
  }
  return null;
};

const startOf = (row: EsqlRow, type: StartType) => ({
  sum_ms: numberOr(row[`start_${type}_sum_ms`], 0),
  count: numberOr(row[`start_${type}_count`], 0),
});

const hangThresholdsOf = (value: unknown): number[] =>
  [
    ...new Set(
      (Array.isArray(value) ? value : [value]).filter(
        (item): item is number => typeof item === 'number' && Number.isFinite(item)
      )
    ),
  ].sort((a, b) => a - b);

/**
 * The summed duration and count of a session's timed request spans, each span once, from the
 * request duration query's columns joined to the row.
 */
const requestDurationOf = (row: EsqlRow): { sum_ms: number; count: number } => ({
  sum_ms: numberOr(row.http_request_duration_sum_ms, 0),
  count: numberOr(row.http_request_duration_count, 0),
});

/** The distinct screen names of a `VALUES` column the screen filter accepts, sorted and bounded. */
export const screenNamesOf = (value: unknown): string[] =>
  uniq(
    castArray(value ?? []).filter(
      (name): name is string =>
        typeof name === 'string' &&
        name.length > 0 &&
        codePointLength(name) <= MAX_SCREEN_NAME_LENGTH
    )
  )
    .sort()
    .slice(0, MAX_SCREEN_NAMES_PER_SUMMARY);

/** One summary per row of the mobile summary query. */
export const toMobileSessionDocuments = (rows: EsqlRow[]): MobileSessionDocument[] =>
  rows.flatMap((row) => {
    const serviceName = stringOrNull(row.service);
    // The summaries are keyed by the lowercased id, whichever case the SDK sent.
    const sessionId = stringOrNull(row.session)?.toLowerCase() ?? null;
    const startTime = stringOrNull(row.start_time);
    const endTime = stringOrNull(row.end_time);
    if (!serviceName || !sessionId || !startTime || !endTime) {
      return [];
    }
    const durationMs = Math.max(0, Date.parse(endTime) - Date.parse(startTime));
    const user = attributeOf(row, 'user');
    const appVersion = attributeOf(row, 'appVersion');
    const appInstallationId = attributeOf(row, 'appInstallationId');
    const deviceModel = attributeOf(row, 'deviceModel');
    const os = attributeOf(row, 'os');
    const osVersion = attributeOf(row, 'osVersion');
    const countryIso = attributeOf(row, 'countryIso');
    const city = attributeOf(row, 'city');
    const crashCount = numberOr(row.crash_count, 0);
    const anrCount = numberOr(row.anr_count, 0);
    const perceivedAnrCount = numberOr(row.perceived_anr_count, 0);
    const hangCount = numberOr(row.hang_count, 0);
    const coldStart = startOf(row, 'cold');
    const warmStart = startOf(row, 'warm');
    const screenViewCount = numberOr(row.screen_view_count, 0);
    const tapCount = numberOr(row.tap_count, 0);
    const foregroundLifecycleCount = numberOr(row.foreground_lifecycle_count, 0);
    const backgroundLifecycleCount = numberOr(row.background_lifecycle_count, 0);
    const hasForegroundActivity =
      foregroundLifecycleCount > 0 ||
      screenViewCount > 0 ||
      tapCount > 0 ||
      coldStart.count > 0 ||
      warmStart.count > 0 ||
      crashCount > 0 ||
      perceivedAnrCount > 0 ||
      hangCount > 0;
    const hasBackgroundEvidence =
      backgroundLifecycleCount > 0 || (anrCount > 0 && perceivedAnrCount === 0);

    return [
      {
        session: { id: sessionId },
        service: { name: serviceName },
        start_time: startTime,
        end_time: endTime,
        duration_ms: Number.isFinite(durationMs) ? durationMs : 0,
        event_count: numberOr(row.event_count, 0),
        has_replay: numberOr(row.replay_start_count, 0) > 0,
        crash_count: crashCount,
        exception_count: numberOr(row.exception_count, 0),
        native_crash_count: numberOr(row.native_crash_count, 0),
        anr_count: anrCount,
        perceived_anr_count: perceivedAnrCount,
        hang_count: hangCount,
        hang_duration_bins: Object.fromEntries(
          HANG_DURATION_BINS.map((bin) => [bin, numberOr(row[`hang_bin_${bin}`], 0)])
        ) as Record<HangDurationBin, number>,
        hang_thresholds_ms: hangThresholdsOf(row.hang_thresholds_ms),
        app_start: {
          cold: coldStart,
          warm: warmStart,
        },
        screen_view_count: screenViewCount,
        screen_names: screenNamesOf(row.screen_names),
        tap_count: tapCount,
        http_request_count: numberOr(row.http_request_count, 0),
        http_failed_request_count: numberOr(row.http_failed_request_count, 0),
        http_request_duration: requestDurationOf(row),
        background_only: !hasForegroundActivity && hasBackgroundEvidence,
        platform: platformOf(os),
        environment: attributeOf(row, 'environment'),
        user: { key: user },
        app: {
          version: appVersion,
          build_id: attributeOf(row, 'appBuildId'),
          installation_id: appInstallationId,
          framework: attributeOf(row, 'appFramework'),
        },
        device: { model: deviceModel, manufacturer: attributeOf(row, 'deviceManufacturer') },
        os: { name: os, version: osVersion },
        network: { connection_type: attributeOf(row, 'networkConnectionType') },
        geo: { country_iso: countryIso, region: attributeOf(row, 'region'), city },
        search: searchValues([
          sessionId,
          user,
          appInstallationId,
          appVersion,
          deviceModel,
          os,
          osVersion,
          countryIso,
          city,
        ]),
      },
    ];
  });
