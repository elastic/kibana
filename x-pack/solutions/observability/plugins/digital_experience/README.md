# Digital Experience

Digital Experience app for Observability: real user monitoring of web applications, from two
sources:

- **EDOT Browser** (`otel`): OTel data in `logs-*.otel-*` / `traces-*.otel-*` with
  `telemetry.sdk.language: webjs`.
- **Classic RUM** (`classic`): the RUM agent's data in the APM indices. Stateful only, and only with
  the optional `apmDataAccess` plugin; serverless lists EDOT Browser applications only.

## Enabling it

The plugin is always installed, and the `digitalExperience.enabled` feature flag (fallback `false`)
controls whether users see it. With the flag off there is no navigation entry, the app is inaccessible,
the legacy User Experience stays, and the `/internal/digital_experience/*` routes answer 404 to
authorized requests with valid parameters (authorization and validation run first, so others still get
403 or 400; neither reads data). With it on, users who can access Digital Experience (Digital
Experience and APM privileges, with the ux plugin enabled) see it instead of the legacy User Experience
navigation entry; users without Digital Experience access keep whatever the legacy entry shows them,
which needs APM access. `/app/ux` stays reachable by URL.

The flag doesn't hide what the plugin registers at setup: the "Digital experience" feature and its
"Sessions" sub-feature are listed in Roles and in Spaces feature visibility, whatever the flag.
Serverless Logs Essentials hides the feature (`xpack.features.overrides`), as that tier has no APM.

- **Serverless and Elastic Cloud Hosted:** a LaunchDarkly rule on `digitalExperience.enabled`, per project or deployment.
- **On-prem and local:** set `feature_flags.overrides: { digitalExperience.enabled: true }` in `kibana.yml`.
- **Kill switch:** turn the flag off. It takes effect on the next page load and on the next API request.
- **GA:** the flag goes away.

`xpack.digital_experience.enabled` is deprecated and ignored; Kibana logs a warning when it is set.

## Browser error fingerprinting

The Errors tab and new error group spike rules group browser exceptions at query time in ES|QL.
No ingest pipeline, session summaries, new index or backfill is required.

The group key is the SHA-256 of the exception type, a `|` separator and the normalized stack
frames. If stripping the header leaves no stack body, the normalized message replaces the frames.
If a nonempty body reduces to positions alone, only the type contributes to the key. Source maps
aren't applied, so renamed minified functions can still split a bug across builds.

Both queries also accept a precomputed `attributes.browser.error.fingerprint` when it is nonempty
and `attributes.browser.error.fingerprint_version` is `1`. Producers must use the same rules as
`common/js_error_fingerprint.ts`. Missing, empty or differently versioned keys fall back to ES|QL.
Stored and computed keys are grouped together before counting errors and selecting examples.

### Investigating browser errors

The Errors tab compares the selected range with the immediately preceding range of equal length,
using the same environment, filters and KQL. **From 0** means no occurrences in that previous window,
not necessarily the first occurrence ever. The Overview keeps its lighter current-period query.

- The timeline, group count and occurrence shares include all errors, even when the table lists
  only the 100 most frequent groups. Hover or focus a group to see its contribution to the timeline.
- Affected sessions estimates distinct nonempty session IDs from exception events. A session can
  encounter multiple error groups, so adding the per-group counts can overstate the total.
  The affected percentage uses sessions observed on matching navigation or error events, not all
  users or saved session summaries.
- The JS error rate is occurrences per 100 page views, not a percentage of users. Both periods
  use navigation events unless neither has any, in which case both use navigation timing events.
  A period without views from the chosen source has no rate.
- Version markers indicate when a version first appeared in the two windows, not a deployment.
  The first observation provides a baseline if there is no earlier version history.
- **Group overview** compares the top versions and browsers against page views. A highlighted
  segment has at least twice its traffic share in errors and a gap of at least 10 percentage
  points, with at least 20 errors in the group and 10 errors and 100 page views in the segment.
  This is a correlation, not a diagnosis. **Copy group link** pins the time window and selection.
- **Occurrences** loads one example at a time and remembers it when switching tabs. First,
  previous, next and latest stay within the selected group and range. Up to eight earlier clicks,
  navigations, HTTP client spans and errors provide context. Resource timings are excluded.
  Trace actions require a trace ID and access to APM or Discover. When a recording covers the error, opening the
  replay starts up to five seconds before it. Neither grouping nor playback requires a session
  summary; following a session link to the full journey does.

## Recommended alert rules

With Universal Alerting enabled and permission to manage rules, open an application's empty
**Alerts** tab, or choose **Set up recommended alerts** (bell) on an EDOT application row.
Review the thresholds, select routing tags for existing action policies, then create the selected
rules together. Each is a separate Universal Alerting rule. If some fail, retry only those rules.

- Browser: p75 LCP and INP, JavaScript exceptions per page view, and a session-count floor.
- Mobile: native crash-free sessions and Android ANR rate, or hang rate for iOS-only apps.

The preview uses the same local index patterns as the rules, even when the space includes remote
clusters. It estimates alert starts from seven days of complete, non-overlapping 15-minute windows.
Consecutive breaches count once. Live rules run every five minutes, so counts can differ.
With samples on every day and at least 80% of windows eligible, the vital thresholds can increase
to the rounded-up p99 of window p75s. Traffic uses half the p10 of session counts, rounded down.
Empty windows count as zero for the p10 but do not count toward the history requirement.
Traffic starts unchecked if history is insufficient or the floor would be below five sessions.
Other signals keep their template thresholds. Saved thresholds do not adapt automatically.

After setup, choose **Recommendations** next to **Create alert**. The count is the number of
recommended signals without an enabled application-wide rule for the selected environment.
An all-environments rule evaluates the combined traffic, so it does not replace a per-environment rule.
Narrowing a rule's query to a page in Universal Alerting leaves the application-wide signal uncovered.
If a matching rule is disabled, **Review rule** opens it in Universal Alerting instead of offering
to create a duplicate. When all signals are covered, the button has no count. Active alerts
and breach frequency do not affect coverage. If the space has more than 1,000 DEX rules, the list
is incomplete and recommendations are unavailable.

DEX loads history to preview missing rules or identify mobile platforms when the selected time
range has no platform data. If the last seven days also have no platform data, DEX checks only
crash-free sessions and reports that platform coverage is unknown.

## Browser release regressions

From the **Alerts** menu, select **Release regression** and choose p75 LCP, INP, CLS or
JavaScript errors per page load to open the prefilled ES|QL form. One rule follows new releases
of the application.
It checks each environment independently, even when all environments are selected.
Overview filters don't apply. A regression rule doesn't replace a fixed-threshold recommendation.

Every 15 minutes, the rule orders `service.version` values by first sighting in 31 days of
local EDOT logs and traces. It dates a version from the first event of the kind it measures
(a web vital for LCP, INP and CLS; an exception or a page load for JavaScript errors).
A version counts as a release once it has at least 50 such events (the release threshold), so a
preview deploy or a local build that sends only a few events is neither the newest release nor the
predecessor of one. A build that sends 50 or more such events counts as a release. The newest
release must have appeared within the last 24 hours. While a newer
version is still below the release threshold, the previous release stays the newest.
The rule compares that day's measurements with the immediate predecessor's over the same 24 hours.
Both versions also need at least 50 recorded sessions that reported the measurement (the sample
floor), and a nonzero baseline. The sample floor counts recorded sessions, not the sessions they
stand for under sampling, so an application that records 10% of its sessions needs about ten
times the traffic to qualify.

Limits to know before relying on the rule:

- **Staged rollouts.** The 24-hour window starts at a release's first sighting. A release whose
  traffic arrives more than 24 hours after its first session is never evaluated.
- **Fixed floors.** Neither 50 is an input: the release threshold counts events and the sample
  floor counts recorded sessions. To lower them for a low-traffic or heavily sampled application,
  edit both `50` literals in the ES|QL form (`sightings >= 50` and `samples >= 50`), knowing that
  smaller samples make the alert noisier. Lowering only the sample floor still ignores releases
  with fewer than 50 events.
- **Query cost.** Each metric is its own rule, and each one rescans the 31 days of first sightings
  every 15 minutes. Start with the metrics you act on, for example LCP and JavaScript errors.

The default threshold is a **20% relative increase**, inclusive. For example, p75 LCP rising
from 2,000 ms to 2,400 ms qualifies. The reason names both versions and values and links to
the Overview for the measurement window. Missing measurements hold an active alert open.
A valid non-breach, a newer release or the end of the 24-hour rollout window retires the
alert. The query retains up to 200 versions per environment for pair identification.

## Mobile applications

EDOT Android and EDOT iOS applications (and React Native apps, which run on both) are listed with
the others. They ship with the rest of Digital Experience, behind `digitalExperience.enabled` only,
on serverless and stateful.

- **Source and type:** `source` is the data model, `otel` or `classic`. Mobile applications
  are OpenTelemetry only, so they are `otel`; what sets them apart is their `applicationType`,
  `mobile` (`web` for EDOT Browser and Classic RUM), and their `platforms` (`android`, `ios`).
- **Identity:** the Elastic distribution (`resource.attributes.telemetry.distro.name: elastic`) on a
  mobile resource `os.name`: `Android`, `iOS` or `iPadOS`, over `traces-*.otel-*,logs-*.otel-*`. The
  same rule, `mobileSelector` in `common/mobile/selector.ts`, as the mobile session summaries, the
  alert rules and the backend spans. Not `telemetry.sdk.name`, which is the upstream one now
  (elastic/rum-dev#106, #117), so an SDK that sends the old name without the distribution is not
  read. Not `os.type`, which can't tell the platforms apart (Android sends `linux`, iOS
  `darwin`), nor `telemetry.sdk.language`, which is `java` for EDOT Android and backend Java alike.
  EDOT Browser is the Elastic distribution too and reports the device's OS, e.g. `iOS` on an
  iPhone, so its documents (`telemetry.sdk.language: webjs`) are left out.
- **Platform:** `android` for `os.name: Android`, `ios` otherwise.
- **Key:** one application per `service.name`, as obs-execution#645 has it: a React Native app is
  one row, with the platforms it reported on (`VALUES(platform)`).
- **Framework:** React Native will be marked by `elastic.app.framework.name`, pending the SDK team's
  review of the names; nothing reads it yet.
