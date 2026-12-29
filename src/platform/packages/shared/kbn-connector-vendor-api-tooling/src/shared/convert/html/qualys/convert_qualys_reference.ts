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
import { escapeRegExp } from 'lodash';
import { MS_PATHS_EXTENSION } from '../../../../emulator/contract/extensions';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { textOf } from '../infer_schema';
import type { QualysOperation } from './qualys_operations';
import { QUALYS_OPERATIONS } from './qualys_operations';
import type { XmlSampleShape } from './xml_sample_schema';
import { mergeSampleShapes, xmlSampleShapeOf, xmlSchemaOf } from './xml_sample_schema';

export const QUALYS_REFERENCE_FORMAT = 'qualys-reference-html';

export interface QualysReferencePage {
  readonly url: string;
  readonly html: string;
}

export interface QualysReferenceOptions {
  /**
   * The pages of the operations to convert, and the parameter pages they link to, as the vendor
   * serves them.
   */
  readonly pages: readonly QualysReferencePage[];
  /** `info.version`; the reference states none. */
  readonly version?: string;
}

/** The file name of a page's URL, which is what the operations name their page by. */
export const pageNameOf = (url: string): string => {
  const { pathname } = new URL(url);
  return decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1));
};

/** The operations the reference's page of this name documents. */
export const operationsOfPage = (name: string): readonly QualysOperation[] =>
  QUALYS_OPERATIONS.filter(({ page }) => page === name);

const parameterPageHrefs = (links: Cheerio<AnyNode>): string[] => [
  ...new Set(
    links
      .toArray()
      .map((link) => ('attribs' in link ? (link.attribs.href ?? '') : '').split('#')[0])
      .filter((href) => /param[^/]*\.htm$/i.test(href))
  ),
];

/** The links of a page to the pages that list its parameters (`scan_list_params.htm`). */
export const parameterPageLinksOf = (html: string): string[] =>
  parameterPageHrefs(load(html)('a[href]'));

const SERVERS = [
  {
    // Each subscription is on a platform with an API server of its own.
    url: 'https://{host}',
    variables: { host: { default: 'qualysapi.qualys.com' } },
  },
];

// The answer to every request that failed, and to most that change something. The DTD the pages
// name for it (`simple_return.dtd`) is not served, so its structure is written out.
const simpleReturnSample = (withCode: boolean): string =>
  `<SIMPLE_RETURN><RESPONSE><DATETIME/>${withCode ? '<CODE/>' : ''}<TEXT/><ITEM_LIST><ITEM><KEY/><VALUE/></ITEM></ITEM_LIST></RESPONSE></SIMPLE_RETURN>`;

// `CODE` is only in an answer that failed: the connector takes one for an error, so a success
// the emulator filled with a `CODE` would be rejected.
const simpleReturnShape = (withCode: boolean): XmlSampleShape => {
  const shape = xmlSampleShapeOf(simpleReturnSample(withCode));
  if (!shape) {
    throw new Error('The SIMPLE_RETURN structure is not XML');
  }
  return shape;
};

const MAX_DESCRIPTION_LENGTH = 300;

// What a fetched file holds in each format the API sends it in; JSON is a list of records.
const FILE_SCHEMAS: Record<string, JsonSchema> = {
  'application/json': { type: 'array', items: { type: 'object' } },
  'text/csv': { type: 'string' },
  'text/xml': { type: 'string' },
};

interface DocumentedParameter {
  readonly name: string;
  readonly required: boolean;
  readonly values?: readonly string[];
  readonly description: string;
}

// `echo_request={0|1}` lists its values; `scan_ref={value}` and `ids={id1,id2,...}` don't.
const valuesOf = (given: string | undefined): string[] | undefined => {
  const choices = /^\{([^{}|]+(?:\|[^{}|]+)+)\}$/.exec(given?.trim() ?? '')?.[1]?.split('|');
  return choices?.every((choice) => /^[\w.-]+$/.test(choice.trim()))
    ? choices.map((choice) => choice.trim())
    : undefined;
};

const parameterOf = (
  cells: readonly string[],
  columns: Columns
): DocumentedParameter | undefined => {
  const [, name, given] = /^([A-Za-z_][\w.[\]-]*)\s*(?:=\s*(.*))?$/.exec(cells[0] ?? '') ?? [];
  if (name === undefined || cells.length <= columns.required) {
    return undefined;
  }
  const values = valuesOf(given);
  return {
    name,
    required: /^required$/i.test(cells[columns.required] ?? ''),
    ...(values ? { values } : {}),
    description: (cells[columns.description] ?? '').slice(0, MAX_DESCRIPTION_LENGTH),
  };
};

interface Columns {
  readonly required: number;
  readonly description: number;
}

