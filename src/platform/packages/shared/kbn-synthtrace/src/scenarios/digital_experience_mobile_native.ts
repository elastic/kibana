/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates EDOT Android and EDOT iOS data of native apps with the signal names proposed for the
 * SDKs, so the Digital Experience mobile views can be built before the SDKs ship them. If a name
 * changes in the SDKs, only the generator changes.
 *
 * Data shape (OTel-native, no APM enrichment):
 * - `logs-generic.otel-default`: `session.start` (with `session.previous_id` when the run has the
 *   installation's previous session), `session.end`, `elastic.app.start` (`start.type` cold or
 *   warm, `elastic.app.start.duration` in ms), `app.screen.click`, `app.widget.click`, `app.crash`
 *   (reported on the next launch, with the crash time), WARN `exception` events of handled errors,
 *   and ERROR logs of ANRs (`elastic.error.kind: anr`, Android) and hangs (`hang`, iOS), with
 *   `elastic.error.duration` and `elastic.error.threshold` in ms, `elastic.error.fatal`, and on
 *   Android `elastic.error.user_perceived`; their stack traces show where the app blocked the main
 *   thread
 * - `elastic.app.screen.rendering` events, one per screen view when the user leaves it, with
 *   `app.screen.name`, `elastic.app.screen.frame.count`, `.frame.slow.count` (over 16 ms) and
 *   `.frame.frozen.count` (over 700 ms); only from Android API 24+ and iOS 18+ devices, and not for
 *   a view cut by a crash. Slow and frozen frames don't overlap, and slower devices and the newest
 *   version have more
 * - `traces-generic.otel-default`: `elastic.app.screen.load` spans with `app.screen.name`, which
 *   parent the HTTP CLIENT spans of the screen, and the SERVER spans of the backends that answer
 * - every span and log written while a screen is shown carries its `app.screen.name`
 * - EDOT Android also writes the `app.jank` events of the slow-rendering instrumentation of upstream
 *   OpenTelemetry Android: `app.jank.frame_count` frames over `app.jank.threshold` (0.016 s for slow
 *   frames, 0.7 s for frozen ones, which are rare) in a period of `app.jank.period` (1 s). Slower
 *   devices drop more frames, and so do the screens that draw a map or a long list (Map of
 *   trailmap-android, Departures of transit-companion)
 * - `feature_flag.evaluation` events at every launch (see `digital_experience_mobile`)
 *
 * Sessions start at their time, from the run's `from` on, and are written as they go; those still
 * running at the run's `to` are cut off there.
 *
 * Apps (`service.name`), each with three versions where the newest crashes and freezes more, in a
 * new place, and starts slower. The newest version rolls out over the first hours of the run, to 80%
 * of the installations, so its share grows over time while the older versions keep a tail:
 * - trailmap-android: Android only
 * - ride-ios: iOS only, reporting hangs from 250 ms instead of 2 seconds
 * - transit-companion: both platforms
 *
 * ANRs are rare, as Google Play's 0.47% threshold of daily users expects, except on the Galaxy A14,
 * which has 50 times as many and crosses Google Play's 8% threshold for a device. The iPhone 12
 * hangs 1.5 times as often as the other devices.
 *
 * Traffic follows the day, as in `digital_experience_mobile`. Every 6 hours `POST /v1/rides` of
 * ride-ios is down for 15 to 30 minutes. transit-companion evaluates `new-departures-board`, and its
 * `live-board` variant (40% of the installations) freezes and drops frames 4 times as often on
 * Departures.
 *
 * Scenario options:
 * - platform (android | ios | both, default: both): generates sessions of one platform only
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
 *   node scripts/synthtrace digital_experience_mobile_native --from=now-30m --to=now
 *   node scripts/synthtrace digital_experience_mobile_native --live --scenarioOpts platform=ios
 */

import type { Scenario } from '../cli/scenario';
import type { OtelDocument } from '../lib/otel/otel_synthtrace_es_client';
import { getSynthtraceEnvironment } from '../lib/utils/get_synthtrace_environment';
import { withClient } from '../lib/utils/with_client';
import { SEED_LOG_HINT } from './helpers/digital_experience_apps';
import {
  generateEdotNativeSessions,
  parseDigitalExperienceNativeScenarioOpts,
} from './helpers/digital_experience_mobile_apps';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);

const scenario: Scenario<OtelDocument> = async ({ scenarioOpts, logger, from }) => {
  const opts = parseDigitalExperienceNativeScenarioOpts(scenarioOpts, from);
  logger.info(`Generating EDOT native data with ${JSON.stringify(opts)}; ${SEED_LOG_HINT}`);

  return {
    generate: ({ range, clients: { otelEsClient } }) =>
      withClient(
        otelEsClient,
        generateEdotNativeSessions(range, { ...opts, environment: ENVIRONMENT, from })
      ),
  };
};

export default scenario;
