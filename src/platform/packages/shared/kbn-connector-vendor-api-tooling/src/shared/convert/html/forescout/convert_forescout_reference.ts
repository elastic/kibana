/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import {
  FORM_MEDIA_TYPE,
  getMediaType,
  isJsonMediaType,
} from '../../../../emulator/contract/http_fields';
import { isRecord } from '../../../../emulator/schema/schema_walk';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { inferSchema } from '../infer_schema';
import { jsonObjectsIn } from '../repair_json';
import type { ForescoutOperation } from './forescout_operations';
import { FORESCOUT_ERROR_PAGE, FORESCOUT_OPERATIONS } from './forescout_operations';

export const FORESCOUT_REFERENCE_FORMAT = 'forescout-webapi-html';

export interface ForescoutReferencePage {
  readonly url: string;
  readonly html: string;
}

export interface ForescoutReferenceOptions {
  /** The pages of the operations to convert and the error page, as the vendor serves them. */
  readonly pages: readonly ForescoutReferencePage[];
  /** `info.version`; the pages state none. */
  readonly version?: string;
}

/** The file name of a page's URL, which is what the operations name their page by. */
export const pageNameOf = (url: string): string => {
  const { pathname } = new URL(url);
  return decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1));
};

/** The operations the guide's page of this name documents. */
export const operationsOfPage = (name: string): readonly ForescoutOperation[] =>
  FORESCOUT_OPERATIONS.filter(({ page }) => page === name);

const SERVERS = [
  {
    // Every Enterprise Manager or standalone appliance is on a host of its own (`{EM.IP}`).
    url: 'https://{host}',
    variables: { host: { default: 'forescout-em.example.com' } },
  },
];

// The token `/api/login` answers with, a JWT, which every other request sends as it is.
const SECURITY_SCHEMES = {
  Token: {
    type: 'apiKey',
    in: 'header',
    name: 'Authorization',
    description: 'The token POST /api/login answers with, without a prefix.',
  },
};

const JWT_PATTERN = '^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$';

// `{EM.IP}` is the host of every URI the pages write.
const URI_TEMPLATE = /https:\/\/\{EM\.IP\}(\/api\/[^\s?]*)(?:\?(\S*))?/g;

const normalizedText = (text: string): string => text.replace(/\u00a0/g, ' ');

/** A path with its placeholders blanked, so a template and a request URL can be compared. */
const pathShape = (path: string): string => path.replace(/\/+$/, '').replace(/\{[^}]*\}/g, '{}');

/** Whether a request's path (`/api/hosts/ip/10.0.0.1/`) fits the template (`/api/hosts/ip/{ipv4}`). */
const fitsTemplate = (requestPath: string, template: string): boolean => {
  const actual = requestPath.replace(/\/+$/, '').split('/');
  const expected = template.split('/');
  return (
    actual.length === expected.length &&
    expected.every((segment, index) => /^\{.+\}$/.test(segment) || segment === actual[index])
  );
};

interface UriTemplate {
  readonly path: string;
  readonly query: string;
}

/** The URI templates the page's paragraphs and lists write, outside its example requests. */
const uriTemplatesOf = ($: CheerioAPI): UriTemplate[] =>
  $('#mc-main-content p, #mc-main-content li')
    .toArray()
    .flatMap((paragraph) =>
      [...normalizedText($(paragraph).text()).matchAll(URI_TEMPLATE)].map((match) => ({
        path: match[1].replace(/\/+$/, ''),
        query: match[2] ?? '',
      }))
    );

