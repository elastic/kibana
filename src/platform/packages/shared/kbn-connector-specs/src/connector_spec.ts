/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Stack Connectors 2.0 - Minimal TypeScript Specification
 *
 * This is a simplified spec containing only features used by example connectors.
 * For the comprehensive specification, see connector_rfc.ts
 *
 * Key principles:
 * - Single schema (config + secrets together)
 * - Standard auth types
 * - Secrets marked with meta.sensitive
 * - Standard auth schemas (reusable)
 * - Zod for validation and UI derivation
 */

import type { z } from '@kbn/zod/v4';
import type { Logger } from '@kbn/logging';
import type { CustomHostSettings, ProxySettings, SSLSettings } from '@kbn/actions-utils';
import type { LicenseType } from '@kbn/licensing-types';
import type { AxiosHeaderValue, AxiosInstance } from 'axios';
import type { ConnectorSpecEvents } from './connector_spec_events';
import type { ClientRegistry, ClientTypeId } from './lib/clients/client_registry';
import type { RelayActionClient } from './relay_action_client';

export { UISchemas } from './connector_spec_ui';

// ============================================================================
// INTERNATIONALIZATION
// ============================================================================

export function createI18nKeys(connectorId: string) {
  const base = `xpack.stackConnectors${connectorId}`;
  return {
    metadata: (key: string) => `${base}.metadata.${key}`,
    config: (key: string) => `${base}.config.${key}`,
    secrets: (key: string) => `${base}.secrets.${key}`,
    actions: (actionName: string, key: string) => `${base}.actions.${actionName}.${key}`,
    validation: (key: string) => `${base}.validation.${key}`,
    test: (key: string) => `${base}.test.${key}`,
  };
}

// ============================================================================
// METADATA
// ============================================================================

export interface ConnectorMetadata {
  id: string;
  displayName: string;
  icon?: string;
  description: string;
  /**
   * Documentation URL for this connector type. Set it when the id-based derivation
   * wouldn't resolve to the published page (e.g. a differing slug or a third-party site).
   * Use an empty string when the connector has no dedicated page: it resolves to the
   * connectors index via the doc-links service. When omitted, the URL is derived from
   * the connector id.
   */
  docsUrl?: string;
  minimumLicense: LicenseType;
  isTechnicalPreview?: boolean;
  supportedFeatureIds: Array<
    | 'alerting'
    | 'cases'
    | 'uptime'
    | 'siem'
    | 'generativeAIForSecurity'
    | 'generativeAIForObservability'
    | 'endpointSecurity'
    | 'workflows'
    | 'agentBuilder'
    | 'contextEngine'
  >;
  specVersion?: string;
}

// ============================================================================
// STANDARD AUTH SCHEMAS - PHASE 1
// ============================================================================
// Phase 1 supports only: Header, Basic, Bearer
// OAuth2, SSL/mTLS, AWS SigV4 → Phase 2 (see connector_rfc.ts)

// Auth schemas defined in ./auth_types
// oauth authz code and client credentials with client secret
export interface OAuthGetTokenOpts {
  authType: 'oauth';
  tokenUrl: string;
  scope?: string;
  clientId: string;
  clientSecret: string;
  additionalFields?: Record<string, unknown>;
  tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic';
  accessTokenPath?: string;
  tokenTypePath?: string;
  tokenType?: string;
}

export interface OAuthClientCredsPrivateKeyJWTGetTokenOpts {
  authType: 'oauth_client_credentials_private_key_jwt';
  tokenUrl: string;
  scope?: string;
  clientId: string;
}

export interface OAuthPasswordGetTokenOpts {
  authType: 'oauth_password';
  tokenUrl: string;
  username: string;
  password: string;
  clientId?: string;
  scope?: string;
  usernameField?: 'username' | 'email';
  requestBodyFormat?: 'form' | 'json';
  tokenType?: string;
  /** TLS settings for the token request, from the auth type's optional CA certificate and verification mode. */
  sslOverrides?: SSLSettings;
}

export interface OAuthJwtBearerGetTokenOpts {
  authType: 'oauth_jwt_bearer';
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  keyId: string;
  subject: string;
  privateKey: string;
  passphrase?: string;
}

export interface EarsGetTokenOpts {
  authType: 'ears';
  provider: string;
  scope?: string;
}

