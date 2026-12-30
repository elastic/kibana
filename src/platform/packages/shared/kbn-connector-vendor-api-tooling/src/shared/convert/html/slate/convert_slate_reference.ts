/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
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

// The scalar types a `type` column names, as its first word: `string, nullable` is a string.
const TYPE_NAMES = ['integer', 'number', 'boolean', 'string'] as const;
type TypeName = (typeof TYPE_NAMES)[number];

const typeOf = (text: string): TypeName | undefined =>
  TYPE_NAMES.find((name) => text.toLowerCase().startsWith(name));

// A `constraints` cell: a `1–365` range, or `max length 1024`.
const readConstraints = (text: string) => {
  const range = /(-?\d+)\s*[–-]\s*(-?\d+)/.exec(text);
  const maxLength = /max(?:imum)? length\s+(\d+)/i.exec(text)?.[1];
  return {
    ...(range ? { minimum: Number(range[1]), maximum: Number(range[2]) } : {}),
    ...(maxLength ? { maxLength: Number(maxLength) } : {}),
  };
};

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
      const constraints = readConstraints(cell('constraints'));
      const minimum = numberOf(cell('min')) ?? constraints.minimum;
      const maximum = numberOf(cell('max')) ?? constraints.maximum;
      const defaultText = cell('default');
      const defaultValue = numberOf(defaultText);
      const declaredType = typeOf(cell('type'));
      const integer = [minimum, maximum, defaultValue].some((value) => value !== undefined);
      const required =
        /^(yes|required)$/i.test(cell('required')) || /^required$/i.test(defaultText);
      const description = cell('description');
      const schema: JsonSchema = {
        type: declaredType ?? (integer ? 'integer' : 'string'),
        ...(minimum !== undefined ? { minimum } : {}),
        ...(maximum !== undefined ? { maximum } : {}),
        ...(constraints.maxLength !== undefined ? { maxLength: constraints.maxLength } : {}),
        ...(integer && defaultValue !== undefined ? { default: defaultValue } : {}),
      };
      const location = cell('in').toLowerCase();
      return {
        name: cells[0],
        required,
        schema,
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
      };
    });
};

type Field = NonNullable<ReturnType<typeof readParameterTable>>[number];

/** What one endpoint's section gives, however the page lays it out. */
interface EndpointParts {
  readonly id: string | undefined;
  readonly summary: string;
  readonly curl: CurlExample | undefined;
  /** Parameters, with where each goes when the page says so. */
  readonly fields: readonly (Field & { readonly body?: boolean })[];
  /** The texts of the JSON blocks that may be response examples. */
  readonly examples: readonly string[];
  /** The request body's media types, when the page states them. */
  readonly contentTypes?: readonly string[];
}

const isSuccessExample = (example: unknown): boolean =>
  isRecord(example) && !('errors' in example && !('data' in example));

// The classic Slate layout: an `h1` per endpoint, followed by its siblings up to the next `h1`.
const readSlateSection = (
  $: CheerioAPI,
  heading: Cheerio<AnyNode>
): { id: string | undefined; summary: string; curlText: string } & Pick<
  EndpointParts,
  'fields' | 'examples'
> => {
  const section = heading.nextUntil('h1');
  return {
    id: heading.attr('id'),
    summary: textOf(heading),
    curlText: curlOf($, section),
    fields: section
      .filter('table')
      .toArray()
      .flatMap((table) => readParameterTable($, $(table)) ?? []),
    examples: section
      .filter('.highlight')
      .toArray()
      .map((block) => $(block).text()),
  };
};

