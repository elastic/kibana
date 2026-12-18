/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnyNode, Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { inferSchema, parseJson, textOf } from '../infer_schema';
import { isRecord } from '../../../../emulator/schema/schema_walk';

interface SlateFormat {
  readonly title: string;
  /** The URL every curl example starts with; paths are what follows it. */
  readonly server: string;
  /** The `h1` ids of the sections that each describe one endpoint. */
  readonly endpointSection: RegExp;
  readonly securitySchemes: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

// One entry per vendor that publishes its API as a Slate page (https://github.com/slatedocs/slate).
// Slate pages are written by hand, so each format names how its vendor lays out an endpoint.
const FORMATS = {
  'abuseipdb-html': {
    title: 'AbuseIPDB API',
    server: 'https://api.abuseipdb.com/api/v2',
    endpointSection: /-endpoint$/,
    securitySchemes: { AbuseIpdbKey: { type: 'apiKey', in: 'header', name: 'Key' } },
  },
} satisfies Readonly<Record<string, SlateFormat>>;

export type SlateReferenceFormat = keyof typeof FORMATS;

export const SLATE_REFERENCE_FORMATS = Object.keys(FORMATS) as SlateReferenceFormat[];

export const isSlateReferenceFormat = (format: string): format is SlateReferenceFormat =>
  Object.hasOwn(FORMATS, format);

export interface SlateReferenceOptions {
  readonly format: SlateReferenceFormat;
  /** The reference page, as the vendor serves it. */
  readonly html: string;
  /** `info.version`; the page itself states none. */
  readonly version?: string;
}

interface CurlExample {
  readonly method: string;
  readonly url: string;
  /** `-F` fields are sent as a multipart body, `-d` ones as a form or, with `-G`, a query. */
  readonly multipart: boolean;
}

// The method curl sends: `-X` names it, `-G` turns the data into a query of a GET, and data
// without either is a POST.
const readCurl = (command: string): CurlExample | undefined => {
  const url = /https?:\/\/[^\s"']+/.exec(command)?.[0];
  if (!url) {
    return undefined;
  }
  const explicit = /(?:^|\s)(?:-X|--request)\s+([A-Z]+)/.exec(command)?.[1];
  const hasData = /(?:^|\s)(?:-d|--data(?:-\w+)?|-F|--form)\s/.test(command);
  const getQuery = /(?:^|\s)(?:-G|--get)(?:\s|$)/.test(command);
  const method = (explicit ?? (getQuery || !hasData ? 'GET' : 'POST')).toLowerCase();
  return { method, url, multipart: /(?:^|\s)(?:-F|--form)\s/.test(command) };
};

// The shell example, without its comments and line continuations.
const curlOf = ($: CheerioAPI, section: Cheerio<AnyNode>): string =>
  section
    .filter('.highlight')
    .find('pre.shell')
    .first()
    .text()
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join(' ')
    .replace(/\\\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Examples elide repeated items with a `...` line, which leaves the comma before it trailing.
const parseExample = (text: string): unknown =>
  parseJson(
    text
      .split('\n')
      .filter((line) => !/^\s*\.\.\.,?\s*$/.test(line))
      .join('\n')
      .replace(/,(\s*[}\]])/g, '$1')
  );

const NUMBER_TEXT = /^-?\d[\d,]*$/;

const numberOf = (text: string): number | undefined =>
  NUMBER_TEXT.test(text) ? Number(text.replace(/,/g, '')) : undefined;

/**
 * A parameter table: a `field` column, and a `required` or `default` one. Its values are untyped,
 * so a parameter is an integer when its default, minimum or maximum is a number, and a string
 * otherwise. Vendors write `required` in either column.
 */
const readParameterTable = ($: CheerioAPI, table: Cheerio<AnyNode>) => {
  const headers = table
    .find('thead th')
    .toArray()
    .map((th) => textOf($(th)).toLowerCase());
  if (headers[0] !== 'field' || !(headers.includes('required') || headers.includes('default'))) {
    return undefined;
  }
  return table
    .find('tbody tr')
    .toArray()
    .map((row) => {
      const cells = $(row)
        .children('td')
        .toArray()
        .map((td) => textOf($(td)));
      const cell = (header: string) => {
        const index = headers.indexOf(header);
        return index < 0 ? '' : (cells[index] ?? '');
      };
      const minimum = numberOf(cell('min'));
      const maximum = numberOf(cell('max'));
      const defaultText = cell('default');
      const defaultValue = numberOf(defaultText);
      const integer = [minimum, maximum, defaultValue].some((value) => value !== undefined);
      const required =
        /^(yes|required)$/i.test(cell('required')) || /^required$/i.test(defaultText);
      const description = cell('description');
      const schema: JsonSchema = {
        type: integer ? 'integer' : 'string',
        ...(minimum !== undefined ? { minimum } : {}),
        ...(maximum !== undefined ? { maximum } : {}),
        ...(integer && defaultValue !== undefined ? { default: defaultValue } : {}),
      };
      return { name: cells[0], required, schema, ...(description ? { description } : {}) };
    });
};

const toOperation = ($: CheerioAPI, heading: Cheerio<AnyNode>, curl: CurlExample) => {
  const section = heading.nextUntil('h1');
  const fields = section
    .filter('table')
    .toArray()
    .flatMap((table) => readParameterTable($, $(table)) ?? []);
  // A response example; error examples, which hold only `errors`, aren't the success response.
  const examples = section
    .filter('.highlight')
    .toArray()
    .map((block) => parseExample($(block).text()))
    .filter((example) => isRecord(example) && !('errors' in example && !('data' in example)));

  const inQuery = curl.method === 'get' || curl.method === 'delete';
  const parameters = inQuery
    ? fields.map(({ name, required, schema, description }) => ({
        name,
        in: 'query',
        required,
        ...(description ? { description } : {}),
        schema,
      }))
    : [];
  const requiredFields = fields.filter(({ required }) => required).map(({ name }) => name);
  const requestBody =
    inQuery || fields.length === 0
      ? undefined
      : {
          required: true,
          content: {
            [curl.multipart ? 'multipart/form-data' : 'application/x-www-form-urlencoded']: {
              schema: {
                type: 'object',
                properties: Object.fromEntries(
                  fields.map(({ name, schema, description }) => [
                    name,
                    { ...schema, ...(description ? { description } : {}) },
                  ])
                ),
                ...(requiredFields.length > 0 ? { required: requiredFields } : {}),
              },
            },
          },
        };

  const summary = textOf(heading);
  return {
    operationId: heading.attr('id'),
    ...(summary ? { summary } : {}),
    parameters,
    ...(requestBody ? { requestBody } : {}),
    responses: {
      '200': {
        description: 'Response 200',
        ...(examples.length > 0
          ? {
              content: {
                'application/json': { schema: inferSchema(...examples), example: examples[0] },
              },
            }
          : {}),
      },
    },
  };
};

/**
 * Converts a vendor's Slate API reference to an OpenAPI 3.0 document. Each endpoint section gives
 * its method and URL in a curl example, its parameters in a `field` table, and example responses.
 * GET and DELETE parameters are sent in the query, others in a form body. Response schemas are
 * inferred from the examples, merged when there are several. A page with no endpoints is an error.
 */
export const convertSlateReference = ({
  format,
  html,
  version = '1',
}: SlateReferenceOptions): OpenApiDocument => {
  const { title, server, endpointSection, securitySchemes } = FORMATS[format];
  const $ = load(html);
  const paths: Record<string, Record<string, unknown>> = {};

  $('h1[id]')
    .toArray()
    .forEach((element) => {
      const heading = $(element);
      if (!endpointSection.test(heading.attr('id') ?? '')) {
        return;
      }
      const curl = readCurl(curlOf($, heading.nextUntil('h1')));
      if (!curl || !curl.url.startsWith(`${server}/`)) {
        return;
      }
      const path = curl.url.slice(server.length).replace(/[?#].*$/, '');
      const item = paths[path] ?? {};
      if (!(curl.method in item)) {
        paths[path] = { ...item, [curl.method]: toOperation($, heading, curl) };
      }
    });

  // A landing page served with a 200, or a layout change that breaks the selectors above, would
  // otherwise load as an API with no endpoints, and drift would report them all missing.
  if (Object.keys(paths).length === 0) {
    throw new Error('No endpoints found in the Slate API reference; is the URL its page?');
  }

  return {
    openapi: '3.0.3',
    info: { title, version },
    servers: [{ url: server }],
    paths,
    components: { securitySchemes },
    security: Object.keys(securitySchemes).map((name) => ({ [name]: [] })),
  };
};
