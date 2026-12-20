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
import { isRecord } from '../../../../emulator/schema/schema_walk';
import { inferSchema, parameterTypeOf, parseJson, textOf, toLiteral } from '../infer_schema';

interface ServiceNowFormat {
  readonly title: string;
  readonly servers: readonly {
    readonly url: string;
    readonly variables?: Readonly<Record<string, { readonly default: string }>>;
  }[];
}

// ServiceNow publishes its REST API reference (https://www.servicenow.com/docs/r/api-reference/rest-apis/api-rest.html)
// as a Fluid Topics portal. The page is rendered in the browser, but every topic, such as the
// Table API, is also served as plain HTML at
// `/docs/api/khub/maps/<map>/topics/<topic>/content`, in one layout: an `article` per endpoint.
const FORMATS = {
  'servicenow-html': {
    title: 'ServiceNow REST API',
    // Every instance has its own host, https://<instance>.service-now.com.
    servers: [
      {
        url: 'https://{instance}',
        variables: { instance: { default: 'your-instance.service-now.com' } },
      },
    ],
  },
} satisfies Readonly<Record<string, ServiceNowFormat>>;

export type ServiceNowReferenceFormat = keyof typeof FORMATS;

export const SERVICENOW_REFERENCE_FORMATS = Object.keys(FORMATS) as ServiceNowReferenceFormat[];

export const isServiceNowReferenceFormat = (format: string): format is ServiceNowReferenceFormat =>
  Object.hasOwn(FORMATS, format);

export interface ServiceNowReferenceOptions {
  readonly format: ServiceNowReferenceFormat;
  /** The topic, as the vendor serves it. */
  readonly html: string;
  /** `info.version`, for a topic that names no release. */
  readonly version?: string;
}

const MAX_DESCRIPTION = 300;
const MAX_ENUM_VALUES = 50;
const BODY_METHODS = new Set(['post', 'put', 'patch']);
// "Table - GET /now/table/{tableName}": the API's name, the method and the route below `/api`.
const HEADING = /^.+?\s+-\s+(GET|POST|PUT|PATCH|DELETE)\s+(\/\S+)$/;

// Every error status answers with the body ServiceNow documents for its REST errors
// (https://www.servicenow.com/docs/r/api-reference/rest-apis/c_RESTAPI.html).
const FAILURE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: { message: { type: 'string' }, detail: { type: 'string' } },
    },
    status: { type: 'string' },
  },
};
const FAILURE_REF: JsonSchema = { $ref: '#/components/schemas/Failure' };

interface DocumentedField {
  readonly name: string;
  readonly required: boolean;
  readonly type: ReturnType<typeof parameterTypeOf>;
  readonly description: string;
  readonly default?: unknown;
  readonly enum?: readonly unknown[];
}

// "Required. Name to give the attachment. Data type: String Default: 1000": what the description
// says of the field, which it states in prose and in lists.
const fieldOf = ($: CheerioAPI, name: string, cell: Cheerio<AnyNode>): DocumentedField => {
  const text = textOf(cell);
  const type = parameterTypeOf(/Data type:\s*([A-Za-z]+)/.exec(text)?.[1] ?? 'String');
  // A default is one value, not a sentence such as "Default: Return all fields".
  const defaultText =
    /Default:\s*([\w.-]+?)\.?\s*(?:$|(?:Data type|Unit|Valid values|Possible values|Note):?)/.exec(
      text
    )?.[1];
  // "Valid values:" is followed by a list of `value: what it does`; a list that doesn't fit that
  // shape, such as one of sentences, names no values.
  const values = cell
    .find('p')
    .filter((_, element) => /^(valid|possible) values:?$/i.test(textOf($(element))))
    .first()
    .nextAll('ul')
    .first()
    .children('li')
    .toArray()
    .map((item) => /^([\w.-]+):/.exec(textOf($(item)))?.[1]);
  const names = values.filter((value): value is string => value !== undefined);
  const description = text
    .replace(/^(Required|Optional)\.\s*/i, '')
    .replace(/\s*Data type:.*$/, '')
    .slice(0, MAX_DESCRIPTION)
    .trim();
  return {
    name,
    required: /^Required\b/i.test(text),
    type,
    description,
    ...(defaultText === undefined ? {} : { default: toLiteral(defaultText, type) }),
    ...(names.length > 0 && names.length === values.length && names.length <= MAX_ENUM_VALUES
      ? { enum: names.map((value) => toLiteral(value, type)) }
      : {}),
  };
};

