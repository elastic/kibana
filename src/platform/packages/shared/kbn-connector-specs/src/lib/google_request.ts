/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError, type AxiosInstance } from 'axios';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../connector_spec';

const MAX_JSON_BODY_BYTES = 256 * 1024;
const services = {
  resourceManager: 'https://cloudresourcemanager.googleapis.com/v3',
  compute: 'https://compute.googleapis.com/compute/v1',
  storage: 'https://storage.googleapis.com/storage/v1',
  iam: 'https://iam.googleapis.com/v1',
  logging: 'https://logging.googleapis.com/v2',
  secretManager: 'https://secretmanager.googleapis.com/v1',
};
type Service = keyof typeof services;
export const projectIdSchema = lazySchema(() =>
  z
    .string()
    .min(6)
    .max(30)
    .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/)
);

const options = {
  maxRedirects: 0,
  maxContentLength: 5 * 1024 * 1024,
  responseType: 'json' as const,
  transitional: { silentJSONParsing: false },
};

function apiError(error: unknown) {
  const status = isAxiosError(error) && error.response?.status;
  return new Error(`Google API request failed${status ? ` (HTTP ${status})` : ''}.`);
}

export async function readProject(client: AxiosInstance, projectId: string) {
  const { data } = await client
    .get(`${services.resourceManager}/projects/${projectId}`, {
      ...options,
      params: { fields: 'projectId,name,state' },
    })
    .catch((error) => {
      throw apiError(error);
    });
  if (
    data?.projectId !== projectId ||
    data.state !== 'ACTIVE' ||
    typeof data.name !== 'string' ||
    !/^projects\/\d+$/.test(data.name)
  ) {
    throw new Error('Expected the configured active Google Cloud project.');
  }
  return data.name.slice('projects/'.length) as string;
}

// Storage addresses buckets by globally unique name rather than by project.
async function checkBucket(client: AxiosInstance, projectId: string, bucket: string) {
  const projectNumber = await readProject(client, projectId);
  const { data } = await client
    .get(`${services.storage}/b/${bucket}`, {
      ...options,
      params: { fields: 'projectNumber' },
    })
    .catch((error) => {
      throw apiError(error);
    });
  if (data?.projectNumber !== projectNumber) {
    throw new Error('Bucket does not belong to the configured project.');
  }
}

const CREDENTIAL_BODY_KEYS = new Set([
  'privatekey',
  'privatekeydata',
  'password',
  'secret',
  'clientsecret',
  'assertion',
  'token',
  'accesstoken',
  'idtoken',
  'refreshtoken',
  'apikey',
  'authorization',
  'secretaccesskey',
  'keystring',
  'serviceaccountjson',
  'payload',
  'userdata',
  'startupscript',
]);

/** Reject common credential fields, including those nested in arrays. */
function hasCredentialKey(value: unknown): boolean {
  if (typeof value === 'string') return /-----BEGIN [\w ]*PRIVATE KEY-----/.test(value);
  if (Array.isArray(value)) return value.some(hasCredentialKey);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(
    ([key, nested]) => isSensitive(key) || hasCredentialKey(nested)
  );
}

function jsonByteLength(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 0 : new TextEncoder().encode(serialized).length;
  } catch {
    return Infinity;
  }
}

function isSensitive(key: string) {
  return CREDENTIAL_BODY_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''));
}

/**
 * Redacts credential-shaped values anywhere in a Google API *response* before it reaches
 * workflow execution history or an agent transcript.
 *
 * This is defense in depth, not a substitute for restricting secret-bearing endpoints.
 */
function redactCredentials(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactCredentials);
  }
  if (typeof value !== 'object' || value === null) {
    return hasCredentialKey(value) ? '[REDACTED]' : value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      isSensitive(key) || /^(metadata|commonInstanceMetadata|sensitiveData)$/i.test(key)
        ? '[REDACTED]'
        : redactCredentials(nested),
    ])
  );
}

/**
 * Generic request on a fixed Google Cloud API host. Mirrors Graph's request action — GET,
 * POST, PUT, PATCH or DELETE, `isTool: false`, `scope: 'destroy'` regardless of the method
 * actually chosen at runtime, because the schema cannot know in advance which method a given
 * workflow step will use.
 */
