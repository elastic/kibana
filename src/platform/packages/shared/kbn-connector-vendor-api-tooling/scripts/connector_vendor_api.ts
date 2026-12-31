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
import { collectCoverage } from '../src/record_connectors/connector_coverage/collect_coverage';
import type { PortedSpec } from '../src/portability/collect_portability';
import { collectPortabilityWithSpecs } from '../src/portability/collect_portability';
import { PORTABILITY_CODES } from '../src/portability/portability_codes';
import { serializeDocuments } from '../src/shared/common/serialize_documents';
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
import { hasManifest, MANIFEST, readManifest } from '../src/shared/common/vendor_api_files';
import { fetchTextForSources, secretsOf } from '../src/shared/spec/source_credentials';
import { JSON_HEADERS } from '../src/emulator/contract/json_headers';
import type { SavedSpecs } from '../src/shared/spec/saved_specs';
import { HttpStatusError } from '../src/shared/spec/http_status_error';
import type { PostForm, PostJson, PostResponse } from '../src/shared/spec/live_protocol_sources';

const SPEC_CACHE = path.join(REPO_ROOT, 'data', 'connector_vendor_api');
const DRIFT_REPORT = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'drift.json');
const SECRETS_REPORT = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'secrets.txt');
const DRIFT_SUMMARY = path.join(REPO_ROOT, 'target', 'connector_vendor_api', 'drift_summary.json');
// A vendor that doesn't answer fails its own fetch, not the whole run.
const FETCH_TIMEOUT_MS = 120_000;

const writeJson = async (file: string, value: unknown): Promise<void> => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
};

/** Writes `--coverage`'s or `--portability`'s documents, by default to `name` in `target`. */
const writeDocuments = async (
  name: string,
  documents: readonly object[],
  { report, asJson }: { readonly report: string | undefined; readonly asJson: boolean }
): Promise<string> => {
  const file = path.resolve(
    report ??
      path.join(REPO_ROOT, 'target/connector_vendor_api', `${name}.${asJson ? 'json' : 'ndjson'}`)
  );
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, serializeDocuments(documents, { asJson }));
  return file;
};

/** Writes each ported spec to `<connector id>.yaml` in `directory`; returns how many. */
const writeSpecs = async (directory: string, specs: readonly PortedSpec[]): Promise<number> => {
  await fs.mkdir(directory, { recursive: true });
  const written = specs.flatMap(({ connectorId, yaml }) =>
    yaml === undefined ? [] : [{ file: `${connectorId.replace(/^\./, '')}.yaml`, yaml }]
  );
  for (const { file, yaml } of written) {
    await fs.writeFile(path.join(directory, file), yaml);
  }
  return written.length;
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

const fetchWith = async (
  url: string,
  headers: Record<string, string>,
  redirect: 'follow' | 'error' = 'follow'
): Promise<string> => {
  const deadline = timeoutSignal(FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: deadline, headers, redirect });
    if (!response.ok) {
      throw new HttpStatusError(response.status, response.statusText);
    }
    return await readBounded(response, url);
  } finally {
    deadline.dispose();
  }
};

// A redirect would carry a credential's header to wherever it points, so one is an error.
const fetchWithHeaders = (url: string, headers: Record<string, string>): Promise<string> =>
  fetchWith(url, headers, Object.keys(headers).length > 0 ? 'error' : 'follow');

const send = async (
  url: string,
  headers: Record<string, string>,
  body: string
): Promise<PostResponse> => {
  const deadline = timeoutSignal(FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: deadline,
      redirect: 'error',
      headers,
      body,
    });
    if (!response.ok) {
      const answer = await readBounded(response, url).catch(() => undefined);
      throw new HttpStatusError(response.status, response.statusText, answer);
    }
    return {
      text: await readBounded(response, url),
      contentType: response.headers.get('content-type'),
      header: (name) => response.headers.get(name),
    };
  } finally {
    deadline.dispose();
  }
};

const postJson: PostJson = (url, headers, body) =>
  send(url, { ...headers, ...JSON_HEADERS }, JSON.stringify(body));

