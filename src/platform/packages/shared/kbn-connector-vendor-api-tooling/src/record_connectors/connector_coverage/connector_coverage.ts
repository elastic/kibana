/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { connectorSpecHasEvents } from '@kbn/connector-specs';
import type { ExemptApiType, VendorApiExemption } from './exemptions';
import type { ManifestSource, VendorApiManifest } from '../../shared/common/manifest';
import {
  isHtmlFormat,
  isJsonRpcReferenceFormat,
  isMarkdownFormat,
} from '../../shared/common/manifest';
import { findAuthTypeSpec } from '../../shared/common/auth_type_specs';
import { SIGNING_AUTH_TYPES } from '../../shared/common/signing_auth_types';
import { isTestAction } from '../contract/recorded_actions';

export type CoverageDirection = 'outbound' | 'inbound' | 'both';

/**
 * The kind of vendor API a connector calls: a recorded source's format, an exemption's `apiType`,
 * `other` for a recorded connector whose manifest lists no source, and `unexplained` for a
 * connector that is neither recorded nor exempt.
 */
export type CoverageApiType =
  | 'openapi'
  | 'swagger'
  | 'discovery'
  | 'smithy'
  | 'markdown'
  | 'html'
  | 'graphql'
  | 'mcp'
  | ExemptApiType
  | 'other'
  | 'unexplained';

/**
 * What stops the emulator from standing in for a connector in a Scout test: `no_vendor_spec` (no
 * manifest, so nothing to serve), or `unchecked_auth`, an auth type that neither sends a static
 * credential, signs requests with a secret the emulator doesn't check, nor declares the token
 * requests the emulator answers (`ears`, relay). `none` means nothing stops it.
 */
export type EmulationBlocker = 'none' | 'no_vendor_spec' | 'unchecked_auth';

/**
 * Whether the emulator answers the token requests of the connector's OAuth auth types, which it
 * does for every auth type that declares them (`tokenRequests`) once the connector has a vendor
 * spec: `served`, `no_vendor_spec`, or `not_oauth` for a connector without such an auth type.
 */
export type OauthEmulation = 'not_oauth' | 'served' | 'no_vendor_spec';

/**
 * Where a connector can be used, from the `supportedFeatureIds` of its metadata: as a Workflows
 * step or trigger, and as an Agent Builder tool.
 */
export type Availability = 'both' | 'workflows_only' | 'agent_builder_only' | 'neither';

/**
 * Where the emulator's responses for a connector come from, from most to least realistic:
 * `recordings` captured from the vendor, `emulator_responses` (real-looking values committed in
 * `vendor_api/emulator_responses.json`, see #305093), hand-written `fixtures`, or `generated`
 * from the vendor spec's samples.
 */
export type ResponseSource =
  | 'recordings'
  | 'emulator_responses'
  | 'fixtures'
  | 'generated'
  | 'none';

export type DriftProtection = 'full' | 'captured_only' | 'none';

export interface ConnectorCoverageDocument {
  readonly connector_id: string;
  readonly direction: CoverageDirection;
  /** Every kind of vendor API the connector calls; most have one. */
  readonly api_types: readonly CoverageApiType[];
  /** The actions that call each of `api_types`, so the main API of a mixed connector shows. */
  readonly api_type_actions: ApiTypeActions;
  /** Every auth type the connector accepts, e.g. `bearer` or `oauth_authorization_code`. */
  readonly auth_methods: readonly string[];
  readonly auth_summary: string;
  /** The emulator can serve its API and its auth type's token request, so a Scout test can run. */
  readonly emulatable: boolean;
  readonly emulation_blocker: EmulationBlocker;
  /** The features the connector declares support for, e.g. `workflows` and `agentBuilder`. */
  readonly supported_features: readonly string[];
  readonly available_in_workflows: boolean;
  readonly available_in_agent_builder: boolean;
  readonly availability: Availability;
  /**
   * Every action the connector declares. `api_type_actions` answers a different question and
   * cannot stand in for this: an action calling two kinds of API counts under both, and an
   * action whose requests the manifest only lists as unmatched falls into a bucket just when
   * those requests are MCP, so its values both double-count and omit. urlscan.io declares 7
   * actions and buckets 3. This is the denominator to measure vendor API coverage against.
   */
  readonly total_actions: number;
  /** The actions an agent may call as tools (`isTool`). */
  readonly tool_actions: number;
  readonly oauth_emulation: OauthEmulation;
  /** It has a committed vendor spec, so the weekly check can compare it with the latest one. */
  readonly drift_checkable: boolean;
  readonly response_source: ResponseSource;
  /** Recorded or real-looking responses, rather than the spec's `"string"` samples. */
  readonly realistic_responses: boolean;
  /** The connector's folder in the Kibana repository, for looking up its history. */
  readonly spec_directory: string;
  /** Whether the connector has `vendor_api` artifacts, so the emulator can serve it. */
  readonly emulated: boolean;
  /**
   * `full` when the weekly check fetches at least one of the connector's sources; `captured_only`
   * when every source is captured, so it is never fetched; `none` when it is exempt or not yet
   * recorded.
   */
  readonly drift_protection: DriftProtection;
  readonly exemption_reason?: string;
  /** `permanent`, or `temporary` until the issue in `exemption_blocked_by` is done. */
  readonly exemption_category?: VendorApiExemption['category'];
  /** The elastic/kibana issue a temporary exemption waits on. */
  readonly exemption_blocked_by?: number;
}