export type GetTokenOpts =
  | OAuthGetTokenOpts
  | OAuthPasswordGetTokenOpts
  | OAuthClientCredsPrivateKeyJWTGetTokenOpts
  | OAuthJwtBearerGetTokenOpts
  | EarsGetTokenOpts;

export interface AuthContext {
  getCustomHostSettings: (url: string) => CustomHostSettings | undefined;
  getToken: (opts: GetTokenOpts) => Promise<string | null>;
  logger: Logger;
  proxySettings?: ProxySettings;
  sslSettings: SSLSettings;
  /**
   * Per-connector encrypted cache for short-lived session tokens shared across executions and
   * Kibana nodes. Undefined for per-user connectors or when no connector token store is available.
   */
  sessionCache?: SessionCache;
}

export type AuthMode = 'per-user' | 'shared';

/** An OAuth 2 grant an auth type sends to its token URL, and how it reads the token. */
export interface AuthTypeTokenGrant {
  readonly grantType: string;
  /** How the token request body is encoded. Defaults to `form`. */
  readonly bodyFormat?: 'form' | 'json';
  /** The body field that carries a `password` grant's username, when not `username`. */
  readonly usernameField?: string;
  /** Where the access token is read from the token response, when not `access_token`. */
  readonly accessTokenPath?: string;
}

/** The OAuth 2 requests an auth type sends to get a token. */
export interface AuthTypeTokenRequests {
  readonly grants: readonly AuthTypeTokenGrant[];
  /** The token URL, when it's fixed; `{name}` stands for one path segment. Else the user enters it. */
  readonly tokenUrl?: string;
  /** Whether the user is first sent to an authorization URL. */
  readonly authorizes?: boolean;
  /** The authorization URL, when it's fixed. */
  readonly authorizationUrl?: string;
  /**
   * Whether the auth type sends the token request itself, through the connector's client, rather
   * than through `AuthContext.getToken`. Only such a fixed `tokenUrl` is exempt from
   * `xpack.actions.allowedHosts` on that client; `getToken` checks its own requests.
   */
  readonly sentThroughClient?: boolean;
}

export interface AuthTypeDefinition {
  id: string;
  schema: z.ZodObject<Record<string, z.ZodType>>;
  normalizeSchema?: (defaults?: Record<string, unknown>) => z.ZodObject<Record<string, z.ZodType>>;
  authMode?: AuthMode;
  /**
   * The OAuth 2 token requests the auth type sends, given the connector's auth defaults, so a
   * stand-in for the vendor (the connector emulator) can answer them.
   */
  tokenRequests?: (defaults: Readonly<Record<string, unknown>>) => AuthTypeTokenRequests;
}

export interface AuthTypeSpec<T extends Record<string, unknown>> extends AuthTypeDefinition {
  configure: (ctx: AuthContext, axiosInstance: AxiosInstance, secret: T) => Promise<AxiosInstance>;
  getAuthHeaders?(ctx: AuthContext, secret: T): Promise<Record<string, string>>;
  /**
   * Specs using this auth type reach the third party through the Elastic-hosted Relay rather than
   * authenticating the axios client. Defaults to false.
   */
  usesRelayTransport?: boolean;
  /** Kibana manages these credentials: the UI hides the auth type and create/update rejects it, but connectors Kibana already provisioned keep executing. */
  isKibanaManaged?: boolean;
  /**
   * When true, declarative (YAML) connectors may not use this auth type.
   * Per-request signing or other programmatic hooks are required for it to work.
   */
  programmaticOnly?: boolean;
}

export type NormalizedAuthType = AuthTypeSpec<Record<string, unknown>>;

// ============================================================================
// PHASE 2 AUTH TYPES (Not supported yet - see connector_rfc.ts)
// ============================================================================
// - OAuth2 (clientId, clientSecret, token refresh)
// - SSL/mTLS (certificate-based authentication)
// - Custom (connector-specific auth flows)

// ============================================================================
// POLICIES
// ============================================================================

export const RETRY_RATE_LIMIT = [429, 503] as const;
export const RETRY_SERVER_ERRORS = [500, 502, 503, 504] as const;
export const RETRY_GATEWAY_ERRORS = [502, 503, 504] as const;
export const RETRY_TIMEOUT_AND_RATE_LIMIT = [408, 429, 503] as const;

