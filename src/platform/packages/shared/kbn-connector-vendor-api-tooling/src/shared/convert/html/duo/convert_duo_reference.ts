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

interface DuoFormat {
  readonly title: string;
  readonly servers: readonly {
    readonly url: string;
    readonly variables?: Readonly<Record<string, { readonly default: string }>>;
  }[];
}

// Duo writes its API references (https://duo.com/docs/adminapi, https://duo.com/docs/authapi) by
// hand, in one layout, so each page of it converts the same way.
const FORMATS = {
  'duo-html': {
    title: 'Duo API',
    // Every customer has its own API hostname.
    servers: [
      {
        url: 'https://{hostname}',
        variables: { hostname: { default: 'api-xxxxxxxx.duosecurity.com' } },
      },
    ],
  },
} satisfies Readonly<Record<string, DuoFormat>>;

export type DuoReferenceFormat = keyof typeof FORMATS;

export const DUO_REFERENCE_FORMATS = Object.keys(FORMATS) as DuoReferenceFormat[];

export const isDuoReferenceFormat = (format: string): format is DuoReferenceFormat =>
  Object.hasOwn(FORMATS, format);

export interface DuoReferenceOptions {
  readonly format: DuoReferenceFormat;
  /** The reference page, as the vendor serves it. */
  readonly html: string;
  /** `info.version`; the page itself states none. */
  readonly version?: string;
}

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const HEADINGS = 'h2, h3, h4';
const QUERY_METHODS = new Set(['get', 'delete']);

// "Unsuccessful responses will have a stat value of "FAIL", an integer code, and a message key
// that further describes the failure. A message_detail key may be present", as the pages say.
const FAILURE_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['stat', 'code', 'message'],
  properties: {
    stat: { type: 'string', enum: ['FAIL'] },
    code: { type: 'integer' },
    message: { type: 'string' },
    message_detail: { type: 'string' },
  },
};
// Every error status of every endpoint answers with it, so it is written once.
const FAILURE_REF: JsonSchema = { $ref: '#/components/schemas/Failure' };

type Cells = ReadonlyArray<Cheerio<AnyNode>>;

// The rows of a table, without those of the tables its cells nest.
const rowsOf = ($: CheerioAPI, table: Cheerio<AnyNode>): Cells[] => {
  const body = table.children('tbody');
  return (body.length > 0 ? body : table)
    .children('tr')
    .toArray()
    .map((row) =>
      $(row)
        .children('th, td')
        .toArray()
        .map((cell) => $(cell))
    );
};

const headerOf = (rows: readonly Cells[]): string[] =>
  (rows[0] ?? []).filter((cell) => cell.is('th')).map((cell) => textOf(cell).toLowerCase());

// The elements of the section an endpoint's `Parameters`, `Response Codes` or `Example Response`
// header starts, up to the next header.
const partOf = ($: CheerioAPI, section: Cheerio<AnyNode>, header: RegExp): Cheerio<AnyNode> =>
  section
    .filter('p.section-header')
    .filter((_, element) => header.test(textOf($(element))))
    .toArray()
    .reduce<Cheerio<AnyNode>>(
      (part, element) => part.add($(element).nextUntil(`p.section-header, ${HEADINGS}`)),
      $([])
    );

interface DocumentedParameter {
  readonly name: string;
  readonly required: boolean;
  readonly multiple: boolean;
  readonly description: string;
}

// `alias1...4` stands for alias1 to alias4. Names that describe a pattern, such as
// `custom_attributes.(attribute name)`, name no parameter.
const namesOf = (text: string): string[] => {
  const range = /^(\D+)(\d+)\.\.\.(\d+)$/.exec(text);
  if (range) {
    const [, stem, from, to] = range;
    return Array.from(
      { length: Number(to) - Number(from) + 1 },
      (_, index) => `${stem}${Number(from) + index}`
    );
  }
  return /^[\w.-]+$/.test(text) ? [text] : [];
};

// A table after a paragraph that is only bold labels, such as "Passcode" or "Duo Push or Verified
// Duo Push", lists the parameters some values of another parameter need.
const isConditional = (table: Cheerio<AnyNode>): boolean => {
  const label = table.prev();
  const labels = label.children('b');
  return (
    label.is('p') &&
    labels.length > 0 &&
    /^(\s|or|and|,)*$/i.test(textOf(label.clone().children('b').remove().end()))
  );
};

