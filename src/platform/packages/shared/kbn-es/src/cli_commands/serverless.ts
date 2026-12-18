/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import chalk from 'chalk';
import dedent from 'dedent';
import getopts from 'getopts';
import { ToolingLog } from '@kbn/tooling-log';
import { getTimeReporter } from '@kbn/ci-stats-reporter';
import { MOCK_IDP_REALM_NAME } from '@kbn/mock-idp-utils';

import { basename } from 'path';
import { SERVERLESS_RESOURCES_PATHS } from '../paths';
import { Cluster } from '../cluster';
import type { ServerlessOptions } from '../utils';
import {
  ES_SERVERLESS_REPO_ELASTICSEARCH,
  ES_SERVERLESS_DEFAULT_IMAGE,
  DEFAULT_PORT,
  isEsServerlessProjectType,
  esServerlessProjectTypes,
  isServerlessProjectTier,
  serverlessProductTiers,
  kbnProjectTypeFromEs,
  ELASTIC_SERVERLESS_SUPERUSER,
  ELASTIC_SERVERLESS_SUPERUSER_PASSWORD,
} from '../utils';
import type { ServerlessProjectType } from '../utils';
import type { Command } from './types';
import { createCliError } from '../errors';
import {
  assertCcmApiKeyResolved,
  mergeEisEsArgs,
  resolveCcmApiKey,
  setCcmApiKey,
} from '../eis/eis_setup';

const supportedProjectTypesStr = Array.from(esServerlessProjectTypes).join(' | ').trim();
const supportedProductTiersStr = Array.from(serverlessProductTiers).join(' | ').trim();

/**
 * `--eis` is a CLI-only flag: it's consumed entirely in this file (to build
 * `esArgs`/`onReady`) before the options are handed to `runServerlessCluster`,
 * so it isn't part of the shared `ServerlessOptions` type.
 */
type ServerlessCliOptions = ServerlessOptions & { eis?: boolean };

const CLUSTER_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export const assertValidClusterName = ({ name, port }: { name?: string; port?: number }) => {
  if (!name || !CLUSTER_NAME_PATTERN.test(name) || name === 'linked' || name.endsWith('-linked')) {
    throw createCliError(
      `Invalid --name '${name}': use letters, digits, '_' or '-', start with a letter or digit, and do not use 'linked' or end with '-linked'`
    );
  }

  if (
    port === undefined ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    port === DEFAULT_PORT
  ) {
    throw createCliError(`--name requires --port with a value other than ${DEFAULT_PORT}`);
  }
};

