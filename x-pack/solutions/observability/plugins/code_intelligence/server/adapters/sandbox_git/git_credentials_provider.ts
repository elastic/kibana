/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ActionsClient,
  PluginStartContract as ActionsPluginStart,
} from '@kbn/actions-plugin/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { SecretEnvKey } from '@kbn/sandbox-plugin/server';

import { GitCredentialsError } from './git_credentials_error';

export { GitCredentialsError } from './git_credentials_error';

export type ResolvedSandboxCredentials = Awaited<
  ReturnType<ActionsClient['getSandboxCredentials']>
>;

export type SandboxCredentialsActionsClient = Pick<ActionsClient, 'getSandboxCredentials'>;

export interface SandboxCredentialsActionsStart {
  getActionsClientWithRequest(request: KibanaRequest): Promise<SandboxCredentialsActionsClient>;
}

/** Env var prefix under which connector material is exposed to a single sandbox command. */
export const CONNECTOR_ENV_PREFIX = 'CONNECTOR_';

/** System-installed credproxy git credential helper in the sandbox image. */
export const GIT_CREDENTIAL_CONNECTOR_HELPER = '/usr/local/bin/git-credential-connector';

/** Replacement text for redacted secrets in command output. */
export const REDACTED_PLACEHOLDER = '[REDACTED]';

/** Minimum length for a secret value to be redacted from sandbox command output. */
export const MIN_REDACTABLE_SECRET_LENGTH = 6;

// Actions framework settings that say nothing about how to reach the service.
const NON_ENV_CONFIG_KEYS: ReadonlySet<string> = new Set(['selectedActions']);
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const SANDBOX_HOST_CHARS = /^[a-z0-9.-]+$/;
const MAX_SANDBOX_HOST_LENGTH = 253;

/** The remote a credential is requested for. */
export interface GitRemote {
  readonly repository: string;
  readonly remoteUrl: string;
  readonly githubConnectorId?: string;
}

/**
 * Per-command credentials, credproxy secret bindings, egress hosts, and redactable secret values
 * passed to `SandboxSession.runCommand`. Secrets travel only in `env` marked by `secretEnvKeys`,
 * never in command text, remote URLs, or `.git/config`.
 */
export interface SandboxGitCredentials {
  readonly env: Readonly<Record<string, string>>;
  readonly secretEnvKeys: readonly SecretEnvKey[];
  readonly allowedHosts: readonly string[];
  readonly secretValues: readonly string[];
}

export const EMPTY_SANDBOX_GIT_CREDENTIALS: SandboxGitCredentials = {
  env: {},
  secretEnvKeys: [],
  allowedHosts: [],
  secretValues: [],
};

/** Supplies the per-command credentials and egress policy Git needs for one remote. */
export interface GitCredentialsProvider {
  /** Resolves fresh credentials for one Git command against `remote`. */
  credentialsFor(remote: GitRemote): Promise<SandboxGitCredentials>;
}

const toEnvKey = (segment: string): string =>
  segment
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();

const toEnvValue = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
};

const hasControlCharacter = (value: string): boolean =>
  [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });

const decodeBasicCredentials = (encoded: string): string | undefined => {
  if (!BASE64_PATTERN.test(encoded)) return undefined;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  return decoded.length > 0 && !hasControlCharacter(decoded) ? decoded : undefined;
};

const isValidSandboxHost = (host: string): boolean =>
  host.length >= 1 &&
  host.length <= MAX_SANDBOX_HOST_LENGTH &&
  !host.startsWith('-') &&
  !host.startsWith('.') &&
  !host.endsWith('-') &&
  !host.endsWith('.') &&
  !host.includes('..') &&
  SANDBOX_HOST_CHARS.test(host);