- **Row metrics** (ES|QL, `server/routes/applications/mobile/`): sessions (distinct `session.id`),
  users (distinct `app.installation.id`), crash-free sessions (share of sessions without a crash,
  with two decimals and its percentage-point change against the previous period), error rate
  (exceptions per session), last seen, and the latest release. The server returns rows by sessions,
  capped at 1,000; the table sorts them by ingest (see [Ingest](#ingest)) once it loads. Both the
  latest release query and the previous-period crash query filter on the listed `service.name`s
  through the request's Query DSL `terms` filter, so their ES|QL text is the same on every request.
- **Queries:** built with the `@elastic/esql` composer (`common/mobile/`: the fields and computed
  columns, the mobile documents, the filters, the KPIs and the Discover query; and
  `server/lib/mobile/queries.ts`) and run through the plugin's traced Elasticsearch client, one APM
  span per query, with typed rows (`transform: 'plain'`). Every query sets `unmapped_fields` to
  `nullify`: a field no index maps, e.g. `exception.type` on a cluster whose apps never threw, reads
  as `null` (and counts 0) instead of failing the query. Values from the request are named params;
  the Discover query, which takes no params, has them inlined by `inlineParams()`. Results must be
  complete (`allow_partial_results: false`), and periods are half-open, so a period and the one
  before it never share a document.
- **Releases:** the release is `service.version` as the SDKs send it: Android's `versionName` and
  iOS's short version, with the build (`versionCode`, `CFBundleVersion`) in `app.build_id`. It isn't
  rewritten at query time; a version that carries its build would need fixing in the SDK or at
  ingest. The latest release is each application's highest release in the last 24 hours of the time
  range, on any platform, whatever its session count, compared as versions so `2.10.0` is after
  `2.9.0` and `1.10` after `1.9` (`server/lib/mobile/queries.ts`, one row per application, so no
  row limit drops one). Only plain releases are compared (`RELEASE_VERSION_PATTERN`: dot-separated
  numbers without leading zeros, within the bounds of Elasticsearch's `VersionEncoder`: at most 32
  numbers, the first three up to 2^31 - 1 and the others under 128 digits, as `TO_VERSION` fails
  the query or nulls its rows past them): the `version` type sorts any other string after all of
  them, so
  a pre-release, a build suffix or a debug build (`3.0.0-beta`, `1.2.3+45`, `debug`, `v2.1.0`)
  would otherwise override the rollout. Empty versions are ignored. An application without a plain
  release falls back to the release that first showed up last, and among releases that first
  showed up at the same time, the highest as text, so the same data always gives the same release.
  The pattern is matched in ES|QL rather than with the `semver` package in Kibana: the release is
  picked in the same query, one row per application, before ES|QL's row cap, and
  `1.2`-style iOS versions, which strict SemVer rejects, still count.
- **Applications list:** Web and Mobile tabs (`applicationType` in the URL), each with its count,
  shown when both have data, when the mobile search failed, when no readable mobile data matched
  with partial access, or when the URL picks the kind without data (e.g. the mobile setup docs on
  web data alone, with a tab back); otherwise the list shows the only kind there is, so going back
  from a mobile application never opens an empty Web tab. The Mobile tab has its own table (the
  name with a badge per platform, from `@kbn/custom-icons`, latest release, sessions, users,
  crash-free sessions with two decimals, error rate with two decimals, last seen; Users,
  Crash-free sessions and Error rate explain themselves in a header tooltip), a Platform filter
  (`platformFilter`: Android or iOS) and,
  without mobile data, links to the EDOT Android and iOS docs. Each tab's filter applies only on
  its tab: picking a tab clears the other's, and one that arrives in a URL is ignored for the other
  tab's rows, count and links. A failed or partial mobile search is reported in
  `mobileAvailability`, apart from the sources. The summary, page loads chart, source filter and
  column selector are the Web tab's. The environment picker lists both environment fields and
  "Not defined", as the filters define it: APM's sentinel, or neither field indexed (an indexed
  `""` is a value).
- **Application page** (`/{serviceName}?source=otel&applicationType=mobile`), all platforms:
  `ApplicationPage` stays the route's page and hands a mobile application to
  `MobileApplicationPage` (web ones keep the EDOT Browser and Classic RUM page). That page owns its
  header, as the Session page does: the title, a badge per platform the application reported on,
  Share, the Overview tab, and **Open in Discover**, which opens the application's
  mobile events with the URL's filters, newest first, built in the browser from the URL
  (`use_mobile_discover_href.ts`, `common/mobile/discover.ts`). Discover filters each event by its
  own network and country, where the page filters a session by its last ones, so with either
  filter set the action says so in its tooltip. It fetches the KPIs
  (`use_mobile_kpis.ts`) for the header's badges and the Overview, and remounts per application, so
  none shows another's badges, options or KPIs while loading. Any other tab's URL is replaced by
  the Overview's.
- **Mobile Overview and Crashes:** the responsive web toolbar prioritizes active filters as space
  narrows. **All filters** opens a single panel with all six mobile filters. Counts reflect
  sessions on Overview and the selected event type on Crashes.
  In push mode, Environment and Views move into the panel, which stays open across tabs and reloads.
- **Mobile KQL:** the bar (the web Overview's `OverviewSearchBar`, with a `KuerySource`) queries the
  data the tab reads: the session summaries on the Overview, the crash and freeze group summaries
  on the Crashes tab, the request spans on the Network tab, and suggests their fields through an
  ad hoc data view. As they have different fields, each tab keeps its own query
  (`use_mobile_kuery.ts`): the Overview the same `kuery` URL param as the web Overview's, the
  Crashes tab `crashesKuery`, the Network tab `networkKuery`, so none reaches another; the locator
  and the tabs' links keep them all. They are validated and translated the same way
  (`kueryToQuery`, a 400 for a query that does not parse), and the summary scopes
  (`mobileSummariesScopeQuery`, `mobileCrashGroupsScopeQuery`) apply them as they do the filters:
  not to an application's environments, platforms or crash history; the Network tab's reads apply
  it with the time range. Every Network read (tables, filters, Lens trends and Open in Discover)
  runs it as ES|QL `KQL()` right after `FROM`, on the same span fields; the Overview's and Crashes tab's Open in
  Discover, which read the events rather than the summaries, don't, and their tooltip says so. Create
  alert applies no tab's query: the Alerts menu warns about it, as `toMobileAlertScope` passes it.
- **Mobile filters:** quick filters apply inclusions and exclusions immediately. The panel offers
  search, sorting and selected-only mode. Push mode supports auto-apply; overlay requires Apply.
  Country explains the GeoIP requirement when no session has a country. Remove individual
  selections (including Environment) using the pills. **Clear filters** keeps the environment
  and the KQL query. The empty state's **Clear filters**
  removes all three. The filters are in the URL, so a
  reload or a shared link keeps them; the router drops a `mobileFilters` param the mobile routes
  reject (`filtersParamRt` in `public/utils/filters_param_rt.ts`, with `mobileFiltersParam`).
  Below, the
  **Health summary**: its title, a **Compare to the previous period** toggle (`compare=true` in the
  URL, so a reload or Share keeps it) and the KPI tiles in two rows of four (sessions, users, crash
  rate, crash-free sessions, crash-free users, error rate, average cold start, average warm start;
  see **Crash rate and crash-free shares** and **App start** below), then the **Release health**,
  **Stability** and **Performance** sections. The sections of the sibling issues (users, views)
  join the page as those issues fill them, rather than showing placeholders. Every KPI uses
  `ComparedKpiPanel`: the current value and a tooltip with the calculation and, with Compare on, its
  change against the previous period of equal length and the previous value. Crash rate, crash-free
  sessions and crash-free users show with two decimals (`formatPrecisePercent`, e.g. `99.50%`), as
  a move from `99.9%` to `99.2%` is a real regression that one decimal hides, and compare in
  percentage points (`pp`). The error rate shows with two decimals in the user's number locale
  (`formatErrorRate`), as in the release table and its chart. A relative change shows one decimal at
  most (`+3.9%`), whatever the percent pattern. A change's sign and color follow the rounded value
  shown, so one that rounds to 0 reads `0%` with a neutral badge. A warning shows when the user
  can't read every OTel index, as the counts may then miss data. Without mobile data it links to
  the EDOT Android and iOS setup docs, unless the user can't read every OTel index: then it says
  nothing matched in the indices they can read and asks them to check their access, on this page
  and on the list's Mobile tab. With a filter set (the environment or a mobile filter) and full
  access, it says no data matches the filters instead of linking to the setup docs. Both prompts
  then offer **Clear filters**, which removes them all in one history entry, and the list keeps its
  "Show all environments" action.
- **Route:** `GET /internal/digital_experience/mobile_applications/{serviceName}/kpis`, with the
  optional `filters`. It also lists the application's platforms and environments; the pickers'
  options come from the `filter_options` route.
- **Release health** (`mobile_overview/release_health/`), below the KPI tiles and only when it
  shows: a table of sessions, users, crash rate, error rate (exceptions per session, as the KPI
  tile) and freeze rate (see **Stability**) per release, the crash and error rates by release over time side by side, the release
  adoption (sessions per release, stacked) full width below, each chart marking where a release
  first appears. Releases are grouped as the **top 5 by sessions** in the range, and **Other** for
  the rest (last in the table, left out when nothing falls outside the top 5). With included
  releases in the release filter, those are the groups, each with its own row and series, and there
  is no "Other"; excluded ones only leave themselves out of the top 5 and "Other". A release needs **100 sessions** (`MIN_RELEASE_SESSIONS`) in the range for a
  crash, error or freeze rate: below it the table shows "Not enough data" and the rate charts leave the
  release out. Both rate charts also leave a gap for a time bucket with fewer than 10 sessions
  (`MIN_BUCKET_SESSIONS`), where one crash or exception would swing the rate from 0 to a spike; with
  no point left to draw, they say why. The charts' buckets line up with the user's time zone, as the
  other time charts': the route takes `timeZone` and sends it as the ES|QL request's `time_zone`,
  which `TBUCKET` follows (local midnight for days, weeks and months, local alignment for fixed
  intervals); the series counts sessions, crashed sessions and exceptions. Every release gets every
  bucket of the range: `TBUCKET` leaves out the empty ones, so a `size: 0` date histogram
  (`min_doc_count: 0`, `extended_bounds`, same time zone) lists them all, both of an hour repeated
  when clocks fall back included, and the route fills them with no sessions and no rates, so the
  charts never draw across them. A release **first appears** at the start of its first session
  summary in the selected environment and every filter but the release one, of any time
  (`mobileReleaseFirstSeenQuery` over `mobileReleaseHistoryScopeQuery`). A top release gets a marker when it first appears in the range, is numeric
  (`RELEASE_VERSION_PATTERN`, so `2024.12.1-beta` gets none), first appears more than
  `RELEASE_MARKER_MIN_GAP_MS` (24 hours) after the application's first summary (so not on its first
  day of data), and is above every numeric release that first appeared before it (so a `1.9.1`
  hotfix after `2.0` gets none). Releases first seen in the same bucket share one marker (e.g.
  `2.3.0, 2.2.1`, or `2.3.0 +2` for more). The section loads apart from the
  KPIs (`GET .../mobile_applications/{serviceName}/releases`, the KPI route's params and `timeZone`)
  and has its own error state with a retry; the toolbar's refresh reloads both. The route ranks the
  releases with their stats in one query (one more than the top 5, which tells whether any are left
  for "Other", whose stats a second query counts only then), then reads the series, capped at 10,000
  rows, and when each release first appeared; with included releases, all at once. Releases with
  equal sessions keep their order (the highest first) and their colours, which follow every
  release's rank, so a release keeps its colour when the page is filtered to it; the table's sort
  survives a reload.
  The table, in a bordered panel like the KPIs and charts, shows each release's share of the
  sessions (none with included releases, where it would be a share of those only), sorts by
  sessions, users, crash rate, error rate, freeze rate or cold start ("Other" stays last) and shows
  the rates with two decimals. Clicking a release adds it to the included releases of the release
  filter, or takes it out when it's in (`toggleFilterValue`), keeping the excluded ones; a release
  longer than `MAX_RELEASE_LENGTH`, which the URL and the routes reject, isn't clickable, as the
  release picker leaves it out, and with `FILTER_VALUE_CAP` (10) values in the filter, a release not
  in it isn't either, with a tooltip saying why. The release filter's button counts the values, and
  its list takes them off. Each chart has a one-line
  header (an `h3` and an info tip with the calculation), so all three plots line up, and a legend
  below it (hover a release to spotlight it, click to hide it); dragging over one narrows the time
  range. Session shares show one decimal at most (`formatKpiPercent`). The table also shows each
  release's average cold start (see **App start**).
- **Crash rate and crash-free shares** (`common/mobile/crash_rate.ts`,
  `mobile_overview/stability/`). A crash is an `app.crash` log event (or legacy `crash` from older
  EDOT iOS) that was not sent more than 24 hours after it happened (`NOT COALESCE(SENT_LATE,
  false)` from `common/mobile/crash_time.ts`, matching the Crashes tab and session summaries).
  The session summaries count a session as crashed when it has a native crash
  (`native_crash_count > 0`); the summaries task dates each crash at `CRASH_TIME` and attributes
  EDOT iOS PLCrashReporter reports to the `Version:` in the report (`reportRelease()`), so delayed
  reports land in the session and release that crashed rather than the relaunch that sent them.
  ANRs, hangs, handled `exception` events and fatal React Native JavaScript errors
  (`isJavascriptCrash()`: an `exception.type` ending in `JavascriptException` or
  `elastic.exception.source: javascript`) are not crashes, which the tooltips state explicitly; the
  Crashes tab still lists the JavaScript ones. A summary is one session and `app.installation_id`
  identifies a user, so a crash loop in one session or on one device counts once; shares are
  clamped to `[0, 1]` so they never exceed 100% or drop below
  0%. Below Release health, the **Stability** section draws the **Crash rate over time** from
  `GET .../mobile_applications/{serviceName}/crash_rate` (same params as `/releases` and
  `/app_starts`), leaving buckets below 10 sessions (`MIN_BUCKET_SESSIONS`) and empty buckets
  `null` so gaps are preserved and a single crash in a quiet bucket cannot flatten the zoomed axis,
  and showing `{crashed} of {total} sessions crashed` in the hover tooltip. Both the Stability
  crash rate chart and the Release health crash rate chart run their y-axis from 0 to the highest
  rate plus 10% (`crashRateYDomain`; `0%–1%` when nothing crashed) with two-decimal ticks, so
  sub-percent regressions stay legible instead of hugging the baseline of a `0%–100%` axis.
- **App start** (`common/mobile/app_starts.ts`). Our definition: the duration the SDK reports in
  the `elastic.app.start` log event (`attributes.elastic.app.start.duration`, in milliseconds), from
  the launch to the first frame. A **cold** start (`start.type: cold`) starts the app's process; a
  **warm** start (`warm`) brings back an app whose process was still running. The two differ by
  about 10×, so they are never averaged together. `hot` is reserved by the SDKs and left out, and
  so is a start without a type. Starts above **60 seconds** (`MAX_APP_START_MS`), or below 0, are
  left out too: a process started in the background (by a push, a background fetch or iOS prewarm)
  draws its first frame only when the user opens the app, and a few of those would pull an average
  far up. EDOT iOS doesn't flag prewarmed starts yet, so one that finishes under 60 seconds still
  counts; once it does, they are left out too. The session summaries hold each session's
  `app_start.cold` and `app_start.warm` `sum_ms` and `count`, so an average is `SUM(sum_ms) /
  SUM(count)` and a count `SUM(count)`, in the same `STATS` as the KPIs and the release stats, and
  per bucket in the App start trend. Every value comes with the starts it averages, shown in its
  tooltip. The **Health summary** tiles show the averages against the previous period (a rise is
  red, but a change under 2%, `NEGLIGIBLE_RELATIVE_CHANGE`, stays neutral, as on every compared
  KPI) and read "No data" when no start of the type counts in the readable data (older SDKs, EDOT
  React Native before its native SDKs send it, or logs the user can't read); while comparing, the
  tooltip still names the previous period's starts. The release table's **Avg. cold start** holds back a release under 100
  sessions, as its error rate, and shows a dash without cold starts. The **Performance** section
  (`mobile_overview/performance/`), below the stability, draws each average over time from
  `GET .../mobile_applications/{serviceName}/app_starts` (the releases route's params): every
  bucket of the range (the empty ones from the same date histogram, `getBucketTimestamps`), with a
  gap where a bucket had no starts and the count in its tooltip. It has its own error state with a
  retry, and the toolbar's refresh reloads it. Start and end points differ between tools, so these
  numbers won't match the Play Console's or Xcode Organizer's, and an SDK started late in the app's
  launch shortens cold starts or turns them into warm ones.
- **Request KPIs.** The Health summary also has the browser's **Failed HTTP requests** (the share of
  requests with a known outcome that failed, `SUM(http_failed_request_count) /
  SUM(http_request_count)`) and **Avg request latency** (`SUM(http_request_duration.sum_ms) /
  SUM(http_request_duration.count)`), each null without requests, compared with the previous period.
  Like every tile they read the session summaries, so a session that overlaps the range counts all
  of its requests. The summaries count requests as the Network tab classifies them (a 4xx or 5xx
  status, or no status with an error span status), each span once, so a retried export doesn't
  weigh twice: the counts by distinct `span.id`, and the duration from a second query of the batch
  (`mobileSessionRequestDurationQuery`, a `SessionsPlatform.supplementQueries` entry) that takes one
  duration per trace and span id before summing per session, and whose row per session joins the
  summary row by `service` and `session`; it reads only the client spans of the traces of the
  sessions the summary query returned, passed as a Query DSL `terms` filter so its statement does
  not grow with the batch, and a negative duration counts as none. Requests the SDKs
  mark as cancelled (`HTTP_CANCELLED_ERROR_TYPES`, empty until the marker is agreed) are left out.
  The tiles and the tab use the same definition, but needn't match: the tab counts each request at
  its own time. Mobile summaries stay at version 1 while the feature is in preview, so summaries
  written before a change to what a field means keep the old values until they're rebuilt; locally,
  reset the `digital-experience-sessions-mobile-*` indices, their template and the sessions task's
  state. Outside preview, such a change needs a version bump.
- **Network tab** (`mobile_network/`, `GET .../mobile_applications/{serviceName}/network`). Its
  tables and Lens trends read the app's HTTP client spans from the OTel traces, on the space's
  remote clusters too (`common/mobile/network.ts`). Each span is classified once
  (`classifyMobileHttpRequests`: the host and path are the SDK's `server.address` and `url.path`,
  else ES|QL `URI_PARTS` of `url.full`, with identifier segments as `/{id}` unless the SDK sends
  `url.template`) and deduped by trace and span id, so retried exports count once; spans without a
  span id are skipped. Only the endpoints parse each request's URL (`URI_PARTS` and the id pattern),
  the costliest step: the connections and trends skip it. The percentiles are ES|QL's `PERCENTILE`,
  over the deduped requests. Every page filter applies, and the tab's own KQL query (`networkKuery`)
  runs on the span fields as ES|QL `KQL()` in every read: the routes send the user's time zone
  (`dateFormat:tz`), which Lens and Discover also run it in, so a date without an offset means the
  same everywhere. Lens's and Discover's own time filters include the range's end, where the routes'
  don't: the trends leave out a span at the very end before grouping it per request, as the tables
  do, while Discover's link can list it. The filters list each value with its requests (`GET
  .../network/filter_options`, `mobileRequestFilterSource`): a request's own network and country,
  not its session's last ones. They read the request spans unclassified and count each value's
  distinct span ids (`COUNT_DISTINCT`, approximate past a few thousand) instead of grouping per
  trace and span id, which made them several times slower than the tables. The environment picker
  lists the environments of the range's request spans, whatever the filters and KQL query, as on the
  other tabs, from its own route (`GET .../network/environments`), so a filter or KQL change doesn't
  read them again. Long ranges read many spans, so once a request has loaded for 3 seconds
  (`SLOW_LOAD_DELAY_MS`) the tab says a slow load is expected; each new request starts it over. The
  header's Discover link reads the URL's range, every filter and the KQL query; it lists spans, so a
  span exported twice is listed twice, and leaves out those without a span id. A request whose trace
  has no backend spans still links to its own span in Discover, and an endpoint's slowest and
  slowest failed request open their trace in the same flyout as the browser's Network tab. Under
  cross-project search, trace links carry the space's `project_routing`.
  **Traces with backend spans, by request host** (`GET .../network/coverage`,
  `mobileHostTracesQuery`) counts the traces of the same requests, with every page filter and the
  KQL query, once per host, and how many have a backend span, as the browser's panel does
  (`countHostCoverage`). The traces come in one ES|QL query, which has no cursor to page with: up to
  `MOBILE_HOST_TRACES_ROWS` (9,999: one under ES|QL's cap of 10,000 rows, so that the row after
  them says there are more) trace and host pairs in the order of the trace id, the same
  traces on every read, and the panel says when there are more. Each cluster's traces are looked
  for in its own backend indices, leaving the app's own spans out of the count. The share is per
  trace: a trace with a backend span counts for every host it called. An app sends the trace context
  only to the hosts its SDK is set up for, so a host you do not own without backend spans is
  expected, and the hint names the app's trace context, not the browser's CORS. A failed count
  leaves the tables available. Reading the spans is interim: once requests are
  pre-aggregated at ingestion time the queries in `network.ts` change and the response shape
  doesn't. A remote cluster's sample is enriched there; a miss counts as no backend spans only when
  every shard and cluster answered, and remote traces open in Discover on their cluster, never in
  APM.
- **Stability** (`common/mobile/freezes.ts`, `mobile_overview/stability/`), below the release
  health. Our definition of a **freeze**: a log whose `attributes.elastic.error.kind` is `anr` (an
  ANR, which EDOT Android reports when the main thread doesn't respond within the system's
  timeout) or `hang` (which EDOT iOS reports when the main thread is blocked for longer than the
  SDK's threshold, so the threshold decides how many there are). The kind is read with
  `TO_STRING`, as any stream can map it as another type. A freeze isn't a crash: crashes are the
  `app.crash` events, so freezes stay out of the crash groups (and of the crash rate, #64), and get
  groups of their own. The
  error rate counts `exception.type`, not the kind, so a freeze counts in it only when it carries
  an exception type; its definition is #103's. Below the **Crash rate over time**, the section
  draws two charts side by side, the ANRs and the hangs per bucket, each with its total in the
  range in its header; a chart without freezes of its kind stays, with its own empty message. The
  crash rate and the freezes each have their own loading and error state with a retry, so one
  failing request leaves the other's charts in place. The freeze charts come from
  `GET .../mobile_applications/{serviceName}/freezes` (the releases route's params), which reads
  the logs only, with an `exists` filter on the kind so Lucene skips the other logs, and answers
  every bucket of the range and the totals. The empty-buckets search starts with the freezes'
  query but is awaited only when there are freezes: without any, the route returns no points
  without waiting for it, nor failing with it. No EDOT SDK reports freezes yet, so only synthtrace
  (`digital_experience_mobile_native`) shows them today. Below them, the **freeze rates**, from
  `GET .../mobile_applications/{serviceName}/freeze_rates` (the same params), with their own
  loading and error state. For Android, the **user-perceived ANR rate**: the share of Android
  users (non-empty `app.installation.id`) with an ANR the user could see, which leaves out those
  with `attributes.elastic.error.user_perceived: false` (proposed, e.g. a broadcast receiver's),
  and counts those without it. As Google Play's, it's per day in the user's time zone, for ranges
  of two days or more: the chart draws the days with at least 10 Android users (`MIN_DAY_USERS`),
  and the tile averages those wholly in the range (`completeDaysOf`: from the range start to the
  local midnight of its end's day, as a day lasts 23 or 25 hours when the clocks change), so a
  quiet or partial first or last day can't swing it. Shorter ranges get one rate over the range,
  "Not enough data" below 20 users (`MIN_RANGE_USERS`), and the daily chart says so.
  The tile turns red above Google Play's 0.47% threshold, which the chart draws as a dashed line,
  and reads "Not enough data" without a day to average. Next to the chart, the **ANR rate by
  Android device**: the 10 device models (`device.model.name`, or `device.model.identifier` where
  it's empty) with the most users, which its tooltip says, so a niche model isn't listed however
  high its rate; 5 per page, sortable by rate, red above Google Play's 8% for a single phone model.
  Over two days or more, each model's rate is the average over its days wholly in the range with
  `MIN_DAY_USERS`, as Google Play's, and its users and users with an ANR average those same days
  (every day without one); shorter ranges get the share over the range, "Not enough data" below
  `MIN_RANGE_USERS`. For iOS, the shares of **users and sessions with a
  hang** over the range (sessions case-insensitive, as the crash rate's), "Not enough data" below
  `MIN_RANGE_USERS` users or `MIN_RANGE_SESSIONS` (100) sessions, with no reference line:
  Apple publishes none, and how many hangs EDOT iOS reports depends on the threshold the app
  configures. An SDK that doesn't detect freezes would read 0%, so each platform's rates need the
  application to have reported a freeze of its kind (in the environment, whatever the page
  filters) in a
  session running in the 30 days before the range's end (`FREEZE_REPORTS_LOOKBACK_MS`,
  `getMobileFreezeReports`), however long the range: without
  one, the route answers no ANR rate, points or devices, or no hang rates, and the panel says the
  SDK may not detect them. The route reads those reports first, so it skips the device and hang
  duration queries of a platform without them, and reads its users over the range only. A platform without users or sessions has no tiles; without either, the
  panel is left out. With iOS users, the
  **hang durations** chart bins the hangs that carry `attributes.elastic.error.duration` (under 1
  s, 1 to 2 s, 2 to 5 s, 5 s and over), from the logs only, and its tooltip lists the
  `elastic.error.threshold` values they were reported with, as a lower threshold reports more,
  shorter hangs. Both attributes are proposed to the SDKs and read with `TO_DOUBLE`. The release
  table's **Freeze rate** is the share of a release's sessions (case-insensitive) with an ANR or a
  hang, on the platforms whose SDK reported a freeze of their kind as above. The route reads those
  reports first, then the release stats count the sessions with each reported kind
  (`freezeSessionStats`), and the sessions of its platform only when one kind is reported: a
  filtered aggregation over every document cost about 2 seconds of 6 on 3 days of synthtrace data.
  `reportedFreezeSessions` picks the sessions of the reported platforms, so an Android release of an
  application whose iOS SDK reports hangs isn't a confident 0%. The reports are of the application,
  not of each release, so a release on an older SDK that doesn't detect freezes reads 0%, as the
  column's tooltip says. Unlike
  Google Play's ANR rate, it counts sessions rather than daily users, and every ANR, seen by the
  user or not. A release with no session on such a platform reads "—" (`freezesReported`), and one
  with fewer than 100 of them "Not enough data". If the freeze-report lookup fails, the route logs it
  and the releases keep their other columns, with `freezesReported: null` and no freeze rate. The crash
  group routes take `kind=freezes` (`CRASH_GROUP_KINDS`; crashes by default) to group the freezes
  instead, fingerprinted as crashes are: an ANR by its JVM frames, line numbers aside, and a hang by
  its main thread's frames without their load addresses: an unsymbolicated frame keeps its offset
  into the image, a symbolicated one its symbol without the offset into it (the `hang` rule of
  `CRASH_FRAME_RULES`), which an ingest-time fingerprint must apply too. As a freeze's message only
  says how long it lasted, a freeze group's row reads its `topFrame`, the first of those frames
  (`TOP_FRAME_RULE`), under its type, and its latest message on hover. A freeze is sent as it
  happens, so it's dated at its `@timestamp` and never sent late. The Crashes tab's **Crashes / ANRs
  and hangs** toggle picks the kind, kept in the URL as `crashKind=freezes` on the application's
  route, and in the links between its tabs, so the page's Discover link lists what the tab does
  and the tab still groups freezes on the way back; switching closes the open group. The tab, table, flyout and timeline take their
  wording from the kind (`mobile_crashes/crash_kind_labels.ts`), so freezes are never called
  crashes. A
  freeze's detail adds the latest freeze's duration, threshold and whether it killed the app
  (`elastic.error.fatal`, proposed to the SDKs and read with `TO_BOOLEAN`).

## Cross-cluster search

Large deployments keep their data in one cluster per region and look at it from a central Kibana.
Digital Experience can search the remote clusters of the cluster Kibana is connected to, with
cross-cluster search (CCS), besides its own.

**Setting it up.** Someone with the **Remote clusters** sub-feature privilege ("Choose the remote
clusters to search", part of **All** and taken off in a custom role, in any space, as the choice is
the space's) opens the header menu of the Applications list or an application ("Remote clusters"), and either searches every remote cluster
(a wildcard, so clusters added later are included) or selects some. The choice is saved per space
(`digital-experience-settings`, one object per space, read with the Digital Experience privileges;
`GET` and `PUT /internal/digital_experience/settings`). The remote clusters to pick from are
`GET _remote/info`'s, read as the internal user, and a selected cluster that was removed is marked
in the picker. Nothing is searched but this cluster until a space chooses.

**What is searched.** `common/indices.ts` resolves every index expression the views read
(`DigitalExperienceIndices`): this cluster's patterns first, then the same pattern on each remote
cluster (`logs-*.otel-*,eu-west:logs-*.otel-*`, or `*:` for all). Routes get them from
`getIndices(context.core)` (`toApplicationSearch` fills them for the application tabs), and the
browser from `useIndices()`, which reads the same settings and applies the same rule, so a Lens
panel, a Discover link and a route read the same indices (the mobile views' Discover links
read this cluster alone). A selection is narrowed to the clusters this cluster still has before it is searched, because an alias that does not exist fails the whole
search (a wildcard that matches none does not). It is not narrowed to the connected ones:
Elasticsearch connects to a remote cluster when a search first needs it, and again after the
connection drops, so an idle cluster reads as not connected in `_remote/info` until it is searched.

- **Replay records** are left out of what counts what users did on every cluster:
  `-eu-west:logs-rum.replay.otel-*` names the cluster, as a local exclusion does not remove the
  remote copy.
- **Session summaries** are built by each cluster's own task (see [Sessions](#sessions)), which only
  reads its own raw events, and the views read the browser and mobile summaries on every selected
  cluster. A remote cluster needs Kibana with sessions turned on to have any. Under cross-project
  search the Sessions tab lists the linked projects' sessions with none built in this project.
- **Session detail and replay.** A session lives on one cluster. The summary is looked up across the
  selected clusters, the `_index` of the hit (`eu-west:digital-experience-sessions-browser-1-…`)
  names the cluster that owns it, and the session's events are read from that cluster only, the
  Discover link and the replay records too, so another cluster being down does not make a session
  partial. A session of this cluster's own reads this cluster alone. A lookup that finds no summary
  while a cluster was skipped fails, to be retried, and is not reported as "not found".
- **Links to the remote Kibana.** The summaries carry `kibana_url`, the public base URL of the
  Kibana that built them (`server.publicBaseUrl`; left out when it is not set), so the header of a
  session of another cluster has an "Open in <cluster>" item. The field was added without a
  `SESSIONS_VERSION` bump, as sessions have not shipped, so a summary has it once its session gets
  new events or the index is rebuilt. Older summaries have none, and their sessions have no such
  item until then. The link opens the default space of that Kibana: the summary does not carry the
  space the feature is used in over there. The field is mapped only once the index template is put
  again, which the task does when it rebuilds for a new version or finds the template missing, not
  when a new week's index is created: until then it lives in `_source` alone. The session detail
  and list read it from `_source`, so the missing mapping costs nothing, but an ES|QL read would
  find nothing.
- **Overview and usage read the events while remote clusters are searched.** Their summaries fast
  path rests on how far this cluster's summaries task reaches, which says nothing of a remote
  cluster's progress or retention (a remote with one day of retention would make the combined
  summaries query count only what every cluster holds), so the events of every cluster are read
  instead. The Applications and Sessions lists read the summaries of every cluster.
- **No Session Apdex while remote clusters are searched, web or mobile.** A score needs every
  session of the range, and this cluster can't tell how far a remote's summaries reach, so the
  score shows "—" rather than rate only part of them.
- **Scheduled scorecard reports follow the space's selection.** The workflow step reads the
  settings of the space it runs in as the workflow's user, so an emailed report covers the same
  remote clusters as that space's Reports tab, and under CPS the projects the space routes to.
- **Mobile applications.** Their views and the mobile rows of the Applications list read the mobile
  session summaries and crash group summaries of every selected cluster, of this version only, so
  a remote cluster on another summaries version shows nothing until it is rebuilt. The messages and
  frames of the crash groups listed are read from the selected clusters' logs by session id; a
  group's detail reads its latest crash and the events before it from the cluster that owns that
  crash alone, as the session detail does. With remote clusters or cross-project search there is no
  comparison with the previous period and no "New in" tag on a crash group: the summaries task's
  progress, which they rest on, says nothing of a remote cluster's.
- **Left on this cluster:** the summaries task and its source checks, the ingest estimate, the
  Discover links of the mobile views, and the backend spans counted for a request or session,
  which are read from the indices APM is configured with, so a request found on a remote cluster
  counts none.
- **Who sees the cluster names.** The remote clusters are read as the internal user, which sees
  them without the `monitor` privilege. Only users who can change the settings (the Remote
  clusters sub-feature privilege) are given the full list to pick from; users who only read are given the clusters
  selected, which the views search anyway, and none when every cluster is searched. The status of
  the clusters follows the same rule: with every cluster searched, users who only read see only
  the clusters their own search reached. Whether a cluster has session summaries is read from
  the browser summaries' pattern, so a remote on another mobile summaries version still reads as
  having them.
- **Privileges.** Users need what the docs name for cross-cluster search on each remote cluster:
  `read` on `logs-*.otel-*`, `traces-*.otel-*` and `digital-experience-sessions-*` as a remote index
  privilege (`remote_indices`) of their role.

**When a cluster is down.** Clusters need `skip_unavailable: true` (the default), so a search skips
a cluster that is down instead of failing: ES|QL answers with `is_partial: true`, and a search with
the cluster `skipped`. `GET /internal/digital_experience/settings/clusters` probes the selected
clusters as the user, and the callout under the header of the Applications list and the application
pages names the ones that are not connected ("Showing partial results"), the selected ones this
cluster no longer has, the ones that are connected but could not be searched (a role that cannot
read there), and the connected ones with no session summaries. Without the callout's data (the
probe fails), nothing is shown. The status is read only while remote clusters are searched.

## Pages

### Creating alert rules

On EDOT Browser and mobile applications, choose a template from the **Alerts** header menu
or use a card's bell to open the Universal Alerting ES|QL form directly. The template supplies
the application, supported filters, condition, recovery, schedule, tags and routing tags.
Review the query before saving. A web rule applies the Overview's KQL search on the Overview
and the Errors tab, as `WHERE KQL(...)` right after the application's conditions, and its
notification links open the view with the same search. The other tabs don't apply it, so a rule
from them doesn't either. A mobile search reads the session summaries' fields, which the rule's
events don't have, so a mobile rule can't apply it. Some filters cannot be applied either, and
the form warns about them.

**Manage rules** opens the full Universal Alerting Rules list. The application's **Alerts**
tab shows its own rules and active alerts. Read-only users can follow the link but cannot
create rules.

### Applications (`/`)

The monitored applications in the selected time range, served by
`GET /internal/digital_experience/applications`, which requires the Digital Experience and APM
privileges like the app.

- **Summary:** applications, ingest, sessions, page loads, JS errors per page load, failed HTTP
  requests and the applications with a poor Core Web Vital. Like the chart, it covers the selected environment and
  source; the search narrows only the table. The sessions are the total of the sessions that started
  in the range, over the EDOT Browser applications, so it shows a dash for Classic RUM, which has no
  sessions, and when the EDOT Browser source failed. It adds up to the same total as the sessions in
  the chart.
- **Sessions states:** as EDOT Browser applications are read from the sessions index only, a callout
  above the summary says when it can't answer for the whole range, unless only Classic RUM is
  selected:
  - not set up: the app sets them up for any user who can (see
    [Enabling sessions](#enabling-sessions)), with a **Set up sessions** button to retry a failed
    setup; everyone else is told who sets them up; while they are set up, a message says so;
  - turned off: the summaries built so far are still listed, with a **Turn sessions on** button for
    users who manage sessions in all spaces, and whom to ask for everyone else;
  - being built, after they are set up or after an upgrade with a new `SESSIONS_VERSION`: applications
    and metrics may be missing or incomplete;
  - an API key that no longer works, a failing summaries task, or summaries that are behind: the
    Sessions tab's callouts;
  - a range that starts before the 30 days sessions are kept: the earliest date they cover;
  - no `read` on the sessions index: the partial data warning below.

  With no EDOT Browser application to list, the table says sessions aren't set up or are being
  built instead of pointing to the EDOT Browser docs, and it lists them again once they are.
- **Partial data:** when one source fails to load, a warning above the summary names it (the
  response lists it in `unavailableSources`). A source the user can only partly read is listed in
  `partiallyAvailableSources` and gets its own warning, as Elasticsearch skips the indices of a
  wildcard the user can't read instead of failing, so rows may be missing. The check resolves the
  index expression the source's search sends (exclusions included) as the internal user and as
  the user, which Elasticsearch limits to what they can access, keeps the names the user holds
  `read` on (`security.hasPrivileges`, as `view_index_metadata` also resolves names), and warns
  when the user reaches less data: indices, data streams (a backing index counts as its data
  stream) and alias targets.
  Unused defaults such as `apm-*` don't count, and a role narrower than the wildcard passes when it
  covers every existing index. EDOT Browser is checked on `digital-experience-sessions-browser-*`,
  the only index it reads, whatever the user can read in the raw OTel indices, as the sessions are
  summarized with the access of the user who enabled them. Classic RUM leaves out the EDOT wildcards
  of the default APM indices and the Agent Builder OTel indices, as in APM Diagnostics, and remote
  (CCS or CPS) patterns aren't checked. With security disabled, or if the check fails, no warning
  is shown. It doesn't name the indices, and document- or field-level security isn't reported.
- **Chart:** page loads over time, or the sessions that started, picked with a toggle whose choice
  is kept in local storage; drag over it to zoom into that range. Only EDOT Browser has sessions, so
  the toggle disables **Sessions**, and says why, when only Classic RUM is selected or the EDOT
  Browser source failed. The choice is kept until they are back, the chart showing page loads
  meanwhile.
- **Ingest over time:** beside the chart, the estimated ingest in the same buckets, stacked by the 10
  applications with the most and "Other" (see [Ingest](#ingest)).
- **Filters:** environment and source (kept in the URL), and a search on the name.
- **Table:** per application, its source, ingest, page loads, JS errors per page load, LCP / INP /
  CLS / FCP / TTFB p75 colored by rating (with the good / needs improvement / poor shares in the
  tooltip), JS errors, failed HTTP requests and when it was last seen. Ingest, which the table is
  sorted by, and page loads are always shown; a column selector, kept in local storage, hides FCP,
  TTFB and JS errors by default.
- **Empty states:** with no applications at all, a link to the EDOT Browser docs; with none in the
  selected environment, a button to show all environments.
- With all sources, a name with data in both shows its EDOT Browser row with a "+ Classic RUM" hint
  that switches the list to the Classic RUM rows.

**Where the EDOT Browser rows come from:** the sessions index only (see [Sessions](#sessions)), as
the current user, over session summaries instead of aggregating every raw event; the list never
reads `logs-*.otel-*` or `traces-*.otel-*` (only the separate ingest request does, see
[Ingest](#ingest)). Classic RUM reads its own indices. Two searches run at
once, one for the metrics and one for the p75 of the vitals (see
[Applications list performance](#applications-list-performance)).
Without sessions set up there is no index and so no EDOT Browser application, and a failing
sessions search leaves the source out like any other (`unavailableSources`); the sessions states
above say why rows are missing. The user needs `read` on `digital-experience-sessions-browser-*`,
which a `digital-experience-sessions-*` grant covers.

The counts (page loads, JS errors, HTTP requests, failed requests, web vital samples and their
ratings) are the sums of what each session counted with the same event names the raw search used,
and the environments are the sessions'. How they differ from aggregating the raw events, which the
list did before:

- **Time range:** a session that overlaps the range counts in full in the page loads, errors and
  requests, with its events outside the range, as its events can't be told apart. The sessions are
  those that started in the range, in the stat, the table and the chart alike, so they agree, where
  the Sessions tab counts every session that overlaps the range. The page loads chart puts a
  session's page loads at its start, in the same buckets, and leaves out the sessions that started
  before the range, so its shape differs and its total is a little lower than the table's.
- **Percentiles:** the p75 of a web vital is the p75 of the sessions' own p75s, as the summaries keep
  no samples. It is exact when a session has at most one sample of that vital, and higher than the
  p75 of the samples otherwise: on 3 hours of the synthtrace EDOT Browser data, with about seven
  samples of a vital per session, it was 2% to 8% higher for LCP, INP, FCP and TTFB and 3% to 18%
  higher for CLS. The sample counts and the good, needs improvement and poor shares are sums over the
  sessions, so they only differ by the events below. The Overview, whose figures need samples, still
  reads the raw events.
- **Freshness:** the sessions are about `frequency` and the sync delay (a minute) behind the events.
  While they are first built, or rebuilt for a new `SESSIONS_VERSION`, older sessions are missing.
- **Lookback:** sessions are kept for 30 days, so a range that starts earlier has no EDOT Browser
  data before then.
- **Access:** the sessions hold what the user who enabled them could read, not what the current user
  can read in the raw indices (see the security note under [Sessions](#sessions)).
- **Events without `session.id`:** the summaries skip them, so they are not counted. In the
  synthtrace data that is 8.7% of the HTTP requests and 3.8% of the exceptions (every page load and
  web vital carried one), so the JS errors and HTTP requests of the list are that much lower than
  from the raw events. An application that sends none is not listed.
- **Last seen:** the end of the application's latest session, which any event can extend.

Numbers, percents, dates and the chart's time zone follow the Advanced Settings.

#### Chart buckets and time zones

The page loads chart and the Overview trends bucket by the time zone of Advanced Settings
(`dateFormat:tz`, or the browser's for `Browser`). From 1 day up, the buckets are calendar days,
weeks or months, so they start at local midnight. Below that they are fixed intervals (up to 12
hours) that keep their local alignment across daylight saving changes; the bucket holding a change
is an hour shorter or longer. The first and last buckets, which cover only part of the selected
range, are shaded as partial data, as in Lens (`Endzones` from `@kbn/charts-plugin`, without
`isFullBin`): from the range's edges over the part of the edge buckets outside it, for bars and
for lines and areas, whose domain reaches the end of the last bucket. As every bucket is measured by the shortest one, a last bucket longer than that (a
31-day month after February, a day after a daylight saving change) may not be shaded.

Both routes take an optional `timeZone` (at most 64 characters; `UTC` when left out): a name
moment-timezone knows, or a `+HH:MM`/`-HH:MM` offset, which the browser sends when it can't name
its time zone. Anything else is a 400. The page sends the four `dateFormat:tz` names Elasticsearch
rejects (`EST`, `HST`, `MST`, `ROC`) as the zones they link to. They return the bucket interval and
the queried range next to the buckets: `pageLoadsOverTime.histogram` on the Applications route and
`overview.trendHistogram` on the Overview route.

#### Ingest

The RUM telemetry stored for each application in the range, not its own network traffic, served
by `GET /internal/digital_experience/applications/ingest` apart from the list, so the rows, summary
and page loads chart never wait for it. The page asks only for the shown tab's applications
(`applicationType`), as each source counts every document of the range. Nothing records stored
bytes per `service.name`, and data streams hold many applications, so it is an estimate:

- each application's documents per backing index in the range (EDOT Browser `webjs` documents,
  every Classic RUM agent document, the EDOT mobile documents), grouped by `_index` as
  `data_stream.dataset` and `namespace` read as `null` on EDOT data in ES|QL;
- times the average stored size of a document of the index's data stream, primaries only (the data
  set size, so searchable snapshots count): from `indices.stats` on stateful, which needs the
  **`monitor`** index privilege on the raw indices on top of `read`, and from `_metering/stats` as
  the secondary auth user on serverless;
- the chart names each source's 10 applications with the most and the 10 of both sources, so any
  source filter finds its 10 among them; the rest of each source is "Other".

Each index is asked for as a wildcard, which Elasticsearch resolves to the indices the user may
monitor, so an index they can't leaves out only itself. Applications without a size get a dash,
sort last, and the tooltips say why (no `monitor`, remote indices, which neither API reads, or a
failed search). Checked against exact per-application sizes on synthtrace data, shares were within
about one percentage point; applications with unusually large documents, or data streams shared with
backend services, drift more.

### Application details (`/{serviceName}?source=otel|classic`)

Opened from the list. The Overview of a Classic RUM application renders the Classic RUM dashboard
exposed by `@kbn/ux-plugin`. The Overview of an EDOT Browser application shows its page loads, load
time, JS errors and failed HTTP requests, its Core Web Vitals, and page loads and load time over
time, from `GET /internal/digital_experience/applications/{serviceName}/overview`. Without `source`,
the page shows the Classic RUM application.

The EDOT Browser Overview can be narrowed by environment, by **Browser**, **OS**, **Device**,
**Country** and **Page**, and by a KQL query, and shows its load time at a chosen percentile. All of
it is kept in the URL (`browser`, `os`, `device`, `country`, `pageUrl`, `percentile`, `kuery`).

- **Layout:** the KQL bar, the filter buttons and the date picker share one row. What the filters
  select shows as pills in the row below, each with a cross that removes its value, next to the
  button that clears them all.
- **Panel heights:** the Core Web Vitals and Trends panels are as tall as each other, and the two
  trend charts share the height of the Trends panel (at least 128px each), so it has no empty space
  under them.
- **The KQL bar expands:** while it has the focus it takes the whole row, over the filters and the
  date picker beside it (the row keeps its space for the bar, so nothing moves), and goes back to
  its place when the focus leaves.
- **A narrow window:** `useFittingCount` measures the toolbar and keeps selected facets first.
  When fewer than two quick controls fit beside the search and date picker, the filters move to
  their own row and fit there independently.
  A filter without a button is still in its pill, the count of **All filters** and the flyout, and
  its button is back when the window grows.
- **Filters:** browser, country, device, app version and OS show the first selection and the number
  of additional values. Quick changes apply immediately. **All filters** opens a single searchable
  flyout that also includes Page and URL contains. It starts closed and defaults to **Push** (360 px)
  on wide screens (EUI `xl` and up) and **Overlay** (560 px) otherwise. Saved mode and width take
  precedence. **Push** mode defaults to **Auto-apply**, which applies
  changes together 300 ms after the last edit or when the flyout is closed. Turn it off in the
  footer to use **Cancel** and **Apply filters** instead. The browser remembers this choice across
  tabs and reloads. The flyout stays open after applying, across reloads and when switching between Overview,
  Sessions, Errors, Network and the scorecard in the same browser tab. While open, it replaces the
  quick filters and **All filters** button. **Environment** and **Views** move above the flyout
  search and apply immediately. Applied pills and **Clear filters** stay on the page. Closing the
  flyout or switching to **Overlay** returns the controls to the toolbar. Only applied filters
  carry over, not drafts. **Overlay** always uses manual Apply, closes on Apply and never reopens automatically.
  The first two sections and those with active filters start expanded. The browser remembers
  subsequent layout changes separately for each app tab, across services. The
  flyout restores its scroll position per app tab for the current browser session. Searching opens
  matching sections temporarily; clearing the search restores the previous layout and position.
  The sort icon beside **Selected only** switches between **Most frequent**, **A–Z** and **Z–A**.
  Quick filters and the flyout share each filter's preferred sort order.
  With at least 480 px of content width, the flyout lists short browser, country, OS, device,
  HTTP method and status code values in two columns, ordered left to right. Long labels or
  unavailable selections keep the section in one column.
  **Selected only** and the search text are temporary. Each filter lists its ten most
  used values with their page loads in the time range, environment and the other selected filters,
  but not its own selection, so its other values stay selectable. Selected values are also counted
  independently so they remain visible outside the top ten. An explicit zero warns that the
  selection has no matches without removing it. A pinned filter without values,
  e.g. the country when the collector does no GeoIP processing, is hidden unless it is selected.
  A click on a row of the breakdowns or the top pages filters the Overview by it, or takes the
  filter off when it is selected already; the arrow of a browser or system opens its sessions
  instead.
- **App version and URL contains:** the version is `service.version` of the resource (or of the
  event). **URL contains** has no list: the text is written in the flyout and matches part of the
  page URL, whatever its case (`*` and `?` in it are the text itself). The Errors tab supports
  the page route, but not **URL contains**.
- **Several values, and exclusions:** a filter takes up to ten values, each included or excluded,
  and the other values are disabled once it has ten. The included values keep the documents with any
  of them and the excluded values leave out those with any of them. The filters are one `filters`
  param: Kibana filters (`Filter[]` from `@kbn/es-query`), as rison, a `phrase` or `phrases` filter
  per field with `meta.negate` for the values to leave out, e.g.
  `filters=!((meta:(key:browser,negate:!f,params:!(Chrome,Safari),type:phrases)),(meta:(key:browser,negate:!t,params:(query:Firefox),type:phrase)))`
  (`common/overview_filters_param.ts`). The routes read `meta` only, never a query a client wrote,
  and answer a param they would have to repair, e.g. one with more than ten values or a repeated
  one, with a 400, so a request gets the filters it asked for.
- **Saved views:** **Views** lists the views of the space, each a name with the filters, KQL query and
  percentile, and optionally the time range; applying one replaces them in one step. Everyone who
  can read the app sees the views of the space and applies them. Saving, saving again and deleting
  need `all` (the `manage` API and `save` UI privileges, and the saved object privilege for the
  `digital-experience-view` type). A view belongs to the space, not to an application, and the space
  holds up to 100 across web Overview, Sessions, Errors, Network, mobile Overview and mobile Crashes.
  Names are unique within each tab. Mobile views restore the shared mobile filters, the current
  tab's KQL and optionally the time range, leaving Environment and the other tab's query untouched.
  Crashes views also restore Crashes versus Freezes and close any open group.
  The routes are `GET`, `POST`, `PUT` and `DELETE`
  `/internal/digital_experience/views`.
- **Sharing:** the **Share** action in an application's header opens Kibana's Share modal on the
  page the URL shows, any tab. The page is named by the app's locator (`DIGITAL_EXPERIENCE_LOCATOR`,
  `common/locator.ts`): the service, the tab and the URL params it lists (time range, environment,
  source, the Overview's filters, KQL query and percentile, the Sessions list's state and the
  `errorFacets` or `networkFacets` of the current tab). It is
  registered on the browser and on the server, which creates short URLs, and other plugins can look
  it up by its id, e.g. for the link of a rule or a report. With the **Short URLs** sub-feature
  privilege (included in `all`) **Copy link** copies a short URL, a `url` saved object of the space,
  and the modal can fix a relative time range; without it the link is the long URL. Following a
  short URL needs no privilege of its own. A param the pages gain has to be added to
  `DIGITAL_EXPERIENCE_LOCATOR_QUERY_KEYS`, which a test checks against the tabs' query params.
- **Sessions tab:** tab links carry all included and excluded browsers, OSes and countries in both
  directions. Existing single selections keep the `browser`, `os` and `country` params. The
  Sessions list's **Entry page** facet is its page filter; it is a different question from the
  Overview's page (a session's first page against the URL of a page load), so it stays separate.
- **Fields:** the raw documents have no field per dimension, so browser, OS, device and country read
  the alternatives the session summaries read (`SESSION_ATTRIBUTE_FIELDS` in
  `common/session_attribute_fields.ts`, shared by both) and take the first non-empty one, with a
  runtime field. The page is its route (`attributes.url.template`) or, without one, the path of
  `attributes.url.full`; **URL contains** reads `attributes.url.full`.
- **Scope:** browser, OS, device, country, app version and the KQL query narrow every panel of the Overview: the
  KPIs, Core Web Vitals and trends (`/overview`), the pages, breakdowns and clicks (`/usage`) and the
  top errors (`/errors`). The Errors tab reads the same URL params, so **View all** lists the errors
  the Overview counted. The breakdowns aggregate the same fields the filters do, so each row is a
  value a filter takes. The page route also applies to errors. A requested URL on Network is a
  different field from the page that initiated the request. The two page filters don't reach every
  signal; see **Page filter coverage** below.
- **Page filter coverage:** the page route (`pageUrl`) is on every browser log of the page, as EDOT
  Browser adds it to all of them. **URL contains** (`pageContains`) is on the URL of the page loads
  and the frustration signals only. The HTTP request spans carry the URL they request, not the page
  that sent them, so neither filter narrows them. A page filter always reads single events, as the
  session summaries keep no URL. Where a panel can't narrow what it shows, it says so under its
  title (`DataPanel`'s `scopeNote`, `public/utils/page_filter_notes.ts`) or in its tile:

  | Panel | Page route | URL contains |
  | --- | --- | --- |
  | Page loads, load time, trends, Top pages rows, breakdowns, frustration | narrowed | narrowed |
  | Core Web Vitals, vitals trend, audience map, segments' vitals | narrowed | not narrowed, says so |
  | JS errors tile, Top errors, versions' JS errors | narrowed | not narrowed, says so |
  | Top clicks | narrowed | not narrowed, says so |
  | Top pages' vitals and JS errors | narrowed | those of the page's route, says so |
  | Sessions tile, sessions trend, versions' sessions | the sessions that viewed the page | the sessions with a matching page load |
  | Error-free sessions | the sessions that viewed the page with a JS error on it; failed requests belong to no page | not known (`null`), says so |
  | Failed HTTP requests, request latency | not narrowed, says so | not narrowed, says so |
  | Session Apdex | not computed (summaries only), says so | not computed, says so |
  | Entries and bounce rate of Top pages (summaries) | each page's own sessions, whatever the page filters | the same |
  | Errors tab | narrowed | the tab says it doesn't apply |
  | Network tab | the tab says it doesn't apply | the tab says it doesn't apply |
  | Sessions tab | not carried over (its **Viewed** and **Entry page** facets are its own) | not carried over |

  A session viewed the page when it has a log left by the route's filter (the route is on every log
  of its page), or with URL text when it has a page load of a matching URL
  (`esqlPageViewCondition`), so a session with nothing but HTTP request spans, or with the logs of
  other pages, doesn't count. The KPI counts, the sessions trend, the versions and the Discover
  links of the tiles all use that rule, so the tile and the events behind it agree. The Errors and
  Network tabs keep a filter they can't apply in the URL, for the way back to the Overview.
- **Percentile:** the load time (its KPI and its trend) is the 50th, 75th (default), 90th, 95th or
  99th percentile, picked above the trends. The Core Web Vitals stay at the 75th percentile, which
  is how their good, needs improvement and poor ratings are defined.
- **KQL:** the bar before the filters takes a KQL query, sent as `kuery` and translated on the server
  to a query on the stored fields of the OTel logs and traces; it narrows every search of the
  Overview and of the Errors tab, and the HTTP requests of the Overview, so a clause on a field only
  one of them has leaves nothing of the other. The bar suggests fields and values through an ad hoc
  data view over `logs-*.otel-*,traces-*.otel-*`, which is never saved. A query that does not parse
  is shown as an error and not applied; the routes answer one with a 400. The Sessions index has
  other fields, so the query does not carry over to the Sessions tab.

- **Frustration:** a panel with the rage, dead and error clicks of the application, from the
  `frustration`, `frustratedElements` and `frustratedPages` of `/usage`. **Elements** ranks the
  clicked elements (`browser.css_selector`) and **Pages** the page paths, by signals, each row with
  its per-type counts, its sessions (**Pages** shows a lower bound: the largest session count of the
  URLs that fold into the path) and **Open sessions**, which opens the Sessions list filtered to
  that element or page (`withFrustration`, `frustrationTarget` / `frustrationPage`). The page filter
  narrows it, as the signals carry a page URL. A **View dashboard** link in its header opens the
  Frustration page below. See [Frustration signals](#frustration-signals).
- **Versions:** a panel with a row per `service.version` (`GET .../overview/versions`): sessions,
  page loads, the 75th percentile of LCP, INP and CLS, JS errors per page load, the share of failed
  HTTP requests, and when it was first and last seen. It is the web counterpart of the mobile
  release health. The first time a version shows up acts as its deploy marker, so versions are
  ordered by it, never by their text (`10.0.0` is newer than `9.0.0` only if it came after), and the
  newest come first. When the earliest sighting is right after the start of the 30 day lookback,
  the data may reach further back, and the versions first seen within a day of it were already
  running: their first sighting is when they were first read and not their release, so they are
  the baseline (`markBaselineVersions`, the rule mobile release markers use,
  `common/release_markers.ts`), ordered by their names, and their first seen reads "or earlier". The panel keeps the 10 busiest versions and the 3 first seen last, so a canary
  with little traffic shows (`selectVersions`, `common/versions.ts`). It reads the events, with the
  Overview's filters and query but not the app version filter, as it compares versions. The counts
  are scaled up by the sessions' sampling rates, the percentiles are not. A first sighting looks
  back 30 days before the time range and ignores the filters, so a version keeps its place in the
  order whatever is selected; versions beyond the 200 most recent are not looked up. A version
  opens a flyout (`GET .../overview/versions/comparison?version=`) that compares it with the version
  first seen right before it, or with all of those before it pooled (the only choice when the one
  right before it has no data in the range), and lists the JS error groups
  that the version brought: groups of the Errors tab (the same fingerprint) that have errors in the
  version and in none of the versions before it, counting per distinct stack, as the Errors tab does.
  When the versions before it have no data in the time range, the flyout says so instead of
  calling it the first version. A version needs 50 recorded sessions (before they
  are scaled up by the sampling rate), and so does the one it is compared with, for a change to be
  called better or worse (`compareVersionMetrics`); canary
  and internal traffic skew a young version, so the sessions are shown, and a version below the
  floor says so. A change within the noise (`negligible_change.ts`) reads as the same, and one under
  5% (1 point for shares, `SLIGHT_RELATIVE_CHANGE`) reads as slightly better or worse, in grey, with
  why on hover. A small summary above the table names the metrics that got clearly worse or better and the error groups
  the version brought (`summarizeVersionComparison`). The values in the table keep the text color,
  as the badges carry the change; a vital's rating shows on hover. Both sides' sessions are shown,
  and **Compare with** picks the baseline: the previous version, all previous versions (when more
  than one came before), the latest version (named, for an old version that long-lived tabs keep
  running), or any other version of the table, whose metrics the table's rows already
  have. **Over time** charts the p75 of LCP and the JS errors per page load of the table's versions
  (`GET .../overview/versions/trends`, the versions as a JSON array in `versions`): the compared
  version and its baseline in color, the rest in grey, scaled to the compared lines. The footer
  closes the flyout and, on the Overview, opens the Versions page. Errors with
  minified stack frames can look new in every build, until stack traces are readable.
  The flyout links to the Errors tab narrowed to the version (the other filters stay, a selected
  app version is replaced), and each new error group opens its group there
  (`versionErrorsHref` of `useApplicationLinks`); and to the Sessions tab on the version.
  The panel's **View dashboard** link opens the Versions page below,
  which charts the versions over time.

### Errors (`/{serviceName}/errors`)

The Errors tab shares the Overview's editable KQL query, browser, OS, country, app version,
device and page route. **Error type** (`errorFacets`) narrows only the Errors tab. Counts are
exception events, not groups. The tab requests them with `includeFilterOptions=true`; the
Overview's Top errors panel skips that aggregation.

Errors and Network use the same filter controls, removable pills, **All filters** flyout and
tab-specific saved views as Sessions. Errors prioritizes error type, app version, browser, OS
and country. Network prioritizes status code, domain, HTTP method, browser and country; OS and
exact request URL are in the flyout. Each count applies the other filters but ignores the
selection in its own group. The `errorFacets` and `networkFacets` parameters are Rison objects
limited to 8,192 characters each and ten values per field.

### Network (`/{serviceName}/network`)

The HTTP requests an EDOT Browser application made (the `fetch` and XHR client spans of
`traces-*.otel-*`), and its slowest resources.

- **Filters:** browser, OS and country carry over from the other tabs. Domain (the lowercase
  host of an absolute HTTP or HTTPS URL, without the port) and exact request URL also narrow
  both requests and resources. HTTP method and status code affect requests and trends only.
  These four Network-specific filters use `networkFacets`. Counts reflect HTTP client spans,
  not static resources. The Overview's KQL query does not apply here.
- **Trends:** one Lens chart over the time range and environment, picked from **Latency**,
  **Failure rate** and **Status codes**, with Lens's actions (Inspect, Open in Discover, Add to
  dashboard). Each is an ES|QL query (`common/network_trend_esql.ts`) bucketed like the Overview's
  charts. They count the client spans with a method, as the Overview's request KPIs do, so a span
  without `url.full` counts here and has no row in the table below (rum-dev#53). Dragging over the
  chart selects that range for the tab, in the URL (`onBrushEnd`, as the Overview's trends do),
  and not Lens's global time filter, which the tab's range does not follow.
  - **Latency:** the median, 95th percentile and average span duration per bucket.
  - **Failure rate:** failed requests / requests with a known outcome per bucket. An outcome is a
    response status or an error span status. A failure is a 4xx or 5xx status or any error span
    status, as in the table below (`failedRequests` in `server/lib/otel/queries.ts`), which includes
    a request that failed before a response (an XMLHttpRequest reports it as the status 0). A span
    with neither a status nor an error is in neither count, and a bucket without a request with an
    outcome has no point.
  - **Status codes:** the requests per bucket by class of response status (2xx, 3xx, 4xx, 5xx), and
    those without a response: an error span with no status or the status 0. An error span with a
    status is in the class of its status.
- **HTTP requests:** the calls made the most, by method and URL. The **Trace** column links the
  slowest request of a row, and its slowest failed request when one failed, to its trace.
  Requests with an APM transaction open in a flyout, as in the session’s request details.
  - **Backend spans:** the route counts, for those traces, the spans a service other than a browser
    SDK wrote (`server/lib/otel/backend_spans.ts`): every span of the trace over the time of the
    sample requests themselves (not the tab's range, which can be 30 days), widened by 5 minutes on
    both sides, except those with `telemetry.sdk.language: webjs` and the errors and metrics
    (`processor.event`) that APM's legacy `apm-*` indices keep next to spans. It reads the
    transaction and span indices of APM's settings (`traces-apm*,traces-*.otel-*` by default, or
    those two patterns without the APM plugin), by `trace.id`, which the OTel indices alias, so APM
    agents' and OTel SDKs' spans count alike. The denominator is the sample requests: at most the
    slowest and the slowest failed request of each of the ten rows. The Sessions tab's request
    details share the search (`getBackendTracesOfRequests`).
  - **In APM or Discover:** the same search counts the transactions (`processor.event:
    transaction`) of each trace, which is what APM's `/link-to/trace` looks the trace up by
    (`root_transaction`). An OTel SDK's spans have no `processor.event` (the `traces-*.otel-*`
    templates add none), so APM would redirect to an empty Traces list. The response says so in
    `openableInApm`, and the link is then to the trace's spans in Discover (an ES|QL query by
    `trace.id`, in `common/trace_esql.ts`, over the request's time widened by 5 minutes), with a
    tooltip saying why. It reads the indices the spans were counted in, which the response names in
    `traceIndices` for such a trace (APM's settings, custom indices included), and
    `traces-*.otel-*` for the browser's own spans. No link shows to a user who can't open Discover.
  - **Traces with backend spans, by request host** counts distinct traces across all matching
    HTTP requests, including URLs outside the top rows. A trace counts once per request host,
    the domain the Network tab filters by (lowercase, without the port), even when it contains
    multiple requests to the host. The share divides the number of checked traces with at least
    one backend span anywhere in the trace by all checked traces. Unchecked traces are listed
    separately. The share is per trace, not per host: a trace with a backend span counts as
    reached for every host it called, so a host that never propagated the trace context still
    shows when another host of the same trace did. A backend span does not prove that a
    particular request propagated its trace context.
    An independent search pages through 20,000 distinct trace ID and host pairs at a time. Each
    of the first 10 pages needs one backend lookup, over the time of the page's requests widened
    by the trace margin. Later pages, and pages whose lookup failed (logged), count as
    unchecked. A remote cluster that is skipped leaves its traces out, logged; a failed search
    of this cluster fails the coverage and leaves the request table available.
  - **Cross-origin requests:** allow propagation only to explicit trusted API origins in the
    browser instrumentation. For example, match only `https://api.example.com/` with an anchored
    pattern including the trailing slash. Never enable propagation to arbitrary third parties.
    Configure the API's OPTIONS response to allow the frontend origin and request method, and
    include `traceparent` and, when sent, `tracestate` in `Access-Control-Allow-Headers`.
    Check the actual request for `traceparent` and confirm the server extracts the W3C context
    and exports a transaction with the same trace ID.
  - **States:** a checked transaction opens the shared APM waterfall in a flyout with an Open in
    APM link. The action shows the backend span count. A trace with none
    shows a muted marker instead of a link, whose tooltip names the likely causes (not
    instrumented, no trace context, a cross-origin request the server's CORS settings do not allow
    the trace headers for, spans sampled out or expired), as APM would open on a trace of browser
    spans only and not on a waterfall; nothing shows where the user can't open APM. When the spans
    cannot be counted (no read access to the indices, or a failed search), `backendSpanCount` and
    `openableInApm` are `null`, a warning is logged, and the trace links to APM as before, with no
    claim about it.

#### Search cost on a local Scout node

Median Elasticsearch `took` in milliseconds on a single 9.7.0 snapshot node (1.5 GiB heap),
five warm runs after one warm-up per query. The isolated OTel stream contained 10,000 synthetic
browser HTTP requests per day, 5% HTTP 500, and one server span for every second request.
The three Network queries used the selected date range as a filter and for the bucket bounds.
The backend aggregation queried 20 distinct IDs spread over each range with ten matches and
the request cache disabled.

| Range | Client spans | Latency | Failure rate | Status codes | Backend spans |
| --- | ---: | ---: | ---: | ---: | ---: |
| 7 days | 70,000 | 23 | 15 | 15 | 4 |
| 30 days | 300,000 | 46 | 16 | 15 | 3 |

These are synthetic warm-cache measurements. They exclude UI rendering, transport, cold tiers,
cross-cluster overhead and the larger session lookup.

For full host coverage, a separate benchmark used five hosts, 1,000 paths and one trace per
request. Median elapsed time in the server function, including local Elasticsearch transport
and deduplication, was **341 ms for 70,000 traces** (7 days) and **1,582 ms for 300,000 traces**
(30 days). Each host had 50% coverage, with 7,000 of 14,000 and 30,000 of 60,000 traces
respectively. These were five runs after warm-up with the Elasticsearch request cache disabled
on the same node configuration. Cost grows with trace and URL cardinality.

### Frustration (`/{serviceName}/frustration?source=otel`)

A page of EDOT Browser applications only (Classic RUM shows an empty prompt), opened from the
Overview's Frustration panel with **View dashboard**; it has no tab. Its breadcrumb is Applications >
{application} > Frustration. The time range and environment are the app's and are kept in the URL.

- **Dashboard:** the portable dashboard (`DashboardRenderer`, view mode) with Lens panels built as
  code from ES|QL (`LensConfigBuilder`, `public/pages/frustration/utils/frustration_panels.ts`), so
  each has the panel menu's inspect, maximize and **Explore in Discover / Lens**. Collapsible
  sections, laid out after Datadog's RUM frustration signals dashboard, each open with a by-value
  markdown panel defining the signal (the Overview panel's definitions). Each metric's panel
  `description` says what it measures, which the dashboard shows as an info icon tooltip by the
  title:
  - **Overview:** signals per session and rage, dead and error clicks per session (2 decimals, with
    the count), frustrated sessions (share of all sessions, with their count); signals over time,
    stacked by type, and the frustrated sessions by their number of signals (`10+` caps it); the
    top actions, by type, element (CSS selector) and page, with signals, sessions and signals per
    click on the element (2 decimals; above 1 when a click has several), counted over the route of
    the page (`url.template`, else its path), as a click may carry only that. A row's actions menu has a
    URL drilldown to the application's Sessions with frustration on the row's element and page, in
    the dashboard's time range, as the Overview's rows open them; the type tables have it too.
  - **Rage clicks**, **Dead clicks**, **Error clicks:** the average per page view, with the count,
    the share of sessions with the type (with their count), and the type's top actions by page and
    element; error clicks add the clicks by exception.
  - **Breakdowns** (collapsed): signals per session by app version, browser and device, stacked by
    type, so a release or browser with less traffic but more signals per session stands out; the
    busiest values without signals stay as a baseline. The versions are the 10 busiest and the 3
    first seen last, so a canary release with little traffic shows.

  Once sessions are set up and built (`/sessions/status`: installed, not rebuilding, healthy, so
  not lagging, degraded or turned off),
  the per-session panels (signals and frustrated share per session, per page view, the
  distribution and the breakdowns) read the session summaries, one document per session instead
  of every event, with the sessions that overlap the time range (`start_time <= ?_tend AND
  end_time >= ?_tstart`), as the Sessions list does. Signals over time, top actions and exceptions
  read the events, which the summaries don't keep. Before that, every panel reads the events:
  sessions are the distinct non-empty `session.id` of the page views and signals of the
  application, as every session has a page view, so a session whose page views fall before the
  time range can be in the list and not on the dashboard. Sessions are counted exactly up to
  40,000 (`COUNT_DISTINCT` precision), as the summaries count them. The source is picked once per
  time range, environment and **Refresh**, so a status change doesn't remount the dashboard.
  Shares have one decimal. Page views are
  `PAGE_VIEW_EVENTS` (`common/otel_data.ts`) in the logs. A page is labeled in ES|QL as
  `toPagePath` labels it for the Overview's frustrated pages (hash route, else path, without
  query), and its views are counted with `INLINE STATS ... BY page` before the signals are grouped.
- **Save as dashboard:** a header action, with the privilege to save dashboards
  (`dashboard_v2.showWriteControls`), opens Kibana's save modal (`DashboardApi.runInteractiveSave`)
  titled after the application (and environment), then opens the saved dashboard. It keeps the
  panels and sections with the application and environment in their ES|QL; the native panel
  isn't part of it. Saved while the per-session panels read the summaries, it keeps reading them
  for any time range, which its description says: ranges older than the summaries keep have no
  sessions there, and once sessions are turned off they stop updating.
- **Queries:** every panel filters on the application and, unless all environments are picked, the
  environment, in the ES|QL `WHERE` (escaped). The time range goes through `?_tstart`/`?_tend`:
  Lens takes the column compared with the first of them as the panel's time field and filters it
  on the range too (the Lens API can't set it for ES|QL), so the events compare `@timestamp` first,
  and the summaries wrap `start_time` in `TO_DATETIME` so that there's no time field to filter
  out sessions that started before the range. The field
  names are shared with the summary query (`common/otel_source_fields.ts`) and the event names come
  from `common/otel_data.ts`.
- **Native panel:** above the dashboard, the Overview's **Elements** / **Pages** panel from
  `/usage`, with **Open sessions**, as Lens tables can't link into the Sessions list with those
  filters.
- **Plugins:** `dashboard` and `lens` are optional. Without them the Overview hides the
  link and the page shows an empty prompt in place of the dashboard.
- **Limits:** the Overview's filters (browser, OS, device, country, version, page) and KQL query
  aren't carried over yet: the dashboard and the panel above it cover the application and
  environment only.

### Versions (`/{serviceName}/versions?source=otel`)

A page of EDOT Browser applications only (Classic RUM shows an empty prompt), opened from the
Overview's Versions panel with **View dashboard**; it has no tab. Its breadcrumb is Applications >
{application} > Versions. The time range and environment are the app's and are kept in the URL. It
is built like the Frustration page above:

- **Table:** the Overview's Versions table (`GET .../overview/versions`) above the dashboard, whose
  versions open the same comparison flyout; the only table, so its counts and first seen are the
  ones the Overview shows. It ignores the Overview's filters and query, as the dashboard does, and
  asks for the application's environments for the picker (`includeEnvironments`), which the
  Overview doesn't.
- **Dashboard:** the portable dashboard (`DashboardRenderer`, view mode) with Lens panels built as
  code from ES|QL (`LensConfigBuilder`, `public/pages/versions/utils/versions_panels.ts`, with the
  helpers the Frustration page shares in `public/utils/lens_dashboard.ts`), so each has the panel
  menu's inspect, maximize and **Explore in Discover / Lens**. Two open sections, each with a
  by-value markdown panel:
  - **Versions:** the sessions with a page view or a page load by version over time, stacked, which
    is how a release spreads and the one before it fades; the same sessions as each version's share
    of every interval (version adoption); and the JS errors per page load by version over time.
  - **Core Web Vitals:** the 75th percentile of LCP, INP and CLS by version over time.
- **Save as dashboard:** a header action, with the privilege to save dashboards, as the
  Frustration page has it, titled `{application} versions`; it keeps the application and
  environment in the ES|QL of its panels.
- **Queries:** every panel filters on the application and, unless all environments are picked, the
  environment, in the ES|QL `WHERE`; the time range goes through `?_tstart` / `?_tend`, and the
  version is read from the resource attribute, else the event's, like the Overview's. All panels
  read the events, not the session summaries. The panels count sessions and events as recorded,
  without scaling them up by the sessions' sampling rates, which the table above does, and they
  have no failed HTTP requests or new error groups: those need the HTTP spans and the comparison of
  versions, which the table's flyout has.
- **Plugins:** `dashboard` and `lens` are optional. Without them the Overview hides the link and
  the page shows an empty prompt in place of the dashboard.

### Sessions (`/{serviceName}/sessions?source=otel`)

A tab of EDOT Browser applications only, as sessions are built from EDOT Browser data (see
[Sessions](#sessions)).

- **Status:** before sessions are set up, the app sets them up for a user who can, and tells everyone
  else who sets them up. A failed setup names the step that failed, with a **Set up sessions**
  button to retry. Once set up, a callout flags sessions that were turned off, an API key that no
  longer works (re-granted by itself for a user who can set sessions up, with a **Set up sessions
  again** button to retry), a failing run of the summaries task with its error, or summaries that
  are behind. Users who manage sessions in all spaces can turn sessions off from the settings
  flyout, behind a confirmation, get a **Turn sessions on** button once they are off, and a
  **Change settings** button on the callout of summaries that are behind. A line next to the time
  picker says when the list was last read ("Updated 12:52:05 · 15 s ago", counting up), as the list
  is only as fresh as that; the callouts say when the summaries are behind. While the sessions
  index is first built, an empty list says sessions are being built.
- **Settings:** once sessions are set up, users who can manage them in every space (the **Manage
  session summaries** privilege) get **Sessions settings** in the header's ⋮ menu, as the
  settings serve every application. Its flyout picks how often the summaries are built (30 seconds
  to an hour, plus the configured and the saved value when they're others) and how many summary
  queries run at once (1–4), marks the values of the Kibana configuration as the defaults, can go
  back to them, and checks the status again after saving, as a new frequency moves when sessions
  count as behind (see [Session summaries settings](#session-summaries-settings)). Below them, it
  turns sessions off, which reaches as far: every application in every space.
- **KPI tiles:** **All sessions** and three checkboxes: **With JS errors**, **With failed requests**
  and **With frustration signals** (rage, dead or error clicks). Sessions must match every selected
  issue (`withJsErrors`, `withFailedRequests`, `withFrustration`). The result count reflects this
  intersection. The tiles keep counting each issue independently within the same search and other
  filters. **Clear issue filters** keeps the search, facets, duration and Replay filter. Removing
  the frustration filter also clears its element and page drill-downs.
  Signed changes compare session counts in percent and issue shares in percentage points against
  the preceding range of equal length. During normal ingest lag, the comparison omits the same
  trailing time from the previous period as is missing from the current period. The list skips
  comparison when summaries haven't reached the current range, are stale, or don't cover the
  previous period, and when coverage can't be established, including across clusters. A previous
  period with no sessions also shows no change labels.
- **Chart:** **Sessions over time**, a stacked bar chart of the sessions by start time, in about 60
  buckets, between the tiles and the table: the sessions with issues on the bottom, the others
  above. The chart highlights JS errors or failed requests by default, and sessions matching all
  checked issues when any are selected. The first bucket includes sessions already active at the
  start of the range, so the bars count the same sessions as the tiles. Dragging across the bars zooms
  the time range in (**Clear zoom** goes back to the range before), and the chart collapses, which
  is kept in local storage. `GET .../sessions_histogram` takes the list's filters and returns the
  buckets (`intervalMs`, and per bucket `timestamp`, `sessions` and `withIssues`), from a
  `date_histogram` over the summaries. The chart and list share absolute bounds for a relative
  time range until a refresh or a change of scope or filters. Paging and sorting keep those bounds.
- **Filters:** the toolbar above the tiles shares the Overview's environment and date pickers,
  quick filters and searchable **All filters** flyout. Quick controls prioritize duration, Replay,
  browser, country, app version and entry page. The flyout also includes OS. A session's app version
  is the one its latest event reports (`service.version` of the summary), so a session that spans a
  release counts for the newer version, and the Overview's app version filter carries over like the
  other shared filters (the Network tab leaves it out: its HTTP spans carry no app version). The toolbar includes a debounced
  search (session ID, user, pages, browser, OS, location) and a **Replay** toggle
  (sessions with a recording; `withReplay`, which
  reads the summary's `has_replay`, so it
  finds nothing on an index built before that field). With manual Apply the flyout previews matching
  sessions and updated facet counts without loading rows or comparing previous periods. **Auto-apply**
  skips the separate preview request. Both modes update the URL once per batch and reset pagination.
  Links and saved views that select sessions without a user (`withoutUser`) show a removable
  **Anonymous** pill.
- **Views:** save the Sessions search, filters and optionally the time range. Applying a view
  resets the page but keeps sorting, page size and environment. Overview views stay separate.
- **Table:** **Started** (the time, or the day and time for a session of another day, with the full
  date on hover, and under it the first 8 characters of the session ID with a button that copies
  it), **Who** (the user or "Anonymous", with browser and OS icons and a country code;
  hover or focus for the names and browser version),
  **Journey**, **Time**, **Issues** and **Replay**; sortable and paged on the server. The row opens the session
  (the time is its link too, for keyboard and middle clicks); the copy, journey and replay controls
  keep their own clicks. **Journey** shows the entry and exit paths and a count of distinct
  recorded paths, not page views. A `+` indicates the summary may have reached its limit.
  Expand the journey to see the paths in order of first visit, the exit page (even on a return
  visit) and each page's issues (`js_error_pages`, `failed_request_pages` and
  `frustration_pages` of the summary, see [Summary query](#summary-query); a summary built before
  them has no JS error or failed request marks until new events cause it to be rebuilt).
  **Issues** shows an icon with a count for JS errors, failed requests and frustration (the split
  by type on hover). **Replay** shows a play button for a
  session with a replay: hovering it previews the recording's first frame, and it opens the session
  with the player in view (`?focus=replay`, which the session page scrolls to and focuses, and a
  shared link keeps). A column selector, an icon button in the last header cell with "Columns, 6 of
  24 shown" on hover, adds page views (loads and in-app navigations, unlike the applications list's
  page loads, and says so on hover), clicks, JS errors, failed requests and frustration as columns
  of their own (the icon then leaves **Issues**), environment, release, country, entry and exit
  page, device, session ID, last activity, events, bounced and LCP / INP / CLS colored by rating.
  **Started**, **Who** and **Journey** always show. **Time**, **Issues** and **Replay** are on by
  default, and the choice is kept in local storage per application. When columns no longer fit,
  only the table scrolls sideways. The search, filters, sort and page are kept in the URL, and links to a
  session carry them so its **Sessions** breadcrumb leads back to the same list.
- **Frustration links:** a link from the Overview's Frustration panel also narrows the list to an
  element (`frustrationTarget`, a CSS selector) or a page (`frustrationPage`, a path), shown as a
  badge that removes it.
- **Empty states:** with no sessions, how they get there; with none matching, a button to clear the
  filters. A time range that starts before the 30 days sessions are kept says so.

### Session (`/{serviceName}/sessions/{sessionId}`)

- **Summary:** duration, page views, page loads, clicks, JS errors, frustration signals (with the
  rage, dead and error split) and failed requests; when, who,
  environment, browser and OS, location, entry and exit pages; and the session's Core Web Vitals.
- **Timeline:** one bar for the session, with a segment per page visit as wide as the time spent on
  the page and a marker per error and per frustration signal. Selecting a segment scrolls to that
  visit.
- **Page journey:** a card per page visit with its time, share of the session, clicks, errors,
  frustration signals and web vitals, and its page views, clicks, errors, frustration signals and
  web vitals in order, which a **Frustration** filter narrows. Spans and logs are left out. An
  error click opens to its uncaught exception (type, message and stack trace when the event has
  them) and, like an error, a **View trace** link when the event has a trace id.
  Every page view opens a visit, so loading the same URL again is a visit of its own with the web
  vitals it measured, and the visits add up to the summary's `page_view_count`. A page load's
  visit starts with its `documentLoad` span, when the navigation started, as EDOT Browser logs its
  `browser.navigation` (with `same_document: false`) only at `DOMContentLoaded`: the errors the
  loading page throws stay on it.
- **Request traces:** a request with a `trace_id` opens to a **View trace** link to APM, as in the
  Network tab. When a visit's requests are loaded (`POST .../sessions/{sessionId}/visits`), the
  route counts the backend spans of their traces (`withBackendSpans`, which shares
  `server/lib/otel/backend_spans.ts` and its rules with the Network tab: spans of a service but a
  browser SDK, in the indices of APM's settings, over the range of the requests widened by 5
  minutes). The count is `backendSpanCount` of each request: the link then says how many spans its
  trace has, and a trace with none shows a note, with the likely causes, in place of the link. A
  trace APM can't open (`openableInApm: false`, as no service reported a transaction, as with an
  OTel SDK's spans) links to its spans in Discover instead (**View spans in Discover**). A request
  whose spans were not counted (no read access to the indices, a failed search, or past the 2,000
  traces looked for at once) has no `backendSpanCount` and links as before, and a warning is
  logged. The same batch checks errors and frustration signals after requests. The Errors tab
  checks the selected occurrence separately. Both use the same waterfall and fallback states.
- **States:** a 404 leads back to the list; a timeline cut at the event limit is flagged.

### Experience scores (Session Apdex and Apdex) and session rating

**Session Apdex** is the headline score of an application: the Overview's first KPI tile and a
column of the Applications list, and, for web applications only, a trend row. The T rating, the
sampling weights and the trend are web (browser sessions); mobile shows the score and counts only. It scores the application's sessions by
their rating (below), so it counts what went wrong in a session (errors, frustration signals, poor
vitals, crashes), not only how fast its pages loaded:

```
Session Apdex = (good + tolerating / 2) / sessions
```

With 100 sessions, 55 good, 10 tolerating and 35 frustrated, it is (55 + 10 / 2) / 100 = 0.60.
Like Apdex it goes from 0 to 1, shows two decimals, is rated by the same bands and is `null` ("—")
without a session. It is computed in `common/experience_score.ts`, over the same sessions the other
KPIs count (those that overlap the period), with the web sessions rated at the application's T.

- Only the session summaries rate sessions. The score (Overview and Applications list) needs
  summaries from the start of the range (`canScoreSessions`): they must reach into the range and
  hold it from its start, so a range longer than their retention or a late backfill has none, and
  there is none with a page filter or a KQL query (the score is per
  application). The Sessions list (`canRateSessions`) only needs them to reach into the range, and
  may show a partly summarized one. A session is rated whole, so on short ranges the sessions
  crossing the edges are rated in full, as in the Sessions tab, and the Overview rates them even
  where its other KPIs read events. Its change against the previous period shows only when the
  summaries hold that whole period, and does not depend on where the other KPIs are read from.
  The trend's Session Apdex is of the sessions that started in each bucket, so it needs the sessions
  trend (wide enough buckets) and summaries covering each bucket; a chart with no point does not
  mean the score tile has no rated sessions. The classic APM rows have none.
- The Overview tile shows the sessions by rating under the score, then the T that rates the web
  sessions, with the pencil to change it. It has no Apdex of the page loads: the KPI response
  (`/overview/kpis`) carries none. Mobile tiles and rows show the score with the counts.
- The responses carry the counts: `experience` on a web row (`score`, `counts`, T),
  `experienceScore` and `experienceCounts` on mobile rows and KPIs, and `experienceScore` and
  `counts.experience` on the web KPIs.

**Apdex** scores how fast the page loads of an EDOT Browser web application are against a target
time T. The load time of a page load is its load event end (`NAVIGATION_TIMING_LOAD_EVENT_END`),
read from the raw events.

```
Apdex = (satisfied + tolerating / 2) / timed page loads
```

| Band       | Load time         |
| ---------- | ----------------- |
| Satisfied  | up to T           |
| Tolerating | above T, up to 4T |
| Frustrated | above 4T          |

The score goes from 0 to 1 and is shown with two decimals (0.80). With 1,000 page loads, 700 up to
3 s, 200 between 3 and 12 s and 100 above 12 s at T = 3 s, it is (700 + 200 / 2) / 1,000 = 0.80.
Without a timed page load the score is `null` and shows "—", never 0 or 1. Apdex exists only for
EDOT Browser web applications, and only per page, in Top pages: the application's score is the
Session Apdex, so the two never sit side by side for one application.

In Elasticsearch `range` aggregations the upper bound is exclusive, so the bands are built with
`APDEX_BOUNDARY_EPSILON_MS` (0.001 ms) added to T and 4T, which keeps "up to" inclusive
(`server/lib/helpers/apdex.ts`).

**The target T**

- An integer in milliseconds, 3,000 (3 s) by default, from 100 (0.1 s) to 60,000 (60 s). It shows as
  "T = 3 s" (seconds, to the millisecond it is stored at, e.g. "T = 2.549 s") and "T = 3 s (default)" while none is set.
- It is stored per application (`service.name`) per space in the
  `digital-experience-application-settings` saved object. Without one the default applies and the
  responses say `isDefault: true`.
- It is set from the Session Apdex tile of the application's Overview (its pencil, beside the
  "T = 3 s (default)" line) by users with the Digital Experience
  **All** privilege (`manage_digital_experience`); users with **Read** see it but can't change it.
- It is read on every request, so a new T applies to past data at once: nothing is rebuilt.
- It also rates the application's web sessions (below), which the edit popover says.

**Web session rating.** Every web session is rated Good, Tolerating or Frustrated when it is read,
with its application's T. The rating is never stored, so a new T or rule applies to past sessions.

- **Frustrated** (any of): a JS error, a rage click or a dead click; a load time p75 above 4T; an LCP
  p75 above 4,000 ms, an INP p75 above 500 ms or a CLS p75 above 0.25.
- **Tolerating**, when not frustrated (any of): a load time p75 above T; an LCP p75 above 2,500 ms,
  an INP p75 above 200 ms or a CLS p75 above 0.1; a failed HTTP request.
- **Good**: everything else, including a session without timings.

The vital limits are the `good` and `needsImprovement` values of `CORE_WEB_VITAL_THRESHOLDS`,
compared as floats like `getVitalRating`, so a CLS of 0.1 stored as a float is still good. A field a
session lacks never matches. Error clicks are not a separate condition. The rule is in
`common/experience_rating.ts` (one session) and `server/lib/helpers/experience_rating.ts` (the same
rule as a query over the summaries).

**Mobile session rating.** Computed in ES|QL over the mobile summaries, never stored. A session is
**Frustrated** with a native crash (the same condition as crash-free sessions), a perceived ANR or a
hang. A session not frustrated is **Tolerating** with a handled exception (more exceptions than
native crashes), a failed HTTP request, or an average cold start above 5 s
(`MOBILE_TOLERATING_COLD_START_MS`); the rest are **Good**. There is no mobile Apdex: mobile has no
page loads.

**Limits**

- Only full page loads count: in-app navigations of single-page apps report no load time.
- A session counts at most its latest 50 page loads (`SESSIONS_HISTOGRAM_MAX_SAMPLES`), as its
  summary keeps no more.
- Summaries indexes created before the frustration counts were mapped can't rate by rage or dead
  clicks (see [Frustration signals](#frustration-signals)).
- The Session Apdex weights each session by `1 / session.sampling_rate`, as the session KPIs do, so
  mixed rates (environments, or a range crossing a rate change) don't skew it; its 30-session
  floor counts recorded sessions. The Top pages Apdex is not weighted yet (follow-up).
- A score over fewer than 30 timed page loads (`APDEX_MIN_RATED_SAMPLES`) is shown in the default
  color and unrated, with "Too few page loads to rate" on hover: at 30 its 95% interval is up to
  about ±0.18, wider than a rating band. The Top pages response carries the count
  (`topPages[].apdexSamples`). A Session Apdex over
  fewer than 30 sessions (`EXPERIENCE_SCORE_MIN_RATED_SESSIONS`) is unrated the same way ("Too few
  sessions to rate").

## Sessions

A Task Manager task (`digital_experience:sessions-summaries`, every minute) summarizes EDOT Browser
sessions from `traces-*.otel-*,logs-*.otel-*` into `digital-experience-sessions-browser-<version>` with
ES|QL, one document per `service.name` + `session.id`: start/end time and duration, page views with
entry/exit page and journey, page loads, clicks, JS errors, frustration signals, HTTP requests and
failed requests with the total duration of the requests that report one
(`http_request_duration`), p75 Core Web Vitals with their samples by rating, the p75 load time
(`load_time`, from the page loads' `browser.navigation_timing.load_event_end`, with how many page
loads had one, as the Overview leaves out those without), the load times and each vital's samples as
`histogram` fields (`load_time.histogram`, `web_vital_histograms`), and app version (`service.version`), environment, user,
browser, OS, device (else "Mobile" or "Desktop" from `browser.mobile`, as the Overview's device
filter) and geo attributes.Like the applications list, it only reads browser SDK data (`telemetry.sdk.language: webjs`), and it
skips events with an empty `service.name` or `session.id`.

The Sessions tab, the session detail and the applications list read `digital-experience-sessions-browser-*`,
and the index template covers only that pattern, so session summaries of another platform under
`digital-experience-sessions-*` never mix with the browser ones. The privileges below name
`digital-experience-sessions-*`, which covers the browser index.

Setups that enabled sessions before the index was named `digital-experience-sessions-browser-<version>`
keep an unused `digital-experience-sessions-1` index, which can be deleted. Delete their old
`digital-experience-sessions` index template before enabling sessions again, so it does not conflict
with the new `digital-experience-sessions-browser` template.

Each run:

1. Takes the events since its checkpoint, up to a minute ago (the sync delay), in windows.
2. Counts the sessions with an event in the window, and fetches their ids with one query per
   100,000 of them. ES|QL returns at most 10,000 rows, but a row can hold any number of ids, so
   each query aggregates the window once and returns the ids in 4,096 buckets of the SHA-256 of
   their `session.id`, a row each; more sessions take ranges of that hash. Querying ranges of 5,000
   instead made 28 queries for 137,000 sessions, 13s of Elasticsearch time against 0.6s. Hashing
   keeps the ranges even whatever the ids look like (EDOT iOS writes them in uppercase). ES|QL cuts
   a response to `esql.query.result_truncation_max_size` rows without saying so, so each run reads
   that setting, as the internal user, and works within it: fewer id buckets, summary batches of
   half that many sessions, windows sized in those batches, and a batch whose rows still fill the
   cap split in two. A cluster that refuses the read, as serverless does, keeps the default of
   10,000, and a raised setting buys nothing, as the task never asks for more. What it can't split
   is one session id whose applications alone fill the cap, which takes a cap below the number of
   applications sharing an id.
3. Rebuilds the sessions, 5,000 at a time, from their events of the last 24 hours, the longest a
   session lasts, with their ids as a literal `IN` list, which Elasticsearch looks up in the index:
   an `IN (subquery)` scanned the whole lookback. One query returns the counts, times, latest
   attributes, web vitals and journey of each session (see [Summary query](#summary-query)).
4. Turns the rows into summaries 500 at a time, letting the event loop run between chunks, as a
   whole batch at once blocked a small Kibana for about half a second. Writes one summary per
   session, keyed by a hash of `service.name` + `session.id`, in one bulk request per batch, and
   moves the checkpoint past the window. On serverless a bulk waits about 0.15 to 0.4 seconds for
   durability whatever its size: 8,000 summaries took 2.3 s in four sequential bulks and 1.4 s in
   one.

A run starts no window after 45 seconds, and runs again right away while it is behind. On the first
run after sessions are enabled, it starts from 30 days ago, at the start of that day in UTC, so it
catches up window by window, oldest first, and status reports `rebuilding` until it has. A window
grows while it holds few sessions and halves when it holds more than 64 batches (320,000 sessions
at the default row limit). A window still running after 4 minutes stops between rounds of summary
queries, a minute before the task's 5 minute timeout, as Task Manager drops the result of a run
that outlasts it and the next run would retry the same window without end. The run keeps the
windows it finished and its checkpoint, and the next one starts at once: on the same window when
the run reached it after others, with the whole limit this time, and on half of it when it was the
run's first; the summaries already written are just rebuilt again. A one-minute window, the
smallest, that still can't finish in a run of its own fails the run with an error that says so, as
the summaries can't move past it until the task gets more concurrency or Elasticsearch more
capacity. Failures are kept in the task's state, not thrown, so the next run
retries from the same checkpoint, and status shows the error. A summary Elasticsearch refuses
outright, such as one with a value longer than its mapping takes, is left out with a warning
instead, so a single session can't hold up the window and everything behind it. Events that arrive later than the sync
delay after their `@timestamp` are summarized when another event of their session arrives. Browser
sessions also catch the ones that don't. The task counts the events of each 5-minute bucket of the
last 3 hours as it summarizes them; a bucket that later holds more events had some arrive late, so
the task rebuilds its sessions whose summary is missing or has fewer events than their raw events,
or that gained a replay. Two probes count the buckets again, one per run, once caught up:

- **Hourly**, over the 3 hours, oldest bucket first: any bucket that gained events. It logs how many
  buckets and sessions it found. Events more than about two hours late are not caught.
- **Every 10 minutes**, over the newest half hour, newest bucket first: only buckets that gained at
  least 1% over their count, or any events when they had none, so a whole session that arrived late
  is there in minutes while stragglers wait for the hourly probe. Every bucket it takes rebuilds from
  the oldest one's start, so a session is diffed once. It has 20 seconds of its own, runs only when
  the run has that much left, skips a bucket with more sessions than it could diff in that time, and
  waits its 10 minutes even when cut short or failed: what it leaves stays for the hourly probe.

Elasticsearch shows a write to searches only once it refreshes, about a second later, so in a run
that may probe, the regular pass writes the summaries inside the 3 hours with `refresh=wait_for`
(about half a second each) and the probe's diff sees them rather than rewriting them.

The regular pass always comes first: the probes only use what is left of a run's 45 seconds, and
the 10-minute one needs 20 of them. Once a run takes 30 seconds or more, the next ones also skip the
10-minute probe and the refresh waits until a run takes 15 seconds or less (`slowRuns` in the
task's state, logged when it changes); the hourly probe still runs with what they have left, so late
events are reflected within the hour.

The bucket counts span every application, so a small late application can stay under the 1% of a
busy one's buckets, and an application 0.5 to 0.9% late gets no faster fixes. The 10-minute probe
diffs about 1,000 sessions a second for each query it runs at once, so a bucket of a very busy
application can always be too much for it, and its late events wait for the hourly probe. Late
events that arrived before the counting began (sessions just enabled, or a rebuild) are part of the
first counts and are not caught.

A lagging ingest pipeline delivers events minutes late all at once. The regular pass then summarizes
no further than just past the newest event Elasticsearch has, up to 3 minutes back, so it doesn't
pass those minutes by as empty and leave every session to the probes. Every event that has arrived
is still summarized right away; only the checkpoint waits, and the lag threshold of status and
readers allows those 3 minutes. Most runs only check that an event arrived within the sync delay,
one query that stops at the first; only without one do they read the newest event's time. A lag of
more than 3 minutes leaves its events to the 10-minute probe, and so does a lag that one other
source hides: the newest event decides, so a browser with a fast clock, or an application whose
events don't go through the lagging pipeline, keeps the sync delay for all of them.

Until a probe reflects late events, a session can look short or missing:

- A session with no summary yet returns 404 on its detail, visits and visit matches, so the player
  can't open it.
- A session whose late events aren't summarized yet shows its old event count, start and replay
  flag, while its pages and timeline already read the raw events. Late events from before its start
  fall outside its timeline until the rebuild moves the start back.

#### How the summary differs from the transform's

The task was meant to keep the transform's schema so readers would not change. It does not, and the
summary document and the index template are the contract the readers use now, not the transform's:

- **Removed:** `error_count`, `has_error` and `error.message`. JS errors are `js_error_count`, and
  failed requests `http_failed_request_count`, each counted on its own.
- **Added counts and issues:** `frustration_count`, `rage_click_count`, `dead_click_count`,
  `error_click_count`, `frustration_targets`, `frustration_pages`, and the pages and routes of the
  latest JS errors and failed requests (`js_error_routes`, `failed_request_routes`).
- **Added journey routes:** `entry_route`, `exit_route` and `journey_routes`, beside the page paths,
  as the events' route when they report one.
- **Added measures:** `http_request_duration` (`sum_ms`, `count`), `load_time` (`p75`, `count`,
  `histogram`) and `web_vital_histograms`, histograms of the sessions' samples for percentiles over many
  sessions.
- **Added identity and display:** `session.sampling_rate`, `service.version`, `has_replay`,
  `kibana_url` and `search`, the `wildcard` field behind the session search.
- **Storage:** one index per platform and week, `digital-experience-sessions-browser-<version>-<week>`,
  sorted by `start_time` descending, instead of a single `digital-experience-sessions-<version>`.

`SESSIONS_VERSION` is `1` and has never changed, as sessions have not shipped. The first change to
the document or its mappings bumps it, and what that does to older indices, readers and a mixed
cluster is tracked separately in elastic/kibana#305338.

### Where summaries are stored, and how they are deleted

A platform's summaries are split across one index per week, named from the session's start:
`digital-experience-sessions-browser-1-2026.11.30` holds the sessions that started that week.
Elasticsearch creates a week's index on the first write to it, from the index template, which is
why the template is put before anything is written.

The week comes from the session's start rather than from the time of the write, so rewriting a
session as its events arrive always lands on the same document in the same index. A session's
start is the earliest event seen so far, so a late earlier event can move it back over a Monday;
only a session whose events straddle the boundary can have left a copy under the later week, and
those carry a delete for it alongside the write. A delete that fails only logs, and never fails
the window: the summaries themselves were written, a copy left behind only makes readers count
that session twice, and the next run to summarize it tries the delete again.

Deleting then costs the same whatever a week holds: whole indices are dropped, so there is no
delete-by-query, no tombstones and no merges to reclaim the space. A task of its own does it
(`sessions_retention_task.ts`), hourly, for every platform: deleting fails for its own reasons
and wants its own schedule, and a run that cannot delete says nothing about the summaries, which
are built and read as usual meanwhile. It runs with an API key of its own, granted when sessions
are enabled, since Kibana's own user may not touch indices outside the ones it owns and these are
not among them.

A platform is left alone until its summaries are current, meaning its task is on this version and
caught up, so a week the dates call expired is never dropped while the summaries task has yet to
fill it. Having dropped a week, the retention task runs that platform's summaries task right away,
so how far back readers may ask (`summariesFrom`) stops naming a week that has gone, rather than
waiting out the summaries task's own interval.

A week balances the size of an index against how closely retention can be honoured. A summary is
around 1.2 KB on disk, so a week holds about 26 GB at three million sessions a day, which suits the
one shard an index is created with; a month would be four times that, past the size a shard should
reach. A shorter bucket follows `periodDays` more closely, as a bucket is dropped only once all of
it has expired, and a longer one leaves fewer indices behind: at the longest `periodDays` a platform
holds 53 of them.

**Retention is off by default.** Nothing is deleted for age until someone turns it on, so summaries
outlive the events they were built from unless a deployment says otherwise. Turn it on in
**Settings** on the Sessions page, or in `kibana.yml`:

```yaml
xpack.digital_experience.sessions.retention.enabled: true
xpack.digital_experience.sessions.retention.periodDays: 90
```

A week is dropped only once all of its sessions have expired, which is `periodDays` plus the
window in which the week can still be written to, so a session may be kept a few days longer than
`periodDays`. The settings saved in the app override `kibana.yml`, as they do for the other
sessions settings.

Summarizing stops where retention does. A run never reaches back past the start of the oldest week
retention keeps (`sessionsSummariesEarliest`), the same boundary the drops are planned against, so
a week left out is one that would be dropped as soon as it was written and no week that is kept is
half summarized. Without that floor the two tasks undo each other once `periodDays` is shorter than
the lookback: the summaries task rebuilds the expired weeks and the retention task drops them again.

A platform with no sessions at all has no week either, as Elasticsearch creates one on the first
write to it, so having none is not by itself the summaries going missing. What says they were
dropped is having had weeks and having none now (`summariesFrom` set and no week of this version
listed), which is what makes a deleted index rebuild from the lookback.

One listing answers both questions. The run lists the indices once and takes the oldest week of
this version from it (`oldestSessionsWeek`): `null` means no summaries, which both triggers the
rebuild above and leaves readers with no reach, so they use the events rather than an index that
would answer with nothing. The listing also returns other versions' weeks and anything else
sharing the prefix, which is why the count of it never stands in for "no summaries".

How far back readers may ask (`retentionDays` on the status, `from` on the reach) comes from that
same week, never from `periodDays`. A period raised, or retention turned off, cannot bring a week
back, so neither widens what readers are told; both grow back as weeks are written. `retentionDays`
is rounded down for the same reason.

Turning retention on in **Settings** schedules the task first when it is missing, which it is on a
deployment that set sessions up before the task existed: enabling sessions is what grants its key,
and that does not happen again once both platform tasks are healthy. The settings are saved only
once there is a task to act on them, so a period is never reported that nothing deletes by.

A deletion that fails is reported on its own (`retentionError` on the status, a callout on the
Sessions page), never as a failing run: the summaries were built and are read as usual, and the
only thing wrong is that what should have been deleted is still there, which nothing else would
say. The status reads it from the retention task, so a key of its own that Elasticsearch rejects
stops deletion without stopping anything else.

Readers don't depend on how summaries are built. A new `SESSIONS_VERSION` makes the task rebuild
every summary into that version's indices and drop every week of *older* versions, whose summaries
readers would otherwise count twice; a newer version's indices are left alone, whether or not
retention is on. The task stands down instead when its state comes from a newer `SESSIONS_VERSION`,
after a rollback or while a rolling upgrade still has older nodes: that version owns the indices
and the template, so rebuilding as this one would overwrite them and restart the backfill.

The journey lists distinct pages in first-view order (revisits are not repeated), from the first 30
page-view URLs, and the exit page is the one viewed last. The pages where a JS error or a failed
request happened (`js_error_pages`, `failed_request_pages`) come from the times of the latest 20 of
each (`js_error_times`, `failed_request_times`) and the latest 30 page visits (`visit_urls`,
`visit_starts`), including revisits. Each issue belongs to the most recent visit at or before
its timestamp. A matching `documentLoad` span starts a full-page visit before the navigation
event, so errors while the page loads stay on that page. Issues older than a truncated visit
history are omitted. The markers are read from
`_source` only: not mapped (`dynamic: false`), no `SESSIONS_VERSION` bump, and a summary built
before them has none. Each attribute group (environment, user,
user agent, geo) comes from its own latest event that carries any of its fields, and each attribute
from the first of its fields that has a value (`SESSION_ATTRIBUTE_FIELDS`). A session bounced when
it never left the page it landed on, counted from the distinct pages it saw rather than its page
views, as a browser can report more than one of those for the same page. Sessions without a captured
page (only clicks or errors) aren't bounces, and the bounce rate is over sessions with at least one
page view. `page_view_count` counts
page loads and in-app navigations, which EDOT Browser both logs as `browser.navigation`. Its
`documentLoad` span is left out: since 1.0 it is sent for every page load, so counting it too
would count each load twice. Summaries built before this change keep the double count until their
session gets new events, as it didn't bump `SESSIONS_VERSION`. `page_load_count`,
`js_error_count` and the HTTP request counts use the applications list's own definitions. The
summary also keeps a lowercased `search` field (`wildcard`) of the session id, user, browser, OS,
country, city and pages, which the list's search matches anywhere in.

### Frustration signals

EDOT Browser reports a rage, dead or error click as a log event of its own
(`elastic.frustration.rage_click`, `.dead_click` and `.error_click`, in `common/otel_data.ts`),
timestamped at the first click, with the element's `browser.css_selector` and the page's `url.full`.
Kibana adds no detection of its own; it counts what the SDK reports:

- **Rage click:** 3 or more clicks on one element within 1 second.
- **Dead click:** a click on a clickable element with no response within 1 second.
- **Error click:** an uncaught JS error within 1 second of the click, or after a slow request the
  click started, up to 10 seconds.

They are not clicks: a rage click summarizes clicks that are `browser.user_action.click` events
already, so none of them is added to `click_count`. They need EDOT Browser with frustration
detection (elastic/elastic-otel-rum-js#191): sessions of older SDKs show 0 of each, and the UI says
so.

The summary keeps `rage_click_count`, `dead_click_count`, `error_click_count` and their sum
`frustration_count`, which the list's filter, sort and KPI read, and `frustration_targets` and
`frustration_pages`, the distinct selectors and page paths of the signals (up to 20 each, the ones
with the most signals, ranked by their own `FORK` branches of the summary query), which the
Overview panel's links filter by with an exact `term`. A summary without them reads as 0.

The index is `dynamic: false` and `SESSIONS_VERSION` was not bumped, as a second version would list
every session twice (readers span `digital-experience-sessions-browser-*`). The new fields are only
mapped in indices created after this change. On an existing index, rebuilt summaries still carry
the counts in `_source`, so the table and detail show real numbers, while the filter, sort, KPI
and drill-down find nothing until the index is deleted for the task to rebuild it.

For local data, the `digital_experience_browser` synthtrace scenario emits these events by default
(`--scenarioOpts frustration=false` turns them off).

`has_replay` is true when the session has at least one `elastic.replay.start` record, which session
replay writes once per recorded segment to `logs-rum.replay.otel-*`, a match of `logs-*.otel-*`.
Those records carry the session and the application of the telemetry, so the summary queries
(`browserSessionEvents`) leave out the replay events (`elastic.replay.event`, one per rrweb event,
far more than the session has telemetry), which would otherwise count as its events and make up most
of what the task reads. The start records stay for `has_replay`, and are not counted in the
session's `event_count`, `start_time` or `end_time`. A session whose only events in the rebuilt window
are start records therefore has no times, and gets no summary until an event of its own arrives
(`toSessionDocuments` skips rows without times). The exclusion spells out `event_name IS NULL OR
event_name != ...`: spans have no event name, which a bare `!=` would drop, and a `COALESCE` would
keep Elasticsearch from applying it to the index.

The field was mapped without a `SESSIONS_VERSION` bump, so a summary has it once its session gets
new events. Until then the API exposes it as `hasReplay: null`, which is not the same as `false`.

`load_time`, `http_request_duration`, `load_time.histogram`, `web_vital_histograms` and
`session.sampling_rate` were added without a bump too, as sessions have not shipped: the Overview
KPIs, their first reader, expect every summary to have them. A summaries index built before them
has to be deleted, and the task rebuilds it with them.

The Overview reads the summaries only for a time range they cover (`summaries_cover.ts`, with the
task's checkpoint and lag threshold from `getSummariesReach`):

- The range must be at least 6 hours long (`MIN_SUMMARIES_RANGE_MS`), past or up to now. Shorter
  ones almost always fail the bound below, and their events are cheap to read.
- The KPIs, breakdowns, segments, country map and wide-bucket trends use the history the task has
  built and still retains (`summarizedFrom`). The 30-day rebuild lookback is not a retention limit.
  Older task state without a recorded start uses the lookback or the oldest retained coverage,
  whichever is later (`from`). Increasing retention does not restore weeks already dropped.
- The KPI row compares both periods from the same source. If summaries cover only the selection,
  a one-hit search checks for browser logs for the application and environment at or before the
  previous start. If found, both periods use events. Otherwise the current summaries remain visible
  with null previous values and deltas.
- A range they don't reach the end of, such as one up to now, reads them only when 1% of it is at
  least the lag threshold (`sessionsLagThresholdSeconds`, five minutes with the default schedule),
  and only while they reach within that 1% of its end, so that refreshing it doesn't switch it
  between the two sources. With the default schedule that is 8 hours 20 minutes; a slower schedule
  needs a longer range.
- Each summaries search then bounds its own error (`withinEdgeShare`). A session counts with all
  its events, also those outside the range, and only the sessions crossing its edges (started
  before it, or ending after it) have any: what they hold is the most the summaries can count
  beyond the events. Every count of 50 or more (the sessions, page loads, JS errors, requests, load
  time and vital samples, in total and in each breakdown row) must have at most 2% of it there
  (`MAX_EDGE_SHARE`), or the request reads the events. A count stays within 2% of the events', and
  a percentile is one of the events' within two points (p73 to p77 for the p75). How long the
  sessions last decides which ranges pass, so the gate holds for any application without a range
  length tuned on test data.

Summaries being rebuilt for another version, a page filter or a KQL query read the events too.
The scorecard makes the same check for the previous period and four-period baseline. It uses events
when they reach further back and restore a comparison. Empty periods within a covered baseline
are skipped in the average; missing coverage is not a measured zero. Missing history alone never
triggers a regression report. Worst pages still require events.

When a page filter or a KQL query makes a request read events although the summaries reach its
range, the KPI route looks for the application's first event in the logs and the traces, which the
KPIs count. It searches without the query, as the first event says how far the events reach, and
up to now, so a past range sees where they start. If that is later than the start of the range, the
response has `eventsCoverage.from`, the Overview says that the values leave out the time before it,
and no KPI has a previous value or a delta: the period before holds no events, which is not zero.
Without any event, or when the first one is no earlier than the end of the range, the sessions, page
loads and JS errors are `null` too, not zero. Events reaching back to the start of the range, or
summaries that don't reach it, add no field and no search. Only the KPI row carries this, and the
notice covers the whole page.

These panels read summaries of sessions that overlap the range (`summariesScopeQuery`):

- The KPI row (`sessions_kpis.ts`): each summary counts as the `1 / session.sampling_rate` sessions
  it stands for, summed in the query.
- The Core Web Vitals panel (`sessions_web_vitals.ts`) uses a single Query DSL search. Native
  `percentiles` merge the five `web_vital_histograms` without a per-session `tdigest` cast.
  Ratings sum `web_vital_samples`; a filter counts samples from sessions crossing either edge.
  The logs search leaves the vitals out when the summaries pass the check (`withWebVitals`).
- The breakdowns and their segments (`sessions_breakdowns.ts`): the page loads, LCP and INP p75 and
  JS errors of each browser, system, device and country, a `FORK` branch each and one for the
  totals. Every country is read and bounded, as the map shades each one, and the list shows the
  first 50. The usage search then leaves them out (`withBreakdowns`), and the usage response
  carries the application's scope without the range (`summariesQuery`).
- The country map, which takes that scope as the filter of its ES|QL Lens query
  (`audienceMapSummariesQuery`) and the sessions that overlap Lens's own time range (`?_tstart`,
  `?_tend`), so the map follows the time of wherever it is opened, such as Discover or a case. The
  map waits for the usage to know which source to draw.

ES|QL takes a percentile of a `histogram` field only cast to `tdigest` or `exponential_histogram`
(`PERCENTILE(field::tdigest, 75)`, Elasticsearch 9.4); without the cast, the p75 of the sessions'
own p75s was 3% to 6% off at the median and up to 88% for a country. Against the `percentiles`
aggregation the queries replaced, on synthtrace data: every count and sum was the same, the KPI and
vital p75s within 1%, and the p75 of a breakdown row or a country within 0.5% at the median but up
to 7% to 23% for a small one, which the aggregation had closer to the events. The ES|QL queries took
3 to 4 times as long, 5 to 60 ms against 1 to 26 ms on a local node.

How far the summaries are from the events depends on how long the sessions last, which is why the
gate measures it instead of trusting a range length. On 48 hours of synthtrace data, two apps,
every row with 50 or more of a count compared:

| Sessions in the data | Worst row, 24 hours | Worst row, 46 hours |
| --- | --- | --- |
| up to 30 minutes | 3% to 4% | 4% to 7% |
| up to 45 minutes | 4% to 5% | 5% to 7% |
| also 30 minutes to 2 hours | 14% to 74% | 5% to 12% |
| also most of a day | 74% to 142% | 10% |

Over the top few rows alone, sessions up to about 40 minutes were within 2% from 24 hours. The bound
kept every range above 2% on the events, and passed only where the share of the crossing sessions
was at most 2% (the KPI row of one app over 24 hours). The country map's p75 from the histograms was
within 0.5% of the events at the median. The bound added no measurable time: the breakdowns search
took 9 to 39 ms with and without it, the KPI search 2 to 7 ms.

For buckets of at least 12 hours the Overview can show recorded click, frustration and JS error
totals from sessions. Narrower buckets keep the event panels. The
breakdowns query checks field coverage and the share crossing the range for each total. These
counts are separate from the event-only tables: the summary's click count includes more event
types than the list of clicked elements. Element and page rankings, individual error groups and
Top pages describe only available events. A capped journey cannot tell how often a page loaded.

**Historical trends.** With Overview buckets of at least 12 hours and retained summaries covering
the range, page loads, load time and the selected Web Vital can use session start times. The charts
label these estimates. Browser, OS, device, country and app version filters work on summaries;
page filters, KQL and searches across clusters or projects use events. The Web Vital chart merges
only the selected vital's histograms in Lens. Its time picker selects session starts. Both Lens
charts share a separate source check so they can load independently of the Overview. The Overview
starts its summary reads for vitals, page-load trends and filter options in parallel.

The estimated sessions chart counts a session once in each bucket containing its first or last
event, weighted by its sampling rate. This avoids assuming activity throughout idle gaps, but
can miss activity in a bucket between those endpoints. Narrow ranges use the events themselves.

For each page-load bucket, the weight of sessions still open at either edge bounds the loads that
could move in or out. When that could change the count by more than 2%, the bucket is empty or it
extends past the checkpoint, the chart requests events for that bucket. It keeps the estimate if
no events remain or their count falls below the lower bound. The bound applies to counts, not
percentiles. The whole-range load time merges session histograms, not bucket percentiles.

On a local replay of 3.66 million synthetic sessions, the unfiltered page-load trend search took
154 ms at 90 days (median of 3 runs) and 253 ms at 180 days (median of 5). This measures the full
Query DSL search including Painless weighting, not the script alone or the entire Overview.

For wide buckets the environment picker reads all sessions of the application in the range.
Browser, OS, device, country and app version options rank by recorded page loads, applying
the environment and all other selected filters. Page URL options still read events. No additional
task or index is needed.

**Sampling.** A summary keeps the share of sessions EDOT Browser records (`session.sampling_rate`,
1 when the SDK reports none), the lowest rate of the session's events: the replay records carry no
rate and read as 1. The Overview KPIs split the summaries' counts by rate and scale them up with
`extrapolatedCount`, as the events' counts are, so that both sources count every session a sampled
one stands for. The Session Apdex and the shares built from weighted counts (such as error-free
sessions) weigh each session by `1 / rate` too (`summaryWeightSum`), while the Apdex's
minimum-sample floor counts recorded sessions. Percentiles, sample counts and the latency stay
those of the recorded sessions.

**Histograms.** A percentile across sessions can't come from each session's own p75: on the
synthtrace data the p75 of p75s was 3% to 5% higher than the p75 of the samples for LCP, INP, FCP
and TTFB, and 9% to 14% for CLS. Each summary keeps its latest 50 load times and samples of each
vital (`SESSIONS_HISTOGRAM_MAX_SAMPLES`), which Kibana stores as an Elasticsearch `histogram` of 2%
buckets, to 4 significant digits; a session with more has its counts scaled up to all its samples.
A `percentiles` aggregation merges them: the load time at p50, p75 and p95 and the p75 of every vital
were within 0.3% of the events on the same data. ES|QL `TOP` reserves memory for its whole limit per
session, so the limit is low: on a batch of 5,000 sessions the summary query's request breaker peak
went from about 28 MB to about 55 MB with 50, at the same speed, where 1,000 took 2,500 sessions to
about 195 MB.

### Summary query

`sessionSummaryQuery` (`server/services/sessions/summary_queries.ts`) rebuilds a batch of sessions
in one ES|QL query. Its shape, with the aggregations elided:

```esql
FROM traces-*.otel-*, logs-*.otel-*
| WHERE <window> AND <browser SDK> AND attributes.session.id IN (<5,000 ids>)
| EVAL <event flags>, seen_<group> = <timestamp of events with any field of the group>
| FORK (STATS <counts>, start_time, end_time,
              raw_<field> = LAST(TO_STRING(<field>), seen_<group>)
          BY service, session)
       (WHERE event_name IN (<page views>) OR name IN (<page views>)
        | STATS first_view = MIN(@timestamp), last_view = MAX(@timestamp)
            BY service, session, page_url = attributes.url.full)
       (WHERE (event_name == "browser.web_vital" OR name == "browser.web_vital") AND <has a value>
        | EVAL lcp = CASE(vital == "lcp", vital_value, null), ...
        | STATS lcp_p75 = PERCENTILE(lcp, 75), lcp_samples = COUNT(lcp),
                lcp_values = TOP(@timestamp, 50, "desc", lcp) WHERE lcp IS NOT NULL, ...
            BY service, session)
       (WHERE event_name == "browser.navigation_timing" AND <has a load event>
        | STATS load_time_p75 = PERCENTILE(load_time, 75), load_time_samples = COUNT(load_time),
                load_time_values = TOP(@timestamp, 50, "desc", load_time) WHERE load_time IS NOT NULL
            BY service, session)
| STATS <every session, vital and load time column> = MAX(<column>),
        <each *_values column> = TOP(<column>, 50, "asc"),
        pages = TOP(first_view, 30, "asc", page_url) WHERE page_url IS NOT NULL,
        exit = LAST(page_url, last_view) WHERE page_url IS NOT NULL
  BY service, session
| EVAL c_raw_<field> = <cleaned raw_<field>>, ...
| EVAL attribute_<name> = COALESCE(c_raw_<field>, ...)
| EVAL <vital and load time count> = COALESCE(<count>, 0), ...
| DROP raw_*, c_raw_*
```

- **The journey is its own branch.** Grouping every aggregation by page URL as well was the main
  cost of the query. The second branch reads only page views and runs alongside the session stats;
  the last `STATS` merges them, taking each column from the one row that has it. The branch filters
  are on the source fields, as the event flags wrap them in `COALESCE`, which keeps Lucene from
  applying them.
- **So are the web vitals**, which are about 7% of the events: computing their columns, p75s and
  counts on every event cost 19% to 32% of the query. A session without a vital has no row in
  their branch, so its vital counts are set to 0 after the merge. The load time, from the page
  loads only, has a branch of its own for the same reason.
- **A column per web vital**, so its p75 and sample count need no filter, and the thresholds
  compare a number instead of the vital's name.
- **Attributes are cleaned once per session.** The query keeps the raw fields of each group's
  latest event and cleans them (trimmed, `""` and `"null"` as missing) after the last stage:
  cleaning every event's fields first took about 40% of the query. Each raw field is cleaned into
  its own `c_raw_*` column before `COALESCE` so `COALESCE` sees only plain columns and runs
  ES|QL's eager evaluator on the final coordinator driver. Coalescing a group's fields per event,
  before the aggregation, would save another 5% to 9% but isn't equivalent: a blank value in a
  higher-priority field would win over a real value in a lower one, and then be cleaned to null.
- `FORK` needs Elasticsearch 9.4 or later, where its branches have no implicit `LIMIT 1000`.

On 5,000 sessions of synthtrace data, the `FORK` version takes 10% to 27% less time and 5% to 15%
less data-node CPU than aggregating per page URL first, depending on the segment layout, with
identical rows ([#306059](https://github.com/elastic/kibana/issues/306059)), and the vitals branch
another 19% to 32%. Cleaning raw attribute columns before `COALESCE` saved another 18% to 22% wall
time on the 3.4M-event synthtrace dataset (final coordinator driver CPU from 150 to 56 ms at
3,170 ids and 238 to 91 ms at 5,000 ids). On synthetic datasets with other attribute mixes it
ranged from no change to 80% faster and was never slower: the gain follows how many attributes
are only partly populated across the sessions of a batch, and is nil when every session has its
value on the same candidate or every earlier candidate is blank. It hasn't been measured on
production data. The measurements behind the task's design, where the time goes, and what was
tried and dropped are in
[`server/services/sessions/query_performance.md`](server/services/sessions/query_performance.md),
with how to check a change: run the old and new query on the same session ids and compare every
column of every row.

### Mobile sessions

A second task (`digital_experience:mobile-sessions-summaries`) summarizes EDOT Android and EDOT iOS
sessions into `digital-experience-sessions-mobile-<version>`, with the same loop, settings and
checkpoints as the browser one, and its own `MOBILE_SESSIONS_VERSION`, template and state. No page
reads them yet. It reads events with `telemetry.distro.name: elastic` and an `os.name` of
`Android`, `iOS` or `iPadOS`, but EDOT Browser's (`webjs`), rather than by the SDK language, as EDOT
Android's is `java`, like any Java backend, or by `telemetry.sdk.name`, which is the upstream one.
A summary has start/end time and duration, events,
crashes (`app.crash`, or `crash` from older EDOT iOS), screen views (EDOT iOS `UIViewController`
spans), taps (`app.widget.click`), HTTP requests (once per span id, as both SDKs may send a span
twice) and failed requests, the platform (`android` or `ios`, from the OS name), and the
environment, user, app version, build and installation id, device model identifier, OS,
connection type and geo attributes of its latest events (`MOBILE_SESSION_ATTRIBUTE_FIELDS`). An
EDOT iOS crash report's app and OS version come from its `Version:` and `OS Version:` lines
(`reportRelease()`, `reportOsVersion()`), not from the launch that sent it. The
installation id is a random id per install that both SDKs send, so it counts installs, a proxy for
users that needs no opt-in user id.

`screen_names` (a keyword list) holds the distinct `app.screen.name` of the session's events, as
sent, the first 100 in alphabetical order of at most `MAX_SCREEN_NAME_LENGTH` characters. Crash
group summaries hold `screen_names` too: the crash-time screens of the group's crashes, bounded the
same way (`screenNamesOf()`). The list isn't paired with `times`, so a group whose session crashed
on two screens matches either one for its occurrences in the range, even those on the other screen,
until each occurrence keeps its own screen.

##### Screens and rendering

The Overview's Views section and its rendering charts read the raw OTel events, not the summaries.
Like the Network tab, their routes tell whether the user can read only some of those indices
(`isPartial`), and the panels then warn that values may be missing. The Overview's KQL query
filters the session summaries, so it doesn't apply to these panels, which say so while one is set,
and don't refetch when it changes:

- `elastic.app.screen.load` spans (with `app.screen.name`), proposed to EDOT Android and EDOT iOS
  like the rendering events, give each screen's loads, its users (distinct `app.installation.id`)
  and its average load time. A retried export can store a span twice, so the tables count the loads
  with `COUNT_DISTINCT(span_id)` at its highest precision (40,000), in one pass per screen rather
  than one group per load, since the Overview reads them on every change. It is an estimate, within
  about 0.2% of the exact count on the synthtrace data, but the same in every table and the error
  rate, which count the same spans. A load stored twice weighs twice in the average load time. A
  screen needs `MOBILE_VIEWS_MIN_LOADS` (20) loads to rank among the slowest. Handled errors are `exception` events with `app.screen.name`, and the
  error rate is the errors divided by the loads of the screen. Crashes per screen read the
  crash-time `app.screen.name` of `app.crash` events, the EDOT iOS crashes sent too late left out as
  from every crash count. Errors and crashes are counted per record, as log records have no id to
  count them once by, so a retried export counts them twice. An app whose SDK sends no load spans
  has empty usage and slowest tables, and no error rate. The four tables are read apart: a failed one
  shows an error and lists in `failedTables`, and the section fails only when all four do.
- `elastic.app.screen.rendering` events, one per screen visit and proposed to the SDKs, carry
  `elastic.app.screen.frame.count`, `elastic.app.screen.frame.slow.count` (over 16 ms, up to
  700 ms) and `elastic.app.screen.frame.frozen.count` (over 700 ms), the first frame excluded.
  Android API 24+ and iOS 18+ send them. The Performance charts plot the share of visits with a
  frozen frame and the share of frames over 16 ms (slow plus frozen), both over the visits that sent
  the event only.
- The queries and their row mappers live in `common/mobile/views.ts` and
  `common/mobile/rendering.ts`; the route handlers only run them, as for the other raw-event panels.
- **Screen** is a regular mobile filter under **All filters**, with include and exclude, whose
  options list the screens of `screen_names` (`MV_EXPAND`ed). Clicking a row of a Views table
  toggles it. The summary panels then keep the sessions that showed the screen, the Crashes tab
  the crash groups with a crash on it, and the Views tables, the rendering charts and the Discover
  links the events on it.

Summaries are keyed by the **lowercased** `session.id` (`TO_LOWER` in the query, as EDOT iOS reports
uppercase ids), and the query filters each id as sent, lowercased and uppercased. Version 2 adds:
`exception_count` (every record with an `exception.type`, crashes included), `native_crash_count`
(crashes that are not React Native JavaScript errors, by `isJavascriptCrash()`'s rule), `anr_count`,
`perceived_anr_count` (ANRs the user could see, or from an SDK that doesn't tell) and `hang_count`
(by `elastic.error.kind`), `hang_duration_bins` (hangs per `HANG_DURATION_BINS` bin, from
`elastic.error.duration`), `hang_thresholds_ms` (the distinct `elastic.error.threshold` of its hangs)
and `app_start.cold` / `app_start.warm` (`sum_ms` and `count` of starts within `MAX_APP_START_MS`).
`http_request_duration` (`sum_ms` and `count` of the HTTP request spans that report a duration, each
span once) is shaped like `app_start.<type>`.

#### Companions

A platform can write more per-session summaries than its sessions', each into weekly indices of its
own: a **companion** (`SessionsPlatform.companions`, made with `sessionsCompanion()`). A companion
has a `name`, an `indexBase` and template, a summary query over the same window and ids as the
sessions', and a `placementOf` that gives each document its `_id` and the start and end whose weeks
name its index and a stranded copy's. For each batch the task runs every companion's query beside
the sessions', splits the batch when any of them fills its response, and writes each to its weeks.
A companion's query sorts its rows on a `page_key` column, so a batch of one session whose rows
still fill the response is read page by page, each after the last page's key.
Enabling puts each template and creates its current week; retention and a new version drop its
weeks with the sessions'. A new companion starts empty on a deployment that is already summarizing:
for its 30 days of history, bump the platform's version, which rebuilds the sessions and every
companion.

#### Crash group summaries

The same task also writes `digital-experience-sessions-crashes-mobile-<MOBILE_SESSIONS_VERSION>-<week>`
(`MOBILE_CRASH_GROUPS_INDEX_BASE`; template `digital-experience-sessions-crashes-mobile`): one
document per crash or freeze group of each session. It is the mobile platform's one companion
(`MOBILE_CRASH_GROUPS_COMPANION`, named `crash_groups`); the browser platform has none. For each batch it runs a second query (`mobileCrashGroupSummaryQuery`) over
the same window, ids and `TO_LOWER` key, on the on-time crash and freeze records of the logs alone
(`mobileSessionLogEvents`: a span with `elastic.error.kind` is no freeze report, and the session
query's freeze counts check `data_stream.type == "logs"` alike), fingerprinted with
`withCrashFingerprint` and grouped `BY service, session, fingerprint, kind`, so a crash and a
freeze that share a stored grouping key stay two groups. Either query filling the row limit splits
the batch, and a single session's groups are read in pages. The indices match `digital-experience-sessions-*` (so the documented
privileges cover them) but not `digital-experience-sessions-mobile-*`, so session readers never read
them.

- **`_id`:** `crashGroupDocumentId()`, a SHA-256 of service, session, kind and fingerprint, so a
  rebuild overwrites a group and a long stored grouping key stays within the 512-byte `_id` limit.
- **Weeks:** a group goes in the week of its `first_time`, and one whose crashes straddle a Monday
  clears its copy under the week of its `last_time`, as a session does with its start and end.
  Retention drops these weeks with the mobile sessions', by the same dates and margin, and a new
  version's cleanup drops the older version's.
- **Fields:** `session.id` (lowercased), `service.name`, `fingerprint`, `kind` (`crash`, `anr` or
  `hang`), `ios_report` and `javascript` (some crash of the group is an EDOT iOS report or a React
  Native JavaScript error), the latest crash's `type`, `count`,
  `first_time` and `last_time` (when the crashes happened, as `CRASH_TIME` dates them), `times`
  (each crash's, one per millisecond, so a range counts only its own), `release`
  (`crash_release`), `os.name`, `os.version` (`crash_os_version`), `device.model` (the
  `device.model.identifier` the device filter matches, as in the session summaries) and
  `device.model_name` (`deviceModelOf()`, the name the device breakdown shows), the release, OS and
  device trimmed and without `""` or `"null"`, as the session summaries clean them,
  `network.connection_type` and `geo.country_iso` (the session's, not the crash's: taken from the
  session's row of the same batch's session query, so the network and country filters keep a
  session and its crashes alike), `app.installation_id`, `environment` and `platform`.
- **Fingerprint rules:** the fingerprint is stored in the documents, so a change to the rules in
  `common/mobile/crash_fingerprint.ts` leaves the old groups under the old fingerprints until
  `MOBILE_SESSIONS_VERSION` is bumped, which rebuilds both.
- **Rebuilding:** only the sessions' weeks going missing rebuilds every session. A companion's are
  not checked, as retention empties the crash groups of an app that stopped crashing.
- **Enabling:** the `template` and `index` steps also put this template and create its current week.

#### Reading mobile summaries

Mobile views read the summaries only, through the shared queries in `server/lib/mobile/summary_queries.ts`:
`FROM digital-experience-sessions-mobile-<version>-*` for sessions and
`FROM digital-experience-sessions-crashes-mobile-<version>-*` for crash and freeze groups, of the
current `MOBILE_SESSIONS_VERSION` only, so the older version's weeks, until retention drops them,
never count a session twice. They never fall
back to raw events; the two exceptions are a group's latest crash record and its session's events
before the crash, each read for one session located through the summaries.

- **Scope:** `mobileSummariesScopeQuery` filters `service.name`, the page's filters (see
  **Filters**) and the environment. `mobileCrashGroupsScopeQuery` filters the same, on the crash's
  own `release`, OS and device, and the session's network and country, `kind` (`crashes`
  are `crash`, `freezes` are `anr` and `hang`) and groups with a crash in range (`times` in
  `[start, end)`). The queries then keep each group's crashes in the range only (`withCrashesIn`:
  `FORK`: the summaries inside the range keep their stored `count` and dates, and only those the
  range cuts through are expanded with `MV_EXPAND times`, filtered, and summed back per summary),
  so a range that ends between two crashes of a session counts, dates and breaks down only the one
  in it. The latest crash record
  is the newest at or before the group's last crash in the range, never a newer one no summary
  has yet.
- **Crash groups:** the Crashes tab's list groups the crash group summaries by `fingerprint`
  (`users` count distinct `app.installation_id`, `sessions` the summaries, `events` sum `count`,
  the latest `type` and session). A summary's release, OS and device are its latest crash's, so
  a range with only an earlier crash of the session still shows them: they rarely change within one. The summaries keep no message or frames: application text that
  the documented `digital-experience-sessions-*` grant would expose without the logs' field-level
  security. `crashGroupLabelsQuery` reads them from the logs instead, as the user, for the listed
  groups' latest sessions only (a term filter on their ids), each up to the latest crash its summary
  counted, so a crash not summarized yet never relabels it; a user who can't read the logs
  gets the groups without them, as partial. "New in" and the first crash come from the same
  summaries over `CRASH_NEW_LOOKBACK_DAYS` (or the range, if longer), of the service, environment
  and OS filter whatever the other page filters and the KQL query (the column tooltips say so), so a
  group is never new for a device or country it only now reached, while an OS whose builds number their releases apart keeps its own newest
  release: a group is new when the newest release, by `withLatestReleases` over the session summaries, is its only one
  in the lookback, never one of EDOT iOS reports nor one with an unversioned crash, and never when
  the mobile summaries don't reach back over the whole lookback (`SummariesReach.from`) or a
  summaries index is unreadable: a missing older release could be one retention or an unreadable
  index left out. Unreadable logs only drop the messages and frames, so they keep "New in". Every
  filter's options (`filterOptions`) and the environment picker read the crash group summaries too,
  counting crashes (`SUM(count)`); the list is partial when either summaries index is unreadable.
- **Filters:** Release, OS, OS version, Device, Network and Country, kept in the URL as Kibana
  filters in rison (`mobileFilters` on the page, `filters` on every mobile route, bounded and
  validated by `mobileFiltersParam` in `common/mobile/mobile_filters.ts`). Each takes up to
  `FILTER_VALUE_CAP` (10) values, each included or excluded; a filter's included values are OR'ed,
  its excluded ones are left out, and filters are AND'ed. `mobileFilterClauses` turns them into
  Query DSL on the session summaries (`SESSION_FILTER_FIELDS`: `app.version`, `os.name`,
  `os.version`, `device.model`, `network.connection_type`, `geo.country_iso`) or the crash group
  summaries (`CRASH_GROUP_FILTER_FIELDS`: the same, with the crash's `release`). An OS version is
  the OS and its major, e.g. `iOS 18`: a term on `os.name` and the major or a `major.` prefix on
  `os.version`. A session's network and country are its last ones, so a session that changed
  connection counts on its last one; Discover, over the raw events, filters each event by its own
  (`MOBILE_FILTER_VALUES`), which **Open in Discover**'s tooltip says, and so does the Network tab. Alert rules apply a single included OS and release
  (`toMobileAlertScope`); the Create alert flyout says when the view has other filters. Their view
  links carry them back as `mobileFilters`, and a rule grouped by release adds the group's release
  there from its ES|QL, as a quoted rison string.
- **Filter options:** `GET .../mobile_applications/{serviceName}/filter_options` lists each
  filter's values with their sessions over the session summaries (the Network tab's, with their
  requests over the request spans: `.../network/filter_options`), one query per filter
  (`getMobileFilterOptions`), each narrowed by the other filters and the environment but not by its
  own, so its other values stay selectable. The most used releases are listed newest first, sorted
  in the query as the `version` type orders them (`VERSION_PATTERN`: SemVer with at most 32
  dot-separated identifiers, so `1.10` is before `1.9` and `2.0.0` before `2.0.0-rc.1`), then the values that aren't
  versions (`v2.1.0`, `debug`), highest as text first; OS versions without a
  numeric major and values longer than their filter takes are dropped. Without a session that has a
  country, as it needs GeoIP at ingest, the Country filter's list says so. When the route fails, the Overview and Network tab say so in a
  callout with a retry that reloads the options only, and the pickers keep no options of other
  filters. The KPI route no longer lists options; it keeps the application's platforms and
  environments.
- **Release split:** with releases included, the release health lists those releases only (up to
  10, no "Other"); without, it lists the top 5 by sessions and "Other", and excluded releases are
  left out of both.
- **Totals and series:** totals count the sessions that overlap the range (`sessionOverlapFilters`);
  series bucket a session at its `start_time`, in `[start, end)`.
- **How they count:** a session is a document, so `sessions` is `COUNT(*)` and `users` counts
  distinct `app.installation_id`. `exceptions` sums `exception_count`, crashes included. Crashed
  sessions and users are those with a `native_crash_count`, so React Native JavaScript errors don't
  count. Start averages are `sum_ms / count` over the sessions' starts.
- **Freeze reports:** `getMobileFreezeReports` tells whether any session running in the
  `FREEZE_REPORTS_LOOKBACK_MS` before the range's end had an ANR or a hang.
- **What's missing:** a previous period starting before the summaries hold every session
  (`SummariesReach.summarizedFrom` of the mobile task: where the task started summarizing (again after a
  checkpoint older than the lookback, which leaves a gap) or the oldest week kept, whichever is later, no longer capped at 30 days) has no comparison (`previousPeriodInSummaries`), rather than a zero baseline; nor does one whose
  summaries lag behind its end by more than their threshold (`getMobileComparisonFrom`), which
  would read as a drop. The page's note
  shows when the KPIs come back without one. A crash without `session.id` has no summary and
  counts nowhere. A crash sent more than 24 hours late is left out, and what the task hasn't
  summarized yet is missing until it catches up. The partial-access warning
  (`isMobilePartialRead`) checks the summaries indices the route reads.

Mobile events arrive late more often than browser ones: both SDKs buffer them on disk while the
device is offline, and send a crash on the next launch, with that launch's resource. A crash so
ranks below every other event for the attributes. EDOT iOS gives it the send time as its
`@timestamp` and the crash time as its `observed_timestamp`, so a crash counts at the earlier of
the two; `common/mobile/crash_time.ts` is the only code that reads `observed_timestamp`, for the
summaries and the Crashes tab alike, until EDOT iOS sets `@timestamp` to the crash time
([rum-dev#107](https://github.com/elastic/rum-dev/issues/107)). As events have no ingest time to query by, every
hour, once the regular run has caught up, the task also rebuilds every session with an event in the
24 hours before its checkpoint, with what is left of the run's time; a pass that doesn't finish
carries on from where it stopped on the next runs, and one that fails keeps the regular run's
progress. A pass rebuilds its sessions up to the regular run's checkpoint, not up to the end of
its own window, so it never drops events the regular run has already summarized. A changed mobile
session is rebuilt from 48 hours before its window rather than 24, the longest session and the
latest crash, so a crash sent up to 24 hours late still sees all of its session; one sent later is
left out, as its session's rebuild could miss its other events and replace the full summary with a
partial one, and the Crashes tab leaves it out too, so both count the same crashes. It still
shows that its group crashed on its release, so a group's history keeps it, dated when it happened,
for "New in" and "First seen", reading reports sent up to 30 days after the range. An observed time more than 30 days before `@timestamp`, such as an exporter's zero, is
unset rather than late: that crash counts at its `@timestamp`, as in the Crashes tab. Discover
filters its time field on its range before the query runs, so the Crashes tab's Discover links use
`@timestamp`, which every crash has: until rum-dev#107, they leave out the iOS crashes of a past
range sent after it ended. The session ids decide what is read, so the range barely matters: 2 to 24 hours took
the same time. Events
that arrive more than 24 hours late are only summarized when another event of their session arrives.

### Enabling sessions

Sessions are set up with `POST /internal/digital_experience/sessions/enable`, which requires only
`read_digital_experience`: the Elasticsearch privileges below are the real gate. As the applications
list needs them, the app calls it by itself, once per visit, when status reports `autoEnable`:
sessions aren't set up (or their API key no longer works) and weren't turned off, Task Manager is
available, Kibana can store an API key, and the user passes the Elasticsearch checks below, which
status runs so that users who would fail write no failed audit event (`canEnable`). On top of that,
there must be an EDOT Browser or mobile event from the last 30 days to summarize (a `LIMIT 1` ES|QL
search per platform), so deployments without that data get no task or API key, and setting sessions
up must not have failed on this Kibana node in the last hour, so a setup that keeps failing isn't
retried, logged and audited on every visit. Otherwise users with `canEnable` get the **Set up
sessions** button instead. Each task is set up on its
own, so a reader only sets up the ones that need it (like the mobile task added by an upgrade)
without replacing the working key of the other. Without Task Manager or an encryption key, status
reports why (`setUpBlocker`) and the app says so instead of waiting for someone else to set sessions
up. The **Set up sessions** button retries a failed setup. The first such user to open the app is the one whose access the summaries
hold (see the security note below).

Once sessions work, changing that identity, or turning sessions off and back on, takes the
**Sessions → Manage session summaries** sub-feature privilege, part of **All**, in all spaces:
the task and index serve every space. Kibana only enforces all spaces in the role editor and role
API, so the routes also check `manage_digital_experience_sessions` globally. For anyone else,
enabling sessions that already work answers their current status without changing anything, so an
automatic setup that races another user's is harmless. The user also needs these Elasticsearch
privileges; when any is missing the request fails with a 403 listing them, before anything is
written:

- `traces-*.otel-*`, `logs-*.otel-*`: `read`, `view_index_metadata`
- `digital-experience-sessions-*`: `read`, `view_index_metadata`, `index`, `create_index`, `delete`,
  `delete_index`
- On serverless, the cluster privilege `read_security` (the predefined `admin` role has it; custom
  roles may not)

The read on `traces-*.otel-*` and `logs-*.otel-*` must also be unrestricted: no document- or
field-level security. Otherwise the task would only see that user's slice of the data, so every
other application's sessions (or fields) would silently stop updating for everyone. `has_privileges`
doesn't report these restrictions, so enabling also reads the user's index privileges and fails with
a 403 naming the affected patterns. It reads them with `GET _security/user/_privileges`, which
serverless only allows operator users; for everyone else there it reads the user's roles with
`_security/_authenticate` and the Query Role API, hence `read_security`. A pattern is refused when a
role's read that could apply to it has a `query` or field restriction, unless another role provably
reads all of it: one role with unrestricted read on a pattern is enough, even if another role
filters it. Roles that grant read through a regular expression, like serverless `editor`, pass when
unfiltered, as `has_privileges` already checked the read, but never lift another role's filter.
Elasticsearch can't report the privileges of an API key with its own role descriptors, nor of any API
key on serverless, so such keys are refused too; enable sessions as a user.

After the checks, enabling runs these steps, and a failure answers 500 naming the step
(`attributes.data.step`) with its details in the server log:

1. `credentials`: Kibana can store an API key, so `xpack.encryptedSavedObjects.encryptionKey` is set.
2. `template`: puts the `digital-experience-sessions-browser`, `digital-experience-sessions-mobile`
   and `digital-experience-sessions-crashes-mobile` index templates, as Kibana's internal user.
3. `index`: creates the browser and mobile sessions indices and the mobile crash groups index, as
   the user.
4. `task`: schedules the browser and mobile summaries tasks with API keys that Task Manager grants on
   the user's behalf, turns them back on if they were turned off, and runs them right away.

Every step is safe to repeat, and the steps before a failed one are harmless on their own, so
enabling again retries from where it failed. Enabling again also gives the task a new key, granted
on behalf of whoever enabled it last, and Task Manager invalidates the previous one. The task keeps
its state, so its summaries are kept. The task never runs as the Kibana internal user: only the
index template is the internal user's. Each enable writes a `digital_experience_sessions_enable`
audit event, successful or not. Status reports who last enabled sessions, and why the last run
failed, only to users who manage sessions in all spaces (`canManage`, which also shows the turn
off and on controls): Elasticsearch errors can name that user, their roles and indices, so the
others get a generic message. A run in progress doesn't stop enabling again
from replacing the key. Without Task Manager, sessions can't be enabled.

Like any granted key, the task's key has the access the user had when it was granted, and no
expiration. Anyone with `manage_api_key` or `manage_security`, or the enabling user with
`manage_own_api_key`, can invalidate it. The task's runs then fail with a 401, which status reports
as `apiKeyInvalid`. The app then sets sessions up again for the next user who can, which grants a
new key on their behalf; while that user lacks the Elasticsearch privileges, the callout stays.

`POST /internal/digital_experience/sessions/disable` turns sessions off for every space. It
requires `manage_digital_experience_sessions` in all spaces, answers 404 when sessions aren't set
up, and writes a `digital_experience_sessions_disable` audit event. It disables the browser and
mobile summaries tasks, keeping their state, their keys and the sessions indices, so readers still
see the summaries built so far,
marked as turned off (`disabled`, health `disabled`). The app never sets turned-off sessions up by
itself, and enabling them answers 403 to anyone who doesn't manage sessions in all spaces. Turning
them back on grants new keys, Task Manager invalidates the old ones, and each task carries on from
its checkpoint, rebuilding what it missed within the lookback. Removing a task
(`digital_experience:sessions-summaries`, `digital_experience:mobile-sessions-summaries`) with the
Task Manager API also stops it and invalidates its key.

`POST /internal/digital_experience/sessions/run` runs the browser summaries task now instead of at its
next interval, for a user waiting for the first sessions of an application. It needs only read
access, as it decides when the task runs and never what it reads (that is the enabling user's
access, as on the interval). It answers `{ started }` and never fails. Starting nothing costs one
read of the task: it starts nothing when sessions are off or still being built (which run again by
themselves), when the task ran in the last 10 seconds, or, once a session was written, when the
summaries are within 10 seconds of the sync delay. So any number of viewers make the task run at
most that often.

The Sessions tab checks for the first sessions while its list is empty and unfiltered, and only
until a first session has been written (`lastWriteAt` is of the task, so it says nothing of one
application once any wrote), while sessions are set up and healthy, and while the time range reaches
the present. Each check asks for a run and reads the status (again 3 seconds later when a run
started), unless a status request is still waiting for its answer. Checks wait 5 seconds at first,
then up to 30, and stop after 5 minutes; refreshing the list starts them again. The list is
fetched again only when `lastWriteAt` in the status changes, that is when a run wrote sessions, so
an application with no sessions does not keep the list being queried. While sessions rebuild, the
status is read every 2 seconds for the first 30 seconds of the rebuild and every 30 after that,
however often a page is left and shown again.

Until a run has written a session (`lastWriteAt` is `null` in the task state), it summarizes the
events inside the sync delay too, in the same pass (`reachNow`), but keeps the checkpoint at the
delay, or where the events have landed when the browser's ingest lags behind it: the next run
summarizes those events again from the checkpoint and rewrites the sessions, so events that were
still arriving are not lost. The first sessions of a deployment then show up within seconds of their
events rather than after the 60-second sync delay, at no more queries than a regular pass, and
sessions are never summarized twice in steady state. A new application in a deployment that already
has sessions still waits for the delay.

Turning sessions off leaves the task's key valid, unused, until they are turned back on. Revoking
it then was considered:

- **Revoking the Elasticsearch key from the plugin** (`invalidateAsInternalUser` with the task's
  `userScope.apiKeyId`): immediate, but on serverless the task may also hold a UIAM key, whose
  secret is encrypted on the task, so it would keep working. It would also have to skip keys the
  user supplied (`apiKeyCreatedByUser`), which Task Manager never revokes.
- **Removing the task, with the turned-off state kept elsewhere** (such as the index template's
  `_meta`): Task Manager revokes both keys and honors user-owned ones, but only after its removal
  delay (`invalidate_api_key_task.removalDelay`, an hour by default), and the checkpoint is lost, so
  turning sessions back on rebuilds the lookback.
- **A flag in the task state, with the run returning early**: the key stays valid just the same,
  writing the flag also needs the request, and the task would still run every minute.

So for now the key is only replaced when sessions are turned back on. To revoke it at once,
invalidate it with the security API.

### Scaling and freshness

Each run rebuilds every session that received new events from its whole history, so cost grows with
active sessions × events per session. On the same data at about 3M sessions a day, a prototype of
the same loop used 2 to 3 times less Elasticsearch CPU than the transform: about 23,000 changed
sessions in 2.1 to 2.7 seconds a run against 7.2 to 9.6, and a 625,000 session backfill in 99 to
126 seconds against 295. One setting trades cost for freshness, another speed for resources.
kibana.yml sets their defaults, and settings saved in the app win over them (see
[Session summaries settings](#session-summaries-settings)):

```yaml
xpack.digital_experience.sessions:
  frequency: 1m   # 1s–1h. Longer means fewer rebuilds of each active session: cheaper, but staler.
  concurrency: 2  # 1–4 summary queries at once. More keeps up with busier sites, for more resources.
```

- **`frequency`**: an active session is re-read and rewritten once per run. Going from `1m` to
  `2m`–`5m` cuts the work roughly 2–5× for long sessions, and adds about the same time to the session
  list's lag. Session detail reads raw events up to the longest a session lasts, so its timeline
  stays current; its summary figures are as fresh as the last run. A changed `frequency` applies
  from the task's next run once it has caught up.
- **`concurrency`**: a run rebuilds the changed sessions in queries of 5,000, this many at a time.
  At 75× the scale of the load tests each query took about 2 seconds, so one at a time needed more
  than the minute; each one more in flight costs Elasticsearch CPU and up to about 20 MB of Kibana
  memory while a run is busy (8 MB for 5,000 browser sessions), besides about 10 MB for the
  session ids of the window. At about 300,000 changed sessions a minute on two 32 vCPU nodes, 4
  instead of 2 cut a run from about 106 to 77 seconds, for an ES|QL request breaker peak of 352 MB
  and a worst Kibana event loop delay of 223 ms. It applies from the task's next run. Task Manager
  budgets a node's capacity by a task type's cost, set from kibana.yml's concurrency when Kibana
  starts: `Normal` for one or the default two and `Large` for three or four, which Task Manager
  budgets about 50 and 100 MB for. A companion's query adds no cost: the mobile crash groups are a
  few rows a batch, written page by page, and measured the mobile task's live heap stayed about
  the same with them (8.7 MB against 11.3 MB without, at the default two; about 40 MB in the worst
  case). A value saved in the app leaves the cost as it is, so one higher
  than kibana.yml's runs over the task's budget. Four is the maximum.

#### Measured capacity

Measured on Elastic Cloud with 2 data nodes and 2 Kibana instances (1.78 GB heap each), the default
settings, and synthetic EDOT Browser traffic with ongoing sessions (a median of 32 seconds, a p95 of
190, and about 40 events), sent live from the same region. A run covers one minute of events.

| Sessions with events a minute | Elasticsearch data nodes | Run time p50 | `lagSeconds` p50 / max | Elasticsearch CPU |
| --- | --- | --- | --- | --- |
| 6,500 | 2 × 8 GB | 6.9 s | 96 / 168 | 26% and 38% |
| 13,000 | 2 × 64 GB, 10 vCPU | 11.8 s | 103 / 130 | 34% and 54% |
| 27,000 | 2 × 64 GB, 10 vCPU | 28 s | 116 / 141 | 59% and 87% |

- **Cost:** about one second of run time per 1,000 changed sessions. A run with a minute of events
  from 27,000 sessions takes about 28 seconds, so the task ran on its one-minute cadence with its
  late-event probes partly skipped (`slowRuns`).
- **Parity:** the summaries matched the events exactly, in sessions and in their event counts, at each
  of these loads and across every restart of the Kibana instances.
- **The limit was Elasticsearch ingest, not the task:** at about 50,000 sessions with events a minute
  the data nodes ingested about 19,000 events a second and their CPU saturated, so events reached
  Elasticsearch minutes after their `@timestamp`. `lagSeconds` stayed near 100 seconds, as the
  checkpoint kept moving, but the sessions whose events were behind it were not summarized until the
  hourly probe rebuilt them, about 19 minutes after the load stopped. The status does not show late
  events that are waiting for a probe.
- **Several Kibana instances:** the summaries task is one task, so it runs on one instance at a time and
  more instances add failover, not throughput. Restarting every instance in turn moved the task to
  another one at its next run, with the checkpoint stepping a minute at a time and the lag under 125
  seconds.
- **Readers:** 100 simulated viewers of the Sessions list while ingesting at 6,500 sessions with events
  a minute left the list at about the same response time and the task's lag unchanged.
- **Rebuilding from scratch:** 980,000 sessions and 38.8 million events were rebuilt in about 10
  minutes, 1,600 sessions a second, after their summary indices were deleted, with Elasticsearch CPU
  under 35%, so the default `concurrency` limited it. That is slower than the prototype above, which
  summarized 21 fields. At 3M sessions a day, the 30 days a first run rebuilds are about 90 million
  sessions, which at this rate is about 15 hours. That figure is an extrapolation from sessions of this
  shape, not a measurement at that size.

#### Session summaries settings

**Sessions settings** in the ⋮ menu of the Sessions tab opens a flyout that changes both
settings for every space and for both summaries tasks, browser and mobile. Each task reads them at
the start of every run, so they apply from its next run without a restart; saving a new frequency
also runs both right away, so they don't wait out the previous interval. A kibana.yml change still
needs a restart. The same flyout turns sessions off.

- `GET /internal/digital_experience/sessions/settings`: the settings the tasks run with
  (`settings`), and kibana.yml's (`defaults`).
- `PUT /internal/digital_experience/sessions/settings`: saves `{ frequency?, concurrency? }`, with
  the bounds of kibana.yml, and answers like `GET`. It replaces the saved settings, so each one left
  out follows kibana.yml again; the flyout leaves out the ones that match kibana.yml. Send `{}` to go
  back to kibana.yml's settings: a request without a body answers 400. Each save writes a
  `digital_experience_sessions_settings_update` audit event, successful or not.

Both routes require `manage_digital_experience_sessions`, which the **Sessions → Manage session
summaries** sub-feature privilege grants, in all spaces only. Both also check it in every space,
like turning sessions off, and answer 403 without it, as how often and how widely the summaries
are built sets their cost for the whole cluster; a refused save is audited too. The settings live
in one hidden, space-agnostic saved object (`digital-experience-sessions-settings`). The privilege
also grants `all` on its type, so the routes read and write it as the user, and the saved objects
audit events name them. The tasks and the status, which every reader of sessions checks, read it
as the internal user; when it can't be read, they warn and use kibana.yml's settings.

Status reports the summaries as lagging when their checkpoint is more than three runs plus the sync
delay behind, and at least 5 minutes, once they have caught up; the task logs when a run starts
failing, with its error, and when runs work again. If the task falls behind under peak traffic, it
lags and then catches up; no data is lost.

> **Security note:** the sessions index contains summaries of everything the enabling user could
> read in the source indices, regardless of the document- and field-level security or index
> privileges of the people who later read it. Enable sessions with a user whose source access is
> appropriate for every reader of `digital-experience-sessions-*`.

### Applications list performance

The list's cost grows with the sessions that overlap the time range, about 150 ms per million on
one shard, not with the size of the index: the index sort on `start_time` keeps the time filter
cheap. On a local 9.7 node (3 GB heap) with 12M synthetic sessions over 30 days and 50 applications,
warm medians:

| Range (sessions)  | One search | Metrics and p75 searches at once |
| ----------------- | ---------- | -------------------------------- |
| 24 hours (400k)   | 110–155 ms | 75–100 ms                        |
| 7 days (2.8M)     | ~490 ms    | 270–330 ms                       |
| 30 days (12M)     | 2.0–2.1 s  | ~0.93 s                          |

At about 3M sessions a day that is roughly 0.3 s for 24 hours, 1.5 s for 7 days and 7 s for 30.
In one search, the 5 percentiles per application were half the time, the 15 vital sums about a
third, and the chart under a tenth. Listing the applications without metrics took 20 ms.

What was tried or considered, and kept as is for now:

- **Two searches at once (done):** Elasticsearch runs a search on a shard in one thread, so the
  p75 search alongside the metrics halves the time on a single shard. The total Elasticsearch CPU
  is the same, slightly more for the filter run twice, so the gain shrinks when many users load the
  list at once.
- **The p75 only for the table's page:** slower (2.5 s instead of 0.8 s for the p75 search over 30
  days). The table sorts by page loads, so its first page holds the busiest applications, 65% of
  the sessions here; the filter on them cost more than it saved; the p75 search would have to wait
  for the metrics; and the table sorts by the vitals in the browser, which needs them for every
  application.
- **ES|QL:** the same figures, with exact totals and p75 within a few milliseconds, in about the
  same time (10–25% faster over 30 days, slightly slower on short ranges). The cost is reading about
  30 columns per session and the percentiles, whatever the language, and ES|QL's `BUCKET` would lose
  the date histogram's time zone.
- **Dropping the p75 vitals from the list:** halves the cost, as the ratings come from the sums,
  but the list loses its p75 columns.
- **More primary shards:** spreads long ranges over several nodes; nothing on a single node, and
  more shards to manage.
- **Hourly rollups of the summaries:** the biggest gain for long ranges, but another index, task
  and query path to keep consistent with the summaries.

**Application cap and paging.** Each source returns at most 1,000 applications
(`MAX_APPLICATIONS_PER_SOURCE`), those with the most page loads, and the table sorts, searches and
pages them in the browser. An application costs about 17 buckets in the metrics search, so the cap
stays well below `search.max_buckets` (65,536), which would fail the whole search; it also bounds
the response and the table. Beyond the cap, the applications with the fewest page loads are left out
without notice, which a "top 1,000 by page loads" message would fix. Paging on the server was
considered:

- **Aggregations:** `composite` pages but can't sort by a metric such as page loads or a vital;
  `bucket_sort` still computes every bucket and only trims the response.
- **ES|QL:** sorts by any metric and has no bucket limit, so the cap could be a `LIMIT` after
  sorting, but it has no `OFFSET` (a page is `LIMIT` and a slice in Kibana), and `STATS` computes
  every application first, so a page costs as much as the whole list.
- **Either way:** the EDOT Browser and Classic RUM rows come from different indices and are merged
  by name, so a sorted page across both needs the top rows of each; searching, sorting and paging
  each become a request; and the summary and the "+ Classic RUM" hint need queries of their own.

Fetching the whole list once is simpler and no slower up to a few hundred applications. If lists of
thousands appear, the cheapest step is ES|QL for the sessions source without paging: sorted and
limited in the query, with no bucket limit.

**Retention.** Sessions older than the 30-day lookback are not deleted: the lookback only bounds what
the task builds. The list's time is unaffected, as above, but the index and its merges keep growing,
and the list's "kept for 30 days" message only describes what is built. A data stream with a 30-day
lifecycle, or a delete by query in the task, would bound it.

### Reading sessions

The applications list reads the sessions index as the current user too, and without `read` on it
lists no EDOT Browser application and warns of partial data (see [Applications](#applications-)).
Session routes require
`read_digital_experience` and query Elasticsearch as the current user, so
readers also need `read` on `digital-experience-sessions-*` (and on the source indices for the
session detail timeline). Without it they answer 403 naming those privileges; other failures are
logged and answer 500 without Elasticsearch details:

- `GET /internal/digital_experience/sessions/status` (fetched by `SessionsStatusProvider` only once
  a web page asks for it, and checked back only while one is open, at once when one opens again
  during a rebuild, so mobile pages and the list's
  Mobile tab the URL picks request none; on that tab, with the status unknown, the list keeps its
  Web tab, where sessions may still need setting up. The Mobile tab the list opens by itself, with
  only mobile rows, requests it and checks back while sessions rebuild, so the list fetches again,
  with their Web applications, once they're built; its refresh doesn't check the status): whether sessions are set up or turned off, the
  task's health, lag and last error, whether it is still building, how many days sessions are kept,
  whether the current user can set them up (`canEnable`) and whether the app should do it for them
  (`autoEnable`), what keeps anyone from
  setting them up (`setUpBlocker`), and whether the user manages them in all spaces (`canManage`),
  with the same for the mobile task under `mobile`.
- `GET /internal/digital_experience/applications/{serviceName}/sessions`: search, facets (browser,
  OS, country, entry page), the `environment`, `withJsErrors`, `withFailedRequests`, `withoutUser` (sessions with no user) and
  `minDurationMs` / `maxDurationMs` filters, sorting, pagination, KPIs, and how many days sessions
  are kept (`retentionDays`). A single included value uses the existing scalar param. Multiple
  values or exclusions use a bounded Rison `facets` param (`common/session_facets.ts`), also
  accepted by `sessions_histogram`. Each facet counts its values without its own selection.
  `preview=true` requests counts without hits or a previous-period comparison.
- `GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}`: summary,
  event timeline, per-page journey, and web vitals. The raw events are read from just before the
  session's start up to the longest a session lasts, with only the fields the timeline shows.

## Funnels

`POST /internal/digital_experience/applications/{serviceName}/funnels/results` counts how many
sessions, people or attribute values got to each step of a funnel, in order, and how long it took.
The definition, the result and the checks of a request are in `common/funnels.ts`; the query is in
`server/routes/funnels/`. Saved funnels, their results view and alerts take the definition as it is.

### Definition

- **Steps** (2 to 10): each has a stable `id`, one `match` (a step of a journey: `page`, `click` or
  `action`, and its `key`) with a mode (`is` or `wildcard`) and optional `conditions` on an attribute
  of the application (`is`, `isNot`, `contains`, `gt`, `lt`, `exists`). A `click` step's key is its
  CSS selector, an `action` step's key is the action's name, and a `page` step's key is its route or
  path.
- **`countBy`**: `session`, `user` or `attribute` (with its `field`). A person is the `user.id` an
  event carries, taken from any event of the session, so a session that signs in part-way is one
  person's; a visitor nothing names counts as their session. `identifiedShare` is how many of those
  that began are a person, so how far a count by user can be read as a count of people.
- **`scope`**: `acrossSessions` or `withinSession` (`countBy: session` is always within one).
- **`window`**: from 1 minute to 90 days, from the `firstStep` or the `previousStep`.
- What is typed but not built (several matches in a step, other modes, optional or disabled steps,
  repeats, `order`, `holdConstant`) is refused with the reason.

### Result and sampling

Per step: `reached` and `sessions`, the conversion from the first and from the previous step, the
drop-off, and the median and 90th percentile of the time from the previous step.

The counts are exact up to `maxIdentities` identities (50,000 unless the request asks for fewer or
more, at most 10,000,000). The first query counts the identities in a 256th of them. Above the limit
the funnel reads a deterministic share, a power of two, and the counts are estimated from it:
`sampling` has the `rate` and `sampled`. A count of sessions takes the sessions whose id is below a
bound, which is an index lookup that leaves the other sessions' events unread. A person or an
attribute value is taken by the hash of the identity once it is known, so none has their events cut
apart; the saving there is in the steps, not in reading the events. See
`server/routes/funnels/query_performance.md` for what each costs.

## Code layout

- `common/`: the API types (`common/types/`), Core Web Vitals thresholds and shared constants.
- `server/routes/applications/`: the list's route, its merge step and one folder per source (`otel/`,
  `classic/`); `server/routes/overview/` is the EDOT Browser Overview's route. Helpers shared across
  features are in `server/lib/` (`helpers/`, and `otel/` for the OTel queries).
- `server/services/sessions/`: the session summaries: the task, its ES|QL queries, the index, status,
  enabling and settings, with their routes and readers in `server/routes/sessions/`. The settings'
  saved object type is in `server/saved_objects/`.
- `public/pages/`: one folder per page (`applications_list/`, `application_details/`, `sessions/`,
  `session_detail/`, `frustration/`) with its own components, hooks and utils; what several pages
  share is in `public/components/`, `public/hooks/` and `public/utils/`. `public/application/` is the
  app shell. The applications list keeps each tab's components in `web/` and `mobile/`, and what both
  use in `components/`.