interface RawMessage {
  /** `GET /api/hosts` for a request, `200` for a response. */
  readonly startLine: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

// The examples put the body right after the headers, without the empty line HTTP has.
const HEADER_LINE = /^([A-Za-z][A-Za-z-]*):\s?(.*)$/;

const rawMessageOf = (text: string): RawMessage => {
  const [startLine = '', ...lines] = text.split('\n');
  const headers: Record<string, string> = {};
  let index = 0;
  for (; index < lines.length; index += 1) {
    const header = HEADER_LINE.exec(lines[index]);
    if (!header) break;
    headers[header[1].toLowerCase()] = header[2].trim();
  }
  return { startLine: startLine.trim(), headers, body: lines.slice(index).join('\n').trim() };
};

interface Exchange {
  readonly method: string;
  readonly path: string;
  readonly request: RawMessage;
  readonly status?: string;
  readonly response?: RawMessage;
}

const REQUEST_LINE = /^(GET|POST|PUT|PATCH|DELETE) https:\/\/\{EM\.IP\}(\/[^\s?]*)/;
const STATUS_LINE = /^HTTP\/\d(?:\.\d)? (\d{3})/;

/** The page's example requests, each with the example response that follows it. */
const exchangesOf = ($: CheerioAPI): Exchange[] => {
  const examples = $('#mc-main-content pre')
    .toArray()
    .map((pre) => normalizedText($(pre).text()).trim());
  return examples.flatMap((example, index) => {
    const request = REQUEST_LINE.exec(example);
    if (!request) return [];
    const next = examples[index + 1];
    const status = next === undefined ? null : STATUS_LINE.exec(next);
    return [
      {
        method: request[1],
        path: request[2],
        request: rawMessageOf(example),
        ...(status && next !== undefined
          ? { status: status[1], response: rawMessageOf(next) }
          : {}),
      },
    ];
  });
};

/** The fragments that show how host property values look (`"online": { … },`). */
const propertyFragmentsOf = ($: CheerioAPI): unknown[] =>
  $('#mc-main-content pre')
    .toArray()
    .map((pre) => normalizedText($(pre).text()).trim())
    .filter((text) => /^"[A-Za-z_]\w*"\s*:/.test(text))
    .flatMap((fragment) => {
      const [object] = jsonObjectsIn(`{\n${fragment.replace(/,\s*$/, '')}\n}`);
      return isRecord(object) ? Object.values(object) : [];
    });

const mediaTypeOf = (message: RawMessage | undefined, fallback: string): string =>
  getMediaType(message?.headers['content-type'] ?? fallback);

// The pages elide with spaced dots (`{. . .`), which the repair reads as `...`.
const exampleText = (body: string): string => body.replace(/\.\s\.\s\./g, '...');

const schemaAt = (schema: JsonSchema, path: readonly string[]): JsonSchema | undefined =>
  path.reduce<JsonSchema | undefined>((current, name) => {
    const properties = current?.properties;
    return isRecord(properties) && isRecord(properties[name])
      ? (properties[name] as JsonSchema)
      : undefined;
  }, schema);

const responseSchemaOf = (
  operation: ForescoutOperation,
  exchange: Exchange,
  mediaType: string,
  $: CheerioAPI
): JsonSchema => {
  const body = exchange.response?.body ?? '';
  if (!isJsonMediaType(mediaType)) {
    // A plain-text answer is the login's token, a JWT, which the connector sends back as it is.
    return new RegExp(JWT_PATTERN).test(body)
      ? { type: 'string', pattern: JWT_PATTERN }
      : { type: 'string' };
  }
  const [example] = jsonObjectsIn(exampleText(body));
  if (example === undefined) {
    throw new Error(
      `The example response of ${operation.method} ${operation.path} can't be read; has the reference changed?`
    );
  }
  const schema = inferSchema(example);
  const { propertyValuesAt } = operation;
  const values = propertyValuesAt ? propertyFragmentsOf($).map((value) => inferSchema(value)) : [];
  const properties = propertyValuesAt ? schemaAt(schema, propertyValuesAt) : undefined;
  if (properties && values.length > 0) {
    // Each property's value is one value, a list of them, or a list of records, as the page shows.
    const distinct = values.filter(
      (value, index) =>
        values.findIndex((other) => JSON.stringify(other) === JSON.stringify(value)) === index
    );
    properties.additionalProperties = distinct.length === 1 ? distinct[0] : { anyOf: distinct };
  }
  return schema;
};

/** The fields of a form body example (`username={user}&password={pwd}`), all required. */
const formSchemaOf = (body: string): JsonSchema => {
  const names = body
    .split('&')
    .map((pair) => pair.split('=')[0].trim())
    .filter((name) => /^[A-Za-z_]\w*$/.test(name));
  return {
    type: 'object',
    properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
    required: names,
  };
};

const requestBodyOf = (exchange: Exchange) => {
  const { request } = exchange;
  if (request.body === '') return undefined;
  const mediaType = mediaTypeOf(request, 'application/json');
  const schema =
    mediaType === FORM_MEDIA_TYPE
      ? formSchemaOf(request.body)
      : inferSchema(...jsonObjectsIn(exampleText(request.body)));
  return { required: true, content: { [mediaType]: { schema } } };
};

const PATH_PARAMETER_FORMATS: Readonly<Record<string, string>> = { ipv4: 'ipv4', ipv6: 'ipv6' };

/**
 * The query parameters the operation's URI templates name: `name={value}` is a parameter of that
 * name, and `{prop}={val}`, a host property filter, is any number of them.
 */
const queryParametersOf = (templates: readonly UriTemplate[]) => {
  const named = new Set<string>();
  let hostProperties = false;
  for (const { query } of templates) {
    for (const pair of query.split('&').filter((part) => part !== '')) {
      const [name, value = ''] = pair.split('=');
      if (/^\{[^}]+\}$/.test(name)) {
        hostProperties = true;
      } else if (/^[A-Za-z_]\w*$/.test(name) && value.includes('{')) {
        named.add(name);
      }
    }
  }
  return [
    ...[...named].map((name) => ({
      name,
      in: 'query',
      required: false,
      description: 'A comma-separated list.',
      schema: { type: 'string' },
    })),
    ...(hostProperties
      ? [
          {
            // The filters are host property names with the value to match, as many as needed.
            name: 'hostProperties',
            in: 'query',
            required: false,
            description:
              'Host property values to match, as `{property}={value}`: the internal name of a host property and the text its value contains.',
            style: 'form',
            explode: true,
            schema: { type: 'object', additionalProperties: { type: 'string' } },
          },
        ]
      : []),
  ];
};

