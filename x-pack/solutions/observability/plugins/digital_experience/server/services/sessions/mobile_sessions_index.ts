/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { HangDurationBin } from '../../../common/mobile/freezes';
import type { MobilePlatform } from '../../../common/otel_data';
import {
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
  MOBILE_SESSIONS_VERSION,
} from '../../../common/sessions';
import { count, keyword, sessionsMetaOf } from './sessions_index';

/** One mobile session's summary, as the mobile summaries task writes it. */
export interface MobileSessionDocument {
  session: { id: string };
  /** The public base URL of the Kibana that built the summary, when it has one. */
  kibana_url?: string;
  service: { name: string };
  /** Of the session's events; a crash's is when it happened, not when the next launch sent it. */
  start_time: string;
  end_time: string;
  duration_ms: number;
  event_count: number;
  /** Whether the session has at least one `elastic.replay.start` record. */
  has_replay: boolean;
  /** `app.crash` events, or `crash` from EDOT iOS with legacy names. */
  crash_count: number;
  /** Records with an `exception.type`, crashes included. */
  exception_count: number;
  /** Crashes that are not React Native JavaScript errors. */
  native_crash_count: number;
  /** ANRs and hangs, by `elastic.error.kind`. */
  anr_count: number;
  /** ANRs the user could see, or from an SDK that doesn't tell. */
  perceived_anr_count: number;
  hang_count: number;
  /** Hangs that report their duration, per `HANG_DURATION_BINS` bin. */
  hang_duration_bins: Record<HangDurationBin, number>;
  /** The distinct thresholds the session's hangs were reported with, in milliseconds. */
  hang_thresholds_ms: number[];
  /** Cold and warm starts within `MAX_APP_START_MS`. */
  app_start: { cold: { sum_ms: number; count: number }; warm: { sum_ms: number; count: number } };
  /** EDOT iOS view controller spans; EDOT Android records no screens by default. */
  screen_view_count: number;
  /**
   * The distinct `app.screen.name` of the session's events, as sent. Mapped without a
   * `MOBILE_SESSIONS_VERSION` bump: a weekly index created before it doesn't map it
   * (`dynamic: false`), so on that index the screen filter has no options, an include matches no
   * session and an exclude keeps them all, until the next weekly index (only pre-release setups have
   * one).
   */
  screen_names: string[];
  /** `app.widget.click` and `app.screen.click` events, from any SDK or app that records them. */
  tap_count: number;
  /** HTTP requests the app made with a known outcome, and the failed ones, as the Network tab classifies them. */
  http_request_count: number;
  http_failed_request_count: number;
  /** The duration of the HTTP request spans that report one, each span once, as `app_start.<type>` holds starts. */
  http_request_duration: { sum_ms: number; count: number };
  /**
   * True when the session only recorded background lifecycle or non-perceived ANR signals with no
   * foreground/user activity. Mapped without a `MOBILE_SESSIONS_VERSION` bump so existing weekly
   * indices treat it as absent (false).
   */
  background_only: boolean;
  /** From the OS name, which both SDKs send. */
  platform: MobilePlatform | null;
  environment: string | null;
  user: { key: string | null };
  /** `installation_id` is a random id per install, so it counts installs, a proxy for users. */
  app: {
    version: string | null;
    build_id: string | null;
    installation_id: string | null;
    /**
     * `elastic.app.framework.name`, e.g. `react-native`; null for a native app. Mapped without a
     * `MOBILE_SESSIONS_VERSION` bump, as `screen_names`.
     */
    framework: string | null;
  };
  device: { model: string | null; manufacturer: string | null };
  os: { name: string | null; version: string | null };
  network: { connection_type: string | null };
  geo: { country_iso: string | null; region: string | null; city: string | null };
  /** Lowercased values a search matches anywhere in. */
  search: string[];
}

export const mobileSessionsIndexMappings = {
  dynamic: false,
  properties: {
    session: { properties: { id: keyword } },
    service: { properties: { name: keyword } },
    start_time: { type: 'date' },
    end_time: { type: 'date' },
    duration_ms: count,
    event_count: count,
    has_replay: { type: 'boolean' },
    crash_count: count,
    exception_count: count,
    native_crash_count: count,
    anr_count: count,
    perceived_anr_count: count,
    hang_count: count,
    hang_duration_bins: {
      properties: { under_1s: count, '1s_to_2s': count, '2s_to_5s': count, '5s_and_over': count },
    },
    hang_thresholds_ms: count,
    app_start: {
      properties: {
        cold: { properties: { sum_ms: { type: 'double' }, count } },
        warm: { properties: { sum_ms: { type: 'double' }, count } },
      },
    },
    screen_view_count: count,
    screen_names: keyword,
    tap_count: count,
    http_request_count: count,
    http_failed_request_count: count,
    http_request_duration: { properties: { sum_ms: { type: 'double' }, count } },
    background_only: { type: 'boolean' },
    platform: keyword,
    environment: keyword,
    kibana_url: keyword,
    user: { properties: { key: keyword } },
    app: {
      properties: {
        version: keyword,
        build_id: keyword,
        installation_id: keyword,
        framework: keyword,
      },
    },
    device: { properties: { model: keyword, manufacturer: keyword } },
    os: { properties: { name: keyword, version: keyword } },
    network: { properties: { connection_type: keyword } },
    geo: { properties: { country_iso: keyword, region: keyword, city: keyword } },
    search: { type: 'wildcard' },
  },
} as const;

export const mobileSessionsIndexTemplate: IndicesPutIndexTemplateRequest = {
  name: MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
  index_patterns: [MOBILE_SESSIONS_INDEX_PATTERN],
  priority: 200,
  _meta: sessionsMetaOf(MOBILE_SESSIONS_VERSION),
  template: {
    settings: {
      'index.sort.field': ['start_time', 'session.id'],
      'index.sort.order': ['desc', 'asc'],
    },
    mappings: mobileSessionsIndexMappings,
  },
};