export const serverless: Command = {
  description: 'Run Serverless Elasticsearch through Docker',
  usage: 'es serverless [<args>]',
  help: (defaults: Record<string, any> = {}) => {
    return dedent`
    Options:

      --esProjectType     Serverless project type: ${supportedProjectTypesStr}
      --productTier       Serverless product tier: ${supportedProductTiersStr}
      --tag               Image tag of ES serverless to run from ${ES_SERVERLESS_REPO_ELASTICSEARCH}
      --image             Full path of ES serverless image to run, has precedence over tag. [default: ${ES_SERVERLESS_DEFAULT_IMAGE}]
      --background        Start ES serverless without attaching to the first node's logs
      --basePath          Full path where the ES cluster will store data [default: <REPO>/.es]
      --dataPath          Directory in basePath where the ES cluster will store data [default: stateless, or stateless-<name> with --name].
                          Clusters that share a --dataPath share one object store.
      --name              Run a cluster next to the default one, with containers es01-<name> and es02-<name>.
                          Requires --port. Reuses running UIAM containers.
      --clean             Remove existing file system object store before running
      --kill              Kill running ES serverless nodes if detected on startup
      --host              Publish ES docker container on additional host IP
      --port              The port to bind to on 127.0.0.1 [default: ${DEFAULT_PORT}]
      --ssl               Enable HTTP SSL on the ES cluster [default: true]
      --skipTeardown      If this process exits, leave the ES cluster running in the background
      --waitForReady      Wait for the ES cluster to be ready to serve requests
      --resources         Overrides resources under ES 'config/' directory, which are by default
                          mounted from 'src/platform/packages/shared/kbn-es/src/serverless_resources/users'. Value should
                          be a valid file path (relative or absolute). This option can be used multiple
                          times if needing to override multiple files. The following files can be overwritten:
                          ${SERVERLESS_RESOURCES_PATHS.map((filePath) => basename(filePath)).join(
                            ' | '
                          )}
      --uiam              Configure ES serverless with Universal Identity and Access Management (UIAM) support [default: true].
      --uiam-oauth        Start an additional UIAM OAuth container for OAuth flow support [default: false].
      --uiam-ephemeral-token-expiration
                          ISO-8601 lifetime of UIAM ephemeral tokens, such as service account exchange tokens.
                          UIAM accepts PT1M to PT72H [UIAM default: 3 days], but rejects a token local ES
                          presents with its shared secret 5 minutes after issue.
      --eis               Enable EIS mode: sets the EIS inference URL, resolves and sets the CCM API key (implies --waitForReady)

      -E                  Additional key=value settings to pass to ES
      -F                  Absolute paths for files to mount into containers

    Examples:

      es serverless --projectType elasticsearch_general_purpose --tag git-fec36430fba2-x86_64 # loads ${ES_SERVERLESS_REPO_ELASTICSEARCH}:git-fec36430fba2-x86_64
      es serverless --projectType observability --image docker.elastic.co/kibana-ci/elasticsearch-serverless:latest-verified
      es serverless --projectType observability --productTier complete --eis
      es serverless --projectType observability --name wt2 --port 9201
    `;
  },
  run: async (defaults = {}) => {
    const runStartTime = Date.now();
    const log = new ToolingLog({
      level: 'info',
      writeTo: process.stdout,
    });
    const reportTime = getTimeReporter(log, 'scripts/es serverless');

    // replacing --serverless with --projectType when flag is passed from 'scripts/es'
    // `es --serverless=<projectType>` is just a shortcut for
    // `es serverless --projectType=<projectType>`
    const argv = process.argv.slice(2);
    if (argv[0].startsWith('--serverless')) {
      const projectTypeArg = argv[0].replace('--serverless', '--projectType');
      argv[0] = projectTypeArg;
    }

    const options = getopts(argv, {
      alias: {
        basePath: 'base-path',
        esArgs: 'E',
        files: 'F',
        esProjectType: ['projectType', 'project-type'], // ensure BWC: can still run with `--projectType`
        dataPath: 'data-path',
        uiamOAuth: 'uiam-oauth',
        uiamEphemeralTokenExpiration: 'uiam-ephemeral-token-expiration',
      },

      string: [
        'esProjectType',
        'tag',
        'image',
        'basePath',
        'resources',
        'host',
        'dataPath',
        'uiamEphemeralTokenExpiration',
        'name',
      ],
      boolean: [
        'clean',
        'ssl',
        'kill',
        'background',
        'skipTeardown',
        'waitForReady',
        'uiam',
        'uiamOAuth',
        'eis',
      ],

      default: {
        ...defaults,
        ssl: true,
        uiam: true,
        uiamOAuth: false,
      },
    }) as unknown as ServerlessCliOptions;

    if (argv.some((arg) => arg === '--name' || arg.startsWith('--name='))) {
      assertValidClusterName(options);
    }

    if (!options.esProjectType) {
      throw createCliError(
        `--projectType flag is required and must be a string: ${supportedProjectTypesStr}`
      );
    }

    if (options.productTier) {
      if (options.productTier === 'search_ai_lake' && options.esProjectType !== 'security') {
        throw createCliError(
          `--productTier flag 'search_ai_lake' can only be used with projectType 'security'`
        );
      }
      if (!isServerlessProjectTier(options.productTier)) {
        throw createCliError(
          `--productTier flag and must be a string: ${supportedProductTiersStr}`
        );
      }
    }

    if (!isEsServerlessProjectType(options.esProjectType)) {
      throw createCliError(
        `Invalid projectType '${options.esProjectType}', supported values: ${supportedProjectTypesStr}`
      );
    }

    // Normalize 'elasticsearch' alias to 'elasticsearch_general_purpose'
    if (options.esProjectType === 'elasticsearch') {
      options.esProjectType = 'elasticsearch_general_purpose' as typeof options.esProjectType;
    }

    // also provide the Kibana project type, e.g. for role file selection
    options.projectType = kbnProjectTypeFromEs.get(options.esProjectType) as ServerlessProjectType;

    // In case `--no-ssl` CLI argument is provided.
    if (!options.ssl) {
      log.warning(
        `Serverless ES cluster cannot configure ${chalk.bold.cyan(
          MOCK_IDP_REALM_NAME
        )} realm since TLS is disabled.`
      );
    }

    /*
     * The nodes will be killed immediately if background = true and skipTeardown = false
     * because the CLI process exits after starting the nodes. We handle this here instead of
     * in runServerless because in FTR we run the nodes in the background but the parent
     * process continues for testing and we want to be able to SIGINT for teardown.
     */
    if (options.background && !options.skipTeardown) {
      options.skipTeardown = true;
    }

    // --eis implies the EIS inference URL and CCM setup after the cluster is
    // ready. Resolve the CCM API key up front so any Vault login prompt appears
    // before Docker pull / ES startup, not buried after them.
    const eisEnabled = Boolean(options.eis);
    let eisApiKey: string | undefined;

    if (eisEnabled) {
      options.esArgs = mergeEisEsArgs(options.esArgs);
      options.waitForReady = true;
      eisApiKey = await resolveCcmApiKey(log);
      options.onReady = async () => {
        const protocol = options.ssl ? 'https' : 'http';
        await setCcmApiKey(
          assertCcmApiKeyResolved(eisApiKey),
          {
            baseUrl: `${protocol}://localhost:${options.port || DEFAULT_PORT}`,
            credentials: {
              username: ELASTIC_SERVERLESS_SUPERUSER,
              password: ELASTIC_SERVERLESS_SUPERUSER_PASSWORD,
            },
            ssl: !!options.ssl,
          },
          log
        );
        log.success('EIS: CCM API key set in Elasticsearch');
      };
    }

    // `eis` is CLI-only (see `ServerlessCliOptions`) — strip it before handing
    // options to `runServerlessCluster`, which has no use for it.
    delete options.eis;

    const cluster = new Cluster();
    await cluster.runServerless({
      reportTime,
      startTime: runStartTime,
      ...options,
    });
  },
};