// The tables of the reference list `Parameter`, `Required/Optional` (or `Optional/Required`), an
// optional `Data Type` and `Description`. The data types are not read: they are wrong for some
// parameters (a scan reference, `scan/1736361211.27337`, is an "Integer"), and every parameter is
// a string in a query or a form anyway.
const parametersIn = ($: CheerioAPI, tables: Cheerio<AnyNode>): DocumentedParameter[][] =>
  tables.toArray().flatMap((table) => {
    const rows = $(table)
      .find('tr')
      .toArray()
      .map((row) =>
        $(row)
          .children('th, td')
          .toArray()
          .map((cell) => textOf($(cell)))
      );
    const [header = []] = rows;
    const required = header.findIndex((cell) => /required|optional/i.test(cell));
    if (!/^parameter/i.test(header[0] ?? '') || required < 0) {
      return [];
    }
    const columns = { required, description: header.length - 1 };
    const parameters = rows.slice(1).flatMap((cells) => parameterOf(cells, columns) ?? []);
    // A row with a name only (`Ticket Number`) starts a group of alternatives, of which a request
    // needs some, so none of the table's parameters is required.
    const grouped = rows
      .slice(1)
      .some((cells) => cells.length > 1 && cells.slice(1).every((cell) => cell === ''));
    return [
      grouped ? parameters.map((parameter) => ({ ...parameter, required: false })) : parameters,
    ];
  });

// A section's tables are those of one request, or of the kinds of request the operation takes
// (a report of each type has its own), so a parameter is required when every table requires it.
const mergeParameters = (
  tables: readonly (readonly DocumentedParameter[])[]
): Map<string, DocumentedParameter> => {
  const merged = new Map<string, DocumentedParameter>();
  for (const parameter of tables.flat()) {
    const known = merged.get(parameter.name);
    merged.set(
      parameter.name,
      known
        ? { ...known, values: known.values ?? parameter.values }
        : {
            ...parameter,
            required: tables.every((table) =>
              table.some(({ name, required }) => name === parameter.name && required)
            ),
          }
    );
  }
  return merged;
};

const toSchema = ({ values }: DocumentedParameter): JsonSchema => ({
  type: 'string',
  ...(values ? { enum: [...values] } : {}),
});

// The line that opens a version's section gives the methods and the path, such as
// `GET POST /api/3.0/fo/scan/?action=list`, and in a page of several actions `?action={action}`.
// Pages mark it with a class of their own, so it is told by its text: methods, then the path.
const METHOD_LINE = /^(?:\[?(?:GET|POST)\]?\s*)*\/(?:api|msp)\/\S*$/;

const isMethodLine = ($: CheerioAPI, element: AnyNode): boolean =>
  $(element).is('p') && METHOD_LINE.test(textOf($(element)));

const sectionStartOf = (
  $: CheerioAPI,
  { path, documentedPath, action }: QualysOperation
): Cheerio<AnyNode> | undefined => {
  // The method labels run into the path (`POST/api/...`), so only what follows the path is told.
  const pathsAt = [path, ...(documentedPath ? [documentedPath] : [])].map(
    (candidate) => new RegExp(`${escapeRegExp(candidate)}(?=\\?|\\s|$)`)
  );
  const start = $('p')
    .toArray()
    .find((element) => {
      if (!isMethodLine($, element)) {
        return false;
      }
      const text = textOf($(element));
      if (!pathsAt.some((pathAt) => pathAt.test(text))) {
        return false;
      }
      const named = /action=(\w+)/.exec(text)?.[1];
      return named === undefined || action === undefined || named === action;
    });
  return start ? $(start) : undefined;
};

// What follows a method line, up to the next one: the section of that version.
const sectionAfter = ($: CheerioAPI, start: Cheerio<AnyNode>): Cheerio<AnyNode> => {
  const following = start.nextAll().toArray();
  const end = following.findIndex((element) => isMethodLine($, element));
  return $(end < 0 ? following : following.slice(0, end));
};

const sampleShapesIn = ($: CheerioAPI, section: Cheerio<AnyNode>): XmlSampleShape[] =>
  section
    .find('pre')
    .addBack('pre')
    .toArray()
    .map((element) => $(element).text().trim())
    .filter((text) => text.startsWith('<'))
    .flatMap((text) => xmlSampleShapeOf(text) ?? []);

const responseSchemaOf = (
  { response }: QualysOperation,
  $: CheerioAPI,
  section: Cheerio<AnyNode>
): JsonSchema => {
  const shapes = sampleShapesIn($, section);
  const [first] = shapes;
  const sampled = first
    ? mergeSampleShapes(shapes.filter(({ rootName }) => rootName === first.rootName))
    : undefined;
  if (sampled) {
    return xmlSchemaOf(sampled);
  }
  // A page without an example of the answer says which DTD describes it.
  return /simple_return\.dtd/.test(section.text())
    ? xmlSchemaOf(simpleReturnShape(false))
    : { type: 'object' };
};

