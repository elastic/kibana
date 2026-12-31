/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Whether the declarative format can express an action today. */
export type PortabilityState = 'ported' | 'portable' | 'not_portable';

/**
 * The sub-issue of elastic/kibana#310028 that would unlock a `not_portable` action, `'never'` when
 * no planned change makes it declarative, or `null` for a portable one and an `unclassified` one.
 */
export type PortabilityBlocker = string | 'never' | null;

export interface PortabilityCode {
  readonly state: PortabilityState;
  readonly blocker: PortabilityBlocker;
  readonly description: string;
}

/** The format changes that unlock actions, by issue number. */
export const FORMAT_ISSUES = {
  '313077': 'Conditional values',
  '313078': 'Request variants',
  '313079': 'Template filters',
  '313080': 'Input constraints (pattern, item counts, oneOf)',
  '313081': 'Response types, and errors in a 200',
  '313082': 'Pagination',
  '313083': 'Multiple URL fields, hosts from config',
  '313084': 'Version gating',
} as const;

/** The changes beyond the format, to the actions framework or the connectors, by issue number. */
export const FRAMEWORK_ISSUES = {
  '289820': 'Per-user auth in the declarative runtime',
  '313364': 'Auth types that send a fixed token prefix',
  '313365': 'Auth type that discovers the tenant and its host',
  '313366': 'Named input validators for safety checks',
  '313367': 'File uploads, and times counted from now',
  '313368': 'Handler fallbacks as `$ifSet` defaults',
  '313369': 'Chained requests remodeled as one call, or split up for Workflows',
} as const;

/** The single place that maps a reason code to a state and, for `not_portable`, its blocker. */
export const PORTABILITY_CODES = {
  conditional_value: {
    state: 'not_portable',
    blocker: '313077',
    description:
      'The handler sends a value, or a different value, depending on an input or only when an optional input is set.',
  },
  handler_default: {
    state: 'not_portable',
    blocker: '313368',
    description:
      "Only the handler's own fixed fallback for an input is in the way, which the `default` of a conditional value can state once the format has them.",
  },
  config_default: {
    state: 'not_portable',
    blocker: '313077',
    description:
      "Only the handler's own fallback for an input is in the way, and it comes from config or another input, which the `default` of a conditional value can state.",
  },
  body_type: {
    state: 'not_portable',
    blocker: '313367',
    description:
      'The handler sends a body the format has no form for, such as a file upload as multipart form data or raw bytes.',
  },
  current_time: {
    state: 'not_portable',
    blocker: '313367',
    description:
      'The handler sends a value made from the current time, such as a default time range, which the format has no template for.',
  },
  request_variant: {
    state: 'not_portable',
    blocker: '313078',
    description:
      'The request (URL, method, body kind, body shape) depends on which inputs are set.',
  },
  template_filter: {
    state: 'not_portable',
    blocker: '313079',
    description:
      'The handler builds a value from part of an input or transforms an input before sending it.',
  },
  input_constraint: {
    state: 'not_portable',
    blocker: '313080',
    description:
      "The handler enforces an input rule the format can't state (pattern, item count, either-or, cross-field).",
  },
  response_type: {
    state: 'not_portable',
    blocker: '313081',
    description:
      'The handler checks or reshapes the response (binary content, error inside a 200, per-item status, response shape).',
  },
  pagination: {
    state: 'not_portable',
    blocker: '313082',
    description: 'The handler follows a next link or cursor, or loops on its own request.',
  },
  multiple_urls: {
    state: 'not_portable',
    blocker: '313083',
    description: 'The URL host comes from an input or from a config field other than the base URL.',
  },
  version_gated: {
    state: 'not_portable',
    blocker: '313084',
    description: "The action depends on the version of the vendor's product.",
  },
  mcp: {
    state: 'not_portable',
    blocker: 'never',
    description: 'The connector or action talks to an MCP server, not an HTTP API.',
  },
  database_client: {
    state: 'not_portable',
    blocker: 'never',
    description: 'The connector uses a database or other non-HTTP client.',
  },
  per_user_oauth: {
    state: 'not_portable',
    blocker: '289820',
    description: 'The connector needs per-user OAuth (authorization code flow).',
  },
  auth_prefix: {
    state: 'not_portable',
    blocker: '313364',
    description:
      'The handler sends the secret in a header after a fixed prefix, such as `ApiToken`, which no auth type does.',
  },
  tenant_discovery: {
    state: 'not_portable',
    blocker: '313365',
    description:
      "The handler first looks up the credential's tenant and its regional host, which an auth type could do.",
  },
  custom_auth: {
    state: 'not_portable',
    blocker: 'never',
    description:
      'The handler applies auth itself: request signing, JWTs, service account files, or a secret it changes.',
  },
  chained_requests: {
    state: 'not_portable',
    blocker: '313369',
    description:
      'The action makes more than one request: read-change-write, lookups, or start-then-wait.',
  },
  parsing_safety_check: {
    state: 'not_portable',
    blocker: '313366',
    description:
      'The handler parses an input to enforce a safety rule (read-only SQL, command allowlists, host-limited downloads, raw passthrough).',
  },
  non_http: {
    state: 'not_portable',
    blocker: 'never',
    description: 'The action makes no HTTP request.',
  },
  vendor_docs_refuse: {
    state: 'portable',
    blocker: null,
    description:
      "The vendor's documents refuse the request Kibana sends; fix the connector or add an overlay.",
  },
  vendor_operation_not_listed: {
    state: 'portable',
    blocker: null,
    description:
      "The request matches no operation in the vendor's documents; list the operation or its source.",
  },
  vendor_source_unavailable: {
    state: 'portable',
    blocker: null,
    description: "The vendor's API source didn't load, so the action can't be checked.",
  },
  no_vendor_source: {
    state: 'portable',
    blocker: null,
    description:
      "Kibana lists no vendor API source for the connector, so its drift can't be checked.",
  },
  no_test_request: {
    state: 'portable',
    blocker: null,
    description:
      "The connector has no usable test request (its test handler isn't portable and every read action needs an input).",
  },
  auth_check_message: {
    state: 'portable',
    blocker: null,
    description:
      'The handler checks the auth type or scope for a friendlier error; expressible, with a worse error message.',
  },
  json_rpc_not_recorded: {
    state: 'portable',
    blocker: null,
    description: "The action speaks JSON-RPC, which the porter doesn't record yet.",
  },
  unclassified: {
    state: 'not_portable',
    blocker: null,
    description:
      "Left out for a reason the classifier doesn't know, such as a port that failed; add a rule to src/portability/classify_reason.ts so the action lands under the right format issue.",
  },
} as const satisfies Record<string, PortabilityCode>;

export type PortabilityReasonCode = keyof typeof PORTABILITY_CODES;
