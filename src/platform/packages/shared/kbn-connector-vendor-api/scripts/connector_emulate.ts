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
import { createFlagError } from '@kbn/dev-cli-errors';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ToolingLog } from '@kbn/tooling-log';
import type { ContractCall, Emulator } from '../src/emulator/fetch/emulator_types';
import type { McpControlRequest } from '../src/emulator/server/emulator_mcp';
import type { OAuthEndpoints } from '../src/emulator/auth/token_urls';
import type { PaginatedOperation } from '../src/emulator/engine/pagination_descriptor';
import { combineEmulators, emulatorCredential } from '../src/emulator/fetch/combine_emulators';
import {
  CONTROL_PATH,
  createEmulatorControlHandler,
} from '../src/emulator/server/emulator_control';
import { createCertificateAuthority } from '../src/emulator/server/certificate_authority';
import { createEmulatorFetch } from '../src/emulator/fetch/create_emulator_fetch';
import { createEmulatorProxy } from '../src/emulator/server/create_emulator_proxy';
import { fixedHttpsOrigins } from '../src/emulator/fetch/fixed_https_origins';
import {
  connectorOAuthEndpoints,
  oauthOrigins,
} from '../src/emulator/serve/connector_oauth_endpoints';
import type { FoundConnector } from '../src/shared/common/find_connector';
import { listConnectors } from '../src/shared/common/find_connector';
import type { ResponseFixture } from '../src/emulator/engine/stored_responses';
import {
  committedResponseFixtures,
  readRecordings,
  readResponseFixtures,
} from '../src/emulator/serve/load_responses';
import { readFixtures } from '../src/shared/common/fixtures';
import { readEventFixtures, toConnectorEvents } from '../src/shared/common/event_fixtures';
import type { ConnectorEvents } from '../src/emulator/server/event_sender';
import { createEventSender } from '../src/emulator/server/event_sender';
import { hasManifest, readOptional, RECORDINGS } from '../src/shared/common/vendor_api_files';
import { groupByName, parseFormat, parseNamed } from '../src/shared/common/source_flags';
import type { LoadSpecSourcesOptions } from '../src/shared/spec/load_spec_sources';
import { loadSpecSources } from '../src/shared/spec/load_spec_sources';
import type { VendorSpecs } from '../src/shared/spec/load_vendor_specs';
import { loadVendorSpecs } from '../src/shared/spec/load_vendor_specs';

const DEFAULT_PORT = 5690;
const DEFAULT_CA_DIRECTORY = path.join(REPO_ROOT, 'data', 'connector_emulate');
/** What the specs passed with `--source` are served as, in logs and the control endpoints. */
const SPECS_NAME = 'specs';

const fetchText = async (url: string): Promise<string> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  return response.text();
};

/** Loads the CA from `directory`, creating it on first use, so Kibana's trust survives restarts. */
const loadCertificateAuthority = async (directory: string) => {
  const certFile = path.join(directory, 'ca.crt');
  const keyFile = path.join(directory, 'ca.key');
  const [cert, key] = await Promise.all([readOptional(certFile), readOptional(keyFile)]);
  if (cert !== undefined && key !== undefined) {
    return { certificateAuthority: createCertificateAuthority({ cert, key }), certFile };
  }
  const certificateAuthority = createCertificateAuthority();
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(certFile, certificateAuthority.cert);
  await fs.writeFile(keyFile, certificateAuthority.key, { mode: 0o600 });
  return { certificateAuthority, certFile };
};

// Hosts that several connectors call, whose requests need the connector's credential.
const sharedOrigins = (originsByConnector: ReadonlyMap<string, readonly string[]>) => {
  const connectorsByOrigin = new Map<string, string[]>();
  for (const [connector, origins] of originsByConnector) {
    for (const origin of origins) {
      connectorsByOrigin.set(origin, [...(connectorsByOrigin.get(origin) ?? []), connector]);
    }
  }
  return [...connectorsByOrigin].filter(([, connectors]) => connectors.length > 1);
};

