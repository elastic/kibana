/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractRequest, Responder } from '../contract/types';
import { isRecord } from '../schema/schema_walk';
import { validateValue } from '../schema/schema_violations';
import type { ContractOperation, MediaTypeContent, OperationResponse } from '../contract/operation';
import type { SpecSchema } from '../schema/types';
import { sampleSchema } from './sample_schema';
import { JSON_HEADERS } from '../contract/json_headers';
import { getMediaType, isJsonMediaType } from '../contract/http_fields';

const STATUS_CODE = /^\d{3}$/;
const STATUS_RANGE = /^[1-5]xx$/i;

// Ranges such as `3XX` sort after the codes they contain.
const statusOf = ({ code }: OperationResponse): number =>
  STATUS_CODE.test(code)
    ? Number(code)
    : STATUS_RANGE.test(code)
      ? Number(code[0]) * 100 + 99
      : 1000;

const lowestIn = (responses: readonly OperationResponse[], from: number, to: number) =>
  responses
    .filter((response) => statusOf(response) >= from && statusOf(response) < to)
    .sort((a, b) => statusOf(a) - statusOf(b))[0];

/**
 * The lowest declared 2xx response, then `2XX`, then `default`. Operations without one, such
 * as downloads that redirect or endpoints the vendor removed, get their lowest declared 3xx,
 * then their lowest declared response of any status.
 */
const selectResponse = (responses: readonly OperationResponse[]): OperationResponse | undefined =>
  lowestIn(responses, 200, 300) ??
  responses.find(({ code }) => code === 'default') ??
  lowestIn(responses, 300, 400) ??
  lowestIn(responses, 100, 600);

const toStatusCode = ({ code }: OperationResponse): number =>
  STATUS_CODE.test(code) ? Number(code) : STATUS_RANGE.test(code) ? Number(code[0]) * 100 : 200;

interface MediaRange {
  readonly type: string;
  readonly subtype: string;
  readonly q: number;
}

const parseAccept = (accept: string): MediaRange[] =>
  accept.split(',').flatMap((part) => {
    const [range, ...parameters] = part.split(';').map((piece) => piece.trim());
    const [type, subtype] = range.toLowerCase().split('/');
    if (!type || !subtype) {
      return [];
    }
    const quality = parameters.find((parameter) => parameter.startsWith('q='));
    const q = quality ? Number(quality.slice(2)) : 1;
    return [{ type, subtype, q: Number.isFinite(q) ? q : 0 }];
  });

const covers = (range: MediaRange, type: string, subtype: string): boolean =>
  (range.type === '*' || range.type === type) &&
  (range.subtype === '*' || range.subtype === subtype);

const specificity = ({ type, subtype }: MediaRange): number =>
  Number(type !== '*') + Number(subtype !== '*');

// RFC 9110 §12.5.1: a media type gets the quality of the most specific range that covers it, so
// `application/json;q=0, */*` excludes JSON.
const qualityOf = (ranges: readonly MediaRange[], mediaType: string): number => {
  const [type, subtype = ''] = getMediaType(mediaType).split('/');
  const [best] = ranges
    .filter((range) => covers(range, type, subtype))
    .sort((a, b) => specificity(b) - specificity(a));
  return best?.q ?? 0;
};

// What a range such as `*/*` or `text/*` declared by the spec is sent as when the client accepts
// nothing more specific.
const WILDCARD_DEFAULTS: Readonly<Record<string, string>> = {
  '*': 'application/json',
  application: 'application/json',
  text: 'text/plain',
};

// The concrete types a declared content can be sent as: itself, or for a declared range, the
// concrete types the client accepts that it covers, then its default.
const concreteTypes = (declared: string, ranges: readonly MediaRange[]): string[] => {
  const [type, subtype = ''] = getMediaType(declared).split('/');
  if (type !== '*' && subtype !== '*') {
    return [declared];
  }
  const accepted = ranges
    .filter((range) => specificity(range) === 2 && (type === '*' || range.type === type))
    .map((range) => `${range.type}/${range.subtype}`);
  const fallback = WILDCARD_DEFAULTS[type];
  return fallback ? [...accepted, fallback] : accepted;
};

// OpenAPI: a concrete media type declared by the spec takes precedence over a range covering it.
const declaredSpecificity = (mediaType: string): number => {
  const [type, subtype = ''] = getMediaType(mediaType).split('/');
  return specificity({ type, subtype, q: 1 });
};

/**
 * Picks the response content that best satisfies the `Accept` header: the highest quality, then
 * JSON, then the most specific declaration, then the spec's order. Content the spec declares for a media range, such as `text/*`,
 * is sent as a concrete type the client accepts. A vendor JSON type such as
 * `application/vnd.github+json` that the spec doesn't declare gets its JSON content, as vendors
 * answer those with `application/json`. Returns undefined when the response has contents but
 * none is acceptable.
 */