export interface RateLimitPolicy {
  strategy: 'header' | 'status_code' | 'response_body';
  codes?: number[];
  remainingHeader?: string;
  resetHeader?: string;
  bodyPath?: string;
}

export interface PaginationPolicy {
  strategy: 'cursor' | 'offset' | 'link_header' | 'none';
  parameterLocation?: 'query_params' | 'headers' | 'body';
  resultPath?: string;
  cursorParam?: string;
  cursorPath?: string;
  offsetParam?: string;
  limitParam?: string;
  linkHeaderName?: string;
  pageSizeParam?: string;
  defaultPageSize?: number;
}

export interface RetryPolicy {
  retryOnStatusCodes?: number[];
  customRetryCondition?: (error: {
    status?: number;
    message?: string;
    response?: unknown;
  }) => boolean;
  maxRetries?: number;
  backoffStrategy?: 'exponential' | 'linear' | 'fixed';
  initialDelay?: number;
}

export interface ErrorPolicy {
  classifyError?: (error: { status?: number; message?: string }) => 'user' | 'system' | 'unknown';
  userErrorCodes?: number[];
  systemErrorCodes?: number[];
}

export interface StreamingPolicy {
  enabled: boolean;
  mechanism?: 'sse' | 'chunked' | 'websocket';
  parser?: 'ndjson' | 'json' | 'text' | 'custom';
}

export interface ConnectorPolicies {
  rateLimit?: RateLimitPolicy;
  pagination?: PaginationPolicy;
  retry?: RetryPolicy;
  error?: ErrorPolicy;
  streaming?: StreamingPolicy;
}

// ============================================================================
// ACTIONS
// ============================================================================

/**
 * Scope of a connector action's side effects. Advisory signal for the LLM and
 * any orchestration layer — does not enforce access control at runtime.
 *
 * - `read`    The action only reads data; no external state is modified.
 * - `write`   The action creates or appends data but does not overwrite or delete
 *             existing state (e.g. send a message, create a resource).
 * - `destroy` The action may overwrite, update, or delete existing data
 *             (e.g. resolve an issue, delete a resource, patch a record).
 */
export type ActionScope = 'read' | 'write' | 'destroy';

export interface ActionDefinition<TInput = unknown, TOutput = unknown, TError = unknown> {
  isTool?: boolean;
  supportedAuthTypes?: readonly string[];
  unsupportedAuthTypeMessages?: Readonly<Record<string, string>>;
  input: z.ZodSchema<TInput>;
  output?: z.ZodSchema<TOutput>;
  error?: z.ZodSchema<TError>;
  handler: (ctx: ActionContext, input: TInput) => Promise<TOutput>;
  description?: string;
  actionGroup?: string;
  supportsStreaming?: boolean;
  /**
   * HTTP response header that advertises response size for this action.
   * The generated executor reads this header from Axios errors when the Actions
   * response-size limit is exceeded. Defaults to `content-length`.
   */
  responseSizeHeader?: string;
  /** Advisory scope hint for the LLM/orchestration layer. See {@link ActionScope}. */
  scope: ActionScope;
}

export interface SessionCache {
  /**
   * Returns the cached session token for this connector if one exists and has not expired,
   * otherwise `null`.
   */
  get(): Promise<string | null>;
  /**
   * Stores a short-lived session token for this connector, encrypted at rest and shared
   * across executions and Kibana nodes.
   */
  set(token: string, opts: { expiresInSec: number }): Promise<void>;
  /**
   * Deletes the cached session token for this connector.
   * When `expectedToken` is provided, only deletes if the currently cached token matches it
   * so a stale error does not drop a fresher session stored by another execution.
   */
  delete(expectedToken?: string): Promise<void>;
}

