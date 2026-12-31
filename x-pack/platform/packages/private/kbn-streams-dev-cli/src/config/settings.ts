/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import type { FlagOptions, FlagsReader } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { DEFAULTS, DEFAULT_KUBE_CONTEXT, PORTS } from './constants';

/** Everything about the local environment that a developer may need to override. */
export interface DevSettings {
  readonly kibanaRepo: string;
  readonly repos: {
    readonly controller: string;
    readonly distributor: string;
    readonly collector: string;
  };
  readonly kubeContext: string;
  /** Where the CLI keeps what it generates: rendered manifests, cached API keys, the key directory. */
  readonly stateDir: string;
  readonly ingestPort: number;
  readonly elasticsearch: ServiceCredentials;
  readonly kibana: ServiceCredentials;
  /** Set only to override the target the distributor's client certificate names. */
  readonly targetIdOverride?: string;
  /** Set only to run an ingest and index collector image other than the checkout's HEAD. */
  readonly collectorImageTag?: string;
}

export interface ServiceCredentials {
  readonly url: string;
  readonly username: string;
  readonly password: string;
}

/**
 * One row per setting: its flag, its environment variable and what it means. The help text
 * and the resolution order (flag, then environment, then default) both come from this table.
 */
const SETTING_SOURCES = {
  controllerRepo: {
    flag: 'controller-repo',
    env: 'STREAMS_CONTROLLER_REPO',
    help: 'streams-controller checkout',
  },
  distributorRepo: {
    flag: 'distributor-repo',
    env: 'STREAMS_CONFIG_DISTRIBUTOR_REPO',
    help: 'streams-config-distributor checkout',
  },
  collectorRepo: {
    flag: 'collector-repo',
    env: 'STREAMS_HOSTED_OTEL_COLLECTOR_REPO',
    help: 'hosted-otel-collector checkout',
  },
  kubeContext: {
    flag: 'kube-context',
    env: 'STREAMS_KUBE_CONTEXT',
    help: `kubectl context of the kind cluster (default ${DEFAULT_KUBE_CONTEXT})`,
  },
  stateDir: {
    flag: 'state-dir',
    env: 'STREAMS_DEV_STATE_DIR',
    help: 'where generated files and cached keys are kept (default data/streams_dev)',
  },
  ingestPort: {
    flag: 'ingest-port',
    env: 'STREAMS_INGEST_PORT',
    help: `local port forwarded to the ingest collector (default ${PORTS.ingest})`,
  },
  elasticsearchUrl: {
    flag: 'es-url',
    env: 'ELASTICSEARCH_URL',
    help: `Elasticsearch URL (default ${DEFAULTS.elasticsearchUrl})`,
  },
  kibanaUrl: {
    flag: 'kibana-url',
    env: 'KIBANA_URL',
    help: `Kibana URL (default ${DEFAULTS.kibanaUrl})`,
  },
  username: {
    flag: 'username',
    env: 'STREAMS_DEV_USERNAME',
    help: `user for Elasticsearch and Kibana (default ${DEFAULTS.username})`,
  },
  password: {
    flag: 'password',
    env: 'STREAMS_DEV_PASSWORD',
    help: 'password of that user',
  },
  targetId: {
    flag: 'target-id',
    env: 'STREAMS_TARGET_ID',
    help: "project id (default: read from the distributor's Kibana client certificate)",
  },
  collectorImageTag: {
    flag: 'collector-image-tag',
    env: 'STREAMS_COLLECTOR_IMAGE_TAG',
    help: 'hosted-otel-collector image tag (default: git-<HEAD of the checkout>)',
  },
} as const;

type SettingName = keyof typeof SETTING_SOURCES;

const settingNames = Object.keys(SETTING_SOURCES) as SettingName[];

/** Flags every command accepts, generated from the settings table. */
export const GLOBAL_FLAGS: FlagOptions = {
  string: settingNames.map((name) => SETTING_SOURCES[name].flag),
  help: [
    ...settingNames.map(
      (name) =>
        `  --${SETTING_SOURCES[name].flag.padEnd(22)} ${SETTING_SOURCES[name].help} [$${
          SETTING_SOURCES[name].env
        }]`
    ),
  ].join('\n'),
};

/** Resolves every setting from its flag, then its environment variable, then its default. */
export const resolveSettings = (
  flagsReader: FlagsReader,
  env: NodeJS.ProcessEnv = process.env
): DevSettings => {
  const read = (name: SettingName): string | undefined => {
    const { flag, env: envName } = SETTING_SOURCES[name];
    return flagsReader.string(flag) || env[envName] || undefined;
  };

  // The backend repositories are expected next to the Kibana checkout unless told otherwise.
  const siblingRepo = (name: string): string => Path.resolve(REPO_ROOT, '..', name);
  const repoPath = (name: SettingName, repo: string): string => {
    const configured = read(name);
    return configured ? Path.resolve(configured) : siblingRepo(repo);
  };

  const username = read('username') ?? DEFAULTS.username;
  const password = read('password') ?? DEFAULTS.password;
  const stateDir = read('stateDir');
  const ingestPort = read('ingestPort');

  return {
    kibanaRepo: REPO_ROOT,
    repos: {
      controller: repoPath('controllerRepo', 'streams-controller'),
      distributor: repoPath('distributorRepo', 'streams-config-distributor'),
      collector: repoPath('collectorRepo', 'hosted-otel-collector'),
    },
    kubeContext: read('kubeContext') ?? DEFAULT_KUBE_CONTEXT,
    stateDir: stateDir ? Path.resolve(stateDir) : Path.resolve(REPO_ROOT, 'data/streams_dev'),
    ingestPort: ingestPort ? parsePort(ingestPort) : PORTS.ingest,
    elasticsearch: {
      url: trimTrailingSlash(read('elasticsearchUrl') ?? DEFAULTS.elasticsearchUrl),
      username,
      password,
    },
    kibana: {
      url: trimTrailingSlash(read('kibanaUrl') ?? DEFAULTS.kibanaUrl),
      username,
      password,
    },
    targetIdOverride: read('targetId'),
    collectorImageTag: read('collectorImageTag'),
  };
};

/** The URL Kibana advertises as the managed OTLP endpoint: the local end of the ingest port-forward. */
export const getManagedOtlpUrl = ({ ingestPort }: Pick<DevSettings, 'ingestPort'>): string =>
  `http://localhost:${ingestPort}`;

const trimTrailingSlash = (url: string): string => url.replace(/\/+$/, '');

const parsePort = (value: string): number => {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`"${value}" is not a valid port`);
  }
  return port;
};