// A parameter table's first column is `Parameter`, `Paging Parameter`, `Query Parameter` or
// `Param`, followed by `Required?`, sometimes `Allow Multiple?`, and `Description`. A parameter
// is required only when `Required?` says so outright, not "Required if …", and its table applies
// whatever the other parameters are.
const readTable = ($: CheerioAPI, table: Cheerio<AnyNode>): DocumentedParameter[] => {
  const rows = rowsOf($, table);
  const header = headerOf(rows);
  if (!/param/.test(header[0] ?? '')) {
    return [];
  }
  const conditional = isConditional(table);
  const [required, multiple, description] = [/^required/, /^allow multiple/, /^description/].map(
    (name) => header.findIndex((text) => name.test(text))
  );
  return rows.slice(1).flatMap((cells) => {
    const cellText = (index: number) => (index < 0 || !cells[index] ? '' : textOf(cells[index]));
    const nameCell = cells[0];
    if (!nameCell) {
      return [];
    }
    const param = nameCell.find('code.param').first();
    return namesOf(textOf(param.length > 0 ? param : nameCell)).map((name) => ({
      name,
      required: !conditional && /^(required|yes)$/i.test(cellText(required)),
      multiple: /^yes/i.test(cellText(multiple)),
      description: cellText(description),
    }));
  });
};

// A parameter that more than one table lists is required when one of them requires it.
const readParameters = ($: CheerioAPI, section: Cheerio<AnyNode>): DocumentedParameter[] => {
  const byName = new Map<string, DocumentedParameter>();
  partOf($, section, /^parameters$/i)
    .filter('table')
    .toArray()
    .flatMap((table) => readTable($, $(table)))
    .forEach((parameter) => {
      const known = byName.get(parameter.name);
      byName.set(
        parameter.name,
        known
          ? {
              ...known,
              required: known.required || parameter.required,
              multiple: known.multiple || parameter.multiple,
            }
          : parameter
      );
    });
  return [...byName.values()];
};

const statusesIn = ($: CheerioAPI, tables: Cheerio<AnyNode>): string[] =>
  tables
    .toArray()
    .flatMap((table) => rowsOf($, $(table)).slice(1))
    .map((cells) => (cells[0] ? textOf(cells[0]) : ''))
    .filter((text) => /^[1-5]\d\d$/.test(text));

// The table that lists what every signed request can return: `Response` and `Meaning` only.
const commonStatusesOf = ($: CheerioAPI): string[] => {
  const table = $('table')
    .filter((_, element) => headerOf(rowsOf($, $(element))).join('|') === 'response|meaning')
    .first();
  return statusesIn($, table);
};

// Some examples wrap a long string over two lines, which JSON doesn't allow: the line break and
// the indentation after it are dropped.
const unwrapStrings = (text: string): string => {
  let unwrapped = '';
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString && char === '\n') {
      while (/\s/.test(text[index + 1] ?? '')) {
        index++;
      }
      continue;
    }
    if (char === '\\' && inString) {
      unwrapped += char + (text[index + 1] ?? '');
      index++;
      continue;
    }
    if (char === '"') {
      inString = !inString;
    }
    unwrapped += char;
  }
  return unwrapped;
};