export interface ActionContext {
  client: AxiosInstance;
  /**
   * Leases a pooled, ready-to-use client by id. The connection is built on the
   * first request for a given connector and reused across calls. Building is an
   * async, side-effecting operation, so this is an explicit call (not a property)
   * and only the client types a handler actually asks for are ever built.
   *
   * Lifetime is governed by the actions plugin's client lease pool, not by the action
   * stack frame. `ClientTypeId` resolves to a union of every id registered in
   * `ClientRegistry` (see lib/clients/index.ts) — `never` only if none are registered.
   */
  getClient: <K extends ClientTypeId>(id: K) => Promise<ClientRegistry[K]>;
  config?: Record<string, unknown>;
  connectorUsageCollector?: unknown;
  log: Logger;
  secrets?: Record<string, unknown>;
  /**
   * Signs claims with the connector's private key and sets `iss` to the connector issuer.
   * Defined only when the spec declares `signingKey`.
   */
  signJwt?: (claims: Record<string, unknown>) => Promise<string>;
  /**
   * Reaches the third party through the Elastic-hosted Relay, for specs whose auth type routes that
   * way. Undefined when the auth type does not use Relay transport or the deployment has no Relay
   * configured.
   */
  relay?: RelayActionClient;
  /**
   * Per-connector encrypted cache for short-lived session tokens (such as vendor login session IDs)
   * shared across action executions and Kibana nodes, for code-defined connector action handlers.
   * Undefined for per-user connectors or when no connector token store is available (for example,
   * unsaved connector tests).
   */
  sessionCache?: SessionCache;
}

// ============================================================================
// TRANSFORMATIONS
// ============================================================================

export interface TemplateRendering {
  enabled: boolean;
  format?: 'mustache';
  escaping?: 'html' | 'json' | 'markdown' | 'slack' | 'none';
  /** The sub-action params that `escaping` applies to. All other values stay unescaped. */
  escapingFields?: readonly string[];
}

export interface Transformations {
  templates?: TemplateRendering;
  serializeRequest?: (data: unknown) => unknown;
  deserializeResponse?: (data: unknown) => unknown;
  interceptors?: {
    request?: (config: unknown) => unknown | Promise<unknown>;
    response?: (response: unknown) => unknown | Promise<unknown>;
  };
}

// ============================================================================
// TESTING
// ============================================================================

export const TEST_CONNECTOR_SUB_ACTION = '_test';

/**
 * Success = return data (use `{}` when there's nothing to report); failure = throw.
 * The `ok?: never` intersection prevents accidentally returning the legacy `{ ok: false }` shape.
 */
export type ConnectorTestHandlerResult = Record<string, unknown> & { ok?: never };

export interface ConnectorTest {
  /**
   * Test-tab handler. Return data (use `{}` when there's nothing to report); throw on failure.
   * A resolved value is treated as success by the executor.
   */
  handler: (ctx: ActionContext) => Promise<ConnectorTestHandlerResult>;
  /** Set to `write` when the test changes vendor state, such as sending a message. Defaults to `read`. */
  scope?: ActionScope;
  description?: string;
  /** Must be true for the Test tab to appear and the opted_in_test_handlers suite to run this handler. Events-only specs must keep this false; Test is outbound HTTP. */
  enabled: boolean;
}

// ============================================================================
// SIGNING KEY
// ============================================================================

export interface ConnectorSigningKey {
  /** Value of the JWT `typ` header, for example `secevent+jwt`. */
  jwtType: string;
}

// ============================================================================
// MAIN CONNECTOR DEFINITION
// ============================================================================

export interface AuthTypeDef {
  type: string;
  /** When true, renders a "Recommended" badge in the picker to highlight the preferred auth option. */
  isRecommended?: boolean;
  /** When true, excluded from the UI picker but kept in the validation schema for backwards compatibility with existing connectors. */
  isLegacy?: boolean;
  isExperimental?: boolean;
  /** When true, this auth type may be used with sandbox credential injection. */
  supportsSandbox?: boolean;
  defaults: Record<string, unknown>;
  overrides?: {
    /** Display name shown in the auth type picker. Defaults to the auth type's built-in label when omitted. */
    label?: string;
    meta?: Record<string, Record<string, unknown>>;
    fields?: Record<string, z.ZodType>;
  };
}
export interface ConnectorSandbox {
  /** Fixed hostnames the connector calls, e.g. `api.github.com`: lowercase, no scheme or port. */
  hosts?: readonly string[];
  /** Config fields holding a URL; the host of each configured URL is added to `hosts`. */
  hostsFromConfig?: readonly string[];
}

export interface ConnectorSpec {
  metadata: ConnectorMetadata;

  auth?: {
    types: Array<string | AuthTypeDef>;
    headers?: Record<string, AxiosHeaderValue>;
    // Optional guide the create connector flyout opens next to the form on how to get the
    // credentials. UI only; it is not part of the connector spec API response.
    setupGuide?: ConnectorSetupGuide;
  };

