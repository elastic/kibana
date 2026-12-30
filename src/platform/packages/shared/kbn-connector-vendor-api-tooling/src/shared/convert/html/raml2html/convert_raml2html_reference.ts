/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { isRecord } from '../../../../emulator/schema/schema_walk';
import { inferSchema, parameterTypeOf, parseJson, textOf, toLiteral } from '../infer_schema';

interface Raml2HtmlFormat {
  readonly servers: readonly { readonly url: string }[];
  readonly securitySchemes: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

// One entry per vendor that publishes its API as a raml2html page (https://github.com/raml2html/raml2html),
// the static HTML that a RAML spec renders to; the conversion is shared.
const FORMATS = {
  'otx-html': {
    // The page's base URI is the relative `/api/v1`, which every path repeats.
    servers: [{ url: 'https://otx.alienvault.com' }],
    securitySchemes: { OtxApiKey: { type: 'apiKey', in: 'header', name: 'X-OTX-API-KEY' } },
  },
} satisfies Readonly<Record<string, Raml2HtmlFormat>>;

export type Raml2HtmlReferenceFormat = keyof typeof FORMATS;

export const RAML2HTML_REFERENCE_FORMATS = Object.keys(FORMATS) as Raml2HtmlReferenceFormat[];

export const isRaml2HtmlReferenceFormat = (format: string): format is Raml2HtmlReferenceFormat =>
  Object.hasOwn(FORMATS, format);

export interface Raml2HtmlReferenceOptions {
  readonly format: Raml2HtmlReferenceFormat;
  /** The reference page, as the vendor serves it. */
  readonly html: string;
}

const METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);

const PARAMETER_LOCATIONS: Readonly<Record<string, 'path' | 'query' | 'header'>> = {
  'URI Parameters': 'path',
  'Query Parameters': 'query',
  Headers: 'header',
};

// RAML 1.0 renders a parameter's type as `required (string)`, `(integer)` or
// `required (one of general, geo)`.
const PARAMETER_TYPE = /^(required\s*)?\((.*)\)$/;

/**
 * JSON Schema draft-04, as the page embeds it, read as OpenAPI 3.1 schemas: `$schema` and `id`
 * name the draft, and a schema's `id` would otherwise be taken for its base URI.
 */
const toSchema = (value: unknown): JsonSchema | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  return omit(value, ['$schema', 'id']) as JsonSchema;
};

/** The sections of a request or response pane, from one heading to the next of `level`. */
const sectionsOf = ($: CheerioAPI, pane: Cheerio<AnyNode>, level: string) =>
  pane
    .children(level)
    .toArray()
    .map((heading) => ({
      title: textOf($(heading)),
      content: $(heading).nextUntil(level),
    }));

/** A body's `Type:`, and its `Schema:` and `Example:` blocks; a section may hold several bodies. */
const readBodies = ($: CheerioAPI, content: Cheerio<AnyNode>) => {
  const bodies: Array<{ type: string; schema?: unknown; examples: unknown[] }> = [];
  content.each((_, element) => {
    const node = $(element);
    const label = textOf(node);
    const type = /^Type:\s*(\S+)$/.exec(label)?.[1];
    if (node.is('p') && type) {
      bodies.push({ type, examples: [] });
      return;
    }
    const body = bodies[bodies.length - 1];
    if (!body || !node.is('p')) {
      return;
    }
    if (label === 'Schema:') {
      body.schema = parseJson(node.next('pre').text());
    } else if (label === 'Example:') {
      const example = parseJson(node.next('pre').text());
      if (example !== undefined) {
        body.examples.push(example);
      }
    }
  });
  return bodies;
};

const toContent = (bodies: ReturnType<typeof readBodies>) =>
  Object.fromEntries(
    bodies.map(({ type, schema, examples }) => {
      const documented = toSchema(schema);
      return [
        type,
        {
          schema: documented ?? (examples.length > 0 ? inferSchema(...examples) : {}),
          ...(examples.length > 0 ? { example: examples[0] } : {}),
        },
      ];
    })
  );