const rowsOf = ($: CheerioAPI, table: Cheerio<AnyNode>): Array<Cheerio<AnyNode>[]> =>
  table
    .children('tbody')
    .children('tr')
    .toArray()
    .map((row) =>
      $(row)
        .children('td')
        .toArray()
        .map((cell) => $(cell))
    );

const schemaOf = ({ type, description, default: fallback, enum: values }: DocumentedField) => ({
  type,
  ...(description ? { description } : {}),
  ...(fallback === undefined ? {} : { default: fallback }),
  ...(values ? { enum: [...values] } : {}),
});

// The fields a parameter table documents. Rows that name no field, such as `name-value pairs`,
// stand for any field and are reported as `free`.
const readFields = (
  $: CheerioAPI,
  table: Cheerio<AnyNode>
): { fields: DocumentedField[]; free: boolean; binary: boolean } => {
  const rows = rowsOf($, table).filter((cells) => cells.length >= 2);
  const named = rows.flatMap(([nameCell, descriptionCell]) => {
    const name = textOf(nameCell);
    return /^[\w.-]+$/.test(name) ? [fieldOf($, name, descriptionCell)] : [];
  });
  return {
    fields: named,
    free: rows.some(([nameCell]) => /^name-value pairs$/i.test(textOf(nameCell))),
    // `<String>`: the path of the file to send as the whole body.
    binary: rows.some(([nameCell]) => /^<string>$/i.test(textOf(nameCell))),
  };
};

const statusesIn = ($: CheerioAPI, article: Cheerio<AnyNode>) => {
  const heading = article
    .find('h3')
    .filter((_, element) => /^status codes$/i.test(textOf($(element))))
    .first();
  return heading
    .parent()
    .find('table')
    .first()
    .children('tbody')
    .children('tr')
    .toArray()
    .flatMap((row) => {
      const [code, description] = $(row)
        .children('td')
        .toArray()
        .map((cell) => textOf($(cell)));
      return code && /^[1-5]\d\d$/.test(code) ? [{ code, description: description ?? '' }] : [];
    });
};

// The JSON examples of the endpoint's cURL request: the request body is the first, the response
// the one with a `result`.
const responseExampleOf = ($: CheerioAPI, article: Cheerio<AnyNode>): unknown =>
  article
    .find('pre code')
    .toArray()
    .map((code) => parseJson($(code).text()))
    .find((value) => isRecord(value) && 'result' in value);

const hasText = (cell: Cheerio<AnyNode> | undefined, pattern: RegExp): boolean =>
  cell !== undefined && pattern.test(textOf(cell));