interface ErrorRow {
  readonly route: string;
  readonly useCase: string;
  readonly message: string;
  readonly status: string;
}

const cellText = ($: CheerioAPI, cell: Parameters<CheerioAPI>[0]): string =>
  normalizedText($(cell).text()).replace(/\s+/g, ' ').trim();

/** The route of an error-table URL: `/api/hosts?matchRuleId=1` and `/api/hosts/` are `/api/hosts`. */
const errorRouteOf = (url: string): string =>
  url
    .split('?')[0]
    .replace(/<[^>]*>/g, '')
    .replace(/\/+$/, '');

/** The rows of the error table: URL, use case, message and HTTP code. */
export const errorRowsOf = (html: string): ErrorRow[] => {
  const $ = load(html);
  return $('table')
    .toArray()
    .flatMap((table) => {
      const rows = $(table).find('tr').toArray();
      const header = rows.find((row) => $(row).find('th').length > 0);
      const headings = header
        ? $(header)
            .find('th')
            .toArray()
            .map((cell) => cellText($, cell))
        : [];
      const column = (name: RegExp) => headings.findIndex((heading) => name.test(heading));
      const [url, useCase, message, status] = [/^url$/i, /use case/i, /message/i, /http code/i].map(
        column
      );
      if ([url, useCase, message, status].some((index) => index < 0)) return [];
      return rows.flatMap((row) => {
        const cells = $(row).find('td').toArray();
        if (cells.length !== headings.length) return [];
        const code = cellText($, cells[status]);
        return /^\d{3}$/.test(code)
          ? [
              {
                route: errorRouteOf(cellText($, cells[url])),
                useCase: cellText($, cells[useCase]),
                message: cellText($, cells[message]),
                status: code,
              },
            ]
          : [];
      });
    });
};

const errorResponsesOf = (operation: ForescoutOperation, rows: readonly ErrorRow[]) => {
  const own = rows.filter(({ route }) => route === operation.errorRoute);
  if (own.length === 0) {
    throw new Error(
      `${FORESCOUT_ERROR_PAGE} lists no errors for ${operation.errorRoute}; has the reference changed?`
    );
  }
  const byStatus = new Map<string, string[]>();
  for (const { status, useCase, message } of own) {
    byStatus.set(status, [...(byStatus.get(status) ?? []), `${useCase}: ${message}`]);
  }
  return Object.fromEntries(
    [...byStatus]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([status, descriptions]) => [status, { description: descriptions.join(' / ') }])
  );
};