// The newer layout: a `section` per endpoint with the method and URL in a badge row, parameter and
// request body tables under `h4`s, and the examples in `pre code` blocks beside them.
const readCardSection = ($: CheerioAPI, section: Cheerio<AnyNode>): EndpointParts => {
  const method = textOf(section.find('.badge').first()).toLowerCase();
  const url = textOf(section.find('.badge').first().parent().find('code').first());
  // Response schemas are tables too, so only those under the `Parameters` and `Request body` headings count.
  const tablesUnder = (title: string) =>
    section
      .find('h4')
      .filter((_, h4) => textOf($(h4)) === title)
      .nextUntil('h4', '.table-responsive')
      .find('table');
  const bodyHeading = section.find('h4').filter((_, h4) => textOf($(h4)) === 'Request body');
  const readTables = (tables: Cheerio<AnyNode>, body: boolean) =>
    tables
      .toArray()
      .flatMap((table) =>
        (readParameterTable($, $(table)) ?? []).map((field) => ({ ...field, body }))
      );
  const fields = [
    ...readTables(tablesUnder('Parameters'), false),
    ...readTables(tablesUnder('Request body'), true),
  ];
  const contentTypes = textOf(bodyHeading.nextAll('p').first().find('code').first())
    .split(',')
    .map((type) => type.trim())
    .filter((type) => type !== '');
  return {
    id: section.attr('id'),
    summary: textOf(section.find('h3').first()),
    curl: url ? { method, url, multipart: false } : undefined,
    fields,
    // The `200` example is the one under the `Example response` heading.
    examples: section
      .find('h4')
      .filter((_, h4) => /^Example response\s+2\d\d$/.test(textOf($(h4))))
      .toArray()
      .map((h4) => $(h4).nextAll('pre').first().text()),
    ...(contentTypes.length > 0 ? { contentTypes } : {}),
  };
};

const toOperation = ({
  id,
  summary,
  curl,
  fields,
  examples: exampleTexts,
  contentTypes,
}: EndpointParts) => {
  const examples = exampleTexts.map(parseExample).filter(isSuccessExample);

  const inQuery = curl?.method === 'get' || curl?.method === 'delete';
  const isBody = (field: (typeof fields)[number]) => field.body ?? !inQuery;
  const parameters = fields
    .filter((field) => !isBody(field))
    .map(({ name, required, schema, description, location }) => ({
      name,
      in: location ?? 'query',
      required,
      ...(description ? { description } : {}),
      schema,
    }));
  const bodyFields = fields.filter(isBody);
  const requiredFields = bodyFields.filter(({ required }) => required).map(({ name }) => name);
  const mediaTypes = contentTypes ?? [
    curl?.multipart ? 'multipart/form-data' : 'application/x-www-form-urlencoded',
  ];
  const bodySchema = {
    type: 'object',
    properties: Object.fromEntries(
      bodyFields.map(({ name, schema, description }) => [
        name,
        { ...schema, ...(description ? { description } : {}) },
      ])
    ),
    ...(requiredFields.length > 0 ? { required: requiredFields } : {}),
  };
  const requestBody =
    bodyFields.length === 0
      ? undefined
      : {
          required: true,
          content: Object.fromEntries(
            mediaTypes.map((mediaType) => [mediaType, { schema: structuredClone(bodySchema) }])
          ),
        };

  return {
    operationId: id,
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
 * Converts a vendor's Slate API reference, or its newer card layout, to an OpenAPI 3.0 document.
 * Each endpoint section gives its method and URL in a curl example or a badge row, its parameters in a `field` table, and example responses.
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

  const sections: EndpointParts[] = [
    ...$('h1[id]')
      .toArray()
      .filter((element) => endpointSection.test($(element).attr('id') ?? ''))
      .map((element) => {
        const { curlText, ...parts } = readSlateSection($, $(element));
        return { ...parts, curl: readCurl(curlText) };
      }),
    ...$('section[id]')
      .toArray()
      .filter((element) => endpointSection.test($(element).attr('id') ?? ''))
      .map((element) => readCardSection($, $(element))),
  ];

  sections.forEach((parts) => {
    const { curl } = parts;
    if (!curl || !curl.url.startsWith(`${server}/`)) {
      return;
    }
    const path = curl.url.slice(server.length).replace(/[?#].*$/, '');
    const item = paths[path] ?? {};
    if (!(curl.method in item)) {
      paths[path] = { ...item, [curl.method]: toOperation(parts) };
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