const postForm: PostForm = (url, headers, form) =>
  send(
    url,
    { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
    new URLSearchParams(form).toString()
  );

// Specs choose the URLs this reads, through their `$ref`s, so it sends no credentials.
const fetchText = (url: string): Promise<string> => fetchWith(url, {});

// The GitHub API allows 60 unauthenticated requests an hour per address, which a CI agent's shared
// address can use up. The `latest` pages manifests name there are read with the job's token. GitHub
// redirects renamed repositories, and fetch drops the authorization header on leaving the origin.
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
    const saveSpecs = flagsReader.string('save-specs');
    const specsFrom = flagsReader.string('specs-from');
    if (saveSpecs !== undefined && !flagsReader.boolean('drift')) {
      throw createFlagError('--save-specs only applies to --drift');
    }
    if (saveSpecs !== undefined && specsFrom !== undefined) {
      throw createFlagError('--save-specs needs the credentials that --specs-from does without');
    }
    const savedSpecs: SavedSpecs | undefined =
      saveSpecs !== undefined
        ? { directory: path.resolve(saveSpecs), mode: 'save' }
        : specsFrom !== undefined
          ? { directory: path.resolve(specsFrom), mode: 'read' }
          : undefined;
    const createCache = (fetchSpec: typeof fetchText) =>
      createSpecCache({ directory: SPEC_CACHE, fetchText: fetchSpec, refresh, now, log });

    if (flagsReader.boolean('secrets')) {
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        flagsReader.boolean('drift') ||
        flagsReader.boolean('surface') ||
        flagsReader.boolean('coverage') ||
        flagsReader.boolean('portability')
      ) {
        throw createFlagError('--secrets only lists the secrets the manifests name');
      }
      const wanted = flagsReader.string('connector');
      const connectors = wanted
        ? [await findConnector(wanted)]
        : (await listConnectors()).filter(({ directory }) => hasManifest(directory));
      const names = new Set<string>();
      for (const { connector, directory } of connectors) {
        try {
          const manifest = await readManifest(directory);
          for (const secret of manifest ? secretsOf(manifest) : []) {
            names.add(secret);
          }
        } catch (error) {
          // --drift reports it for this connector; the others still need their secrets.
          log.warning(`Skipping ${connector.metadata.id}: ${errorMessage(error)}`);
        }
      }
      // One name per line, for the pipeline to read each secret from Vault. Never a value.
      const secretsPath = path.resolve(flagsReader.string('report') ?? SECRETS_REPORT);
      await fs.mkdir(path.dirname(secretsPath), { recursive: true });
      await fs.writeFile(
        secretsPath,
        [...names]
          .sort()
          .map((name) => `${name}\n`)
          .join('')
      );
      log.success(`Wrote ${names.size} secret names to ${secretsPath}`);
      return;
    }

    if (
      flagsReader.boolean('json') &&
      !flagsReader.boolean('coverage') &&
      !flagsReader.boolean('portability')
    ) {
      throw createFlagError('--json only applies to --coverage and --portability');
    }
    if (flagsReader.boolean('portability') && flagsReader.boolean('coverage')) {
      throw createFlagError('--portability and --coverage each write their own report');
    }

    const specsDirectory = flagsReader.string('write-specs');
    if (specsDirectory !== undefined && !flagsReader.boolean('portability')) {
      throw createFlagError('--write-specs only applies to --portability');
    }

    const documentOptions = {
      report: flagsReader.string('report'),
      asJson: flagsReader.boolean('json'),
    };
    if (flagsReader.boolean('portability')) {
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        flagsReader.boolean('drift') ||
        flagsReader.boolean('surface')
      ) {
        throw createFlagError(
          '--portability reads the connectors and their committed artifacts and writes only the report, and the specs with --write-specs'
        );
      }
      const connectorId = flagsReader.string('connector');
      const { documents, specs } = await collectPortabilityWithSpecs(
        connectorId === undefined ? {} : { connectorIds: [connectorId] }
      );
      if (connectorId !== undefined && documents.length === 0) {
        throw createFlagError(`No connector has the id ${connectorId}`);
      }
      const written = await writeDocuments('portability', documents, documentOptions);
      log.success(`Wrote the portability of ${documents.length} action(s) to ${written}`);
      if (specsDirectory !== undefined) {
        const directory = path.resolve(specsDirectory);
        const count = await writeSpecs(directory, specs);
        log.success(`Wrote ${count} declarative spec(s) to ${directory}`);
        const untested = specs.filter(({ yaml }) => yaml === undefined);
        if (untested.length > 0) {
          log.warning(
            `Wrote none for connectors without a usable test request, which a spec needs: ${untested
              .map((spec) => spec.connectorId)
              .join(', ')}`
          );
        }
        for (const { connectorId: id, missing } of specs.filter(({ yaml }) => yaml)) {
          const byCode = Object.groupBy(missing, ({ code }) => code ?? 'unclassified');
          for (const [code, actions] of Object.entries(byCode)) {
            log.warning(
              `The spec of ${id} lacks ${actions.map(({ action }) => action).join(', ')}, so add them by hand. ${code}: ${PORTABILITY_CODES[code as keyof typeof byCode].description}`
            );
          }
        }
      }
      return;
    }

    if (flagsReader.boolean('coverage')) {
      // --surface reads --report, where --coverage writes it, so running both would
      // overwrite the drift report instead of surfacing it.
      if (
        check ||
        refresh ||
        flagsReader.boolean('inspect') ||
        flagsReader.boolean('drift') ||
        flagsReader.boolean('surface')
      ) {
        throw createFlagError(
          '--coverage reads the committed artifacts and writes only the report'
        );
      }
      const documents = await collectCoverage(REPO_ROOT);
      const written = await writeDocuments('coverage', documents, documentOptions);
      log.success(`Wrote the coverage of ${documents.length} connector(s) to ${written}`);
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
            fetchWithHeaders,
            postJson,
            postForm,
            savedSpecs,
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
      const cache = createCache(fetchText);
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
    // The drift pipeline refreshes what it found drifted, so authenticated sources take their
    // credential here too.
    const cache = createCache(
      fetchTextForSources(await readManifest(directory), {
        fetchText,
        fetchWithHeaders,
        postJson,
        postForm,
        savedSpecs,
      })
    );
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
      With --portability, writes one JSON document per action saying whether the declarative
      connector format can express it, and why not, as NDJSON or with --json one JSON array.
      --write-specs also writes the declarative specs themselves.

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
        'github-repo',
        'summary',
        'refresh-pr-body',
        'not-moved',
        'left-out',
        'write-specs',
        'save-specs',
        'specs-from',
      ],
      boolean: [
        'refresh',
        'check',
        'inspect',
        'drift',
        'surface',
        'coverage',
        'portability',
        'secrets',
        'json',
        'dry-run',
      ],
      help: `
        --connector  Connector metadata.id, for example datadog or .datadog (required unless --inspect,
                     --drift, --surface, --coverage, --portability or --refresh-pr-body)
        --source     name=url of a vendor spec to add or move; repeatable. Loads every source.
        --format     name=format of a source that is a Markdown API reference, whose url is its
                     llms.txt index: databricks-markdown or brave-markdown. Or one that is an HTML
                     page, whose url is that page: threatq-html (Aglio), otx-html (raml2html),
                     abuseipdb-html (Slate), duo-html (Duo's) or servicenow-markdown (a topic of ServiceNow's). Or graphql, whose url serves SDL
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
        --report     With --drift, where to write the JSON report; with --surface, where to read it
                     (default target/connector_vendor_api/drift.json). With --coverage or
                     --portability, where to write it (default
                     target/connector_vendor_api/coverage.ndjson or portability.ndjson, or the
                     same with .json with --json)
        --secrets    Write the names of the Vault secrets that the authenticated sources of
                     --connector, or of every connector with a manifest, name, one per line, to
                     --report (default target/connector_vendor_api/secrets.txt)
        --save-specs  With --drift, save what the authenticated sources answer to this folder, for a
                     run without their credentials to read with --specs-from
        --specs-from  With --drift, --refresh or --source, read the authenticated sources from this
                     folder, as --save-specs left it, instead of fetching them
        --surface    Turn the --report into GitHub issues in --github-repo, with gh and its
                     GITHUB_TOKEN, and write a summary listing the connectors to refresh
                     and how much of every connector the check covers
        --github-repo  With --surface, the repository of the issues, for example elastic/kibana
        --coverage   Write one document per connector with its direction, API type, emulator and
                     drift coverage, read from the committed artifacts; needs no network
        --portability  Write one document per action: whether the declarative connector format can
                     express it, the reason and format issue if not, and what the package knows
                     of the vendor's spec; needs no network. With --connector, only of that one
        --write-specs  With --portability, also write the declarative spec of each connector's
                     portable actions to this folder, as <connector id>.yaml. Replaces the files
                     it writes and leaves others alone, so start from an empty folder
        --json       With --coverage or --portability, write all the documents as one JSON array instead of one
                     document per line (NDJSON)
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
