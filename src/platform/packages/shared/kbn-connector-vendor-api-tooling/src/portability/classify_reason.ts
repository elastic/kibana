/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PortabilityReasonCode } from './portability_codes';

const AWS_CONNECTOR = /^(aws|amazon)/;

/** A reason's first matching rule gives its code; `'AWS'` applies to AWS connectors only. */
const RULES: ReadonlyArray<readonly [RegExp, PortabilityReasonCode | 'AWS']> = [
  // Decisions the porter itself makes.
  [/^it uses the .* client$/, 'database_client'],
  [/^it signs a JWT/, 'custom_auth'],
  [/^it makes no HTTP request/, 'non_http'],
  [/^it makes \d+ requests/, 'chained_requests'],
  [/^it sends the secret after a fixed prefix/, 'auth_prefix'],
  [/^it applies auth itself|^it needs other auth than/, 'custom_auth'],
  [
    /its URL host comes from an input|its URL host is built from config|^it starts from (another )?config\.|^it sends an input that overrides a config field|^the recording failed: Invalid URL/,
    'multiple_urls',
  ],
  [
    /^it builds text from part of an input|^it changes an input before sending it|malformed template placeholder/,
    'template_filter',
  ],
  [
    /its URL depends on (which inputs are set|input\.\S+, other than by its value)|^it sends \w+, or a method that depends|body type depends on the inputs|it sends a body only for some inputs|^it puts an optional input in the URL|continues its base URL without a path separator|expected record, received string/,
    'request_variant',
  ],
  [
    /it sends this only when an optional input is set|it sends ".*" only when input\.|it sends a different value when|only when \S+ has some of its values/,
    'conditional_value',
  ],
  [/^it sends a \w+ body/, 'body_type'],
  [/^it sends a value made from the current time/, 'current_time'],
  [/^it has its own fallback for an input, from config or another input/, 'config_default'],
  [/^it has its own fallback for an input/, 'handler_default'],
  [/^its input isn't an object|^it only checks \S+, and never sends it/, 'input_constraint'],
  [/^it only uses \S+ after its request, on the response/, 'response_type'],

  // The vendor's documents.
  [/^Kibana lists no vendor API source/, 'no_vendor_source'],
  [/^its vendor API source ".*" didn't load/, 'vendor_source_unavailable'],
  [/^no test request:/, 'no_test_request'],
  [/fits none of the vendor's alternatives/, 'request_variant'],
  [
    /^the vendor's documents refuse its request: no operation in the vendor's API matches/,
    'vendor_operation_not_listed',
  ],
  [/^the vendor's documents refuse/, 'vendor_docs_refuse'],

  // What a handler threw while the porter ran it with placeholders.
  [/Streamable HTTP error/, 'mcp'],
  [/Invalid JSON-RPC response/, 'json_rpc_not_recorded'],
  [
    /read-only|not allowed in the .* tier|unknown additionalFilters key|only downloads from|^it throws with these inputs: Syntax Error|is not valid JSON/,
    'parsing_safety_check',
  ],
  [/Invalid service account JSON/, 'custom_auth'],
  [/whoami returned idType/, 'tenant_discovery'],
  [/nextLink|nextRecordsUrl|cursor must be/, 'pagination'],
  [
    /Could not reach api\.crowdstrike\.com|Real Time Response session|did not contain a job ID|did not return a search id|returned no query id|queue item Location header|version of custom IOA rule group|submission \S+ was not found|No file download link|Download URL for script results|STAR rule \[/,
    'chained_requests',
  ],
  [/it keeps making requests/, 'pagination'],
  [
    /requires a Gmail write scope|requires delegated authentication|requires a userId when using app-only|not supported with bot token auth|needs a connector created with|urlscan\.io requires an API key/,
    'auth_check_message',
  ],
  [
    /API path must start with|hostname must be a Duo tenant|Invalid timestamp|Every host id must|must be in the past|requires either|requires either a siteId|Either teamId or url is required|resulting scaling config is invalid|^it throws with these inputs: \[/,
    'input_constraint',
  ],
  // AWS handlers sign their own requests and parse SDK-shaped answers, so the placeholders fail.
  [/^it throws (with these inputs|after its request)/, 'AWS'],
  [
    /malformed .* response|expected an array response|FortiOS API response|no per-item status|found none of the agents|has no active alert|acknowledged no alerts|has no node that matches|The first argument must be of type string|Cannot read properties of undefined|is not a function|^it throws after its request, on the response: \[/,
    'response_type',
  ],
  // Any other handler that throws on what the response holds reads the response in code.
  [/^it throws after its request, on the response:/, 'response_type'],
  // A handler that rejects its own inputs (a host check, an either-or, a cross-field rule) needs input constraints.
  [/^it throws with these inputs:/, 'input_constraint'],
];

/**
 * The stable code for the free-text reason a handler couldn't be ported, or `undefined` when no rule
 * knows it. Rules are ordered and the first match wins.
 */
export const classifyReason = (
  text: string,
  { connector = '' }: { readonly connector?: string } = {}
): PortabilityReasonCode | undefined => {
  const isAws = AWS_CONNECTOR.test(connector.split('/').pop() ?? '');
  for (const [pattern, code] of RULES) {
    if (!pattern.test(text)) {
      continue;
    }
    if (code === 'AWS') {
      if (isAws) {
        return 'custom_auth';
      }
      continue;
    }
    return code;
  }
  return undefined;
};
