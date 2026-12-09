/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromXml, isBareXmlValue, isXmlMediaType } from './xml/xml_codec';
import { coerceValue, wrapFormArrays } from '../schema/coerce_value';
import type { Direction } from '../schema/schema_violations';
import { validateValue } from '../schema/schema_violations';
import type { ContractOperation, MediaTypeContent } from './operation';
import type { Violation } from '../schema/types';

const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';

const SUBJECTS = { request: 'Request', response: 'Response' } as const;

const getMediaType = (contentType = ''): string => contentType.split(';')[0].trim().toLowerCase();

/**
 * Whether a content type is one JSON document: `application/json`, a `+json` type, or
 * `application/x-amz-json-1.0` and `-1.1`, which AWS's JSON RPC protocols send.
 */
export const isJsonMediaType = (contentType?: string): boolean =>
  /[/+]json$|^application\/x-amz-json-1\.[01]$/.test(getMediaType(contentType));

// Specs key content by media type, by range such as `text/*`, or by `*/*`.
const findContent = (contents: readonly MediaTypeContent[], mediaType: string) => {
  const [type] = mediaType.split('/');
  return [mediaType, `${type}/*`, '*/*']
    .map((candidate) => contents.find((content) => getMediaType(content.mediaType) === candidate))
    .find(Boolean);
};

// Multipart, binary and XML bodies arrive as text that their schemas don't describe.
const canValidate = (mediaType: string): boolean =>
  isJsonMediaType(mediaType) || mediaType === FORM_MEDIA_TYPE || mediaType.startsWith('text/');

const toFormFields = (body: string): Record<string, string | string[]> => {
  const fields: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(body)) {
    const previous = fields[key];
    fields[key] = previous === undefined ? value : [previous, value].flat();
  }
  return fields;
};

export interface ContentInput {
  readonly contentType?: string;
  readonly body: unknown;
  readonly direction: Direction;
}

/** Checks that a body has a media type the operation declares, and validates it against its schema. */
export const validateContent = (
  operation: ContractOperation,
  contents: readonly MediaTypeContent[],
  { contentType, body, direction }: ContentInput
): Violation[] => {
  const subject = SUBJECTS[direction];
  // A response body without a Content-Type is taken to be the only media type the operation
  // declares, as is a request body when that is raw bytes, which clients often send without one.
  // Opaque blobs also take JSON, but raw bytes are what they default to.
  const only =
    contents.length === 1
      ? contents[0]
      : contents.find(({ mediaType }) => getMediaType(mediaType) === 'application/octet-stream');
  const assumed =
    only &&
    (direction === 'response' || getMediaType(only.mediaType) === 'application/octet-stream')
      ? getMediaType(only.mediaType)
      : '';
  const mediaType = getMediaType(contentType) || assumed;
  const content = findContent(contents, mediaType);
  if (!content) {
    const declared = contents.map((candidate) => candidate.mediaType).join(', ');
    return [
      {
        path: ['header', 'content-type'],
        code: 'content-type',
        message: `${subject} content type ${mediaType || '(none)'} is not one of ${declared}`,
      },
    ];
  }
  if (!canValidate(mediaType) && !isXmlMediaType(mediaType)) {
    return [];
  }
  const { document } = operation.spec;
  const schema = content.schema?.schema;
  // XML documents are read as the value their schema describes. Fixtures may give a scalar
  // response directly, but a request is on the wire and has to be a document.
  const xml =
    isXmlMediaType(mediaType) &&
    typeof body === 'string' &&
    !(direction === 'response' && isBareXmlValue(body, schema, document))
      ? fromXml(body, schema, document)
      : undefined;
  if (xml && 'error' in xml) {
    return [{ path: ['body'], code: 'xml', message: `${subject} body is not XML: ${xml.error}` }];
  }
  const value = xml
    ? xml.value
    : mediaType === FORM_MEDIA_TYPE && typeof body === 'string'
      ? coerceValue(wrapFormArrays(toFormFields(body), schema, document), schema, document)
      : body;
  return validateValue(operation, content.schema, value, {
    path: ['body'],
    subject: `${subject} body`,
    direction,
  });
};
