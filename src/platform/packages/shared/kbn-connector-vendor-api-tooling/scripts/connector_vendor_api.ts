/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import path from 'path';
import { run } from '@kbn/dev-cli-runner';
import { createFailError, createFlagError } from '@kbn/dev-cli-errors';
import { REPO_ROOT } from '@kbn/repo-info';
import { timeoutSignal } from '@kbn/std';
import {
  getCodeOwnersEntries,
  getOwningTeamsForPath,
  getTeamByGithubHandle,
} from '@kbn/code-owners';
import type { DriftReportEntry } from '../src/drift_checking/drift_types';
import { detectDrift } from '../src/drift_checking/detect_drift';
import {
  findConnector,
  findVendorApiDirectory,
  listConnectors,
} from '../src/shared/common/find_connector';
import {
  collectCoverage,
  serializeCoverage,
} from '../src/record_connectors/connector_coverage/collect_coverage';
import { createGhIssueTracker } from '../src/drift_checking/handle_detected_drift/gh_issue_tracker';
import { inspectVendorApi } from '../src/record_connectors/inspect/inspect_vendor_api';
import { groupByName, parseFormat, parseNamed } from '../src/shared/common/source_flags';
import { createSpecCache } from '../src/shared/spec/spec_cache';
import {
  renderRefreshPrBody,
  surfaceDrift,
} from '../src/drift_checking/handle_detected_drift/surface_drift';
import { updateVendorApi } from '../src/record_connectors/record/update_vendor_api';
import { errorMessage } from '../src/emulator/schema/error_message';
import { hasManifest, MANIFEST } from '../src/shared/common/vendor_api_files';
import { HttpStatusError } from '../src/shared/spec/http_status_error';
import type { RuntimeReport } from '../src/drift_checking/runtime_signal/runtime_report';
import { detectRuntime } from '../src/drift_checking/runtime_signal/detect_runtime';
import { DEFAULT_THRESHOLDS } from '../src/drift_checking/runtime_signal/evaluate_runtime';
import { createOverviewClusterClient } from '../src/drift_checking/runtime_signal/overview_cluster';

const SPEC_CACHE = path.join(REPO_ROOT, 'data', 'connector_vendor_api');
const DRIFT_REPORT = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'drift.json');
const COVERAGE_REPORT = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'coverage.ndjson');
const COVERAGE_JSON_REPORT = path.join(
  REPO_ROOT,
  'target',
  'connector_vendor_api',
  'coverage.json'
);
const DRIFT_SUMMARY = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'drift_summary.json');
const RUNTIME_REPORT = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'runtime.json');
// A vendor that doesn't answer fails its own fetch, not the whole run.
const FETCH_TIMEOUT_MS = 120_000;

const writeJson = async (file: string, value: unknown): Promise<void> => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
};

// Microsoft Graph's spec, the largest, is about 46 MB.
const MAX_RESPONSE_BYTES = 256 * 1024 * 1024;

const readBounded = async (response: Response, url: string): Promise<string> => {
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    throw new Error(`${url} is larger than ${MAX_RESPONSE_BYTES} bytes`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      throw new Error(`${url} is larger than ${MAX_RESPONSE_BYTES} bytes`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
};

const fetchWith = async (url: string, headers: Record<string, string>): Promise<string> => {
  const deadline = timeoutSignal(FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: deadline, headers });
    if (!response.ok) {
      throw new HttpStatusError(response.status, response.statusText);
    }
    return await readBounded(response, url);
  } finally {
    deadline.dispose();
  }
};

// Specs choose the URLs this reads, through their `$ref`s, so it sends no credentials.
const fetchText = (url: string): Promise<string> => fetchWith(url, {});

// The GitHub API allows 60 unauthenticated requests an hour per address, which a CI agent's shared
// address can use up. The `latest` pages manifests name there are read with the job's token.
const fetchLatestPage = (url: string): Promise<string> => {
  const token = process.env.GITHUB_TOKEN;
  return fetchWith(
    url,
    token && new URL(url).hostname === 'api.github.com' ? { authorization: `Bearer ${token}` } : {}
  );
};