const readParameters = (
  $: CheerioAPI,
  content: Cheerio<AnyNode>,
  location: 'path' | 'query' | 'header'
) =>
  content
    .filter('ul')
    .first()
    .children('li')
    .toArray()
    .map((item) => {
      const node = $(item);
      const name = textOf(node.children('strong').first());
      const [, required, declared = 'string'] =
        PARAMETER_TYPE.exec(textOf(node.children('em').first())) ?? [];
      const values = /^one of (.*)$/.exec(declared)?.[1];
      const type = parameterTypeOf(declared);
      const description = node
        .children('p')
        .toArray()
        .map((p) => textOf($(p)))
        .filter((text) => text !== '' && text !== 'Example:')
        .join(' ');
      const exampleLabel = node.children('p').filter((_, p) => textOf($(p)) === 'Example:');
      const example = textOf(exampleLabel.next('pre'));
      return {
        name,
        in: location,
        required: location === 'path' || required !== undefined,
        ...(description ? { description } : {}),
        schema: values
          ? { type: 'string', enum: values.split(',').map((value) => value.trim()) }
          : { type },
        ...(example ? { example: toLiteral(example, type) } : {}),
      };
    });

const toOperation = ($: CheerioAPI, modal: Cheerio<AnyNode>, id: string) => {
  const request = modal.find(`#${id}_request`);
  const response = modal.find(`#${id}_response`);
  const parameters = [];
  let requestBody;
  for (const { title, content } of sectionsOf($, request, 'h3')) {
    const location = PARAMETER_LOCATIONS[title];
    if (location) {
      parameters.push(...readParameters($, content, location));
    } else if (title === 'Body') {
      requestBody = { required: true, content: toContent(readBodies($, content)) };
    }
  }

  const responses: Record<string, unknown> = {};
  for (const { title, content } of sectionsOf($, response, 'h2')) {
    const status = /HTTP status code (\d{3})/.exec(title)?.[1];
    if (status && !(status in responses)) {
      const bodies = readBodies($, content);
      responses[status] = {
        description: `Response ${status}`,
        ...(bodies.length > 0 ? { content: toContent(bodies) } : {}),
      };
    }
  }

  const description = textOf(modal.find('.modal-body > .alert, .modal-body > p').first());
  return {
    operationId: id,
    ...(description ? { description } : {}),
    parameters,
    ...(requestBody ? { requestBody } : {}),
    responses:
      Object.keys(responses).length > 0 ? responses : { '200': { description: 'Response' } },
  };
};

/**
 * Converts a vendor's raml2html-rendered API reference to an OpenAPI 3.1 document. Each method's
 * dialog gives its method and path, its URI, query and header parameters with their types, enums
 * and examples, and the statuses and bodies of its requests and responses. Bodies keep the JSON
 * Schema the page embeds; one with only examples gets a schema inferred from them, and one with
 * neither takes any value. Methods that share a method and path keep the first one. A page with
 * no methods is an error.
 */
export const convertRaml2HtmlReference = ({
  format,
  html,
}: Raml2HtmlReferenceOptions): OpenApiDocument => {
  const { servers, securitySchemes } = FORMATS[format];
  const $ = load(html);
  const heading = $('.page-header h1').first();
  const version = textOf(heading.children('small')).replace(/^version\s*/i, '');
  const title = textOf(heading.clone().children().remove().end());
  const paths: Record<string, Record<string, unknown>> = {};

  $('.modal')
    .toArray()
    .forEach((element) => {
      const modal = $(element);
      const id = modal.attr('id');
      const titleNode = modal.find('.modal-title').first();
      const method = textOf(titleNode.children('.badge')).toLowerCase();
      const path = textOf(titleNode.clone().children('.badge').remove().end()).replace(/\s+/g, '');
      if (!id || !METHODS.has(method) || !path.startsWith('/')) {
        return;
      }
      const item = paths[path] ?? {};
      if (!(method in item)) {
        paths[path] = { ...item, [method]: toOperation($, modal, id) };
      }
    });

  // A landing page served with a 200, or a renderer change that breaks the selectors above, would
  // otherwise load as an API with no endpoints, and drift would report them all missing.
  if (Object.keys(paths).length === 0) {
    throw new Error('No operations found in the raml2html API reference; is the URL its page?');
  }

  return {
    openapi: '3.1.0',
    info: { title: title || 'API', version: version || '1' },
    servers,
    paths,
    components: { securitySchemes },
    security: Object.keys(securitySchemes).map((name) => ({ [name]: [] })),
  };
};