const toOperation = ($: CheerioAPI, article: Cheerio<AnyNode>, method: string, path: string) => {
  const heading = textOf(article.children('h2').first());
  const shortDescription = textOf(article.find('p.shortdesc').first());
  const pathNames = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);

  const pathTable = readFields($, article.find('table.rest_api_path_parameters').first());
  const queryTable = readFields($, article.find('table.rest_api_query_parameters').first());
  const bodyTable = readFields($, article.find('table.rest_api_request_body').first());
  const headers = rowsOf($, article.find('table.rest_api_request_headers').first());
  const contentTypeCell = headers.find(([name]) => textOf(name) === 'Content-Type')?.[1];

  const parameters = [
    ...pathNames.map((name) => {
      const documented = pathTable.fields.find((field) => field.name === name);
      return {
        name,
        in: 'path',
        required: true,
        ...(documented?.description ? { description: documented.description } : {}),
        schema: documented ? schemaOf(documented) : { type: 'string' },
      };
    }),
    ...queryTable.fields
      .filter(({ name }) => !pathNames.includes(name) && name !== 'api_version')
      .map((field) => ({
        name: field.name,
        in: 'query',
        required: field.required,
        ...(field.description ? { description: field.description } : {}),
        schema: schemaOf(field),
      })),
  ];

  const hasBody = BODY_METHODS.has(method);
  const multipart = hasText(contentTypeCell, /multipart\/form-data/i);
  const requiredFields = bodyTable.fields.filter(({ required }) => required);
  const requestBody = !hasBody
    ? undefined
    : multipart
      ? {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['table_name', 'table_sys_id', 'uploadFile'],
                properties: {
                  table_name: { type: 'string' },
                  table_sys_id: { type: 'string' },
                  uploadFile: { type: 'string', format: 'binary' },
                },
              },
            },
          },
        }
      : bodyTable.binary
        ? {
            required: true,
            content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
          }
        : bodyTable.fields.length > 0 || bodyTable.free
          ? {
              required: requiredFields.length > 0,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: Object.fromEntries(
                      bodyTable.fields.map((field) => [field.name, schemaOf(field)])
                    ),
                    ...(requiredFields.length > 0
                      ? { required: requiredFields.map(({ name }) => name) }
                      : {}),
                    ...(bodyTable.free ? { additionalProperties: true } : {}),
                  },
                },
              },
            }
          : undefined;

  const example = responseExampleOf($, article);
  const downloadsFile = article
    .find('.rest-api-response-body table td')
    .toArray()
    .some((cell) => /^binary file/i.test(textOf($(cell))));
  const responses = Object.fromEntries(
    statusesIn($, article).map(({ code, description }) => {
      if (!code.startsWith('2')) {
        return [
          code,
          {
            description: description || `Response ${code}`,
            content: { 'application/json': { schema: FAILURE_REF } },
          },
        ];
      }
      const content = downloadsFile
        ? { '*/*': { schema: { type: 'string', format: 'binary' } } }
        : example === undefined || code === '204'
          ? undefined
          : { 'application/json': { schema: inferSchema(example), example } };
      return [code, { description: description || 'Success', ...(content ? { content } : {}) }];
    })
  );

  return {
    ...(article.attr('id') ? { operationId: article.attr('id') } : {}),
    ...(heading ? { summary: heading } : {}),
    ...(shortDescription ? { description: shortDescription } : {}),
    parameters,
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
};

/**
 * Converts a topic of ServiceNow's REST API reference, such as the Table API, to an OpenAPI 3.0
 * document. Each endpoint is an `article` whose heading gives its method and route and whose
 * "Default URL" gives its path below `/api`. Its path, query and body tables give the fields, with
 * whether they are required, their types, defaults and valid values, its status codes table the
 * statuses it returns, and its cURL example the shape of a successful response. A topic with no
 * endpoints is an error.
 */
export const convertServiceNowReference = ({
  format,
  html,
  version,
}: ServiceNowReferenceOptions): OpenApiDocument => {
  const { title, servers } = FORMATS[format];
  const $ = load(html);

  const paths: Record<string, Record<string, unknown>> = {};
  const operationIds = new Set<string>();
  $('article.rest_api_endpoint').each((_, element) => {
    const article = $(element);
    const match = HEADING.exec(textOf(article.children('h2').first()));
    if (!match) {
      return;
    }
    const method = match[1].toLowerCase();
    // One page writes the default URL without its leading slash.
    const documentedPath = textOf(article.find('p.rest_api_default_url .filepath').first());
    const path = documentedPath ? `/${documentedPath.replace(/^\//, '')}` : `/api${match[2]}`;
    const item = paths[path] ?? {};
    if (method in item) {
      return;
    }
    const { operationId, ...operation } = toOperation($, article, method, path);
    const unique = operationId !== undefined && !operationIds.has(operationId);
    if (unique) {
      operationIds.add(operationId);
    }
    paths[path] = { ...item, [method]: unique ? { operationId, ...operation } : operation };
  });

  // A page served with a 200 that isn't the topic, or a layout change that breaks the selectors
  // above, would otherwise load as an API with no endpoints, and drift would report them all missing.
  if (Object.keys(paths).length === 0) {
    throw new Error('No endpoints found in the ServiceNow API reference; is the URL its topic?');
  }

  return {
    openapi: '3.0.3',
    info: {
      title,
      version: textOf($('.version-name').first()) || version || '1',
    },
    servers,
    paths,
    components: {
      schemas: { Failure: FAILURE_SCHEMA },
      securitySchemes: {
        basic: { type: 'http', scheme: 'basic' },
        bearer: { type: 'http', scheme: 'bearer' },
      },
    },
    security: [{ basic: [] }, { bearer: [] }],
  };
};