const toOperation = (
  operation: ForescoutOperation,
  $: CheerioAPI,
  pageUrl: string,
  errorRows: readonly ErrorRow[]
) => {
  const { operationId, method, path } = operation;
  const documented = operation.template ?? path;
  const templates = uriTemplatesOf($).filter(
    (template) => pathShape(template.path) === pathShape(documented)
  );
  const exchanges = exchangesOf($).filter(
    (exchange) => exchange.method === method && exchange.response
  );
  // A page of several routes gives one example for all of them.
  const exchange =
    exchanges.find((candidate) => fitsTemplate(candidate.path, documented)) ?? exchanges[0];
  if (templates.length === 0 || !exchange?.response || !exchange.status) {
    throw new Error(
      `${pageUrl} has no URI template or example of ${method} ${documented}; has the reference changed?`
    );
  }
  const mediaType = mediaTypeOf(exchange.response, 'application/json');
  const title = normalizedText($('#mc-main-content h1').first().text()).replace(/\s+/g, ' ').trim();
  const description = normalizedText($('#mc-main-content h1').first().nextAll('p').first().text())
    .replace(/\s+/g, ' ')
    .trim();
  const requestBody = requestBodyOf(exchange);
  return {
    operationId,
    ...(title ? { summary: title } : {}),
    ...(description ? { description } : {}),
    parameters: [
      ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
        name,
        in: 'path',
        required: true,
        schema: {
          type: 'string',
          ...(PATH_PARAMETER_FORMATS[name] ? { format: PATH_PARAMETER_FORMATS[name] } : {}),
        },
      })),
      ...queryParametersOf(templates),
    ],
    ...(requestBody ? { requestBody } : {}),
    // The login is what gets the token.
    ...(method === 'POST' && path === '/api/login' ? { security: [] } : {}),
    responses: {
      [exchange.status]: {
        description: 'OK',
        content: {
          [mediaType]: { schema: responseSchemaOf(operation, exchange, mediaType, $) },
        },
      },
      ...errorResponsesOf(operation, errorRows),
    },
  };
};

/**
 * Converts pages of the Forescout Web API plugin guide to an OpenAPI 3.0 document. A page is
 * converted with the operations `FORESCOUT_OPERATIONS` lists for it: each one's URI templates give
 * its path and query parameters (`{prop}={val}` being any host property filter), its example
 * request the form body of the login, and its example response the answer, inferred from the
 * example, which is typed by hand and repaired, with host property values as the page's fragments
 * show them. The error table (`error-responses.htm`, which must be among the pages) gives each
 * operation's error statuses. Requests are signed with the token of `POST /api/login`, sent as the
 * `Authorization` header. A page without a template or an example for one of its operations is an
 * error.
 */
export const convertForescoutReference = ({
  pages,
  version = '1',
}: ForescoutReferenceOptions): OpenApiDocument => {
  const errorPage = pages.find(({ url }) => pageNameOf(url) === FORESCOUT_ERROR_PAGE);
  if (!errorPage) {
    throw new Error(`The Forescout Web API reference needs its ${FORESCOUT_ERROR_PAGE} page`);
  }
  const errorRows = errorRowsOf(errorPage.html);
  const paths: Record<string, Record<string, unknown>> = {};
  for (const page of pages) {
    const operations = operationsOfPage(pageNameOf(page.url));
    if (operations.length === 0) {
      continue;
    }
    const $ = load(page.html);
    for (const operation of operations) {
      paths[operation.path] = {
        ...paths[operation.path],
        [operation.method.toLowerCase()]: toOperation(operation, $, page.url, errorRows),
      };
    }
  }
  // A landing page served with a 200, or a layout change that breaks the selectors above, would
  // otherwise load as an API with no operations, and drift would report them all missing.
  if (Object.keys(paths).length === 0) {
    throw new Error(
      'No operations found in the Forescout Web API reference; are the pages those FORESCOUT_OPERATIONS names?'
    );
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Forescout eyeExtend Web API', version },
    servers: SERVERS,
    paths,
    components: { securitySchemes: SECURITY_SCHEMES },
    security: [{ Token: [] }],
  };
};