export function googleRequest(): ConnectorSpec['actions'][string] {
  const input = lazySchema(() =>
    z
      .strictObject({
        service: z
          .enum(Object.keys(services) as [Service, ...Service[]])
          .describe('Google Cloud API to call.'),
        method: z
          .enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
          .default('GET')
          .describe('GET (default), POST, PUT, PATCH, or DELETE.'),
        path: z
          .string()
          .max(2048)
          .regex(/^(?:\/[a-zA-Z0-9_@~-][a-zA-Z0-9_.@~-]*)+(?::[a-zA-Z][a-zA-Z0-9]*)?$/)
          .describe(
            'Use /projects/<configured project ID>/... or /b[/<bucket>[/iam]] for Storage.'
          ),
        query: z
          .record(
            z
              .string()
              .max(64)
              .regex(/^[a-zA-Z][a-zA-Z0-9_.]{0,63}$/)
              .refine(
                (key) =>
                  !isSensitive(key) &&
                  !/^(project|projectId|oauth_token|key|callback|alt|userProject|parent|name|resource|uploadType)$/i.test(
                    key
                  ),
                'Unsupported Google query parameter'
              ),
            z.union([z.string().max(4096), z.number(), z.boolean()])
          )
          .refine((query) => Object.keys(query).length <= 32)
          .optional()
          .describe('Up to 32 scalar query parameters such as pageToken or fields.'),
        body: z
          .record(z.string().max(256), z.unknown())
          .refine((body) => {
            return jsonByteLength(body) <= MAX_JSON_BODY_BYTES;
          }, 'The body must not exceed 256 KiB.')
          .refine((body) => z.json().safeParse(body).success, 'Expected a JSON object.')
          .refine(
            (body) => !hasCredentialKey(body),
            'Do not include credentials or key material in workflow history.'
          )
          .optional()
          .describe(
            'Optional JSON object for POST, PUT or PATCH, up to 256 KiB. Do not include credentials.'
          ),
      })
      .refine(
        ({ body, method }) => body === undefined || ['POST', 'PUT', 'PATCH'].includes(method),
        { path: ['body'], message: 'Only POST, PUT and PATCH accept a body.' }
      )
  );

  return {
    isTool: false,
    scope: 'destroy',
    description: `Call ${Object.keys(services).join(
      ', '
    )} in the configured project. Returns HTTP status and filtered JSON. Pass pagination tokens explicitly. Do not send secrets.`,
    input,
    handler: async ({ client, config }, params) => {
      const projectId = projectIdSchema.parse(config?.projectId);
      const { service, method, path, query, body } = input.parse(params);
      const url = new URL(services[service] + path);
      if (service === 'storage') {
        if (path === '/b' && (method === 'GET' || method === 'POST')) {
          url.searchParams.set('project', projectId);
        } else {
          const match = /^\/b\/([a-z0-9][a-z0-9_.-]{1,220}[a-z0-9])(?:\/iam)?$/.exec(path);
          if (!match) throw new Error('Only bucket and bucket IAM operations are supported.');
          await checkBucket(client, projectId, match[1]);
        }
      } else {
        const prefix = `/projects/${projectId}`;
        if (path !== prefix && !path.startsWith(`${prefix}/`) && !path.startsWith(`${prefix}:`)) {
          throw new Error('Request must target the configured project.');
        }
        const resource = path.slice(prefix.length);
        if (
          service === 'secretManager' &&
          (method !== 'GET' ||
            !/^\/secrets(?:\/[\w-]+(?:\/versions(?:\/[\w-]+)?)?)?$/.test(resource))
        ) {
          throw new Error('Only Secret Manager metadata reads are supported.');
        }
        if (service === 'iam' && method === 'POST' && /\/keys$/.test(resource)) {
          throw new Error('Service account key creation is not supported.');
        }
      }
      for (const [key, value] of Object.entries(query ?? {})) {
        url.searchParams.set(key, String(value));
      }
      try {
        const { status, headers, data } = await client.request({
          url: url.href,
          method: method.toLowerCase(),
          ...(body !== undefined ? { data: JSON.stringify(body) } : {}),
          headers: { 'Content-Type': 'application/json' },
          ...options,
        });
        if (data !== '' && (typeof data !== 'object' || data === null)) {
          throw new Error('Unexpected Google API response.');
        }
        return {
          status,
          headers: { 'content-type': headers['content-type'] },
          data: redactCredentials(data),
        };
      } catch (error) {
        throw apiError(error);
      }
    },
  };
}