run(
  async ({ log, flagsReader }) => {
    const check = flagsReader.boolean('check');
    const refresh = flagsReader.boolean('refresh');
    const sources = Object.fromEntries(
      (flagsReader.arrayOfStrings('source') ?? []).map((flag) => parseNamed('source', flag, 'url'))
    );
    const formats = Object.fromEntries(
      (flagsReader.arrayOfStrings('format') ?? []).map(parseFormat)
    );
    const pages = groupByName('pages', 'prefix', flagsReader.arrayOfStrings('pages') ?? []);
    const endpoints = groupByName('endpoint', 'url', flagsReader.arrayOfStrings('endpoint') ?? []);
    const tools = groupByName('tool', 'url', flagsReader.arrayOfStrings('tool') ?? []);
    const captureFiles = Object.fromEntries(
      (flagsReader.arrayOfStrings('capture') ?? []).map((flag) =>
        parseNamed('capture', flag, 'file')
      )
    );
    const notes = Object.fromEntries(
      (flagsReader.arrayOfStrings('note') ?? []).map((flag) => parseNamed('note', flag, 'text'))
    );
    const captureFlagsGiven = Object.keys(captureFiles).length + Object.keys(notes).length > 0;
    const now = () => new Date();
    const cache = createSpecCache({ directory: SPEC_CACHE, fetchText, refresh, now, log });

    if (flagsReader.boolean('json') && !flagsReader.boolean('coverage')) {
      throw createFlagError('--json only applies to --coverage');
    }

    if (flagsReader.boolean('coverage')) {
      // --surface reads --report, where --coverage writes it, so running both would
      // overwrite the drift report instead of surfacing it.
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        flagsReader.boolean('drift') ||
        flagsReader.boolean('surface') ||
        flagsReader.boolean('runtime-signal')
      ) {
        throw createFlagError(
          '--coverage reads the committed artifacts and writes only the report'
        );
      }
      const asJson = flagsReader.boolean('json');
      const documents = await collectCoverage(REPO_ROOT);
      const reportPath = path.resolve(
        flagsReader.string('report') ?? (asJson ? COVERAGE_JSON_REPORT : COVERAGE_REPORT)
      );
      await fs.mkdir(path.dirname(reportPath), { recursive: true });
      await fs.writeFile(reportPath, serializeCoverage(documents, { asJson }));
      log.success(`Wrote the coverage of ${documents.length} connector(s) to ${reportPath}`);
      return;
    }

    const refreshPrBodyPath = flagsReader.string('refresh-pr-body');
    const notMoved = flagsReader.arrayOfStrings('not-moved') ?? [];
    const leftOut = flagsReader.arrayOfStrings('left-out') ?? [];
    if (refreshPrBodyPath === undefined && notMoved.length + leftOut.length > 0) {
      throw createFlagError('--not-moved and --left-out only apply to --refresh-pr-body');
    }
    if (refreshPrBodyPath !== undefined) {
      const reportPath = path.resolve(flagsReader.string('report') ?? DRIFT_REPORT);
      const report: DriftReportEntry[] = JSON.parse(await fs.readFile(reportPath, 'utf8'));
      const body = renderRefreshPrBody(report, process.env.BUILDKITE_BUILD_URL, {
        notMoved: new Set(notMoved),
        leftOut: new Set(leftOut),
      });
      const bodyPath = path.resolve(refreshPrBodyPath);
      await fs.mkdir(path.dirname(bodyPath), { recursive: true });
      await fs.writeFile(bodyPath, body);
      log.success(`Wrote the refresh PR description to ${bodyPath}`);
      return;
    }

    if (flagsReader.boolean('surface')) {
      const reportPath = path.resolve(flagsReader.string('report') ?? DRIFT_REPORT);
      const report: DriftReportEntry[] = JSON.parse(await fs.readFile(reportPath, 'utf8'));
      // The runtime report is optional: without it, surfacing judges drift alone.
      const runtimePath = path.resolve(flagsReader.string('runtime-report') ?? RUNTIME_REPORT);
      const runtime: RuntimeReport | undefined = await fs.readFile(runtimePath, 'utf8').then(
        (text) => JSON.parse(text),
        () => {
          log.warning(`No runtime report at ${runtimePath}; surfacing drift only`);
          return undefined;
        }
      );
      const repo = flagsReader.requiredString('github-repo');
      const connectors = await listConnectors();
      const specModules = new Map(
        connectors.map(({ connector, specModule }) => [connector.metadata.id, specModule])
      );
      const codeOwners = getCodeOwnersEntries();
      // The owners of the connector's module, not of its `vendor_api` folder, which CODEOWNERS
      // gives to the team owning this check whatever the connector.
      const ownersOf = (connector: string): readonly string[] => {
        const specModule = specModules.get(connector);
        return specModule ? getOwningTeamsForPath(specModule, codeOwners) : [];
      };
      const summary = await surfaceDrift({
        report,
        runtime,
        tracker: createGhIssueTracker(repo),
        repo,
        dryRun: flagsReader.boolean('dry-run'),
        ownersOf,
        // The label teams.jsonc gives each owning team; a team without one adds none.
        teamLabelsOf: (connector) => [
          ...new Set(
            ownersOf(connector).flatMap((team) => getTeamByGithubHandle(team)?.github.label ?? [])
          ),
        ],
        knownConnectors: new Set(
          connectors
            .filter(({ directory }) => hasManifest(directory))
            .map(({ connector }) => connector.metadata.id)
        ),
        // The runtime check covers connectors without artifacts too.
        registeredConnectors: new Set(connectors.map(({ connector }) => connector.metadata.id)),
        buildUrl: process.env.BUILDKITE_BUILD_URL,
        // Read from the committed artifacts, as --coverage does, so the summary can say what
        // share of the repository's connectors and actions the check covers. It only adds to
        // the summary, so failing to read it must not stop the issues from being surfaced.
        coverageDocuments: await collectCoverage(REPO_ROOT).catch((error) => {
          log.warning(`Leaving coverage out of the summary: ${errorMessage(error)}`);
          return undefined;
        }),
        log,
      });
      const summaryPath = path.resolve(flagsReader.string('summary') ?? DRIFT_SUMMARY);
      await writeJson(summaryPath, summary);
      log.success(`Wrote the drift summary to ${summaryPath}`);
      const failed = summary.actions.filter(({ action }) => action === 'failed');
      if (failed.length > 0) {
        throw createFailError(
          `${failed.length} connector(s) failed:\n${failed
            .map(({ connector, error }) => `  - ${connector}: ${error}`)
            .join('\n')}`
        );
      }
      return;
    }

    if (flagsReader.boolean('runtime-signal')) {
      const sourceFlagsGiven = [sources, formats, pages, endpoints, tools].some(
        (flags) => Object.keys(flags).length > 0
      );
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        flagsReader.boolean('drift') ||
        flagsReader.boolean('surface') ||
        sourceFlagsGiven ||
        captureFlagsGiven
      ) {
        throw createFlagError('--runtime-signal only reads the metrics and writes its report');
      }
      const { OVERVIEW_CLOUD_ID: cloudId, OVERVIEW_CLUSTER_API_KEY: apiKey } = process.env;
      if (!cloudId || !apiKey) {
        throw createFlagError(
          '--runtime-signal needs OVERVIEW_CLOUD_ID and OVERVIEW_CLUSTER_API_KEY: a read-only API key for the cluster the Kibana OTel metrics are queried on'
        );
      }
      const given = <T>(entries: Array<[string, T | undefined]>) =>
        Object.fromEntries(entries.filter(([, value]) => value !== undefined));
      const report = await detectRuntime({
        runEsql: createOverviewClusterClient({ cloudId, apiKey }),
        now,
        log,
        thresholds: {
          ...DEFAULT_THRESHOLDS,
          ...given([
            ['minDeployments', flagsReader.number('min-deployments')],
            ['minExecutions', flagsReader.number('min-executions')],
            ['minBaselineExecutions', flagsReader.number('min-baseline-executions')],
            ['handlerRate', flagsReader.number('handler-rate')],
            ['vendor4xxRate', flagsReader.number('vendor-4xx-rate')],
            ['vendor4xxRise', flagsReader.number('vendor-4xx-rise')],
          ]),
        },
      });
      const reportPath = path.resolve(flagsReader.string('report') ?? RUNTIME_REPORT);
      await writeJson(reportPath, report);
      if (report.status === 'unavailable') {
        log.warning(`The runtime check is unavailable (${report.error}), so it says nothing`);
      }
      log.success(
        `Wrote the runtime report of ${report.connectors.length} connector(s) to ${reportPath}`
      );
      return;
    }

    if (flagsReader.boolean('drift')) {
      const sourceFlagsGiven = [sources, formats, pages, endpoints, tools].some(
        (flags) => Object.keys(flags).length > 0
      );
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        sourceFlagsGiven ||
        captureFlagsGiven
      ) {
        throw createFlagError(
          '--drift always fetches the latest specs of the manifest sources and writes no artifacts'
        );
      }
      const driftedId = flagsReader.string('connector');
      const connectors = driftedId
        ? [await findConnector(driftedId)]
        : (await listConnectors()).filter(({ directory }) => hasManifest(directory));
      const report: DriftReportEntry[] = [];
      for (const { connector, directory } of connectors) {
        try {
          // Uncached, so the vendor's latest spec is compared.
          const drift = await detectDrift({
            connector,
            directory,
            fetchText,
            fetchLatestPage,
            now,
            log,
            // The connector's folder, for links in its issue
            folder: path.relative(REPO_ROOT, path.dirname(directory)),
          });
          log.info(`${drift.connector}: ${drift.outcome} (${drift.verdict})`);
          report.push(drift);
        } catch (error) {
          const reason = errorMessage(error);
          log.error(`${connector.metadata.id}: ${reason}`);
          report.push({ connector: connector.metadata.id, error: reason });
        }
      }
      const reportPath = path.resolve(flagsReader.string('report') ?? DRIFT_REPORT);
      await writeJson(reportPath, report);
      log.success(`Wrote the drift report of ${report.length} connector(s) to ${reportPath}`);
      return;
    }

    if (flagsReader.boolean('inspect')) {
      if (check) {
        throw createFlagError('--inspect checks nothing; leave out --check');
      }
      if (captureFlagsGiven) {
        throw createFlagError(
          '--inspect skips captured sources and writes no snapshots; record with --capture and --note instead'
        );
      }
      const inspectedId = flagsReader.string('connector');
      const directory = inspectedId ? await findVendorApiDirectory(inspectedId) : undefined;
      const { output, manifestUpdated, problems } = await inspectVendorApi({
        sources,
        formats,
        pages,
        directory,
        operations: flagsReader.arrayOfStrings('operation') ?? [],
        grep: flagsReader.string('grep'),
        depth: flagsReader.number('depth'),
        fetchText: cache.fetchText,
        fetchedAt: cache.fetchedAt,
        now,
        log,
      });
      log.write(output);
      if (directory && manifestUpdated) {
        log.info(
          `Added the sources to ${path.relative(REPO_ROOT, path.join(directory, MANIFEST))}`
        );
      }
      if (problems.length > 0) {
        throw createFailError(problems.join('\n'));
      }
      return;
    }

    const id = flagsReader.requiredString('connector');
    if (check && captureFlagsGiven) {
      throw createFlagError('--check writes nothing, so it takes no --capture or --note');
    }
    const captures = Object.fromEntries(
      await Promise.all(
        Object.entries(captureFiles).map(async ([name, file]) => {
          try {
            return [name, await fs.readFile(path.resolve(file), 'utf8')] as const;
          } catch (error) {
            throw createFlagError(`--capture ${name}=${file}: ${errorMessage(error)}`);
          }
        })
      )
    );
    const { connector, directory } = await findConnector(id);
    if (Object.keys(sources).length === 0 && !hasManifest(directory)) {
      throw createFlagError(
        `${id} has no vendor_api/manifest.json yet; pass its specs with --source`
      );
    }
    const { changed, problems } = await updateVendorApi({
      connector,
      directory,
      sources,
      formats,
      pages,
      endpoints,
      tools,
      captures,
      notes,
      refresh,
      check,
      fetchText: cache.fetchText,
      fetchedAt: cache.fetchedAt,
      now,
      log,
    });

    for (const file of changed) {
      const relative = path.relative(REPO_ROOT, path.join(directory, file));
      log.info(`${check ? 'Out of date' : 'Updated'}: ${relative}`);
    }
    if (problems.length > 0) {
      throw createFailError(
        `${problems.length} problem(s) recording ${id}:\n${problems
          .map((p) => `  - ${p}`)
          .join('\n')}`
      );
    }
    if (check && changed.length > 0) {
      throw createFailError(
        `Vendor API artifacts of ${id} are out of date; run node scripts/connector_vendor_api --connector ${id}`
      );
    }
    if (changed.length === 0) {
      log.success(`Vendor API artifacts of ${id} are up to date`);
    }
  },
  {
    description: `Records which vendor API operations a connector calls and writes its vendor_api artifacts.

      Without --source or --refresh, records offline against the committed snapshots.
      With --inspect, shows what the vendor specs offer instead, before or while writing the connector.
      With --drift, compares the committed artifacts with the vendor's latest specs and reports
      what changed, without writing them. With --surface, files or updates a GitHub issue per
      connector of that report that needs one, and closes those of connectors healthy again.
      With --coverage, writes one JSON document per connector (API type, emulator and drift
      coverage) as NDJSON, or as one JSON array with --json, from the committed artifacts.

      Fetched specs are kept in data/connector_vendor_api, so a spec inspected before writing a
      connector is the one it is recorded against. --refresh fetches them again.`,
    flags: {
      string: [
        'connector',
        'source',
        'format',
        'pages',
        'endpoint',
        'tool',
        'capture',
        'note',
        'operation',
        'grep',
        'depth',
        'report',
        'runtime-report',
        'github-repo',
        'summary',
        'refresh-pr-body',
        'not-moved',
        'left-out',
        'min-deployments',
        'min-executions',
        'min-baseline-executions',
        'handler-rate',
        'vendor-4xx-rate',
        'vendor-4xx-rise',
      ],
      boolean: [
        'refresh',
        'check',
        'inspect',
        'drift',
        'surface',
        'coverage',
        'json',
        'dry-run',
        'runtime-signal',
      ],
      help: `
        --connector  Connector metadata.id, for example datadog or .datadog (required unless --inspect,
                     --drift, --surface, --coverage or --refresh-pr-body)
        --source     name=url of a vendor spec to add or move; repeatable. Loads every source.
        --format     name=format of a source that is a Markdown API reference, whose url is its
                     llms.txt index: databricks-markdown or brave-markdown. Or one that is an HTML
                     page, whose url is that page: threatq-html (Aglio), otx-html (raml2html),
                     abuseipdb-html (Slate) or duo-html (Duo's). Or graphql, whose url serves SDL
                     or an introspection result, mcp, whose url serves a tools/list result, or
                     openrpc, whose url serves an OpenRPC document. Or a JSON-RPC reference with a
                     page per method, whose url the --pages are relative to: zabbix-html or
                     bitdefender-html. Kept in manifest.json.
        --endpoint   name=url the connector calls for a graphql, mcp or JSON-RPC source;
                     repeatable. Kept in manifest.json.
        --pages      name=prefix of the reference pages to fetch, absolute or relative to the
                     index, such as an API group's folder; or for a JSON-RPC reference, the page
                     of a method the connector calls, such as host/get. Repeatable. Kept in
                     manifest.json.
        --tool       name=url of one tool document of an mcp source, absolute or relative to its
                     url, for a vendor that publishes a document per tool rather than a tools/list
                     result; repeatable. Kept in manifest.json.
        --capture    name=file of a document the source's url only serves with credentials, fetched
                     by hand. Records against it, replaces the source's snapshot and marks the
                     source captured, so it is never fetched; needs a note
        --note       name=text of the source's note in manifest.json, such as what capturing it took
        --refresh    Fetch every source URL again, instead of using the specs fetched before
        --check     Write nothing; fail if artifacts would change or problems are found
        --inspect    List the operations of the --source specs, or of the connector's manifest
                     sources, with its overlay applied. With --connector, adds new --source specs
                     to its manifest.json, so recording needs no --source
        --operation  With --inspect, describe this operation instead: "METHOD /path" or an
                     operationId; repeatable
        --grep       With --inspect, list only operations matching this case-insensitive pattern
        --depth      With --inspect, how many $refs deep to inline schemas (default 4)
        --drift      Compare the artifacts of --connector, or of every connector with a manifest,
                     with the latest vendor specs: changes classified with oasdiff (OASDIFF_BIN or
                     oasdiff on the PATH), actions recorded against both, and whether that needs
                     a refresh or an issue. Writes nothing but the report
        --report     With --drift or --runtime-signal, where to write the JSON report; with --surface,
                     where to read the drift report
                     (default target/connector_vendor_api/drift.json). With --coverage, where to
                     write it (default target/connector_vendor_api/coverage.ndjson, or coverage.json
                     with --json)
        --surface    Turn the --report, and the runtime report, into GitHub issues in --github-repo, with gh and its
                     GITHUB_TOKEN, and write a summary listing the connectors to refresh
                     and how much of every connector the check covers
        --runtime-report  With --surface, where to read the runtime report, which opens issues for
                     connectors failing in production and keeps them open while they do
                     (default target/connector_vendor_api/runtime.json; drift alone without it)
        --github-repo  With --surface, the repository of the issues, for example elastic/kibana
        --coverage   Write one document per connector with its direction, API type, emulator and
                     drift coverage, read from the committed artifacts; needs no network
        --json       With --coverage, write all the documents as one JSON array instead of one
                     document per line (NDJSON)
        --runtime-signal  Read how spec connectors have been failing in the deployments Elastic runs,
                     from the Kibana OTel metrics, and judge each connector: a finding, healthy, or
                     unknown. Needs OVERVIEW_CLOUD_ID and OVERVIEW_CLUSTER_API_KEY, a read-only key
                     for the cluster those metrics are queried on. Writes only the report, which
                     is --report (default target/connector_vendor_api/runtime.json). When the
                     query fails or returns nothing the report is unavailable and says nothing
                     about any connector
        --min-deployments  With --runtime-signal, how many distinct deployments must show a
                     failure before it is a finding (default 2)
        --min-executions  With --runtime-signal, the executions a sub-action needs in the last
                     7 days to be judged (default 50)
        --min-baseline-executions  With --runtime-signal, the executions the baseline needs for a
                     rise to count (default 200)
        --handler-rate  With --runtime-signal, the share of executions that fail in connector code
                     above which it is a finding (default 0.01)
        --vendor-4xx-rate  With --runtime-signal, the share of executions the vendor rejects
                     below which a rise is no finding (default 0.02)
        --vendor-4xx-rise  With --runtime-signal, how many times its baseline that share must reach
                     (default 3)
        --dry-run    With --surface, read the issues but only log what would be written
        --summary    With --surface, where to write the summary
                     (default target/connector_vendor_api/drift_summary.json)
        --refresh-pr-body  Write the refresh PR's description for the --report to this file, as
                     the refresh went
        --not-moved  With --refresh-pr-body, a connector whose move to a newer version failed,
                     so the PR refreshes the version it has; repeatable
        --left-out   With --refresh-pr-body, a connector whose refresh failed, which the PR leaves
                     out; repeatable
      `,
    },
  }
);
