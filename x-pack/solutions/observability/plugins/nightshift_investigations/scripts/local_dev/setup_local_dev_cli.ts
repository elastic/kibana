/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { execFileSync } from 'child_process';
import { chmod, readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { run } from '@kbn/dev-cli-runner';
import { createFailError } from '@kbn/dev-cli-errors';
import { REPO_ROOT } from '@kbn/repo-info';
import { getKbnServerlessUiamCert } from '@kbn/dev-utils';
import type { ToolingLog } from '@kbn/tooling-log';
import { ensureVaultAuth, getKbnEvalsVaultPath, readVaultSecret } from '@kbn/evals';
import {
  DEFAULT_KIBANA_AUTH,
  LOCAL_DEV_VAULT_SECRET,
  EVAL_SANDBOX_HOST,
  EVAL_SANDBOX_PORT,
  ORCA_CONNECTOR_ID,
  ORCA_INDEX_PATTERNS,
  ORCA_SANDBOX_ALLOWED_HOSTS,
  ORCA_URL,
  ORCA_VAULT_SECRET,
  RELAY_DEV_URL,
  RELAY_UIAM_PROJECT_TYPE,
  RIVER_ORCA_KEY_PLACEHOLDER,
  RIVER_SANDBOX_API_KEY_PLACEHOLDER,
} from './constants';
import {
  blockManagesRelay,
  getLocalDevSettings,
  hasRelayConfig,
  planManagedBlock,
  redactManagedBlock,
  removeManagedBlock,
} from './managed_block';
import {
  createRedactor,
  parseLocalDevSecret,
  parseOrcaSecret,
  type OrcaConnection,
  type Redactor,
  type SandboxConnection,
} from './secrets';
import { probeSandboxCredential } from './sandbox_probe';
import { getRelayDevRunArgs, startRelayDev, stopRelayDev } from './relay_dev';
import { createJsonClient, resolveKibanaBaseUrl } from './http_client';
import { connectSlackStub, disconnectSlackStub } from './slack_stub';
import { createServerlessAdminCookie } from './serverless_session';
import {
  addOrcaSpaceContext,
  assertEnterpriseLicense,
  deleteOrcaConnector,
  enableNightshiftSpace,
  getKibanaStatus,
  removeOrcaSpaceContext,
  isServerless,
  saveOrcaConnector,
  updateInvestigatorConnectors,
  verifySetup,
  waitForKibana,
} from './kibana_steps';

const KIBANA_CONFIG = Path.join(REPO_ROOT, 'config', 'kibana.yml');
const DEFAULT_KIBANA_CONFIG = Path.join(REPO_ROOT, 'config', 'kibana.dev.yml');

interface Flags {
  kibanaUrl: string;
  kibanaAuth?: string;
  esUrl: string;
  kibanaConfig: string;
  skipRelay: boolean;
  /** Use River's relay and placeholders instead of reading real credentials from Vault. */
  river: boolean;
  orcaUrl: string;
}

const getKibanaAuths = ({ kibanaAuth }: Flags): readonly string[] =>
  kibanaAuth ? [kibanaAuth] : DEFAULT_KIBANA_AUTH;

const readSecrets = async (
  log: ToolingLog,
  redactor: Redactor
): Promise<{ sandbox: SandboxConnection; orca: OrcaConnection }> => {
  await ensureVaultAuth(log);
  const sandboxPath = getKbnEvalsVaultPath('dev', LOCAL_DEV_VAULT_SECRET);
  const orcaPath = getKbnEvalsVaultPath('dev', ORCA_VAULT_SECRET);
  const sandbox = parseLocalDevSecret(await readVaultSecret('dev', sandboxPath), sandboxPath);
  const orca = parseOrcaSecret(await readVaultSecret('dev', orcaPath), orcaPath);
  redactor.add(sandbox.apiKey, orca.apiKey);
  log.success(`Read the sandbox credential (${sandboxPath}) and the ORCA key (${orcaPath})`);
  return { sandbox, orca };
};

/**
 * Reads the proxy URL and certificate bundle from `river proxy`, which prints them as
 * `export NAME=value` lines.
 */
const readRiverProxy = (): { url: string; certificateAuthorities: string } => {
  let output: string;
  try {
    output = execFileSync('river', ['proxy'], { encoding: 'utf-8' });
  } catch (error) {
    throw new Error(
      `\`river proxy\` failed (${
        error instanceof Error ? error.message : String(error)
      }). --river only works in a River session.`
    );
  }
  const read = (name: string) => output.match(new RegExp(`^export ${name}=(.+)$`, 'm'))?.[1];
  const url = read('RIVER_PROXY_URL');
  const certificateAuthorities = read('RIVER_PROXY_CA');
  if (!url || !certificateAuthorities) {
    throw new Error('`river proxy` did not print RIVER_PROXY_URL and RIVER_PROXY_CA.');
  }
  return { url, certificateAuthorities };
};

/**
 * The connections of a River session, which hold no credential: Kibana reaches sandbox-api at its
 * real address through the River daemon's HTTPS proxy, and River's control plane attaches the real
 * sandbox-api key and replaces the ORCA placeholder in a command's environment, only for the ORCA
 * hosts.
 */
const getRiverConnections = (
  log: ToolingLog,
  orcaUrl: string
): { sandbox: SandboxConnection; orca: OrcaConnection } => {
  const proxy = readRiverProxy();
  // grpc-js reads this when it opens a channel, so the probe below goes through River too. Kibana
  // itself must be started with the same grpc_proxy.
  process.env.grpc_proxy = proxy.url;
  log.info('River session: using the River proxy and placeholders, no credentials are read');
  return {
    sandbox: {
      host: EVAL_SANDBOX_HOST,
      port: EVAL_SANDBOX_PORT,
      apiKey: RIVER_SANDBOX_API_KEY_PLACEHOLDER,
      certificateAuthorities: proxy.certificateAuthorities,
    },
    orca: {
      url: orcaUrl.replace(/\/+$/, ''),
      apiKey: RIVER_ORCA_KEY_PLACEHOLDER,
      placeholder: true,
    },
  };
};

const readConfigFile = async (path: string): Promise<string> =>
  existsSync(path) ? readFile(path, 'utf-8') : '';

const writeConfigFile = async (path: string, content: string): Promise<void> => {
  await writeFile(path, content, { mode: 0o600 });
  // `mode` only applies to a new file, and the file now holds the sandbox key.
  await chmod(path, 0o600);
};

interface RelayMode {
  uiam: boolean;
  kibanaPort: number;
  river: boolean;
}

const getKibanaPort = async ({ kibanaUrl }: Flags): Promise<number> => {
  const base = await resolveKibanaBaseUrl(kibanaUrl).catch(() => kibanaUrl);
  const { port, protocol } = new URL(base);
  return Number(port || (protocol === 'https:' ? 443 : 80));
};

/**
 * The Relay's mode, or undefined with --skip-relay. UIAM goes with Serverless, whose Nightshift
 * service accounts (always enabled by the managed block) the Relay then assumes through UIAM; it is
 * detected from the running Kibana, so start Kibana first.
 */
const getRelayMode = async (
  log: ToolingLog,
  flags: Flags,
  redactor: Redactor
): Promise<RelayMode | undefined> => {
  if (flags.skipRelay) return undefined;
  const configs = [flags.kibanaConfig, KIBANA_CONFIG].filter(
    (path, i, all) => all.indexOf(path) === i
  );
  for (const path of configs) {
    if (hasRelayConfig(await readConfigFile(path))) {
      log.info(
        `xpack.actions.relay is already set in ${Path.relative(REPO_ROOT, path)}; not starting the Relay dev container`
      );
      return undefined;
    }
  }
  const uiam = await isServerlessKibana(flags, redactor);
  const kibanaPort = await getKibanaPort(flags);
  log.info(
    uiam
      ? 'Kibana is Serverless: the Relay will authenticate it with UIAM'
      : 'No Serverless Kibana found on the Kibana URL: the Relay will use API keys (start Kibana first and re-run for UIAM)'
  );
  return { uiam, kibanaPort, river: flags.river };
};

const getUiamSettings = (uiam: boolean) => {
  if (!uiam) return undefined;
  const { certPath, keyPath } = getKbnServerlessUiamCert(RELAY_UIAM_PROJECT_TYPE);
  return { certificate: certPath, key: keyPath };
};

/** Whether the running Kibana is a Serverless project, where the Relay authenticates it with UIAM. */
const isServerlessKibana = async (flags: Flags, redactor: Redactor): Promise<boolean> => {
  try {
    const kibanaUrl = await resolveKibanaBaseUrl(flags.kibanaUrl);
    const { status } = await getKibanaStatus(
      getKibanaAuths(flags).map((basic) =>
        createJsonClient({ baseUrl: kibanaUrl, credentials: { basic }, redactor })
      )
    );
    return isServerless(status);
  } catch {
    return false;
  }
};

/** Writes the managed block; returns whether the file changed. */
const writeKibanaConfig = async (
  log: ToolingLog,
  configPath: string,
  sandbox: SandboxConnection,
  { dryRun, relay }: { dryRun: boolean; relay?: RelayMode }
): Promise<boolean> => {
  const current = await readConfigFile(configPath);
  const relativePath = Path.relative(REPO_ROOT, configPath);
  const { content, alreadySet } = planManagedBlock(
    current,
    getLocalDevSettings(
      sandbox,
      relay
        ? {
            url: RELAY_DEV_URL,
            uiam: getUiamSettings(relay.uiam),
          }
        : undefined
    )
  );
  if (alreadySet.length > 0) {
    log.info(`Already set in ${relativePath}, left out of the block: ${alreadySet.join(', ')}`);
  }
  if (dryRun) {
    log.info(`Would write this block to ${relativePath}:\n${redactManagedBlock(content)}`);
    return false;
  }
  if (content === current) {
    log.success(`${relativePath} is up to date`);
    return false;
  }
  await writeConfigFile(configPath, content);
  log.success(`Wrote the Nightshift block to ${relativePath}`);
  return true;
};

const checkSandboxCredential = async (
  log: ToolingLog,
  sandbox: SandboxConnection,
  { river }: { river: boolean }
) => {
  const result = await probeSandboxCredential(sandbox);
  if (result === 'authenticated') {
    log.success(`The sandbox credential works on ${sandbox.host}:${sandbox.port}`);
  } else if (result === 'unauthenticated') {
    throw new Error(
      river
        ? 'sandbox-api rejects the call through River (Unauthenticated). River is not configured with a sandbox-api key for this repository, or its key was rotated; ask a River maintainer.'
        : 'sandbox-api rejects the credential in Vault (Unauthenticated). A maintainer must rotate it with rotate_local_dev_sandbox_credential.js.'
    );
  } else {
    log.warning(
      `Could not reach ${sandbox.host}:${sandbox.port} to check the sandbox credential; continuing`
    );
  }
};

const setUpSpace = async ({
  log,
  flags,
  redactor,
  configChangedAt,
}: {
  log: ToolingLog;
  flags: Flags;
  redactor: Redactor;
  configChangedAt?: number;
}) => {
  const kibanaUrl = await resolveKibanaBaseUrl(flags.kibanaUrl).catch(() => flags.kibanaUrl);
  const auths = getKibanaAuths(flags);
  const clients = auths.map((basic) =>
    createJsonClient({ baseUrl: kibanaUrl, credentials: { basic }, redactor })
  );
  const { status, kibana: basicKibana } = await waitForKibana(clients, log, {
    startedAfter: configChangedAt,
  });
  log.success(`Kibana ${status.version?.number} is available on ${kibanaUrl}`);
  await assertEnterpriseLicense(basicKibana);

  const isServerlessProject = isServerless(status);
  const kibana = isServerlessProject
    ? createJsonClient({
        baseUrl: kibanaUrl,
        credentials: { cookie: await createServerlessAdminCookie(kibanaUrl, log) },
        redactor,
      })
    : basicKibana;
  const elasticsearch = createJsonClient({
    baseUrl: flags.esUrl.replace(/\/+$/, ''),
    credentials: { basic: auths[clients.indexOf(basicKibana)] },
    redactor,
  });
  await enableNightshiftSpace({ kibana, elasticsearch, isServerlessProject, log });
  return { kibana, kibanaUrl };
};

const setUpKibana = async ({
  log,
  flags,
  orca,
  redactor,
  configChangedAt,
  freshRelay,
}: {
  log: ToolingLog;
  flags: Flags;
  orca: OrcaConnection;
  redactor: Redactor;
  configChangedAt?: number;
  freshRelay: boolean;
}) => {
  const { kibana, kibanaUrl } = await setUpSpace({ log, flags, redactor, configChangedAt });
  const saved = await saveOrcaConnector(kibana, orca);
  log.success(`ORCA connector ${ORCA_CONNECTOR_ID} ${saved}`);
  if (await updateInvestigatorConnectors(kibana, 'add')) {
    log.success(`Saved ${ORCA_CONNECTOR_ID} on the investigator agent`);
  }

  if (blockManagesRelay(await readConfigFile(flags.kibanaConfig))) {
    await connectSlackStub(kibana, log, { freshRelay }).catch((error: Error) =>
      log.warning(`Could not set up Slack: ${redactor.redact(error.message)}`)
    );
  }

  const { addedContext, addedHosts } = await addOrcaSpaceContext(kibana);
  if (addedContext) log.success('Added the ORCA source code snippet to the space custom context');
  if (addedHosts.length > 0) {
    log.success(`Added ${addedHosts.join(', ')} to the space sandbox egress allowlist`);
  }

  const { available, connectorListed, connectorOnInvestigator, spaceContext, orcaLogCount } =
    await verifySetup({ kibana, orca });
  const problems = [
    ...(available
      ? []
      : [
          'Investigations are not available (GET /internal/nightshift/investigations/availability). The default model is an EIS endpoint: start Elasticsearch with `pnpm es snapshot --eis`. Otherwise check the Kibana log for model and sandbox errors.',
        ]),
    ...(connectorListed ? [] : [`${ORCA_CONNECTOR_ID} is not among the sandbox connectors.`]),
    ...(connectorOnInvestigator
      ? []
      : [`${ORCA_CONNECTOR_ID} is not saved on the investigator agent's connectors.`]),
    ...(spaceContext
      ? []
      : ['The space lacks the ORCA source code context or its sandbox egress allowlist entry.']),
    ...(orcaLogCount === undefined ? ['The ORCA key could not count ORCA logs.'] : []),
  ];
  if (problems.length > 0) {
    throw new Error(`Setup finished, but:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  log.success(
    [
      'Nightshift is ready for ORCA investigations:',
      `  - investigations available on ${kibanaUrl}`,
      `  - connector ${ORCA_CONNECTOR_ID} on the investigator, reading ${ORCA_INDEX_PATTERNS.join(
        ', '
      )}`,
      orcaLogCount === 'skipped'
        ? '  - the ORCA key is a River placeholder, usable only from the sandbox'
        : `  - ${orcaLogCount} ORCA log documents readable`,
      `  - ORCA source code context and ${ORCA_SANDBOX_ALLOWED_HOSTS.join(
        ', '
      )} egress in the space`,
    ].join('\n')
  );
};

const remove = async ({
  log,
  flags,
  redactor,
}: {
  log: ToolingLog;
  flags: Flags;
  redactor: Redactor;
}) => {
  try {
    const kibanaUrl = await resolveKibanaBaseUrl(flags.kibanaUrl);
    const { status, kibana: basicKibana } = await getKibanaStatus(
      getKibanaAuths(flags).map((basic) =>
        createJsonClient({ baseUrl: kibanaUrl, credentials: { basic }, redactor })
      )
    );
    if (!basicKibana) throw new Error('Kibana rejects the --kibana-auth credentials');
    const kibana = isServerless(status)
      ? createJsonClient({
          baseUrl: kibanaUrl,
          credentials: { cookie: await createServerlessAdminCookie(kibanaUrl, log) },
          redactor,
        })
      : basicKibana;
    if (blockManagesRelay(await readConfigFile(flags.kibanaConfig))) {
      await disconnectSlackStub(kibana).then(
        (disconnected) => disconnected && log.info('Disconnected the Slack stub workspace'),
        (error: Error) => log.warning(`Could not disconnect Slack: ${error.message}`)
      );
    }
    await removeOrcaSpaceContext(kibana).then(
      () => log.info('Removed the ORCA source code context and its egress from the space'),
      (error: Error) => log.warning(`Could not update the space context: ${error.message}`)
    );
    await updateInvestigatorConnectors(kibana, 'remove').then(
      (removed) => removed && log.info(`Removed ${ORCA_CONNECTOR_ID} from the investigator agent`),
      (error: Error) => log.warning(`Could not update the investigator agent: ${error.message}`)
    );
    log.info(
      (await deleteOrcaConnector(kibana))
        ? `Deleted connector ${ORCA_CONNECTOR_ID}`
        : `Connector ${ORCA_CONNECTOR_ID} does not exist`
    );
  } catch (error) {
    log.warning(
      `Could not reach Kibana to delete ${ORCA_CONNECTOR_ID}; delete it in Stack Management: ${
        (error as Error).message
      }`
    );
  }
  const current = await readConfigFile(flags.kibanaConfig);
  const next = removeManagedBlock(current);
  if (next === current) {
    log.info('No managed block to remove');
  } else {
    await writeConfigFile(flags.kibanaConfig, next);
    log.success(
      `Removed the Nightshift block from ${Path.relative(REPO_ROOT, flags.kibanaConfig)}`
    );
  }
  if (!flags.skipRelay) await stopRelayDev(log);
};

run(
  async ({ log, flags: rawFlags }) => {
    const flags: Flags = {
      kibanaUrl: String(rawFlags['kibana-url']),
      kibanaAuth: typeof rawFlags['kibana-auth'] === 'string' ? rawFlags['kibana-auth'] : undefined,
      esUrl: String(rawFlags['es-url']),
      kibanaConfig: Path.resolve(String(rawFlags['kibana-config'])),
      skipRelay: Boolean(rawFlags['skip-relay']),
      river: Boolean(rawFlags.river),
      orcaUrl: String(rawFlags['orca-url']),
    };
    const redactor = createRedactor();
    if (flags.kibanaAuth) redactor.add(flags.kibanaAuth);
    try {
      if (rawFlags.remove) {
        await remove({ log, flags, redactor });
        return;
      }
      if (rawFlags['space-only']) {
        if (rawFlags['dry-run']) {
          log.info(
            `Would bind the default space to Nightshift service accounts on ${flags.kibanaUrl}`
          );
          return;
        }
        await setUpSpace({ log, flags, redactor });
        return;
      }
      const { sandbox, orca } = flags.river
        ? getRiverConnections(log, flags.orcaUrl)
        : await readSecrets(log, redactor);
      if (rawFlags['dry-run']) {
        const relay = await getRelayMode(log, flags, redactor);
        await writeKibanaConfig(log, flags.kibanaConfig, sandbox, { dryRun: true, relay });
        if (relay) log.info(`Would run: docker ${getRelayDevRunArgs(relay).join(' ')}`);
        return;
      }
      await checkSandboxCredential(log, sandbox, { river: flags.river });

      let configChangedAt: number | undefined;
      let freshRelay = false;
      if (!rawFlags['connector-only']) {
        const relay = await getRelayMode(log, flags, redactor);
        if (relay) freshRelay = (await startRelayDev(log, relay)) === 'started';
        const writtenAt = Date.now();
        const changed = await writeKibanaConfig(log, flags.kibanaConfig, sandbox, {
          dryRun: false,
          relay,
        });
        configChangedAt = changed ? writtenAt : undefined;
      }
      if (rawFlags['skip-connector']) {
        log.info(
          'Start Kibana (pnpm start), then finish with: node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/setup_local_dev.js --connector-only'
        );
        return;
      }
      await setUpKibana({ log, flags, orca, redactor, configChangedAt, freshRelay });
    } catch (error) {
      // Messages of subprocess, HTTP and parse errors can carry a secret.
      throw createFailError(redactor.redact((error as Error).message));
    }
  },
  {
    description: `
      Sets up a local Kibana for Nightshift investigations against the ORCA telemetry cluster, with
      the shared eval sandbox. Reads the credentials from the dev Vault (and logs in when needed),
      writes a managed block to config/kibana.dev.yml, waits for Kibana to restart, binds the default
      space to the Nightshift service accounts and saves the ORCA connector on the investigator.
      It also runs the Relay dev container (Docker) with a Slack stub and points Kibana at it,
      unless xpack.actions.relay is already configured, then connects the stub's Slack workspace and
      binds its #general channel.
      On a local Serverless project it binds the space as an admin of the mock IdP.
      Re-run it to pick up a rotated credential. In a River session, --river reads nothing from Vault
      and points Kibana at sandbox-api through River's proxy with credential placeholders.
    `,
    flags: {
      boolean: [
        'dry-run',
        'space-only',
        'skip-connector',
        'connector-only',
        'remove',
        'skip-relay',
        'river',
      ],
      string: ['kibana-url', 'kibana-auth', 'es-url', 'kibana-config', 'orca-url'],
      default: {
        'orca-url': ORCA_URL,
        'kibana-url': 'http://localhost:5601',
        'es-url': 'http://localhost:9200',
        'kibana-config': DEFAULT_KIBANA_CONFIG,
      },
      help: `
        --dry-run         Print the config block, secrets redacted, and change nothing
        --space-only      Only bind the default space to the Nightshift service accounts for demo data
        --skip-connector  Only write the config block, for when Kibana is not running yet
        --connector-only  Only set Kibana up (space, connector), for after --skip-connector
        --skip-relay      Do not run the Relay dev container or set xpack.actions.relay.url
        --remove          Delete the ORCA connector, remove the config block and stop the Relay container
        --kibana-url      Kibana URL; a dev base path is detected (default: http://localhost:5601)
        --kibana-auth     user:password of a superuser (default: elastic:changeme, then elastic_serverless:changeme)
        --es-url          Elasticsearch URL, for the service account roles (default: http://localhost:9200)
        --kibana-config   Kibana config to write (default: config/kibana.dev.yml)
        --river           In a River session: use River's proxy and credential placeholders, read nothing from Vault
        --orca-url        ORCA cluster URL for --river (default: ${ORCA_URL})
      `,
    },
  }
);