const toOperation = (
  operation: QualysOperation,
  $: CheerioAPI,
  section: Cheerio<AnyNode>,
  parameters: ReadonlyMap<string, DocumentedParameter>
) => {
  const { operationId, action, method, response, fileMediaTypes } = operation;
  const documented = [...parameters.values()].filter(({ name }) => name !== 'action');
  const inQuery = method === 'GET';
  const body = documented.filter(() => !inQuery);
  const requiredBody = body.filter(({ required }) => required).map(({ name }) => name);
  const failure = xmlSchemaOf(simpleReturnShape(true));
  const fileContent = Object.fromEntries(
    (fileMediaTypes ?? []).map((mediaType) => [mediaType, { schema: FILE_SCHEMAS[mediaType] }])
  );
  return {
    operationId,
    parameters: [
      // Qualys refuses an API request that does not name what it comes from.
      {
        name: 'X-Requested-With',
        in: 'header',
        required: true,
        schema: { type: 'string' },
      },
      ...(action
        ? [
            {
              name: 'action',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: [action] },
            },
          ]
        : []),
      ...(inQuery
        ? documented.map((parameter) => ({
            name: parameter.name,
            in: 'query',
            required: parameter.required,
            ...(parameter.description ? { description: parameter.description } : {}),
            schema: toSchema(parameter),
          }))
        : []),
    ],
    ...(body.length > 0
      ? {
          requestBody: {
            ...(requiredBody.length > 0 ? { required: true } : {}),
            content: {
              'application/x-www-form-urlencoded': {
                schema: {
                  type: 'object',
                  ...(requiredBody.length > 0 ? { required: requiredBody } : {}),
                  properties: Object.fromEntries(
                    body.map((parameter) => [parameter.name, toSchema(parameter)])
                  ),
                },
              },
            },
          },
        }
      : {}),
    responses: {
      '200': {
        description: 'OK',
        content:
          response === 'file'
            ? fileContent
            : { 'application/xml': { schema: responseSchemaOf(operation, $, section) } },
      },
      '400': { description: 'Qualys error', content: { 'application/xml': { schema: failure } } },
    },
  };
};

/**
 * Converts pages of the Qualys VM and PA API reference to an OpenAPI 3.0 document. A page is
 * converted with the operations `QUALYS_OPERATIONS` lists for it: each one's section gives the
 * parameters in its tables, or in the page of parameters it links to, and the XML answer in its
 * examples. The `action` query parameter, which picks the operation among those of a path, is
 * required with the operation's value, and the paths are written with it (`x-ms-paths`) so that
 * operations that share a method and a path stay apart. A GET operation's parameters are sent in
 * the query, a POST operation's in a form body, all as strings. The answer is inferred from the
 * examples: every value is text, an element under a list (`SCAN_LIST`, `IP_SET`) is a list, and
 * the other elements are lists only where an example repeats them, so a schema can be narrower
 * than the API and is corrected with an overlay. An operation whose page has no example is
 * answered with the SIMPLE_RETURN document its DTD describes, when it names that DTD. A page that
 * has no operations, or no section for one of its operations, is an error.
 */
export const convertQualysReference = ({
  pages,
  version = '1',
}: QualysReferenceOptions): OpenApiDocument => {
  const paths: Record<string, Record<string, unknown>> = {};
  const actionPaths: Record<string, Record<string, unknown>> = {};
  const pageByUrl = new Map(pages.map((page) => [page.url, page]));
  let converted = 0;

  for (const page of pages) {
    const operations = operationsOfPage(pageNameOf(page.url));
    if (operations.length === 0) {
      continue;
    }
    const $ = load(page.html);
    for (const operation of operations) {
      const start = sectionStartOf($, operation);
      if (!start) {
        throw new Error(
          `${page.url} has no section for ${operation.method} ${operation.path}` +
            `${operation.action ? `?action=${operation.action}` : ''}; has the reference changed?`
        );
      }
      const section = sectionAfter($, start);
      const linked = parameterPageHrefs(section.find('a[href]').addBack('a[href]')).flatMap(
        (href) => pageByUrl.get(new URL(href, page.url).href) ?? []
      );
      const parameters = mergeParameters([
        ...parametersIn($, section.find('table').addBack('table')),
        ...linked.flatMap(({ html }) => {
          const $linked = load(html);
          return parametersIn($linked, $linked('table'));
        }),
      ]);
      const methodKey = operation.method.toLowerCase();
      const target = operation.action ? actionPaths : paths;
      const key = operation.action
        ? `${operation.path}?action=${operation.action}`
        : operation.path;
      target[key] = {
        ...target[key],
        [methodKey]: toOperation(operation, $, section, parameters),
      };
      converted += 1;
    }
  }

  // A landing page served with a 200, or a layout change that breaks the selectors above, would
  // otherwise load as an API with no operations, and drift would report them all missing.
  if (converted === 0) {
    throw new Error(
      'No operations found in the Qualys API reference; are the pages those QUALYS_OPERATIONS names?'
    );
  }

  return {
    openapi: '3.0.3',
    info: { title: 'Qualys VM and PA API', version },
    servers: SERVERS,
    paths,
    ...(Object.keys(actionPaths).length > 0 ? { [MS_PATHS_EXTENSION]: actionPaths } : {}),
    components: { securitySchemes: { QualysBasic: { type: 'http', scheme: 'basic' } } },
    security: [{ QualysBasic: [] }],
  };
};