const hasActions = (spec: ConnectorSpec): boolean => Object.keys(spec.actions).length > 0;

/** Inbound events and outbound actions both count; a spec with neither is reported as outbound. */
export const getDirection = (spec: ConnectorSpec): CoverageDirection => {
  const inbound = connectorSpecHasEvents(spec);
  if (inbound && hasActions(spec)) return 'both';
  return inbound ? 'inbound' : 'outbound';
};

export interface AuthTypeFact {
  readonly type: string;
  /** The auth type declares the OAuth 2 token requests it sends, which the emulator answers. */
  readonly requestsTokens: boolean;
}

/** What is read from a connector's folder and auth config, apart from its manifest. */
export interface ConnectorArtifactFacts {
  readonly authTypes: readonly AuthTypeFact[];
  readonly hasFixtures: boolean;
  readonly hasRecordings: boolean;
  readonly hasEmulatorResponses: boolean;
  readonly specDirectory: string;
}

export const getAvailability = (
  spec: ConnectorSpec
): Pick<
  ConnectorCoverageDocument,
  | 'supported_features'
  | 'available_in_workflows'
  | 'available_in_agent_builder'
  | 'availability'
  | 'total_actions'
  | 'tool_actions'
> => {
  const features: readonly string[] = spec.metadata.supportedFeatureIds ?? [];
  const inWorkflows = features.includes('workflows');
  const inAgentBuilder = features.includes('agentBuilder');
  const availability: Availability = (() => {
    if (inWorkflows && inAgentBuilder) return 'both';
    if (inWorkflows) return 'workflows_only';
    return inAgentBuilder ? 'agent_builder_only' : 'neither';
  })();
  return {
    supported_features: features,
    available_in_workflows: inWorkflows,
    available_in_agent_builder: inAgentBuilder,
    availability,
    total_actions: Object.keys(spec.actions).length,
    tool_actions: Object.values(spec.actions).filter((action) => action.isTool === true).length,
  };
};

/** The auth types of a spec, and whether each declares the token requests it sends. */
export const getAuthTypeFacts = (spec: ConnectorSpec): AuthTypeFact[] =>
  (spec.auth?.types ?? []).map((authType) => {
    const type = typeof authType === 'string' ? authType : authType.type;
    return { type, requestsTokens: findAuthTypeSpec(type)?.tokenRequests !== undefined };
  });

// Credentials the emulator needs nothing for: they are sent as they are, with no token request.
const STATIC_CREDENTIAL_AUTH_TYPES = new Set([
  'none',
  'bearer',
  'basic',
  'api_key_header',
  'api_key_query',
  'bearer_with_tls',
  'basic_with_tls',
  'api_key_header_with_tls',
]);

const isEmulatedAuthType = ({ type, requestsTokens }: AuthTypeFact): boolean =>
  requestsTokens || STATIC_CREDENTIAL_AUTH_TYPES.has(type) || SIGNING_AUTH_TYPES.has(type);

/** A connector that accepts several auth types is as testable as its best one. */
export const getEmulationBlocker = ({
  emulated,
  facts: { authTypes },
}: {
  emulated: boolean;
  facts: Pick<ConnectorArtifactFacts, 'authTypes'>;
}): EmulationBlocker => {
  if (!emulated) return 'no_vendor_spec';
  return authTypes.length === 0 || authTypes.some(isEmulatedAuthType) ? 'none' : 'unchecked_auth';
};

export const getOauthEmulation = ({
  emulated,
  facts: { authTypes },
}: {
  emulated: boolean;
  facts: Pick<ConnectorArtifactFacts, 'authTypes'>;
}): OauthEmulation => {
  if (!authTypes.some(({ requestsTokens }) => requestsTokens)) return 'not_oauth';
  return emulated ? 'served' : 'no_vendor_spec';
};

export const getResponseSource = ({
  emulated,
  hasFixtures,
  hasRecordings,
  hasEmulatorResponses,
}: Pick<ConnectorArtifactFacts, 'hasFixtures' | 'hasRecordings' | 'hasEmulatorResponses'> & {
  emulated: boolean;
}): ResponseSource => {
  if (hasRecordings) return 'recordings';
  if (hasEmulatorResponses) return 'emulator_responses';
  if (hasFixtures) return 'fixtures';
  return emulated ? 'generated' : 'none';
};

