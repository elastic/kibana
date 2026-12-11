/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { calculateAWSA4Signature, sha256Hash } from './aws_crypto_helpers';

const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/**
 * Services whose per-resource hostname puts the region *before* the service
 * code: {resource-id}.{region}.{service}.amazonaws.com. This is the reverse
 * of the itemName.service.region order used by e.g. S3's virtual-hosted-style
 * {bucket}.s3.{region}.amazonaws.com. Amazon OpenSearch Service domain
 * endpoints (`es`) and OpenSearch Serverless collection endpoints (`aoss`)
 * follow this reversed order — see
 * https://docs.aws.amazon.com/opensearch-service/latest/developerguide/managedomains-signing-service-requests.html.
 */
const REGION_BEFORE_SERVICE_HOSTS = new Set(['es', 'aoss']);

/**
 * Global endpoints such as iam.amazonaws.com and sts.amazonaws.com carry no
 * region in their hostname and are signed in us-east-1.
 */
const GLOBAL_ENDPOINT_SIGNING_REGION = 'us-east-1';

/**
 * Parse an AWS hostname into service and region.
 * Supports: {service}.{region}.amazonaws.com and global {service}.amazonaws.com
 */
export function parseAwsHost(
  hostname: string
): { service: string; region: string; itemName?: string } | null {
  if (!hostname.endsWith('.amazonaws.com')) {
    return null;
  }
  const parts = hostname.replace('.amazonaws.com', '').split('.');
  if (parts.length === 1) {
    return { service: parts[0], region: GLOBAL_ENDPOINT_SIGNING_REGION };
  }

  if (parts.length === 2) {
    return { service: parts[0], region: parts[1] };
  }

  if (parts.length === 3 && REGION_BEFORE_SERVICE_HOSTS.has(parts[2])) {
    return { itemName: parts[0], region: parts[1], service: parts[2] };
  }

  // Handle item-specific hostnames like {bucket}.s3.{region}.amazonaws.com
  return { itemName: parts[0], service: parts[1], region: parts[2] };
}

/**
 * AWS SigV4 canonicalization requires every byte outside the RFC-3986
 * unreserved set (A-Z a-z 0-9 - _ . ~) to be percent-encoded, but
 * `encodeURIComponent` leaves `! ' ( ) *` unescaped since they're valid
 * within a generic URI. AWS decodes the request it receives on the wire and
 * re-canonicalizes it using the stricter RFC-3986 rule, so any of these five
 * characters left unescaped in a signed request/query value causes a
 * signature mismatch — reported back as a generic access-denied error, not a
 * helpful encoding error. This fixes up the residual set of characters
 * without disturbing any `%XX` escapes already present, so it's safe to
 * apply both to fresh `encodeURIComponent` output and to an already
 * partially-encoded string like a URL pathname (see `aws_credentials.ts`).
 */