const httpsRemoteHost = (remoteUrl: string): string | undefined => {
  try {
    const url = new URL(remoteUrl);
    if (url.protocol !== 'https:') return undefined;
    const host = url.hostname.toLowerCase();
    return isValidSandboxHost(host) ? host : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Returns the redactable values inside an `Authorization` header (the fragment after the scheme
 * and, for Basic, the decoded credentials with their user and password).
 */
export const deriveAuthorizationSecretValues = (authorization: string): string[] => {
  const separatorIndex = authorization.indexOf(' ');
  if (separatorIndex === -1) return [];

  const scheme = authorization.slice(0, separatorIndex);
  const fragment = authorization.slice(separatorIndex + 1).trim();
  if (fragment.length === 0) return [];
  const candidates = [fragment];

  if (scheme.toLowerCase() === 'basic') {
    const decoded = decodeBasicCredentials(fragment);
    if (decoded !== undefined) {
      const colonIndex = decoded.indexOf(':');
      candidates.push(
        decoded,
        ...(colonIndex === -1 ? [] : [decoded.slice(0, colonIndex), decoded.slice(colonIndex + 1)])
      );
    }
  }

  return [...new Set(candidates)].filter((value) => value.length >= MIN_REDACTABLE_SECRET_LENGTH);
};

const getSmallestPeriod = (value: string): number => {
  const border = new Array<number>(value.length).fill(0);
  for (let i = 1, k = 0; i < value.length; i++) {
    while (k > 0 && value[i] !== value[k]) {
      k = border[k - 1];
    }
    if (value[i] === value[k]) {
      k++;
    }
    border[i] = k;
  }
  return value.length - border[value.length - 1];
};

interface RedactableSecret {
  readonly value: string;
  readonly periodTail?: string;
}

const collectMatches = (
  text: string,
  { value, periodTail }: RedactableSecret,
  matches: Array<[start: number, end: number]>
): void => {
  for (let i = text.indexOf(value); i !== -1; ) {
    const start = i;
    let end = i + value.length;
    if (periodTail !== undefined) {
      while (text.startsWith(periodTail, end)) {
        end += periodTail.length;
      }
    }
    matches.push([start, end]);
    i = text.indexOf(value, end - value.length + 1);
  }
};

/** Replaces every plain-text occurrence of a secret value (length >= 6) with `[REDACTED]`. */
export const redactSecrets = (text: string, secretValues: readonly string[]): string => {
  if (text.length === 0 || secretValues.length === 0) return text;
  const secrets = [...new Set(secretValues)]
    .filter((value) => value.length >= MIN_REDACTABLE_SECRET_LENGTH)
    .map((value): RedactableSecret => {
      const period = getSmallestPeriod(value);
      return period < value.length ? { value, periodTail: value.slice(-period) } : { value };
    });
  if (secrets.length === 0) return text;

  const matches: Array<[start: number, end: number]> = [];
  for (const secret of secrets) {
    collectMatches(text, secret, matches);
  }
  if (matches.length === 0) return text;
  matches.sort(([a], [b]) => a - b);

  let result = '';
  let copiedUpTo = 0;
  let [start, end] = matches[0];
  for (const [nextStart, nextEnd] of matches.slice(1)) {
    if (nextStart < end) {
      end = Math.max(end, nextEnd);
      continue;
    }
    result += text.slice(copiedUpTo, start) + REDACTED_PLACEHOLDER;
    copiedUpTo = end;
    [start, end] = [nextStart, nextEnd];
  }
  return result + text.slice(copiedUpTo, start) + REDACTED_PLACEHOLDER + text.slice(end);
};

/**
 * Builds the `CONNECTOR_*` environment, Git credential helper configuration, credproxy secret
 * bindings, allowed hosts, and redactable secret values from Actions-resolved sandbox credentials.
 */
export const buildConnectorGitCredentials = ({
  connectorId,
  actionTypeId,
  config,
  headers,
  hosts,
}: ResolvedSandboxCredentials): SandboxGitCredentials => {
  if (hosts.length === 0) {
    throw new GitCredentialsError(
      'GitHub connector declares no sandbox hosts and cannot be used for sandbox Git clones.'
    );
  }

  const env: Record<string, string> = {
    [`${CONNECTOR_ENV_PREFIX}ID`]: connectorId,
    [`${CONNECTOR_ENV_PREFIX}TYPE`]: actionTypeId,
  };
  const secretValues: string[] = [];

  for (const [key, value] of Object.entries(config)) {
    if (NON_ENV_CONFIG_KEYS.has(key)) continue;
    const envKey = toEnvKey(key);
    if (envKey.length === 0) continue;
    const envValue = toEnvValue(value);
    if (envValue !== undefined) env[`${CONNECTOR_ENV_PREFIX}CONFIG_${envKey}`] = envValue;
  }

  for (const [key, value] of Object.entries(headers)) {
    const envKey = toEnvKey(key);
    if (envKey.length === 0) continue;
    const envValue = toEnvValue(value);
    if (envValue === undefined) continue;
    env[`${CONNECTOR_ENV_PREFIX}HEADER_${envKey}`] = envValue;
    if (envValue.length >= MIN_REDACTABLE_SECRET_LENGTH) secretValues.push(envValue);
  }

  // Every case variant maps to the same env var, so derive values from all of them.
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'authorization') {
      secretValues.push(...deriveAuthorizationSecretValues(value));
    }
  }

  const secretEnvKeys: SecretEnvKey[] = Object.keys(env)
    .filter((key) => key.startsWith(`${CONNECTOR_ENV_PREFIX}HEADER_`))
    .map((key) => ({ key, allowed_hosts: [...hosts] }));

  // Enable only the sandbox credproxy credential helper via environment-only Git config,
  // resetting any lower-precedence helper first so nothing is written to `.git/config`.
  env.CI_GIT_CREDENTIAL_HELPER = '1';
  env.GIT_CONFIG_COUNT = '2';
  env.GIT_CONFIG_KEY_0 = 'credential.helper';
  env.GIT_CONFIG_VALUE_0 = '';
  env.GIT_CONFIG_KEY_1 = 'credential.helper';
  env.GIT_CONFIG_VALUE_1 = GIT_CREDENTIAL_CONNECTOR_HELPER;

  return {
    env,
    secretEnvKeys,
    allowedHosts: [...hosts],
    secretValues: [...new Set(secretValues)],
  };
};