// An MCP server's endpoint, such as `/mcp`, `/mcp/` or `/api/2.0/mcp/sql`.
const MCP_PATH = /(^|\/)mcp(\/|$)/i;

/** How many actions call each kind of vendor API; an action that calls two counts under both. */
export type ApiTypeActions = Partial<Record<CoverageApiType, number>>;

const toApiType = (format: ManifestSource['format']): CoverageApiType => {
  if (isMarkdownFormat(format)) return 'markdown';
  if (isHtmlFormat(format)) return 'html';
  if (format === 'openrpc' || isJsonRpcReferenceFormat(format)) return 'jsonrpc';
  return format;
};

/**
 * The API types of a recorded connector with the actions that call each. An action calls the
 * kind of API of each source its operations belong to, and MCP when it calls an MCP server no
 * source describes (the manifest acknowledges those requests as `unmatched`). A source no action
 * calls is listed with 0. A connector with several kinds of API, like monday.com's GraphQL and
 * MCP, lists them all.
 */
export const getRecordedApiTypeActions = (manifest: VendorApiManifest): ApiTypeActions => {
  const counts: ApiTypeActions = {};
  for (const { format } of Object.values(manifest.sources)) {
    counts[toApiType(format)] ??= 0;
  }
  const actions = new Set(
    [...Object.keys(manifest.operations), ...Object.keys(manifest.unmatched ?? {})].filter(
      (action) => !isTestAction(action)
    )
  );
  for (const action of actions) {
    const types = new Set<CoverageApiType>();
    for (const { source } of manifest.operations[action] ?? []) {
      const format = manifest.sources[source]?.format;
      if (format) types.add(toApiType(format));
    }
    if ((manifest.unmatched?.[action] ?? []).some(({ path }) => MCP_PATH.test(path))) {
      types.add('mcp');
    }
    for (const type of types) counts[type] = (counts[type] ?? 0) + 1;
  }
  return Object.keys(counts).length > 0 ? counts : { other: 0 };
};

const describeApiTypes = (
  apiTypeActions: ApiTypeActions
): Pick<ConnectorCoverageDocument, 'api_types' | 'api_type_actions'> => ({
  api_types: (Object.keys(apiTypeActions) as CoverageApiType[]).sort(),
  api_type_actions: apiTypeActions,
});

const describeExemption = (
  exemption: VendorApiExemption
): Pick<
  ConnectorCoverageDocument,
  'exemption_reason' | 'exemption_category' | 'exemption_blocked_by'
> => ({
  exemption_reason: exemption.reason,
  exemption_category: exemption.category,
  ...(exemption.category === 'temporary' ? { exemption_blocked_by: exemption.blockedBy } : {}),
});

/** A captured source is never fetched, so only the others let the weekly check see a change. */
const getDriftProtection = (manifest: VendorApiManifest): DriftProtection => {
  const sources = Object.values(manifest.sources);
  if (sources.some(({ captured }) => captured !== true)) return 'full';
  return sources.length > 0 ? 'captured_only' : 'none';
};

export const buildCoverageDocument = ({
  spec,
  manifest,
  exemption,
  facts,
}: {
  spec: ConnectorSpec;
  manifest?: VendorApiManifest;
  exemption?: VendorApiExemption;
  facts: ConnectorArtifactFacts;
}): ConnectorCoverageDocument => {
  const emulated = manifest !== undefined;
  const blocker = getEmulationBlocker({ emulated, facts });
  const authMethods = facts.authTypes.map(({ type }) => type);
  const base = {
    connector_id: spec.metadata.id,
    direction: getDirection(spec),
    auth_methods: authMethods,
    auth_summary: authMethods.join(', '),
    emulatable: blocker === 'none',
    emulation_blocker: blocker,
    ...getAvailability(spec),
    oauth_emulation: getOauthEmulation({ emulated, facts }),
    drift_checkable: emulated,
    response_source: getResponseSource({ emulated, ...facts }),
    realistic_responses: facts.hasRecordings || facts.hasEmulatorResponses,
    spec_directory: facts.specDirectory,
  };
  if (emulated) {
    return {
      ...base,
      ...describeApiTypes(getRecordedApiTypeActions(manifest)),
      emulated,
      drift_protection: getDriftProtection(manifest),
    };
  }
  return {
    ...base,
    ...describeApiTypes({
      [exemption?.apiType ?? 'unexplained']: Object.keys(spec.actions).length,
    }),
    emulated,
    drift_protection: 'none',
    ...(exemption ? describeExemption(exemption) : {}),
  };
};
