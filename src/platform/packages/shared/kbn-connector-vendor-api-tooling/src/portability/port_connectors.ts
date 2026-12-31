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
import { stringify } from 'yaml';
import type { ConnectorSpec } from '@kbn/connector-specs';
import {
  CONNECTOR_SPECS_SRC,
  listConnectors,
  toConnectorId,
} from '../shared/common/find_connector';
import { classifyReason } from './classify_reason';
import type { ConnectorPort } from './port_connector';
import { failedPort, portConnector } from './port_connector';
import type { PortabilityReasonCode, PortabilityState } from './portability_codes';
import { PORTABILITY_CODES } from './portability_codes';
import type { Skipped } from './port_actions';

/** Whether the declarative format can express one action of a connector, and if not why. */
export interface PortabilityResult {
  /** The connector's `metadata.id`. */
  readonly connector: string;
  readonly action: string;
  readonly state: Exclude<PortabilityState, 'ported'>;
  /** Why the action is not expressible, or what is left to do; `null` when nothing is. */
  readonly code: PortabilityReasonCode | null;
  readonly reason: string | null;
  /** The input checks the declarative form can't keep; `null` when the action has none. */
  readonly loosened: readonly string[] | null;
  /** Whether the declarative form returns other data than the handler; `null` likewise. */
  readonly reshaped: boolean | null;
  /** The declarative form of the action, when the format can express it. */
  readonly yaml?: string;
}

export interface PortConnectorsOptions {
  /** `metadata.id`s, with or without the leading dot; every connector by default. */
  readonly connectorIds?: readonly string[];
}

interface ConnectorFacts {
  /** The connector's folder under `specs`, such as `abuseipdb` or `atlassian/confluence_cloud`. */
  readonly directory: string;
  readonly usesMcp: boolean;
  readonly signsLocally: boolean;
  readonly usesDatabase: boolean;
}

const SOURCE_FILE = /\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;
const NO_USABLE_AUTH = /no auth type a declarative spec can use \(([^)]*)\)/;

const readSources = async (directory: string): Promise<string> => {
  const files = (await fs.readdir(directory, { recursive: true })).filter(
    (file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file)
  );
  const sources = await Promise.all(
    files.map((file) => fs.readFile(path.join(directory, file), 'utf8'))
  );
  return sources.join('\n');
};

const factsOf = async (specModule: string): Promise<ConnectorFacts> => {
  const directory = path.dirname(specModule);
  const source = await readSources(directory);
  return {
    directory: path.relative(path.join(CONNECTOR_SPECS_SRC, 'specs'), directory),
    usesMcp: /lib\/mcp|withMcpClient/.test(source),
    signsLocally: /ctx\.signJwt/.test(source),
    usesDatabase: /\.getClient\(/.test(source),
  };
};

/** The reason for an action the port didn't list, when the whole connector was left out. */
const connectorLevel = (
  port: ConnectorPort,
  { directory, usesMcp, signsLocally }: ConnectorFacts
): { code: PortabilityReasonCode | undefined; reason: string } => {
  const { skipped } = port;
  if (!skipped) {
    return signsLocally
      ? { code: 'non_http', reason: 'The action signs a token locally and makes no HTTP request' }
      : { code: undefined, reason: 'the port report has no entry for it' };
  }
  const noAuth = NO_USABLE_AUTH.exec(skipped.reason);
  if (noAuth) {
    // An MCP-native connector uses OAuth for the MCP server; the others are per-user OAuth APIs.
    return usesMcp
      ? {
          code: 'mcp',
          reason: `The connector talks to an MCP server, and its only auth is ${noAuth[1]}`,
        }
      : {
          code: 'per_user_oauth',
          reason: `The connector needs per-user OAuth (${noAuth[1]}), which a declarative spec can't use`,
        };
  }
  return {
    code: skipped.code ?? classifyReason(skipped.reason, { connector: directory }),
    reason: skipped.reason,
  };
};

const toResults = (
  spec: ConnectorSpec,
  port: ConnectorPort,
  facts: ConnectorFacts
): PortabilityResult[] => {
  const connector = spec.metadata.id;
  const wholeConnector = connectorLevel(port, facts);
  // A connector the format can't express takes its actions down, whatever their own ports say.
  const connectorNotPortable =
    port.skipped !== undefined &&
    PORTABILITY_CODES[wholeConnector.code ?? 'unclassified'].state === 'not_portable';
  return Object.keys(spec.actions).map((action): PortabilityResult => {
    const ported = connectorNotPortable ? undefined : port.actions[action];
    const left: Skipped | undefined = port.skippedActions[action];
    const found = left
      ? {
          code: left.code ?? classifyReason(left.reason, { connector: facts.directory }),
          reason: left.reason,
        }
      : wholeConnector;
    const yaml = ported ? stringify({ [action]: ported.declarative }, { lineWidth: 0 }) : undefined;
    const { loosened, reshaped } = ported ?? { loosened: null, reshaped: null };
    if (ported?.authRefusal && !left) {
      // The format can state the action; a connector of an auth type it refuses gets the handler's message from the vendor, not from Kibana.
      return {
        connector,
        action,
        state: 'portable',
        code: 'auth_check_message',
        reason: ported.authRefusal,
        loosened,
        reshaped,
        yaml,
      };
    }
    if (ported && !port.skipped) {
      return {
        connector,
        action,
        state: 'portable',
        code: null,
        reason: null,
        loosened,
        reshaped,
        yaml,
      };
    }
    // A database action refuses its input before it asks for its client, which is what keeps it out.
    const code =
      found.code === 'parsing_safety_check' && facts.usesDatabase
        ? 'database_client'
        : (found.code ?? 'unclassified');
    const { state } = PORTABILITY_CODES[code];
    return {
      connector,
      action,
      state: state === 'not_portable' ? 'not_portable' : 'portable',
      code,
      reason: found.reason,
      loosened,
      reshaped,
      ...(yaml && { yaml }),
    };
  });
};

/** What porting connectors gives: a result per action, and how to build each connector's spec. */
export interface PortedConnectors {
  readonly results: PortabilityResult[];
  /** By `metadata.id`, for the connectors that have one. */
  readonly specFor: ReadonlyMap<string, NonNullable<ConnectorPort['specFor']>>;
}

/**
 * Whether Kibana's declarative connector format can express each action of each connector in
 * `@kbn/connector-specs`: every action runs with placeholder inputs against a recording client, and
 * the single request it makes becomes a declarative action Kibana's own parser has to accept.
 */
export const portConnectorsWithSpecs = async ({
  connectorIds,
}: PortConnectorsOptions = {}): Promise<PortedConnectors> => {
  const wanted = connectorIds?.map(toConnectorId);
  const results: PortabilityResult[] = [];
  const specFor = new Map<string, NonNullable<ConnectorPort['specFor']>>();
  for (const { connector: spec, specModule } of await listConnectors()) {
    if (wanted && !wanted.includes(spec.metadata.id)) {
      continue;
    }
    const facts = await factsOf(specModule);
    let port: ConnectorPort;
    try {
      port = await portConnector(spec);
    } catch (error) {
      port = failedPort(error);
    }
    results.push(...toResults(spec, port, facts));
    if (port.specFor) {
      specFor.set(spec.metadata.id, port.specFor);
    }
  }
  return { results, specFor };
};

/** The results of `portConnectorsWithSpecs` alone. */
export const portConnectors = async (
  options: PortConnectorsOptions = {}
): Promise<PortabilityResult[]> => (await portConnectorsWithSpecs(options)).results;