const errorStatusCode = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null || !('output' in error)) return undefined;
  const { output } = error as { output?: unknown };
  if (typeof output !== 'object' || output === null || !('statusCode' in output)) return undefined;
  const { statusCode } = output as { statusCode?: unknown };
  return typeof statusCode === 'number' ? statusCode : undefined;
};

export interface ConnectorGitCredentialsProviderOptions {
  readonly actions?: Pick<ActionsPluginStart, 'getActionsClientWithRequest'> | SandboxCredentialsActionsStart;
  readonly request: KibanaRequest;
  readonly logger?: Logger;
}

/**
 * Resolves per-command Git credentials from a Kibana connector via the Actions start contract.
 * Reuses one request-scoped `ActionsClient` across a batch and calls `getSandboxCredentials` fresh
 * for every command so OAuth access tokens refresh automatically.
 */
export class ConnectorGitCredentialsProvider implements GitCredentialsProvider {
  private clientPromise: Promise<SandboxCredentialsActionsClient> | undefined;

  constructor(private readonly options: ConnectorGitCredentialsProviderOptions) {}

  private getActionsClient(): Promise<SandboxCredentialsActionsClient> {
    if (this.options.actions === undefined) {
      throw new GitCredentialsError(
        'GitHub connector credentials are unavailable because the Actions plugin is not enabled.'
      );
    }
    if (this.clientPromise === undefined) {
      this.clientPromise = this.options.actions
        .getActionsClientWithRequest(this.options.request)
        .catch((error: unknown) => {
          this.clientPromise = undefined;
          throw error;
        });
    }
    return this.clientPromise;
  }

  public async credentialsFor(remote: GitRemote): Promise<SandboxGitCredentials> {
    if (remote.githubConnectorId === undefined) {
      const host = httpsRemoteHost(remote.remoteUrl);
      return host === undefined
        ? EMPTY_SANDBOX_GIT_CREDENTIALS
        : {
            env: {},
            secretEnvKeys: [],
            allowedHosts: [host],
            secretValues: [],
          };
    }

    let resolved: ResolvedSandboxCredentials;
    try {
      const actionsClient = await this.getActionsClient();
      resolved = await actionsClient.getSandboxCredentials({ id: remote.githubConnectorId });
    } catch (error: unknown) {
      if (error instanceof GitCredentialsError) throw error;
      const errorType = error instanceof Error ? error.constructor.name : typeof error;
      const status = errorStatusCode(error);
      this.options.logger?.warn(
        `Failed to resolve GitHub connector credentials for ${remote.repository} (connector ${
          remote.githubConnectorId
        }, ${errorType}${status === undefined ? '' : `, status ${status}`}).`
      );
      throw new GitCredentialsError(
        'GitHub connector credentials could not be resolved. Check the configured connector ID and permissions.'
      );
    }

    return buildConnectorGitCredentials(resolved);
  }
}