  // Single unified schema for all connector fields (config + secrets)
  // Mark sensitive fields with withUIMeta({ sensitive: true })
  schema?: z.ZodObject;

  validateUrls?: {
    fields?: string[];
  };

  // Hosts a sandbox command may send this connector's auth headers to. Required when an
  // auth type sets supportsSandbox; a connector that resolves to no hosts cannot be used
  // from the sandbox.
  sandbox?: ConnectorSandbox;

  policies?: ConnectorPolicies;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- record of actions with different input types (contravariance)
  actions: Record<string, ActionDefinition<any, any, any>>;

  test: ConnectorTest;

  // Optional inbound events (`handleEvents` + definitions).
  // Omit when the connector has no inbound surface. A connector may declare both
  // `actions` and `events`. Only allowlisted specs may set this (see contract tests).
  events?: ConnectorSpecEvents;

  // Optional Kibana-managed signing key. When present, creating a connector generates
  // a key pair, Kibana publishes the public key, and actions get `signJwt`.
  signingKey?: ConnectorSigningKey;

  transformations?: Transformations;

  // `skill` is inline text added to the connector's agent attachment; `skillFiles` are separate
  // built-in skills the agent loads on demand.
  // Optional skill content for Agent Builder. When present, this string is
  // included in the connector's agent attachment representation so the LLM
  // has richer context about how to use the connector's sub-actions.
  skill?: string;

  // Skills registered as built-in Agent Builder skills. An agent is granted a skill at run time
  // when it has a connector of this type, so the content must work for any instance of the type.
  skillFiles?: ConnectorSkillSpec[];
}

export interface ConnectorSetupGuide {
  /** Label of the button that opens the guide. */
  buttonLabel: string;
  /** Title of the guide. */
  title: string;
  /** Guide body (markdown). Fenced code blocks get a copy button. */
  content: string;
}

export interface ConnectorSkillSpec {
  /** Stable identifier. The built-in skill is registered as `platform.connectors.<id>`. */
  id: string;
  /** Display name. Lowercase letters, numbers, and hyphens only. Max 64 chars. */
  name: string;
  /** Describes what the skill does and when to use it. Max 1024 chars. */
  description: string;
  /** Skill instructions (markdown). Shared by every connector of this type. */
  content: string;
  /** Supplemental reference files co-located with the skill. */
  resources?: ConnectorSkillResource[];
}

export interface ConnectorSkillResource {
  /** File name (no extension). Lowercase letters, numbers, and hyphens only. */
  name: string;
  /** Path relative to the skill directory, e.g. './resources' */
  relativePath: string;
  /** File content (markdown). Shared by every connector of this type. */
  content: string;
}

/**
 * Build a skill spec with backtick/fence tokens injected so skill authors
 * never need to escape backticks in template literals.
 */
export const buildSkill = (
  factory: (tokens: { bt: string; fence: string }) => ConnectorSkillSpec
): ConnectorSkillSpec => factory({ bt: '`', fence: '```' });

// ============================================================================
// HELPER UTILITIES
// ============================================================================

export function requiresCredentials(auth: { method: string }): boolean {
  return auth.method !== 'none' && auth.method !== 'webhook';
}

export function supportsStreaming(connector: ConnectorSpec): boolean {
  return connector.policies?.streaming?.enabled ?? false;
}

export function getActionNames(connector: ConnectorSpec): string[] {
  return Object.keys(connector.actions);
}

export function getConnectorAuthType({
  secrets,
  config,
}: Pick<ActionContext, 'secrets' | 'config'>): string | undefined {
  const authType = secrets?.authType ?? config?.authType;
  return typeof authType === 'string' ? authType : undefined;
}

export function isActionSupportedForAuthType(
  action: ActionDefinition,
  authType: string | undefined
): boolean {
  return (
    action.supportedAuthTypes === undefined || action.supportedAuthTypes.includes(authType ?? '')
  );
}

export function getSupportedActionNames(
  connector: ConnectorSpec,
  authType: string | undefined
): string[] {
  return Object.entries(connector.actions)
    .filter(([, action]) => isActionSupportedForAuthType(action, authType))
    .map(([actionName]) => actionName);
}

export function isToolAction(connector: ConnectorSpec, actionName: string): boolean {
  return connector.actions[actionName]?.isTool ?? false;
}