const kibanaSettings = (proxyUrl: URL, certFile: string, origins: readonly string[]): string =>
  [
    `xpack.actions.proxyUrl: ${proxyUrl.href.replace(/\/$/, '')}`,
    ...(origins.length === 0
      ? []
      : [
          'xpack.actions.customHostSettings:',
          ...origins.flatMap((url) => [
            `  - url: ${url}`,
            `    ssl.certificateAuthoritiesFiles: ${certFile}`,
          ]),
        ]),
  ].join('\n');

const MAX_LOGGED_ARGUMENTS = 300;

const logMcpRequest = (log: ToolingLog, request: McpControlRequest) => {
  if (!('tool' in request)) {
    log.info(
      `[mcp] ${
        request.method === 'initialize'
          ? `${request.client ?? 'a client'} connected`
          : request.method
      }`
    );
    return;
  }
  const args = JSON.stringify(request.arguments);
  const line = `[mcp] ${request.tool} ${
    args.length > MAX_LOGGED_ARGUMENTS ? `${args.slice(0, MAX_LOGGED_ARGUMENTS)}…` : args
  } → ${request.summary}`;
  if (request.isError) {
    log.warning(line);
  } else {
    log.info(line);
  }
};

const logCall = (
  log: ToolingLog,
  {
    request,
    operation,
    responseSource,
    status,
    requestViolations,
    responseViolations,
  }: ContractCall,
  prefix = ''
) => {
  const served =
    responseSource === 'fixture' ||
    responseSource === 'recording' ||
    responseSource === 'runtime-fixture';
  const line = `${prefix}${status} ${request}${operation ? ` (${operation})` : ''}${
    served ? ` [${responseSource}]` : ''
  }`;
  const violations = [...requestViolations, ...responseViolations];
  if (status >= 400 || violations.length > 0) {
    log.warning([line, ...violations.map(({ message }) => `  - ${message}`)].join('\n'));
  } else {
    log.info(line);
  }
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The connector's `metadata.id` without the leading dot, as flags and credentials name it. */
const connectorName = ({ connector }: FoundConnector) => connector.metadata.id.replace(/^\./, '');

const isRecorded = ({ directory }: FoundConnector) => hasManifest(directory);

const SCOPED_PATH = /^([a-z0-9][a-z0-9_-]*)=(.+)$/;

/**
 * Reads `--fixtures` or `--recordings` values: `<connector>=<path>`, or a plain path when one
 * connector is served.
 */
const pathsByConnector = (
  flag: string,
  values: readonly string[],
  connectors: readonly string[]
): Map<string, string> => {
  const paths = new Map<string, string>();
  for (const value of values) {
    const scoped = SCOPED_PATH.exec(value);
    if (scoped && connectors.includes(scoped[1])) {
      paths.set(scoped[1], path.resolve(scoped[2]));
    } else if (connectors.length === 1) {
      paths.set(connectors[0], path.resolve(value));
    } else {
      throw createFlagError(
        `--${flag} ${value}: name the connector, as <connector>=<path>, when serving several (${connectors.join(
          ', '
        )})`
      );
    }
  }
  return paths;
};

// Lists the connectors once, as each lookup imports every spec.
const findEach = async (ids: readonly string[]): Promise<FoundConnector[]> => {
  const listed = await listConnectors();
  return ids.map((id) => {
    const wanted = id.startsWith('.') ? id : `.${id}`;
    const match = listed.find(({ connector }) => connector.metadata.id === wanted);
    if (!match) {
      throw createFlagError(`No connector in all_specs.ts has metadata.id "${wanted}"`);
    }
    return match;
  });
};

const findConnectors = async (ids: readonly string[], all: boolean): Promise<FoundConnector[]> => {
  if (all === ids.length > 0) {
    throw createFlagError('pass either --connector, --all or --source');
  }
  const found = all ? (await listConnectors()).filter(isRecorded) : await findEach(ids);
  const missing = found.filter((connector) => !isRecorded(connector));
  if (missing.length > 0) {
    throw createFlagError(
      `${missing
        .map(({ connector }) => connector.metadata.id)
        .join(
          ', '
        )} has no vendor_api/manifest.json; record it with node scripts/connector_vendor_api`
    );
  }
  return found;
};

/** A connector, or the specs passed with `--source`, and what its emulator serves. */
interface Served {
  readonly name: string;
  readonly specs: VendorSpecs['specs'];
  readonly pagination: readonly PaginatedOperation[];
  /** The responses the connector's `fixtures.json` gives its actions. */
  readonly fixtures?: readonly ResponseFixture[];
  /** The connector's committed recordings. */
  readonly recordings?: string;
  readonly oauth?: OAuthEndpoints;
  /** The vendor events the emulator can send to Kibana, from the connector's `events.json`. */
  readonly events?: ConnectorEvents;
}

const serveConnector = async (
  found: FoundConnector,
  latest: boolean,
  log: ToolingLog
): Promise<Served> => {
  const { connector, directory } = found;
  const { specs, pagination } = await loadVendorSpecs({ directory, latest, fetchText, log });
  const eventFixtures = connector.events ? await readEventFixtures(directory) : undefined;
  return {
    name: connectorName(found),
    specs,
    pagination,
    fixtures: committedResponseFixtures(await readFixtures(directory)),
    recordings: path.join(directory, RECORDINGS),
    oauth: connectorOAuthEndpoints(connector),
    ...(eventFixtures ? { events: toConnectorEvents(connector.metadata.id, eventFixtures) } : {}),
  };
};

// Specs any connector could call, given as the vendor publishes them, for an API no connector is
// written against yet.
const serveSources = async (
  sources: Omit<LoadSpecSourcesOptions, 'fetchText' | 'log'>,
  log: ToolingLog
): Promise<Served> => ({
  name: SPECS_NAME,
  specs: await loadSpecSources({ ...sources, fetchText, log }),
  pagination: [],
});

run(
  async ({ log, flagsReader }) => {
    const ids = (flagsReader.arrayOfStrings('connector') ?? []).flatMap((value) =>
      value.split(',').filter(Boolean)
    );
    const all = flagsReader.boolean('all');
    const spec = flagsReader.enum('spec', ['snapshot', 'latest']) ?? 'snapshot';
    const port = flagsReader.number('port') ?? DEFAULT_PORT;
    const host = flagsReader.string('host') ?? '127.0.0.1';
    const caDirectory = flagsReader.path('ca-dir') ?? DEFAULT_CA_DIRECTORY;

    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw createFlagError(`--port must be a port number, got ${port}`);
    }

    const specSources = Object.fromEntries(
      (flagsReader.arrayOfStrings('source') ?? []).map((flag) =>
        parseNamed('source', flag, 'url or file')
      )
    );
    const servesSources = Object.keys(specSources).length > 0;
    if (servesSources && (all || ids.length > 0 || flagsReader.string('spec') !== undefined)) {
      throw createFlagError(
        '--source serves the specs it names, without a connector; --connector, --all and --spec serve recorded connectors'
      );
    }
    const sourceOptions = {
      sources: specSources,
      formats: Object.fromEntries((flagsReader.arrayOfStrings('format') ?? []).map(parseFormat)),
      pages: groupByName('pages', 'prefix', flagsReader.arrayOfStrings('pages') ?? []),
      endpoints: groupByName('endpoint', 'url', flagsReader.arrayOfStrings('endpoint') ?? []),
      tools: groupByName('tool', 'url', flagsReader.arrayOfStrings('tool') ?? []),
    };
    const { formats, pages, endpoints, tools } = sourceOptions;
    if (
      !servesSources &&
      [formats, pages, endpoints, tools].some((byName) => Object.keys(byName).length > 0)
    ) {
      throw createFlagError('--format, --pages, --endpoint and --tool describe a --source');
    }

    const served: Served[] = [];
    if (servesSources) {
      served.push(await serveSources(sourceOptions, log));
    } else {
      for (const found of await findConnectors(ids, all)) {
        served.push(await serveConnector(found, spec === 'latest', log));
      }
    }
    const single = served.length === 1;

    const names = served.map(({ name }) => name);

    const fixturesFiles = pathsByConnector(
      'fixtures',
      flagsReader.arrayOfStrings('fixtures') ?? [],
      names
    );

    const recordingsPaths = pathsByConnector(
      'recordings',
      flagsReader.arrayOfStrings('recordings') ?? [],
      names
    );

    const emulators: Record<string, Emulator> = {};
    const originsByConnector = new Map<string, string[]>();
    const authorizationCodeConnectors: string[] = [];
    const sources: string[] = [];

    let fixtureCount = 0;
    let recordingCount = 0;

    for (const {
      name,
      specs,
      pagination,
      fixtures: committedFixtures = [],
      recordings: committedRecordings,
      oauth,
    } of served) {
      if ((oauth?.authorizationUrls ?? []).length > 0 || oauth?.unlisted?.authorization === true) {
        authorizationCodeConnectors.push(name);
      }

      // Recordings given for this run come first, so they win over the committed ones.
      const runRecordings = recordingsPaths.get(name);

      const recordings = [
        ...(runRecordings ? await readRecordings(runRecordings) : []),
        ...(committedRecordings
          ? await readRecordings(committedRecordings, { optional: true })
          : []),
      ];

      // Fixtures given for this run come first, so they win over the committed ones.
      const fixturesFile = fixturesFiles.get(name);
      const fixtures = [
        ...(fixturesFile ? await readResponseFixtures(fixturesFile) : []),
        ...committedFixtures,
      ];

      emulators[name] = createEmulatorFetch({
        specs,
        pagination,
        fixtures,
        recordings,
        // So GET /_emulator/calls shows what Kibana sent and got, with secrets redacted.
        capture: true,
        onCall: (call) => logCall(log, call, single ? '' : `[${name}] `),
        oauth,
      });

      originsByConnector.set(name, [
        ...new Set([...fixedHttpsOrigins(specs), ...(oauth ? oauthOrigins(oauth) : [])]),
      ]);

      const specNames = Object.keys(specs).join(', ');

      sources.push(`${name} (${specNames})`);

      fixtureCount += fixtures.length;
      recordingCount += recordings.length;
    }
    // Each emulator logs its own calls; this logs requests none of them matches.
    const emulator = combineEmulators(emulators, { onCall: (call) => logCall(log, call) });

    for (const { connector, source, operation, violations } of emulator.rejectedResponses) {
      log.warning(
        [
          `Not serving the ${source} for ${
            single ? '' : `${connector} `
          }${operation} (paths are relative to the server URL; GET ${CONTROL_PATH}/operations lists them):`,
          ...violations.map(({ message }) => `  - ${message}`),
        ].join('\n')
      );
    }

    const { certificateAuthority, certFile } = await loadCertificateAuthority(caDirectory);

    const connectorEvents = Object.fromEntries(
      served.flatMap(({ name, events }) => (events ? [[name, events] as const] : []))
    );
    const events =
      Object.keys(connectorEvents).length > 0
        ? createEventSender({
            connectors: connectorEvents,
            setFixtures: (fixtures, connector) =>
              emulator.runtimeFixtures.set(fixtures, { connector }),
          })
        : undefined;

    const proxy = createEmulatorProxy({
      fetch: emulator.fetch,
      certificateAuthority,
      control: createEmulatorControlHandler(emulator, {
        onRequest: (request) => logMcpRequest(log, request),
        ...(events ? { events } : {}),
      }),
    });
    const proxyUrl = await proxy.listen(port, host);
    const controlUrl = (endpoint: string) => new URL(`${CONTROL_PATH}/${endpoint}`, proxyUrl).href;

    log.success(`🏃‍♂️ Connector Emulator is now running at ${proxyUrl.href}\n`);

    log.info(
      [
        '🪞 Emulating the following third party services:',
        ...[...sources].sort().map((source) => `- ${source}`),
        '',
      ].join('\n')
    );

    const { length: rejectedCount } = emulator.rejectedResponses;
    const loaded = `${plural(fixtureCount, 'fixture')} and ${plural(
      recordingCount,
      'recording'
    )} loaded`;

    log.info(
      `${loaded}${rejectedCount > 0 ? ` (${rejectedCount} not served, listed above)` : ''}.${
        fixtureCount + recordingCount === 0
          ? ' Run with --help to find out how to pass fixtures or use recordings.'
          : ''
      }\n`
    );

    log.info(
      [
        'Emulator control endpoints:',
        `- GET ${controlUrl('calls')}?since=<n>`,
        `- POST ${controlUrl('reset')}`,
        `- GET ${controlUrl('operations')}`,
        `- GET ${controlUrl('operations')}/<id>[?source=<name>]`,
        `- GET, PUT ${controlUrl('fixtures')}`,
        `- DELETE ${controlUrl('fixtures')}[?operation=<id>&source=<name>]`,
        ...(events
          ? [
              `- GET, POST ${controlUrl('events')} to list and send vendor events (${events.connectors.join(
                ', '
              )})`,
              `- GET, POST, DELETE ${controlUrl('subscriptions')} for the Kibana connectors they go to`,
              `- GET ${controlUrl('deliveries')}?since=<n>`,
            ]
          : []),
        ...(single ? [] : ['Add ?connector=<id> to scope them to one connector.']),
        '',
      ].join('\n')
    );

    log.info(
      [
        'MCP server for agents:',
        controlUrl('mcp'),
        `Add it to Claude Code with: claude mcp add --transport http emulator ${controlUrl('mcp')}`,
        '',
      ].join('\n')
    );

    log.info('Start Kibana with these settings in config/kibana.dev.yml:');

    const origins = [...new Set([...originsByConnector.values()].flat())].sort();
    // Written without the log prefix, which indents every line after the first, so the YAML
    // can be pasted as printed.
    log.write(`\n${kibanaSettings(proxyUrl, certFile, origins)}\n`);

    log.info(
      `For vendor hosts that come from connector config, start Kibana with NODE_EXTRA_CA_CERTS=${certFile} instead of the customHostSettings; it trusts the CA for every host. If config/kibana.dev.yml already sets xpack.actions.customHostSettings, add these entries to that list.`
    );

    if (authorizationCodeConnectors.length > 0) {
      log.info(
        [
          `${authorizationCodeConnectors.join(
            ', '
          )} can sign in through the browser (OAuth authorization code), which also needs:`,
          '- server.publicBaseUrl in config/kibana.dev.yml, such as http://localhost:5601 with any base path, which Kibana builds the OAuth redirect URI from;',
          `- a browser that sends its requests through the emulator, so the vendor's authorize page is the emulator's: for example a throwaway Chrome profile started with --proxy-server=${proxyUrl.href.replace(
            /\/$/,
            ''
          )} --ignore-certificate-errors --user-data-dir=<empty directory>. Browsers don't proxy localhost, so Kibana stays reachable.`,
        ].join('\n')
      );
    }

    if (!single) {
      const shared = sharedOrigins(originsByConnector);
      log.info(
        [
          `Requests go to the connector whose credential they carry, such as ${emulatorCredential(
            names[0]
          )} as an API key, token, Basic auth user or password, or OAuth client ID; other requests go to the first connector whose specs name the URL's host. Connectors whose servers match any host, such as self-hosted products', need the credential.`,
          ...(shared.length === 0
            ? []
            : [
                'These hosts are called by several connectors, whose requests need the credential to get their own responses:',
                ...shared.map(([origin, connectors]) => `  - ${origin}: ${connectors.join(', ')}`),
              ]),
        ].join('\n')
      );
    }
    // Serves until interrupted; the runner's exit hook ends the process.
    await new Promise<never>(() => {});
  },
  {
    description: `Runs a local emulator of the vendor APIs that connectors call, so you can develop and test connectors
      in a running Kibana without vendor accounts or network access.

      One emulator can serve several connectors, each with its own specs, overlay, fixtures and recordings. Each
      request goes to the connector named by its credential (emulate-<id>, e.g. emulate-outlook); without one, to the
      first connector whose specs list the request's host. Connectors whose servers match any host, such as
      self-hosted products', need the credential when several are served.

      The contracts come from each connector's vendor_api folder, in
      src/platform/packages/shared/kbn-connector-specs/src/specs/<connector>/vendor_api: the vendor's OpenAPI specs in
      snapshots/, an optional overlay.yaml that corrects them, the responses fixtures.json gives the connector's
      actions, and responses recorded from the vendor in recordings/.

      Responses come from fixtures passed with --fixtures first, then the responses in fixtures.json (the _test
      action's first, so the test Kibana runs on saving a connector gets its own), then the connector's recordings,
      then the examples in its specs, with the overlay applied.

      Write fixtures to set up a scenario, such as an empty list, an error or a response that breaks the spec; they are
      always served.

      Recordings are responses captured from the real vendor API, which show how it really responds. A recording is
      served only while it fits the spec, so one that stops fitting shows the vendor's API has drifted.

      The OAuth token and authorization URLs of each connector's auth types issue stub tokens, as do those its specs
      declare. A token or authorization URL the user enters can be any URL: give the connector the OAuth client ID
      emulate-<id>, and requests that read as token or authorization requests are answered as such.

      --source serves any spec the emulator can serve, without a connector, such as one for a connector not written
      yet: OpenAPI, Swagger, Google Discovery, AWS Smithy, Markdown and HTML references, GraphQL, MCP and JSON-RPC
      (OpenRPC or a converted reference), by URL or file, described with --format, --pages, --endpoint and --tool as
      node scripts/connector_vendor_api takes them.

      HTTPS traffic is decrypted with certificates from a local CA, so Kibana must trust that CA. Tests read and reset
      the logged calls through the endpoints under ${CONTROL_PATH}.`,
    flags: {
      string: [
        'connector',
        'spec',
        'source',
        'format',
        'pages',
        'endpoint',
        'tool',
        'port',
        'host',
        'ca-dir',
        'fixtures',
        'recordings',
      ],
      boolean: ['all'],
      help: `
        --connector   Connector metadata.id, for example datadog or .datadog; repeat it or separate ids with commas
                      to serve several connectors
        --all         Serve every connector with a vendor_api/manifest.json
        --spec        snapshot (default) for the committed snapshots, or latest to fetch each source's current spec
        --source      name=url or name=file of a spec to serve without a connector; repeatable. Takes the place of
                      --connector and --all
        --format      name=format of a --source that is a Markdown or HTML reference, GraphQL, MCP or JSON-RPC
        --pages       name=prefix of the pages of a Markdown --source to read, or the method pages of a JSON-RPC
                      reference; repeatable
        --endpoint    name=url a GraphQL, MCP or JSON-RPC --source's server answers on; repeatable
        --tool        name=url of a document of one of an MCP --source's tools; repeatable
        --port        Port to listen on (default ${DEFAULT_PORT})
        --host        Address to listen on (default 127.0.0.1)
        --ca-dir      Where the CA's ca.crt and ca.key are kept, created on first use (default data/connector_emulate)
        --fixtures    JSON file of responses to serve for this run, ahead of the connector's fixtures.json, as a list of { method, path, when, status, headers, body, source },
                      the format of the per-action responses in fixtures.json. when ({ path, query, headers, body }) limits a
                      response to the requests with those values. responses ([{ status, headers, body }]) in place of status,
                      headers and body answers those requests in turn, the last one repeating, for actions that poll. With
                      several connectors, name the connector as <connector>=<file>, and repeat the flag per connector
        --recordings  JSON file, or folder of them, of recordings ({ exchanges: [{ operation, request, response }] }) to serve
                      for this run, ahead of the connector's committed vendor_api/recordings. With several connectors, name
                      the connector as <connector>=<path>
      `,
    },
  }
);
