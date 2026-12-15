/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { NamedOperationRef, Responder } from '../contract/types';
import type { Violation, OpenApiDocument } from '../schema/types';
import type {
  OperationRef,
  Recording,
  RejectedResponse,
  ResponseFixture,
  ResponseOrigin,
} from '../engine/stored_responses';
import type { PreparedFixtures } from '../engine/runtime_fixtures';
import type { PaginationOptions } from '../engine/pagination_descriptor';
import type { GraphQLSpec } from '../protocols/graphql/graphql_protocol';
import type { McpSpec } from '../protocols/mcp/mcp_protocol';
import type { InvalidSchemaFailure } from '../protocols/openapi/assert_schemas_valid';
import type { OAuthEndpoints } from '../auth/token_urls';
import type { OperationDescription } from './describe_operation';
import type { EmulatorOperation } from './list_operations';
import type { CaptureOptions, CapturedExchange } from './capture_call';

/** One request the emulator received, for assertions in tests. */
export interface ContractCall {
  /** `METHOD url` as the connector sent it, without the query string. */
  readonly request: string;
  /** The matched operation's `operationId`, or `METHOD /path` when it has none. */
  readonly operation?: string;
  /**
   * The matched operation: its method (lowercase) and path template, or its name for protocols
   * such as GraphQL; and, for named specs, the spec's name.
   */
  readonly matched?: OperationRef | NamedOperationRef;
  /**
   * Set for a protocol request that executed no operation, such as GraphQL root fields that all
   * sit behind `@skip`: the spec's name, for named specs.
   */
  readonly source?: string;
  /** Set for named operations: whether the operation only reads, e.g. a GraphQL query. */
  readonly readOnly?: boolean;
  /** Set for GraphQL: the types the request names, in fragments and variables. */
  readonly namedTypes?: readonly string[];
  /** Set for GraphQL: the root fields the request's document mentions, called or not. */
  readonly namedRootFields?: readonly string[];
  /**
   * Set for protocol messages that call no vendor operation, such as MCP's `initialize`;
   * `operation` names the message.
   */
  readonly protocolMessage?: true;
  /**
   * Set for requests to the token or authorization URL of an OAuth 2 flow, which the emulator answers
   * itself.
   */
  readonly token?: true;
  /** Set with `token` when the grant has the response carry the access token somewhere else. */
  readonly accessTokenPath?: string;
  /**
   * Set for answered OpenAPI operations: whether the response came from a fixture set while the
   * emulator runs (`runtime-fixture`), a fixture, a recording, the spec's examples and samples
   * (`generated`), or a `respond` that answered without deferring to the default chain
   * (`responder`).
   */
  readonly responseSource?: ResponseOrigin | 'generated' | 'responder';
  /** Set by `combineEmulators`: the connector whose emulator answered the request. */
  readonly connector?: string;
  readonly status: number;
  readonly requestViolations: readonly Violation[];
  readonly responseViolations: readonly Violation[];
  /**
   * Set with `capture`: the headers, query and bodies the request sent and its answer had, with
   * secrets redacted. Only the latest `maxCalls` calls keep it. Calls recorded by one request,
   * such as the tool calls of an MCP batch, share it.
   */
  readonly captured?: CapturedExchange;
  /**
   * Set with `checkScopes: 'report'` when the bearer token lacks scopes the operation needs; the
   * request was answered as if the token had them.
   */
  readonly scopeViolations?: readonly Violation[];
}

/**
 * An OpenAPI 3.x document, including one of an AWS JSON RPC service marked with `x-amz-json`; or
 * a spec of a protocol with its own endpoints, GraphQL or MCP.
 */
export type EmulatorSpec = OpenApiDocument | GraphQLSpec | McpSpec;

/**
 * What to do with operations whose schemas have defects that break validation: fail to load
 * (`throw`, the default), or leave them out and list them in `invalidOperations` (`skip`), as a
 * recorder does so a broken operation no action calls doesn't stop the others. A request for a
 * left-out operation is answered 404 naming it, not routed to another operation it also fits.
 */
export type InvalidSchemasMode = 'throw' | 'skip';