export function escapeSigV4ReservedChars(value: string): string {
  return value.replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * The SigV4 canonical URI for every AWS service except S3 is the request path
 * URI-encoded a *second* time: a path segment the caller already percent-encoded
 * (e.g. an ARN's `:` and `/` as `%3A`/`%2F`) must appear in the string-to-sign
 * with its `%` re-encoded (`%253A`/`%252F`). The request still goes on the wire
 * single-encoded, so AWS decodes it once to route and re-encodes it once to
 * verify the signature. Signing the single-encoded form instead yields a generic
 * `SignatureDoesNotMatch` (confirmed live against `eks:ListTagsForResource` and
 * the EKS access-entry endpoints, whose path carries an ARN). Segments without
 * reserved characters are unchanged, so this is a no-op for plain paths.
 * S3 uses the single-encoded path and is handled by the caller.
 */
export function canonicalizeUriPath(path: string): string {
  return path
    .split('/')
    .map((segment) => escapeSigV4ReservedChars(encodeURIComponent(segment)))
    .join('/');
}

/**
 * Builds the query string used both to compute the SigV4 signature and as
 * the literal query string sent on the wire. AWS rejects a request whose
 * live query string differs, byte-for-byte, from the one that was signed —
 * so signing and the outgoing request must always derive from this single
 * function rather than two independently-encoded copies (see `signRequest`
 * callers in aws_credentials.ts, which reuse this to rewrite `config.url`).
 */
export function buildCanonicalQueryString(queryParams: Record<string, string>): string {
  return Object.keys(queryParams)
    .sort()
    .map(
      (key) =>
        `${escapeSigV4ReservedChars(encodeURIComponent(key))}=${escapeSigV4ReservedChars(
          encodeURIComponent(queryParams[key])
        )}`
    )
    .join('&');
}

/**
 * Sign an AWS request with SigV4.
 * Automatically collects x-amz-* headers for signing (AWS requires them signed).
 */
export async function signRequest(
  method: string,
  host: string,
  path: string,
  queryParams: Record<string, string>,
  accessKeyId: string,
  secretAccessKey: string,
  region: string,
  service: string,
  existingHeaders: Record<string, string>,
  body?: string
): Promise<Record<string, string>> {
  const algorithm = 'AWS4-HMAC-SHA256';
  const now = new Date();
  const dateStamp = now.toISOString().split('T')[0].replace(/-/g, '');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');

  const canonicalQuerystring = buildCanonicalQueryString(queryParams);

  const hasBody = body !== undefined && body !== '';
  const payloadHash = hasBody ? await sha256Hash(body) : EMPTY_BODY_SHA256;
  const contentType =
    Object.entries(existingHeaders).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ??
    'application/json';

  // Build canonical headers: host + content-type (if body) + x-amz-date + any existing x-amz-* headers
  const headersToSign: Record<string, string> = {
    host,
    'x-amz-date': amzDate,
  };

  if (hasBody) {
    headersToSign['content-type'] = contentType;
  }

  // Include any x-amz-* headers set by the action handler (AWS requires them signed)
  for (const [key, value] of Object.entries(existingHeaders)) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('x-amz-') && lowerKey !== 'x-amz-date') {
      headersToSign[lowerKey] = value;
    }
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  // Non-S3 services sign the double-URI-encoded path; S3 signs the path as-is.
  const canonicalUri = service === 's3' ? path : canonicalizeUriPath(path);

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuerystring,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const canonicalRequestHash = await sha256Hash(canonicalRequest);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [algorithm, amzDate, credentialScope, canonicalRequestHash].join('\n');

  const signature = await calculateAWSA4Signature(
    secretAccessKey,
    dateStamp,
    region,
    service,
    stringToSign
  );

  const authorizationHeader = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const result: Record<string, string> = {
    Host: host,
    'X-Amz-Date': amzDate,
    Authorization: authorizationHeader,
  };

  // if it's an S3 request, we need the "x-amz-content-sha256" header to be set
  if (service === 's3') {
    result['x-amz-content-sha256'] = payloadHash;
  }

  if (hasBody) {
    result['Content-Type'] = contentType;
  }

  return result;
}

/** Request config accepted by the SigV4 interceptor. */
export interface AwsSigningRequestConfig {
  /** Overrides the signing name parsed from the hostname (e.g. bedrock-runtime signs as bedrock). */
  awsSigningName?: string;
}

/** Credentials the SigV4 interceptor signs with. `sessionToken` is set for temporary (STS) credentials. */
export interface AwsSigningCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

const SECURITY_TOKEN_HEADER = 'x-amz-security-token';

/**
 * Adds a request interceptor that signs every outgoing request to *.amazonaws.com with
 * AWS Signature V4. Non-AWS URLs pass through unsigned. `getCredentials` runs on every
 * signed request so callers backed by short-lived credentials can refresh them.
 */
export function installAwsSigV4Interceptor(
  axiosInstance: AxiosInstance,
  getCredentials: () => Promise<AwsSigningCredentials>
): void {
  axiosInstance.interceptors.request.use(
    async (
      config: InternalAxiosRequestConfig & AwsSigningRequestConfig
    ): Promise<InternalAxiosRequestConfig> => {
      const requestUrl = config.url;
      if (!requestUrl) {
        return config;
      }

      // Resolve full URL (handles relative URLs with baseURL)
      const fullUrl =
        config.baseURL && !requestUrl.startsWith('http')
          ? new URL(requestUrl, config.baseURL)
          : new URL(requestUrl);

      const awsInfo = parseAwsHost(fullUrl.hostname);
      if (!awsInfo) {
        return config;
      }

      const method = (config.method || 'GET').toUpperCase();
      // `fullUrl.pathname` may already contain `%XX` escapes from the
      // action's own `encodeURIComponent` calls, but never escapes
      // `! ' ( ) *` (e.g. a "logs-*" index pattern) — fix those up here so
      // the same rule applies to the path as to the query string below.
      const path = escapeSigV4ReservedChars(fullUrl.pathname);
      const queryParams: Record<string, string> = {};
      fullUrl.searchParams.forEach((value, key) => {
        queryParams[key] = value;
      });

      // `config.params` is merged into `config.url` by axios's own
      // dispatchRequest/buildURL step, which runs *after* request
      // interceptors — so at this point it's still a separate, unserialized
      // object rather than part of `fullUrl.searchParams` above. Fold it in
      // here (dropping null/undefined the same way axios's own params
      // serializer does) so it gets included in the signature.
      if (config.params && typeof config.params === 'object') {
        for (const [key, value] of Object.entries(config.params as Record<string, unknown>)) {
          if (value === undefined || value === null) {
            continue;
          }
          queryParams[key] = String(value);
        }
      }

      const body =
        typeof config.data === 'string'
          ? config.data
          : config.data != null
            ? JSON.stringify(config.data)
            : undefined;

      // Collect existing headers for signing
      const existingHeaders: Record<string, string> = {};
      if (config.headers) {
        for (const [key, value] of Object.entries(config.headers.toJSON())) {
          if (typeof value === 'string') {
            existingHeaders[key] = value;
          }
        }
      }

      const { accessKeyId, secretAccessKey, sessionToken } = await getCredentials();
      if (sessionToken) {
        // Temporary credentials carry a session token that AWS requires both sent and signed.
        existingHeaders[SECURITY_TOKEN_HEADER] = sessionToken;
        config.headers.set(SECURITY_TOKEN_HEADER, sessionToken);
      }

      const sigV4Headers = await signRequest(
        method,
        fullUrl.hostname,
        path,
        queryParams,
        accessKeyId,
        secretAccessKey,
        awsInfo.region,
        config.awsSigningName ?? awsInfo.service,
        existingHeaders,
        body
      );

      // Apply signed headers to the request
      for (const [key, value] of Object.entries(sigV4Headers)) {
        config.headers.set(key, value);
      }

      // Bake the exact query string we just signed into `config.url` (by
      // plain string concatenation, not the `URL.search` setter, which
      // would re-run its own percent-encoding pass) and drop
      // `config.params`. Axios's default params serializer un-escapes
      // `:`, `$`, `,`, and turns spaces into `+` after encodeURIComponent —
      // if left in place, it would send a *differently*-encoded query
      // string than the one covered by the signature above, and AWS
      // rejects any mismatch with a generic access-denied error.
      const canonicalQuerystring = buildCanonicalQueryString(queryParams);
      config.url = `${fullUrl.origin}${path}${
        canonicalQuerystring ? `?${canonicalQuerystring}` : ''
      }`;
      config.params = undefined;

      // Send the exact body we just signed. Axios's default
      // transformRequest also runs after interceptors and, under a JSON
      // Content-Type, trims a JSON string and JSON-quotes any other string.
      config.data = body;
      config.transformRequest = [];

      return config;
    }
  );
}