const examplesIn = ($: CheerioAPI, part: Cheerio<AnyNode>): Array<Record<string, unknown>> =>
  part
    .filter('pre')
    .children('code')
    .toArray()
    // Some examples start with the status line, such as `200 OK`.
    .map((code) =>
      parseJson(
        unwrapStrings(
          $(code)
            .text()
            .replace(/^\s*\d{3} [^\n{[]*/, '')
        )
      )
    )
    .filter(isRecord);

// An example that is "Same as Retrieve User by ID" links to that endpoint's heading.
const exampleReferenceOf = ($: CheerioAPI, part: Cheerio<AnyNode>): string | undefined =>
  part.filter('p').find('a[href^="#"]').first().attr('href')?.slice(1);

// Successful responses have a stat of "OK" and a `response` key, as the pages say.
const successSchemaOf = (examples: ReadonlyArray<Record<string, unknown>>): JsonSchema => {
  const inferred = examples.length > 0 ? inferSchema(...examples) : { type: 'object' };
  return {
    ...inferred,
    type: 'object',
    required: ['stat', 'response'],
    properties: {
      response: {},
      ...(isRecord(inferred.properties) ? inferred.properties : {}),
      stat: { type: 'string', enum: ['OK'] },
    },
  };
};

interface Endpoint {
  readonly method: string;
  readonly path: string;
  readonly heading: Cheerio<AnyNode>;
  /** The id of the heading's anchor. */
  readonly anchor: string;
  /** What follows the endpoint: its parameters, statuses and examples. */
  readonly section: Cheerio<AnyNode>;
  /** The successful example responses. */
  readonly examples: ReadonlyArray<Record<string, unknown>>;
  /** The anchor of the endpoint whose examples it shares, when it shows none of its own. */
  readonly exampleReference?: string;
}

const stringSchema = (multiple: boolean): JsonSchema =>
  multiple ? { type: 'array', items: { type: 'string' } } : { type: 'string' };

// The id Duo's page gives a heading's anchor, such as `#retrieve-users`.
const anchorOf = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const toOperation = (
  $: CheerioAPI,
  { method, path, heading, section, examples }: Endpoint,
  commonStatuses: readonly string[]
) => {
  const documented = readParameters($, section);
  const pathNames = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  const fields = documented.filter(({ name }) => !pathNames.includes(name));
  const describe = (description: string) => (description ? { description } : {});

  const parameters = [
    ...pathNames.map((name) => ({
      name,
      in: 'path',
      required: true,
      ...describe(documented.find((parameter) => parameter.name === name)?.description ?? ''),
      schema: { type: 'string' },
    })),
    ...(QUERY_METHODS.has(method)
      ? fields.map(({ name, required, multiple, description }) => ({
          name,
          in: 'query',
          required,
          ...describe(description),
          schema: stringSchema(multiple),
        }))
      : []),
  ];
  const requiredFields = fields.filter(({ required }) => required).map(({ name }) => name);
  const requestBody =
    QUERY_METHODS.has(method) || fields.length === 0
      ? undefined
      : {
          required: requiredFields.length > 0,
          content: {
            'application/x-www-form-urlencoded': {
              schema: {
                type: 'object',
                properties: Object.fromEntries(
                  fields.map(({ name, multiple, description }) => [
                    name,
                    { ...stringSchema(multiple), ...describe(description) },
                  ])
                ),
                ...(requiredFields.length > 0 ? { required: requiredFields } : {}),
              },
            },
          },
        };

  const statuses = [
    ...new Set([
      ...statusesIn($, partOf($, section, /^response codes$/i).filter('table')),
      ...commonStatuses,
    ]),
  ].sort();
  const successStatuses = statuses.filter((status) => status.startsWith('2'));
  const success = {
    description: 'Success',
    content: {
      'application/json': {
        schema: successSchemaOf(examples),
        ...(examples.length > 0 ? { example: examples[0] } : {}),
      },
    },
  };
  const responses = {
    ...Object.fromEntries(
      (successStatuses.length > 0 ? successStatuses : ['200']).map((status) => [status, success])
    ),
    ...Object.fromEntries(
      statuses
        .filter((status) => !status.startsWith('2'))
        .map((status) => [
          status,
          {
            description: `Response ${status}`,
            content: { 'application/json': { schema: FAILURE_REF } },
          },
        ])
    ),
  };

  const summary = textOf(heading);
  return {
    ...(summary ? { summary } : {}),
    parameters,
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
};

const levelOf = (heading: AnyNode): number =>
  Number(/^h(\d)$/i.exec('tagName' in heading ? heading.tagName : '')?.[1] ?? 4);

interface Definition {
  readonly method: string;
  readonly path: string;
  readonly pre: Cheerio<AnyNode>;
  readonly heading: Cheerio<AnyNode>;
}

// An endpoint is a `GET /admin/v1/users/[user_id]` block under its heading. The same blocks show
// example requests, after a header such as "Example Request" and with a query.
const definitionOf = ($: CheerioAPI, code: Cheerio<AnyNode>): Definition | undefined => {
  const pre = code.parent();
  const heading = pre.prevAll(HEADINGS).first();
  if (pre.prevUntil(heading).filter('p.section-header').length > 0) {
    return undefined;
  }
  const method = textOf(code.find('.http-method')).toLowerCase();
  const target = textOf(code).slice(method.length).trim();
  if (!METHODS.has(method) || !target.startsWith('/') || target.includes('?')) {
    return undefined;
  }
  return { method, path: target.replace(/\[(\w+)\]/g, '{$1}'), pre, heading };
};

// An endpoint's section runs to the next heading of its level or above, or to another endpoint's
// heading: lower ones, such as the authentication log's `h4` per group of fields, are part of it.
const sectionOf = (
  $: CheerioAPI,
  { pre, heading }: Definition,
  endpointHeadings: ReadonlySet<AnyNode>
): Cheerio<AnyNode> => {
  const own = heading.get(0);
  const level = own ? levelOf(own) : 4;
  const following = pre.nextAll().toArray();
  const end = following.findIndex(
    (element) =>
      $(element).is(HEADINGS) &&
      element !== own &&
      (levelOf(element) <= level || endpointHeadings.has(element))
  );
  return $(end < 0 ? following : following.slice(0, end));
};

/**
 * Converts a page of Duo's API reference to an OpenAPI 3.0 document. Each endpoint gives its
 * method and path, its parameters with whether they are required and can repeat, the statuses it
 * returns and example responses. GET and DELETE parameters are sent in the query, others in a form
 * body, all as strings. Successful responses are inferred from the examples, with the `stat: "OK"`
 * envelope the page describes, and every other status, including those any signed request can
 * return, has its `stat: "FAIL"` envelope. Endpoints that share a method and path keep the first
 * one. A page with no endpoints is an error.
 */
export const convertDuoReference = ({
  format,
  html,
  version = '1',
}: DuoReferenceOptions): OpenApiDocument => {
  const { title, servers } = FORMATS[format];
  const $ = load(html);
  const commonStatuses = commonStatusesOf($);
  const definitions = $('pre > code.endpoint')
    .toArray()
    .flatMap((element) => definitionOf($, $(element)) ?? []);
  const endpointHeadings = new Set(definitions.flatMap(({ heading }) => heading.get()));
  const endpoints = definitions.map((definition): Endpoint => {
    const section = sectionOf($, definition, endpointHeadings);
    const part = partOf($, section, /^example responses?\b/i);
    return {
      ...definition,
      anchor: anchorOf(textOf(definition.heading)),
      section,
      examples: examplesIn($, part).filter(({ stat }) => stat === 'OK'),
      exampleReference: exampleReferenceOf($, part),
    };
  });
  const examplesByAnchor = new Map(
    endpoints
      .filter(({ examples }) => examples.length > 0)
      .reverse()
      .map(({ anchor, examples }) => [anchor, examples])
  );

  const paths: Record<string, Record<string, unknown>> = {};
  const operationIds = new Set<string>();
  endpoints.forEach((endpoint) => {
    const { method, path, anchor, examples, exampleReference } = endpoint;
    const item = paths[path] ?? {};
    if (method in item) {
      return;
    }
    const operationId = anchor && !operationIds.has(anchor) ? anchor : undefined;
    if (operationId) {
      operationIds.add(operationId);
    }
    const referenced = exampleReference ? examplesByAnchor.get(exampleReference) : undefined;
    paths[path] = {
      ...item,
      [method]: {
        ...(operationId ? { operationId } : {}),
        ...toOperation(
          $,
          { ...endpoint, examples: examples.length > 0 ? examples : (referenced ?? []) },
          commonStatuses
        ),
      },
    };
  });

  // A landing page served with a 200, or a layout change that breaks the selectors above, would
  // otherwise load as an API with no endpoints, and drift would report them all missing.
  if (Object.keys(paths).length === 0) {
    throw new Error('No endpoints found in the Duo API reference; is the URL its page?');
  }

  return {
    openapi: '3.0.3',
    info: { title, version },
    servers,
    paths,
    components: {
      schemas: { Failure: FAILURE_SCHEMA },
      securitySchemes: {
        // Requests are signed with HMAC, and the signature sent as the password of Basic auth.
        DuoHmac: { type: 'http', scheme: 'basic' },
      },
    },
    security: [{ DuoHmac: [] }],
  };
};