export interface EmulatorOptions extends PaginationOptions {
  /**
   * The vendor specs the connector targets, e.g. both API versions it calls. Named specs (such
   * as `{ v1, v2 }`) let `calls`, fixtures, recordings and pagination tell their operations apart.
   */
  readonly specs: readonly EmulatorSpec[] | Readonly<Record<string, EmulatorSpec>>;
  /**
   * Hand-written responses, served in preference to everything else. They name an OpenAPI
   * operation by method and path template, and a GraphQL or MCP one by name.
   */
  readonly fixtures?: readonly ResponseFixture[];
  /** Responses captured from the vendor, served when they still conform to the spec. */
  readonly recordings?: readonly Recording[];
  /**
   * Answers OpenAPI operations in front of the default chain: fixtures, recordings, then
   * examples or samples. `context.next()` gives the default chain's answer, and `context.state`
   * keeps what the responder needs across requests, e.g. to read back what it created. Answers
   * may be promises, and are validated like any other.
   */
  readonly respond?: Responder;
  /**
   * Called with each call as it is recorded, e.g. to log requests as they arrive, and with the
   * `fetch` input that produced it. Calls are recorded as their request is answered, so several
   * requests in flight at once finish in any order; the input is what ties a call to its own
   * request, which their order in `calls` doesn't.
   */
  readonly onCall?: (call: ContractCall, request: RequestInfo | URL) => void;
  /**
   * How the default chain samples responses the spec has no example for: `typical` values, or
   * values at the schema's upper bounds (`boundary`), which also skips examples.
   */
  readonly sampling?: 'typical' | 'boundary';
  /**
   * Answer 403 `insufficient_scope` when a bearer token the emulator issued lacks the scopes an
   * operation's OAuth 2 requirements list. Off by default, as some specs declare scopes loosely.
   * `'report'` answers the request as usual and lists the missing scopes in the call's
   * `scopeViolations`, so a recorder sees every request a handler would send.
   */
  readonly checkScopes?: boolean | 'report';
  /**
   * Adds the headers, query and bodies of each exchange to its calls (`captured`), with the values
   * of keys that may hold secrets redacted. Off by default, as captures take memory; `true` uses
   * the defaults: the latest 100 calls keep theirs, and bodies are cut at 8 KiB.
   */
  readonly capture?: boolean | CaptureOptions;
  /** What to do with operations whose schemas are broken; see {@link InvalidSchemasMode}. */
  readonly invalidSchemas?: InvalidSchemasMode;
  /**
   * OpenAPI operations, by source, method and path template, that win over the same method and
   * path in other sources, e.g. the ones a recorder found before when two specs describe one path.
   */
  readonly preferredOperations?: ReadonlyArray<{
    readonly source?: string;
    readonly method: string;
    readonly path: string;
  }>;
  /**
   * OAuth 2 token and authorization URLs the specs don't declare, such as those of the
   * connector's auth types, answered like the specs' own.
   */
  readonly oauth?: OAuthEndpoints;
}

export interface Emulator {
  readonly fetch: typeof fetch;
  /**
   * Whether a request with this method and URL is for one of the specs: an operation's path
   * (with any method), a token URL, or a GraphQL or MCP endpoint. Records no call.
   */
  readonly answers: (method: string, url: URL) => boolean;
  /**
   * Like `answers`, but only through a server that names the URL's host. A relative server, as
   * specs of self-hosted products declare, matches any host, as does one whose host is only
   * variables without an `enum`, such as `https://{host}`.
   */
  readonly namesHost: (method: string, url: URL) => boolean;
  readonly calls: ContractCall[];
  /** With `capture`: how many of the latest calls keep their capture. */
  readonly maxCapturedCalls?: number;
  /** The operations the specs declare, which is what the emulator answers. */
  readonly operations: readonly EmulatorOperation[];
  /** Fixtures and recordings that aren't served because the spec contradicts them. */
  readonly rejectedResponses: readonly RejectedResponse[];
  /** With `invalidSchemas: 'skip'`, the operations left out, as their schemas are broken. */
  readonly invalidOperations: readonly InvalidSchemaFailure[];
  /**
   * Fixtures set while the emulator runs, e.g. for a test or an agent to pick a scenario. They
   * take precedence over `fixtures`, are checked against the spec when set (an undeclared error
   * status, such as a 429, is allowed), and are dropped by `reset()`.
   */
  readonly runtimeFixtures: {
    /** Checks fixtures without setting them; `apply` sets them when none is rejected. */
    readonly prepare: (fixtures: readonly ResponseFixture[]) => PreparedFixtures;
    /** Replaces the runtime fixtures of the operations they name; sets none if one is rejected. */
    readonly set: (fixtures: readonly ResponseFixture[]) => readonly RejectedResponse[];
    readonly list: () => readonly ResponseFixture[];
    /** Drops the runtime fixtures of the OpenAPI operation with this `id`, or all of them. */
    readonly clear: (options?: { readonly id?: string; readonly source?: string }) => void;
  };
  /** Describes an OpenAPI operation by its `id`, as `operations` lists it, to write a fixture. */
  readonly describeOperation: (
    id: string,
    options?: { readonly source?: string }
  ) => OperationDescription | undefined;
  /**
   * Empties `calls`, the responder state and the runtime fixtures, e.g. between tests; `calls`
   * keeps its identity.
   */
  readonly reset: () => void;
}

/** Keeps a call the emulator recorded while answering one request. */
export type RecordCall = (call: ContractCall) => void;
