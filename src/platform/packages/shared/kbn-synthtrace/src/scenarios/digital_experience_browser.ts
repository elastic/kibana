/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates EDOT Browser data (the `main` data shape of `@opentelemetry/browser-instrumentation`)
 * for several apps in different states of health, for Digital Experience development.
 *
 * Data shape (OTel-native, no APM enrichment):
 * - `logs-browser.otel-default`: `browser.navigation`, `browser.navigation_timing`,
 *   `browser.resource_timing`, `browser.web_vital`, `browser.user_action.click` and
 *   `exception` events
 * - `traces-browser.otel-default`: fetch/XHR CLIENT spans
 * - both are sorted by `service.name`, `session.id` and `@timestamp` (latest first), the dedicated
 *   browser dataset of elastic/observability-dev#6361: the run installs their index templates,
 *   built from the cluster's OTel templates. A data stream created before them keeps its sort
 *   until it rolls over, so use `--clean` once
 * - `logs-rum.replay.otel-default`: session replay, with the `replayRate` and `errorReplayRate`
 *   options only (see Session replay below)
 * - non-zero timings and web vital values always carry a fractional part, so they map as `float`;
 *   like EDOT Browser, phases that didn't happen are written as 0
 * - uncaught exceptions repeat: an exception thrown from one call stack always has the same stack
 *   trace, so occurrences add up in error groups (type and stack trace), with a few groups per app.
 *   Stack traces are written the way the browser does, so Firefox and Safari have groups of their own
 * - pages load many resources, some of them only on some page loads (lazy chunks, third parties,
 *   images), and the apps make requests to many URLs: one with a slow tail (`GET /api/recommendations`
 *   of storefront-web), one URL per order (`GET /api/orders/<id>` of storefront-web, some not
 *   found) and one answering 404 (`GET /api/user/preferences` of media-portal-web)
 *
 * Apps (`service.name`):
 * - storefront-web: healthy, high traffic, few JS errors
 * - checkout-web: failing `POST /api/payment` and frequent JS errors
 * - media-portal-web: slow, poor LCP from large images and render-blocking CSS
 * - support-center-web: critical, poor INP/CLS and high error rate
 * - docs-web: healthy, low traffic, desktop-heavy, no environment
 * - elastic-co-web: healthy, synthetic Elastic demo site with 6 multi-page session replay snapshots
 *
 * Environment (`deployment.environment.name`): `Synthtrace: digital_experience_browser` for all
 * apps but docs-web, which has none. With `environments=true`, every app is spread over its own:
 * - storefront-web and checkout-web: `production` (most of the traffic), `staging` (with errors
 *   that don't happen in production) and `preview`, which has page loads but reports no
 *   exceptions and no resource timings
 * - media-portal-web: `production` and `preview`
 * - support-center-web and elastic-co-web: `production` and `staging`
 * - docs-web: `production` and traffic with no environment
 *
 * Edge cases (`edgeCases=true`) add what is far from the usual, modelled on what real sites send:
 * - URLs of 800 to 4,000 characters (tag managers, pixels, signed storage links, ad clicks, search
 *   state in the query), percent-encoded paths and punycode hosts, 200 product URLs, and the pages
 *   of a list (`/products?page=N`)
 * - stack traces of 10 to 80 frames, one over 8,191 characters, anonymous and extension frames,
 *   messages with several lines, JSON, URLs and other scripts in them, and one error with 150
 *   distinct stack traces in support-center-web
 * - what isn't an error: no exception type, no stack trace or an empty one
 * - browsers that EDOT Browser can't identify (no name, platform and mobile flag), and clicks on
 *   elements with no CSS selector
 *
 * Session replay (`replayRate` or `errorReplayRate` above 0) follows the wire format of the EDOT
 * Browser session replay design (elastic/elastic-otel-rum-js, `design/session-replay.md`), with the
 * same `session.id` and `browser.tab.id` as the session's other signals:
 * - one segment for every page load that records, from the page load, or from a few seconds before
 *   the first uncaught exception in `error` mode. A segment has an `elastic.replay.start` record
 *   and a record for every rrweb event, numbered from 0 with a Meta and a FullSnapshot first
 * - events over 256 KiB are split in chunks (`elastic.replay.chunk.index` and `.count`), and some
 *   sessions pack their events with `@rrweb/packer` (`elastic.replay.packed`)
 * - the rrweb events are built from full snapshots of the synthetic pages of the
 *   `@kbn/session-replay-player` fixtures, so they play in the player. Clicks and exceptions of the
 *   OTel data show up in the recording at the same time
 * - with `edgeCases=true`, a share of the recorded sessions has a segment that lost a chunk of its
 *   first FullSnapshot (the player drops it and carries on from the next one), and a share starts
 *   recording with its second page
 *
 * Users: a share of the sessions of every app has a signed-in user, the others are anonymous. Like
 * EDOT Browser's `setUser()` (elastic/elastic-otel-rum-js#125), the user is written as
 * `attributes.user.id`, `user.email` and `user.full_name` (some users have no email or name), and
 * `elastic.user.account` for the B2B apps (support-center-web and docs-web):
 * - storefront-web 35% of sessions, checkout-web 80%, media-portal-web 20%, support-center-web 75%
 *   and docs-web 10%
 * - users come back: an app has about 240 users per session a minute, a few of them with most of
 *   the sessions
 * - about a fifth of the signed-in sessions start anonymous and sign in on their second page load
 * - the tab keeps the user once its session expires, so the session that follows is signed in
 *   from the start
 *
 * Custom attributes: like EDOT Browser's `setAttributes()` (elastic/elastic-otel-rum-js#228), some
 * apps tag every log and span of a session, signed in or not, as `attributes.elastic.attributes.<key>`,
 * and `setUser()`'s `attributes` as `elastic.user.attributes.<key>`. Each session or user has one
 * value of each, drawn by weight:
 * - storefront-web `brand` (acme-outlet, acme-direct, acme-marketplace) and `region`, checkout-web
 *   `region` (eu-west, us-east, ap-south), support-center-web `team` and the users' `plan`
 *
 * Geo (`geo`, on by default): visitors from all over the world, as the GeoIP ingest processor locates
 * them from the client address. Every log and span of a session has `attributes.client.geo.*`:
 * `country_iso_code`, `country_name`, `continent_code`, `continent_name`, `region_iso_code`,
 * `region_name`, `city_name`, `timezone` and `location` (a `geo_point`, within about 20 km of the
 * city, as GeoIP is never exact), from 74 countries on every continent and their main cities:
 * - each app has its own audience: checkout-web ships to about 30 countries, mostly North America,
 *   Europe and Asia Pacific, media-portal-web is read all over the world (India, the US and Brazil
 *   lead) and support-center-web has B2B customers in North America, Europe, India and Asia Pacific.
 *   storefront-web and docs-web get every country, weighted like the web, with a long tail
 * - visitors browse the way their country does: `browser.language` is the country's (`pt-BR`, `ja-JP`,
 *   `fr-CH`, with several in Canada, Belgium, Switzerland and India), and the share of phones,
 *   iPhones and Macs follows it: mostly Android phones in India, Indonesia and Nigeria, iPhones
 *   leading in the US and Japan, mostly desktops in Germany
 * - the mix follows the sun: visitors are online in the evening of their own time zone (at work
 *   hours for support-center-web and docs-web), so the countries of a map change over the day, with
 *   Asia busy while the Americas sleep
 * - countries differ in speed: the same app loads and reacts faster in Japan, South Korea,
 *   Singapore and the Nordics, and slower in India, Indonesia, Brazil and above all Africa. LCP,
 *   FCP, TTFB and request durations scale with the connection, INP with the devices, so a map of
 *   the 75th percentile of LCP or INP spans good to poor. Failures and errors don't change
 * - every 4 hours, one of the app's 15 biggest countries has a slowdown of 20 to 45 minutes (a CDN
 *   edge or a carrier with a bad hour): every page load and request sent in it during that time is
 *   2.5 times slower. Times come from the seed, the same in `--live` and in a backfill
 * - 3% of the visitors have no location, as with a private network or a VPN
 * - each app keeps its health profile for its audience as a whole (storefront-web stays healthy):
 *   the speed of the countries is relative to the average of the app's audience, so they only
 *   spread around it
 * - geo doesn't change how many sessions there are, their IDs, times and users. It changes the
 *   browser (its language and devices) and the speed of the app, so what a session does differs
 *   too: browsers throw different errors and slow responses get retried
 *
 * Frustration signals: like EDOT Browser's frustration detection (elastic/elastic-otel-rum-js#191),
 * `elastic.frustration.rage_click`, `dead_click` and `error_click` log records with the clicked
 * element's `browser.css_selector`, `browser.tag_name`, `browser.page.x` and `.y`, and `url.full`,
 * timestamped with the first click:
 * - rage clicks repeat a click 3 to 7 times, each within 300 ms of the previous one, and carry
 *   `elastic.frustration.click_count`. The repeated clicks are `browser.user_action.click` records
 *   too
 * - dead clicks are clicks that fire no request
 * - error clicks are clicks followed by an uncaught exception within a second, or by the failure
 *   of the request they fired, and carry its `exception.type` and `exception.message`
 * - signals follow their causes, so they gather on a few elements of a few pages: slow responses
 *   get rage clicks (search of storefront-web, comments of media-portal-web), elements that don't
 *   react get dead clicks (images, prices, a sold-out size, a video poster), more often on mobile,
 *   and elements that throw or whose request fails get error clicks, retried a few times
 * - most sessions have none, about a quarter one or two, and a few 5 to 15 or more: a few users
 *   are far more impatient than the rest
 *
 * Journeys and leaving: checkout-web is a flow. Its sessions go through shipping, payment and the
 * confirmation in that order and end on the confirmation, and a step only leads to the next once its
 * button works (Continue to payment, Pay now): a buyer whose payment keeps failing never sees the
 * confirmation. Elsewhere, users who give up on a click that keeps failing may leave the site there
 * (add to cart of storefront-web, submitting a ticket in support-center-web), so the sessions that
 * hit an error are shorter and convert less than the others, as an impact analysis expects. A
 * session that leaves early ends before the time it is generated for.
 *
 * Web vital attribution (written with `includeRawAttribution`), as web-vitals reports it:
 * - LCP: the element, the image it paints (`url`) and its four phases, which add up to the LCP:
 *   time to first byte, resource load delay, resource load duration and element render delay. The
 *   phases follow the image's own resource timing, and the LCP never comes before the image has
 *   arrived. The lead images of media-portal-web's front page and video page are only found once
 *   the scripts run, so their resource load delay is long: the first thing to fix
 * - INP: the element of the interaction, whether by pointer or keyboard, its load state, and its
 *   input delay, processing and presentation delay. INP is the slowest interaction: elements with a
 *   heavy handler make it worse (the search box of storefront-web, the address autocomplete of
 *   checkout-web, the ticket editor of support-center-web)
 * - CLS: the element that shifts the most on each page (ad slots, a late promo strip or reviews
 *   summary, the card form's iframe), and the share of the CLS it caused
 *
 * Feature flags (`featureFlags`, on by default): OTel `feature_flag.evaluation` events
 * (`feature_flag.key`, `.provider.name`, `.result.variant`, `.result.value`, `.result.reason` and
 * `.context.id`), one per flag on every full page load, with the session's attributes. Variants
 * are drawn for the signed-in user, who keeps them across sessions, or for the session. Each variant
 * changes what it changes:
 * - storefront-web `recommendations-ml-ranking`: `ml-ranked` loads a heavier bundle and responds
 *   slower; `checkout-button-color` changes nothing
 * - checkout-web `express-checkout`: `on` (30%) loads a wallet SDK whose session sometimes expires on
 *   Pay now (`WalletSdkError`), and loads a little slower
 * - media-portal-web `hero-image-priority`: `high` makes LCP a quarter faster
 * - support-center-web `smart-reply-suggestions`: `on` (25%) types slower and throws on some submits
 * - elastic-co-web `pricing-page-layout` changes nothing
 *
 * Bots (`bots`, on by default): sessions of bots that run the pages' scripts, each a new session
 * with no user and no flags, from data centers (Ashburn, Council Bluffs, The Dalles, Boardman,
 * Dublin, Frankfurt):
 * - Googlebot's renderer, which EDOT Browser can't identify: one to three full page loads, a second
 *   or so each, no clicks
 * - headless Chrome (`browser.name: HeadlessChrome`): one or two page loads, under a second, no clicks
 * - AI agents in an ordinary desktop Chrome on Linux: a few pages and clicks, faster than a person,
 *   which only their behavior and location give away
 * - docs-web gets the most of them, then media-portal-web, storefront-web and elastic-co-web
 *
 * Versions, traffic and incidents:
 * - storefront-web runs 4.12.0 (a `ChunkLoadError` now and then on add to cart) and 4.13.0, whose
 *   add to cart throws reading `variant.sku` for a fifth of its users. checkout-web runs 2.3.1 and
 *   2.4.0, whose Continue to payment throws reading `address.postalCode` for a third of its users.
 *   Errors are worded the way each browser engine does
 * - storefront-web deploys 4.14.0 halfway through the run (`deploys`): from then on it runs 85% of
 *   the sessions, and the older tabs the rest. It fixes the size picker, brings the cart drawer's
 *   `ChunkLoadError` back (a regression of what 4.13.0 had fixed) and its search suggestions throw
 *   reading `thumbnailUrl` (a new error), so error groups appear, go and come back with the release
 * - every 6 hours, the mount error of checkout-web's payment script, rare otherwise, escalates for
 *   30 to 60 minutes on the payment page, as when a third party ships a bad build
 * - every 6 hours, media-portal-web loses 85% of its sessions for 10 to 25 minutes, as when a CDN
 *   purge serves HTML that doesn't load the SDK: a traffic drop
 * - traffic follows the day, peaking at 16:00 UTC with about a third of it at night, with the same
 *   number of sessions a day as without the curve
 * - every 3 hours, `POST /api/cart/items` of storefront-web and `POST /api/payment` of
 *   checkout-web are down for 10 to 25 minutes. Times come from the seed, the same in `--live` and
 *   in a backfill
 *
 * Scenario options:
 * - withSessionId (boolean, default: true): write `attributes.session.id`, with the tab ID
 *   and `session.start` that come with sessions. Set to false to match EDOT Browser 0.3.0 and
 *   earlier, which don't emit them (elastic/elastic-otel-rum-js#120 added them). The apps then
 *   report distro version 0.3.0 instead of 0.4.0.
 * - withPageRoute (boolean, default: true): write the route of the page as `attributes.url.template`
 *   on every log but the resource timings, like EDOT Browser does. storefront-web and
 *   media-portal-web tell their routes (`/products/{slug}`), as an app that calls `setPageRoute()`
 *   does. checkout-web and docs-web leave it to the SDK, which only turns ID-like segments into
 *   `{id}`, so the slugs of docs-web stay in its routes. support-center-web sets `pageRoute: false`,
 *   so its logs have no route. Set to false to match an SDK without page routes
 * - includeRawAttribution (boolean, default: false): write the web-vitals attribution as a JSON
 *   body on `browser.web_vital` events, like the instrumentation's experimental opt-in option
 * - customActions (boolean, default: false): record an `action.<name>` event, as an app that calls
 *   EDOT Browser's `addAction` does, after each click on an element with a `data-otel-action`
 *   attribute that works (e.g. `action.add-to-cart`, `action.pay`)
 * - environments (boolean, default: false): spread every app over the environments listed above
 *   instead of the single one. Staging and preview carry less traffic: use `scale` or a longer
 *   range for more data in them.
 * - geo (boolean, default: true): write the location of the visitors, and make their language, devices,
 *   hours and the speed of the app those of their country, as described above. Set to false to match
 *   data without GeoIP, which shows no countries
 * - geoFieldNames (ecs | otel, default: ecs): write the location as an Elasticsearch ingest pipeline
 *   with GeoIP does (`attributes.client.geo.*`), or as the `geoip` processor of an OTel Collector does
 *   (`resource.attributes.geo.country.iso_code`, `geo.region_name`, `geo.city_name` and so on)
 * - edgeCases (boolean, default: false): add the edge cases listed above. Use a `scale` of 3 for an
 *   hour, or run for several hours, to see all the stack traces of support-center-web.
 * - backendSpans (boolean, default: false): give each app a backend that continues the trace of its
 *   own requests, for the traces of the Network tab and of the session's requests. Most requests to
 *   the app's origin get a server span of `<app>-api` (e.g. `storefront-web-api`) in
 *   `traces-generic.otel-default`, with the request's `trace_id` and its span as the parent. About
 *   one request in five does not, as when the browser did not send the trace context; requests to
 *   other origins and requests with no response have none. The browser data is the same with or
 *   without it.
 * - replayRate (number from 0 to 1, default: 0): share of sessions recorded from the start. Which
 *   sessions record is decided by their `session.id`, as EDOT Browser does
 * - errorReplayRate (number from 0 to 1, default: 0): share of the other sessions that start
 *   recording at their first uncaught exception, with trigger `error`. Those with no exception
 *   have no replay
 * - replaySize (`light`, `typical` or `heavy`, default: `typical`): about 50 KB, 0.5 MB and 4 to 5 MB
 *   of uncompressed rrweb events per recorded session. Replay is about 10 times the bytes of the
 *   rest of the data: use `--workers` and a lower `replayRate` for volume runs
 * - sessionLength (`typical`, `long`, `marathon` or `day`, default: `typical`): 1 to 5 page views of
 *   seconds to a few minutes, 15 to 40 page views over mostly 15 to 40 minutes, 60 to 120 page views
 *   over mostly 30 minutes to 2 hours, or 500 to 700 page views over most of a day (with more events
 *   than the session page shows: use `--from=now-30h`, and no replay). Replay grows with it: a marathon session has about 4,000 to 14,000
 *   replay events at `light` and up to 8 times that at `heavy`. A session's replay is built in
 *   memory before it is written, and a `heavy` marathon session weighs 90 MB at the median and up to
 *   175 MB: use `light` or `typical` with long sessions, or fewer `--workers`. A session ends at the
 *   time it is generated for, so use a range longer than the session (`--from=now-3h` for marathon)
 * - ongoingSessions (boolean, default: false): start every session at the time it is generated for
 *   and write its events as they happen, instead of ending it there. With `--live`, a session then
 *   grows minute by minute for as long as it runs, like real traffic, instead of showing up whole
 *   when it ends. The run starts with the sessions in progress at `--from`: each run, and each
 *   worker, first simulates the sessions started up to 2, 3, 5 or 30 hours before it (`typical`,
 *   `long`, `marathon` or `day`) to find them, and keeps the ones in progress in memory
 * - signedInRate (number from 0 to 1, default: each app's share above): share of sessions with a
 *   signed-in user in every app. Users need sessions: with `withSessionId=false` there are none
 * - frustration (boolean, default: true): report rage, dead and error clicks, like EDOT Browser
 *   does by default. They need sessions too: with `withSessionId=false` there are none
 * - idleRequests (boolean, default: true): the tab of an expired session sends background requests
 *   with no session ID before the user returns, as EDOT Browser does, so no session claims them.
 *   Set to false when every request should belong to a session, e.g. to compare the session
 *   summaries with the raw events
 * - featureFlags (boolean, default: true): evaluate the apps' flags and give each variant its
 *   effect, as described above. Set to false for no flags and no effects
 * - bots (boolean, default: true): add the bots' sessions described above. Set to false for real
 *   users only
 * - deploys (boolean, default: true): deploy storefront-web 4.14.0 halfway through the run, or 30
 *   minutes after its start in live mode. Set to false to keep 4.12.0 and 4.13.0 throughout
 * - sessionSampleRate (number above 0, up to 1, default: 1): share of sessions the SDK keeps, like a
 *   session sample rate. The others write nothing, and those kept carry `session.sampling_rate`,
 *   from which Digital Experience counts the sessions they stand for. 1 writes no rate
 * - scale (number, default: 1): multiplies the number of sessions per minute of every app
 * - seed (string or number, default: the run's `from` in milliseconds): makes the data
 *   reproducible
 *
 * Run:
 *   node scripts/synthtrace digital_experience_browser --from=now-30m --to=now
 *   node scripts/synthtrace digital_experience_browser --live --scenarioOpts withSessionId=false
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts environments=true
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts geo=false
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts geoFieldNames=otel
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts edgeCases=true,scale=3
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts backendSpans=true
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts replayRate=0.3,errorReplayRate=0.5
 *   node scripts/synthtrace digital_experience_browser --from=now-3h --to=now --scenarioOpts replayRate=1,sessionLength=marathon,scale=0.05
 *   node scripts/synthtrace digital_experience_browser --live --scenarioOpts sessionLength=long,ongoingSessions=true
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts signedInRate=1
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts idleRequests=false
 *   node scripts/synthtrace digital_experience_browser --from=now-6h --to=now --scenarioOpts includeRawAttribution=true
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts bots=false,featureFlags=false,deploys=false
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts sessionSampleRate=0.25
 *   node scripts/synthtrace digital_experience_browser --from=now-1h --to=now --scenarioOpts customActions=true
 */

import type { Scenario } from '../cli/scenario';
import type { OtelDocument } from '../lib/otel/otel_synthtrace_es_client';
import { getSynthtraceEnvironment } from '../lib/utils/get_synthtrace_environment';
import { withClient } from '../lib/utils/with_client';
import {
  generateEdotBrowserSessions,
  parseDigitalExperienceScenarioOpts,
  SEED_LOG_HINT,
} from './helpers/digital_experience_apps';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);

const scenario: Scenario<OtelDocument> = async ({ scenarioOpts, logger, from, to, live }) => {
  const opts = parseDigitalExperienceScenarioOpts(scenarioOpts, from);
  logger.info(`Generating EDOT Browser data with ${JSON.stringify(opts)}; ${SEED_LOG_HINT}`);

  return {
    bootstrap: ({ otelEsClient }) => otelEsClient.installBrowserIndexTemplates(),
    generate: ({ range, clients: { otelEsClient } }) =>
      withClient(
        otelEsClient,
        generateEdotBrowserSessions(range, {
          ...opts,
          environment: ENVIRONMENT,
          from,
          // A live run has no end: its `to` is only where it starts streaming
          to: live ? undefined : to,
        })
      ),
  };
};

export default scenario;
