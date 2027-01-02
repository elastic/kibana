/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates EDOT React Native data, as `@elastic/otel-react-native` records it through EDOT Android
 * (1.10.0) and EDOT iOS (2.3.0), for several apps in different states of health, for Digital
 * Experience development.
 *
 * Data shape (OTel-native, no APM enrichment):
 * - `traces-generic.otel-default`: HTTP CLIENT spans (OkHttp on Android, URLSession on iOS), iOS
 *   `<screen> - view appearing` spans, and the `app.launch` and screen spans some apps create
 *   themselves with the bridge's `startSpan()`
 * - `logs-generic.otel-default`: `app.crash`, `app.widget.click` and iOS `device.app.lifecycle`
 *   events, ERROR logs of the bridge's `emitLog()`, the `exception` span events of failed HTTP
 *   requests, and an `elastic.app.start` per launch (`start.type` cold or warm,
 *   `elastic.app.start.duration` in ms), the signal proposed for the native SDKs that EDOT React
 *   Native runs on
 * - every span and log of a session carries its `session.id`, lowercase on Android and uppercase
 *   on iOS, except the `exception` span events, which only link to their span. Neither SDK writes
 *   a launch span or Android screen spans.
 * - `elastic.app.framework.name: react-native` on every resource, proposed to the SDK, which doesn't
 *   send it yet
 * - `feature_flag.evaluation` events, as the OpenFeature OTel hook writes them, at every launch
 *   right after the app start: `feature_flag.key`, `feature_flag.provider.name`,
 *   `feature_flag.result.variant`, `feature_flag.result.value`, `feature_flag.result.reason` and
 *   `feature_flag.context.id`, the installation ID, so an installation keeps its variant
 *
 * Apps (`service.name`):
 * - weather-demo-react-native: healthy, like the EDOT weather demos: forecasts for New York fail
 *   with a 500 and an ERROR log. Creates its own `app.launch` span.
 * - shop-mobile: healthy, high traffic, mostly Android, creates launch and screen spans
 * - banking-mobile: erroring, mostly iOS, failing `POST /api/transfers`, frequent crashes
 * - news-mobile: slow, high HTTP latency and many cellular connections
 * - field-service-mobile: critical, Android only, no environment
 *
 * Traffic, incidents, flags and devices:
 * - traffic follows the day, peaking at 16:00 UTC with about a third of it at night
 * - every 6 hours `POST /api/orders` of shop-mobile is down for 10 to 25 minutes, and every 4 hours
 *   `POST /api/transfers` of banking-mobile for 10 to 20 minutes. Times come from the seed, the
 *   same in `--live` and in a backfill
 * - shop-mobile evaluates `one-tap-checkout` (on for 30% of the installations), whose orders fail
 *   more often. news-mobile evaluates `video-autoplay` (50%), whose video manifest loads 5 times
 *   slower. banking-mobile evaluates `quick-balance-widget` (20%), which changes nothing
 * - news-mobile crashes 6 times as often on the Galaxy A14, with an `OutOfMemoryError` decoding hero
 *   images that no other device has: a bug that the app's overall crash rate hides
 *
 * Scenario options:
 * - platform (android | ios | both, default: both): generates sessions of one platform only
 * - withManualSpans (boolean, default: true): set to false to drop the `app.launch` and screen
 *   spans the apps create themselves, which leaves only what the SDKs record on their own
 * - geo (boolean, default: false): write the country of each installation, as GeoIP enrichment adds
 *   it at ingest (the SDKs send no location). An installation keeps its country across sessions
 * - geoFieldNames (ecs | otel, default: ecs): write it as an Elasticsearch ingest pipeline does
 *   (`attributes.client.geo.*`), or as the `geoip` processor of an OTel Collector does
 *   (`resource.attributes.geo.*`)
 * - trafficCurve (boolean, default: true): make traffic follow the day, as the browser apps' does:
 *   about a third of the peak at 04:00 UTC and the most at 16:00 UTC, with the same number of
 *   sessions a day as without it
 * - incidents (boolean, default: true): take down the backend endpoints of the apps' incidents now
 *   and then, at times drawn from the seed
 * - featureFlags (boolean, default: true): evaluate the apps' feature flags at every launch and give
 *   the installations the effects of their variants. Off, there are no evaluations and no effects
 * - scale (number, default: 1): multiplies the number of sessions per minute of every app
 * - seed (string or number, default: the run's `from` in milliseconds): makes the data
 *   reproducible
 *
 * Run:
 *   node scripts/synthtrace digital_experience_mobile --from=now-30m --to=now
 *   node scripts/synthtrace digital_experience_mobile --live --scenarioOpts platform=ios
 */

import type { Scenario } from '../cli/scenario';
import type { OtelDocument } from '../lib/otel/otel_synthtrace_es_client';
import { getSynthtraceEnvironment } from '../lib/utils/get_synthtrace_environment';
import { withClient } from '../lib/utils/with_client';
import { SEED_LOG_HINT } from './helpers/digital_experience_apps';
import {
  generateEdotReactNativeSessions,
  parseDigitalExperienceMobileScenarioOpts,
} from './helpers/digital_experience_mobile_apps';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);

const scenario: Scenario<OtelDocument> = async ({ scenarioOpts, logger, from }) => {
  const opts = parseDigitalExperienceMobileScenarioOpts(scenarioOpts, from);
  logger.info(`Generating EDOT React Native data with ${JSON.stringify(opts)}; ${SEED_LOG_HINT}`);

  return {
    generate: ({ range, clients: { otelEsClient } }) =>
      withClient(
        otelEsClient,
        generateEdotReactNativeSessions(range, { ...opts, environment: ENVIRONMENT, from })
      ),
  };
};

export default scenario;
