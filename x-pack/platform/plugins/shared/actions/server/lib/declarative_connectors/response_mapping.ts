/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { DeclarativeErrorWhen, DeclarativeResponseMapping } from './types';

/** Longest vendor message that is copied into an error. */
const MAX_ERROR_MESSAGE_LENGTH = 1000;
/** Most pages one action may read. Each page is also bound by the Actions response size limit. */
export const MAX_PAGES = 20;
/** Output key of a paged action: whether the vendor had more pages than `maxPages`. */
export const HAS_MORE_KEY = 'hasMore';

const responsePathSchema = lazySchema(() => z.string().min(1).max(256));
const scalarSchema = lazySchema(() => z.union([z.string(), z.number(), z.boolean()]));

const errorWhenSchema = lazySchema(() =>
  z
    .object({
      path: responsePathSchema,
      equals: scalarSchema.optional(),
      notEquals: scalarSchema.optional(),
      messagePath: responsePathSchema.optional(),
    })
    .strict()
    .refine(({ equals, notEquals }) => equals === undefined || notEquals === undefined, {
      message: 'Give "equals" or "notEquals", not both.',
    })
);

const paginateSchema = lazySchema(() =>
  z
    .object({
      nextLink: responsePathSchema.optional(),
      linkHeader: z.string().min(1).max(128).optional(),
      maxPages: z.number().int().min(2).max(MAX_PAGES),
    })
    .strict()
    .refine(({ nextLink, linkHeader }) => (nextLink === undefined) !== (linkHeader === undefined), {
      message: 'Give either "nextLink" or "linkHeader".',
    })
);

const JSON_ONLY_KEYS = ['dataPath', 'errorWhen', 'paginate'] as const;

/** The `response` of a request. */
export const responseMappingSchema = lazySchema(() =>
  z
    .object({
      type: z.enum(['json', 'text', 'binary']).optional(),
      dataPath: z.string().optional(),
      outputKey: z.string().optional(),
      linkHeader: z
        .object({ header: z.string().optional(), outputKey: z.string().min(1) })
        .strict()
        .optional(),
      errorWhen: errorWhenSchema.optional(),
      paginate: paginateSchema.optional(),
    })
    .strict()
    .superRefine((response, context) => {
      if (response.type === 'text' || response.type === 'binary') {
        for (const key of JSON_ONLY_KEYS) {
          if (response[key] !== undefined) {
            context.addIssue({
              code: 'custom',
              path: [key],
              message: `"${key}" needs a JSON response, not "${response.type}".`,
            });
          }
        }
      }
      if (response.paginate === undefined) {
        return;
      }
      if (response.linkHeader !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['linkHeader'],
          message:
            '"paginate" follows the next link itself, so "linkHeader" cannot be used with it.',
        });
      }
      if (response.outputKey === HAS_MORE_KEY) {
        context.addIssue({
          code: 'custom',
          path: ['outputKey'],
          message: `"${HAS_MORE_KEY}" is an output of "paginate". Use another output key.`,
        });
      }
    })
);

/**
 * Reads a dotted path. At each level a property named like the whole rest of the path wins, so
 * `@odata.nextLink` can be read although its name has a dot.
 */
export const getResponsePath = (
  value: unknown,
  path: string
): { found: boolean; value: unknown } => {
  const segments = path.split('.');
  let current = value;
  for (let index = 0; index < segments.length; index++) {
    if (current === null || typeof current !== 'object') {
      return { found: false, value: undefined };
    }
    const rest = segments.slice(index).join('.');
    if (Object.prototype.hasOwnProperty.call(current, rest)) {
      return { found: true, value: (current as Record<string, unknown>)[rest] };
    }
    if (!Object.prototype.hasOwnProperty.call(current, segments[index])) {
      return { found: false, value: undefined };
    }
    current = (current as Record<string, unknown>)[segments[index]];
  }
  return { found: true, value: current };
};

/** Selects `dataPath` from a JSON response. */
export const selectResponseData = (
  data: unknown,
  mapping: DeclarativeResponseMapping | undefined
): unknown => {
  if (!mapping?.dataPath) {
    return data;
  }
  const selected = getResponsePath(data, mapping.dataPath);
  if (!selected.found) {
    throw new Error(`Response path "${mapping.dataPath}" not found`);
  }
  return selected.value;
};

const isReportedError = (data: unknown, errorWhen: DeclarativeErrorWhen): boolean => {
  const { found, value } = getResponsePath(data, errorWhen.path);
  if (errorWhen.equals !== undefined) {
    return value === errorWhen.equals;
  }
  if (errorWhen.notEquals !== undefined) {
    // A response without the status it should have is not a success.
    return value !== errorWhen.notEquals;
  }
  return found && value !== null && value !== undefined;
};

/** Throws when the vendor reports a failure in the body of a successful HTTP response. */
export const assertNoReportedError = (
  data: unknown,
  errorWhen: DeclarativeErrorWhen | undefined
): void => {
  if (errorWhen === undefined || !isReportedError(data, errorWhen)) {
    return;
  }
  const detail =
    errorWhen.messagePath === undefined
      ? undefined
      : getResponsePath(data, errorWhen.messagePath).value;
  if (detail === undefined || detail === null || detail === '') {
    throw new Error(`The response reports an error at "${errorWhen.path}".`);
  }
  const message = typeof detail === 'string' ? detail : JSON.stringify(detail);
  throw new Error(`The response reports an error: ${message.slice(0, MAX_ERROR_MESSAGE_LENGTH)}`);
};

const toBuffer = (data: unknown): Buffer | undefined => {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data);
  }
  return ArrayBuffer.isView(data)
    ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    : undefined;
};

/** A binary response as an object a workflow or agent can pass on. */
export const toBinaryOutput = (
  data: unknown,
  contentType: string | undefined
): { content: string; encoding: 'base64'; contentType: string } => {
  const buffer = toBuffer(data);
  if (buffer === undefined) {
    throw new Error('Expected a binary response.');
  }
  return {
    content: buffer.toString('base64'),
    encoding: 'base64',
    contentType: contentType ?? 'application/octet-stream',
  };
};

/**
 * The body of a failed text or binary request. Vendors answer errors in JSON or text whatever the
 * action downloads, so the body is decoded for the error message.
 */
export const decodeErrorBody = (data: unknown): unknown => {
  const text = typeof data === 'string' ? data : toBuffer(data)?.toString('utf8');
  if (text === undefined) {
    return data;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// A quoted parameter value can hold any character, also the `,`, `;` and `<` that separate links.
const LINK_PARAM = String.raw`\s*;(?:\s*([^\s=;,<"]+)(?:\s*=(?:\s*(?:"((?:[^"\\]|\\.)*)"|([^\s";,<]+)))?)?)?`;
const LINK_PARAMS = new RegExp(LINK_PARAM, 'g');
const LINKS = new RegExp(`<([^<>]*)>((?:${LINK_PARAM.replace(/\((?!\?)/g, '(?:')})*)`, 'g');

/** The URL of the `rel="next"` entry of a Link header (RFC 8288). */
export const parseNextLinkHeader = (header: string | undefined): string | undefined => {
  for (const [, target, params] of (header ?? '').matchAll(LINKS)) {
    const rel = [...params.matchAll(LINK_PARAMS)].find(([, name]) => name?.toLowerCase() === 'rel');
    const relations = (rel?.[2] ?? rel?.[3] ?? '').toLowerCase().split(/\s+/);
    if (relations.includes('next')) {
      return target;
    }
  }
  return undefined;
};