const negotiateContent = (
  contents: readonly MediaTypeContent[],
  accept: string | undefined
): MediaTypeContent | undefined => {
  const ranges = accept ? parseAccept(accept) : [{ type: '*', subtype: '*', q: 1 }];
  const candidates = contents
    .flatMap((content, order) =>
      concreteTypes(content.mediaType, ranges).map((mediaType) => ({
        content: { ...content, mediaType },
        q: qualityOf(ranges, mediaType),
        json: isJsonMediaType(mediaType),
        declared: declaredSpecificity(content.mediaType),
        order,
      }))
    )
    .filter(({ q }) => q > 0)
    .sort(
      (a, b) =>
        b.q - a.q || Number(b.json) - Number(a.json) || b.declared - a.declared || a.order - b.order
    );
  if (candidates.length > 0) {
    return candidates[0].content;
  }
  return ranges.some(({ subtype, q }) => subtype.endsWith('+json') && q > 0)
    ? contents.find(({ mediaType }) => isJsonMediaType(mediaType))
    : undefined;
};

// Vendors' examples sometimes contradict their schemas, so only conforming ones are served.
const conformingExamples = (operation: ContractOperation, { schema, examples }: MediaTypeContent) =>
  examples.filter(
    (example) =>
      validateValue(operation, schema, example, {
        path: ['body'],
        subject: 'Example',
        direction: 'response',
      }).length === 0
  );

// A path parameter arrives as a string, so it is also tried as the number or boolean it spells.
const echoCandidates = (value: unknown, fromPath: boolean): unknown[] => {
  if (!fromPath || typeof value !== 'string') {
    return [value];
  }
  const candidates: unknown[] = [value];
  if (value.trim() !== '' && Number.isFinite(Number(value))) {
    candidates.push(Number(value));
  }
  if (value === 'true' || value === 'false') {
    candidates.push(value === 'true');
  }
  return candidates;
};

/**
 * The sampled body with each top-level property it has that the request names, as a path
 * parameter or a top-level body property, set to the request's value, where that still conforms.
 */
const echoRequest = (
  body: unknown,
  { pathParameters = {}, body: requestBody }: ContractRequest,
  conformsToBody: (value: unknown) => boolean
): unknown => {
  if (!isRecord(body)) {
    return body;
  }
  const values = new Map<string, { value: unknown; fromPath: boolean }>();
  if (isRecord(requestBody)) {
    Object.entries(requestBody).forEach(([name, value]) =>
      values.set(name, { value, fromPath: false })
    );
  }
  Object.entries(pathParameters).forEach(([name, value]) =>
    values.set(name, { value, fromPath: true })
  );
  let echoed: Record<string, unknown> = body;
  for (const [name, { value, fromPath }] of values) {
    if (Object.hasOwn(echoed, name) && value !== undefined) {
      const fitting = echoCandidates(value, fromPath)
        .map((candidate) => ({ ...echoed, [name]: candidate }))
        .find(conformsToBody);
      echoed = fitting ?? echoed;
    }
  }
  return echoed;
};

const createSampleResponder =
  (boundary: boolean): Responder =>
  (operation, request) => {
    const {
      headers: { accept },
    } = request;
    const {
      responses,
      spec: { document },
    } = operation;
    const response = selectResponse(responses);
    if (!response) {
      return { statusCode: 204 };
    }
    const statusCode = toStatusCode(response);
    const conforms = (schema: SpecSchema, value: unknown) =>
      validateValue(operation, schema, value, {
        path: [],
        subject: 'Example',
        direction: 'response',
      }).length === 0;
    const sample = (schema: SpecSchema | undefined, atBoundary = false, onExample?: () => void) =>
      sampleSchema(schema?.schema, document, {
        pointer: schema?.pointer,
        conforms,
        boundary: atBoundary,
        onExample,
      });
    const headers: Record<string, string> = {};
    for (const { name, required, schema } of response.headers) {
      if (required) {
        headers[name.toLowerCase()] = String(sample(schema));
      }
    }
    const { contents } = response;
    if (contents.length === 0) {
      return { statusCode, headers };
    }
    const content = negotiateContent(contents, accept);
    if (!content) {
      const detail = `Accept ${accept} matches none of ${contents
        .map(({ mediaType }) => mediaType)
        .join(', ')}`;
      return {
        statusCode: 406,
        headers: JSON_HEADERS,
        body: { title: 'Not Acceptable', detail },
      };
    }
    headers['content-type'] = content.mediaType;
    const examples = boundary ? [] : conformingExamples(operation, content);
    if (examples.length > 0) {
      return { statusCode, headers, body: examples[0] };
    }
    let isVendorExample = false;
    const sampled = sample(content.schema, boundary, () => {
      isVendorExample = true;
    });
    const { schema } = content;
    const body =
      boundary || isVendorExample || !schema
        ? sampled
        : echoRequest(sampled, request, (value) => conforms(schema, value));
    return { statusCode, headers, body };
  };

/**
 * Answers with the operation's success response (see `selectResponse`): the media type's first
 * example that matches its schema, otherwise the schema's own example for the whole body, otherwise
 * a deterministic sample of the schema whose top-level properties take the request's values of the same name (see `echoRequest`).
 */
export const sampleResponse: Responder = createSampleResponder(false);

/**
 * Answers like `sampleResponse`, but with a body sampled at the schema's upper bounds (longest
 * strings, largest numbers, fullest arrays), to test how connectors handle extreme responses.
 */
export const sampleBoundaryResponse: Responder = createSampleResponder(true);
