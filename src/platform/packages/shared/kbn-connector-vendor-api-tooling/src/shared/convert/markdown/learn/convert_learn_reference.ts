/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toOperationKey } from '../../../../emulator/contract/operation_schemas';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { inferSchema } from '../../html/infer_schema';
import type {
  LearnEntity,
  LearnOperation,
  LearnReference,
  LearnResponse,
} from './learn_references';
import { LEARN_REFERENCES } from './learn_references';
import type { LearnTypeContext } from './learn_schema';
import {
  camelCaseOf,
  isRequired,
  linkTargetsOf,
  lowerLeadingCapitals,
  plainTextOf,
  readJsonExample,
  schemaOfLearnType,
} from './learn_schema';
import type { LearnHeading, LearnPage, LineRange, MarkdownTable } from './read_learn_page';
import {
  codeBlocksIn,
  headingsIn,
  ownLinesOf,
  readLearnPage,
  sectionOf,
  tablesIn,
  textIn,
} from './read_learn_page';

export const LEARN_REFERENCE_FORMAT = 'learn-markdown';

export interface LearnReferencePage {
  /** The page's path relative to the reference's folder, such as `get-machines`. */
  readonly name: string;
  /** The page as Learn serves it to `Accept: text/markdown`. */
  readonly markdown: string;
}

export interface LearnReferenceOptions {
  readonly reference: LearnReference;
  /** The pages of the operations to convert, and the entity pages they use. */
  readonly pages: readonly LearnReferencePage[];
}

const LOCALE = /^\/[a-z]{2}-[a-z]{2}\//i;

/** The reference whose folder a URL is, or is in, such as `…/en-us/defender-endpoint/api/`. */
export const learnReferenceOf = (url: string): LearnReference => {
  const { hostname, pathname } = new URL(url);
  const folder = pathname.replace(LOCALE, '');
  const reference =
    hostname === 'learn.microsoft.com'
      ? LEARN_REFERENCES.find((candidate) => folder.startsWith(candidate.folder))
      : undefined;
  if (!reference) {
    throw new Error(
      `${url} is not the folder of a Microsoft Learn reference LEARN_REFERENCES lists (${LEARN_REFERENCES.map(
        ({ folder: known }) => `learn.microsoft.com/<locale>/${known}`
      ).join(', ')})`
    );
  }
  return reference;
};

/** The operations of a reference that a page documents. */
export const operationsOfPage = (
  reference: LearnReference,
  name: string
): readonly LearnOperation[] => reference.operations.filter(({ page }) => page === name);

const entitiesByPageOf = (reference: LearnReference): Map<string, string> =>
  new Map(Object.entries(reference.entities).map(([name, { page }]) => [page, name]));

/**
 * The entity pages that converting these operation pages needs: those the operations answer with,
 * and those their pages link to, such as a request body's `List<[Indicator](ti-indicator)>`.
 */
export const entityPagesOf = (
  reference: LearnReference,
  pages: readonly LearnReferencePage[]
): string[] => {
  const entityPages = new Set(Object.values(reference.entities).map(({ page }) => page));
  const needed = new Set<string>();
  for (const { name, markdown } of pages) {
    for (const { response } of operationsOfPage(reference, name)) {
      if ('entity' in response) {
        needed.add(reference.entities[response.entity].page);
      }
    }
    for (const target of linkTargetsOf(markdown)) {
      if (entityPages.has(target)) {
        needed.add(target);
      }
    }
  }
  return [...needed].sort();
};

interface DocumentedRequest {
  readonly method: string;
  readonly path: string;
  readonly heading: LearnHeading;
}

const METHOD_LINE = /^(get|post|put|patch|delete)\b:?\s+(\S.*)$/i;

/**
 * The path of an "HTTP request" line, normalized: the host left out (the pages give full URLs or
 * bare `/api/...` paths), the `/api` prefix in lowercase (one page writes `/API`), and each
 * placeholder in camelCase, whether written `{id}`, `{machine action id}` or `<machineactionid>`.
 */
export const normalizeLearnPath = (target: string): string =>
  target
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/\?.*$/, '')
    .replace(/^\/api(?=\/|$)/i, '/api')
    .replace(/\{([^{}]+)\}|<([^<>]+)>/g, (_, braced?: string, angled?: string) => {
      return `{${camelCaseOf(braced ?? angled ?? '')}}`;
    })
    .replace(/\s+/g, '');

/** The requests a code block gives, with a placeholder that wraps onto the next line joined. */
const requestsIn = (block: readonly string[]): Array<{ method: string; path: string }> => {
  const lines: string[] = [];
  for (const line of block) {
    const previous = lines[lines.length - 1];
    const open =
      previous !== undefined &&
      (previous.match(/\{/g) ?? []).length > (previous.match(/\}/g) ?? []).length;
    if (open) {
      lines[lines.length - 1] = `${previous} ${line.trim()}`;
    } else {
      lines.push(line.trim());
    }
  }
  return lines.flatMap((line) => {
    const match = METHOD_LINE.exec(line.replace(/^URL:\s*/i, ''));
    return match ? [{ method: match[1].toLowerCase(), path: normalizeLearnPath(match[2]) }] : [];
  });
};

/** The requests a page documents under its "HTTP request" headings. */
const documentedRequestsOf = (page: LearnPage): DocumentedRequest[] =>
  headingsIn(page, { start: 0, end: page.lines.length }, /HTTP request/i).flatMap((heading) => {
    const [block = []] = codeBlocksIn(page, ownLinesOf(page, heading));
    return requestsIn(block).map((request) => ({ ...request, heading }));
  });

/**
 * The part of the page about one request: the whole page, or where the page documents several
 * methods in numbered `##` sections (`## 1 Export health reporting (JSON response)`), the section
 * its "HTTP request" heading is in.
 */
const scopeOf = (page: LearnPage, { heading }: DocumentedRequest): LineRange => {
  const enclosing = [...page.headings]
    .reverse()
    .find(({ line, level }) => line < heading.line && level === 2);
  return heading.level > 2 && enclosing
    ? sectionOf(page, enclosing)
    : { start: 0, end: page.lines.length };
};

const firstTable = (
  page: LearnPage,
  range: LineRange,
  firstColumn: RegExp
): MarkdownTable | undefined =>
  tablesIn(page, range).find(({ header: [first = ''] }) => firstColumn.test(plainTextOf(first)));

const typeColumnOf = ({ header }: MarkdownTable): number =>
  header.findIndex((cell) => /type/i.test(cell));

const descriptionColumnOf = ({ header }: MarkdownTable): number =>
  header.findIndex((cell) => /description/i.test(cell));

interface Field {
  readonly name: string;
  readonly schema: JsonSchema;
  readonly required: boolean;
}

const FIELD_NAME = /^[A-Za-z_@$][\w.@$-]*$/;

/** The fields of a `Name | Type | Description` table; rows whose name isn't one are skipped. */
const fieldsOf = (
  table: MarkdownTable,
  context: LearnTypeContext,
  rename: (name: string) => string = (name) => name
): Field[] => {
  const typeColumn = typeColumnOf(table);
  const descriptionColumn = descriptionColumnOf(table);
  return table.rows.flatMap((row) => {
    const name = plainTextOf(row[0] ?? '');
    if (!FIELD_NAME.test(name) || typeColumn === -1) {
      return [];
    }
    const description = descriptionColumn === -1 ? '' : (row[descriptionColumn] ?? '');
    return [
      {
        name: rename(name),
        schema: schemaOfLearnType(row[typeColumn] ?? '', description, context),
        required: isRequired(description),
      },
    ];
  });
};

const objectOf = (fields: readonly Field[], { withRequired = true } = {}): JsonSchema => {
  const required = withRequired
    ? fields.filter((field) => field.required).map(({ name }) => name)
    : [];
  return {
    type: 'object',
    properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])),
    ...(required.length > 0 ? { required } : {}),
  };
};

/** The component schema of an entity, from the `Property | Type | Description` table of its page. */
const entitySchemaOf = (
  name: string,
  { page: pageName, section }: LearnEntity,
  pages: ReadonlyMap<string, LearnPage>,
  context: LearnTypeContext
): JsonSchema => {
  const page = pages.get(pageName);
  if (!page) {
    throw new Error(`The entity ${name} needs its page ${pageName}, which wasn't fetched`);
  }
  const heading =
    section === undefined
      ? undefined
      : page.headings.find(({ title }) => title.toLowerCase() === section.toLowerCase());
  if (section !== undefined && !heading) {
    throw new Error(`${pageName} has no section "${section}" for ${name}; has the page changed?`);
  }
  const range = heading ? sectionOf(page, heading) : { start: 0, end: page.lines.length };
  const table = firstTable(page, range, /^property/i);
  if (!table || typeColumnOf(table) === -1) {
    throw new Error(`${pageName} has no Property | Type table for ${name}; has the page changed?`);
  }
  // Entity pages write some properties in Pascal case (`ID`, `Name`), which JSON spells in camel case.
  return objectOf(fieldsOf(table, context, lowerLeadingCapitals), { withRequired: false });
};

const REF = (entity: string): JsonSchema => ({ $ref: `#/components/schemas/${entity}` });

/** The `{ value: [...] }` envelope OData answers a collection with. */
const collectionOf = (items: JsonSchema): JsonSchema => ({
  type: 'object',
  properties: {
    '@odata.context': { type: 'string' },
    value: { type: 'array', items },
  },
});

const exampleSchemaOf = (page: LearnPage, scope: LineRange, pageName: string): JsonSchema => {
  const [examples] = headingsIn(page, scope, /^examples?\b/i);
  const responses = examples
    ? headingsIn(page, { start: examples.line, end: scope.end }, /^response( example)?$/i)
    : [];
  for (const heading of responses) {
    for (const block of codeBlocksIn(page, ownLinesOf(page, heading))) {
      const example = readJsonExample(block);
      if (example !== undefined) {
        return inferSchema(example);
      }
    }
  }
  throw new Error(`${pageName} has no response example that reads as JSON; has the page changed?`);
};

const successStatusOf = (page: LearnPage, scope: LineRange): string => {
  const [response] = headingsIn(page, scope, /^response$/i);
  const status = response ? /\b(20[0-6])\b/.exec(textIn(page, ownLinesOf(page, response))) : null;
  return status?.[1] ?? '200';
};

const responseSchemaOf = (
  response: LearnResponse,
  page: LearnPage,
  scope: LineRange,
  pageName: string
): JsonSchema | undefined => {
  if ('empty' in response) {
    return undefined;
  }
  if ('example' in response) {
    return exampleSchemaOf(page, scope, pageName);
  }
  return response.collection ? collectionOf(REF(response.entity)) : REF(response.entity);
};

const ODATA = /OData supported operators|Supports \[?OData/i;
// One page writes `$stop` for `$top`.
const TOP_MAXIMUM = /`\$s?top`[^\n]*?max(?:imum)? value of ([\d,]+)/i;

/** `$filter`, `$top` and `$skip`, for an operation whose page says it supports OData queries. */
const odataParametersOf = (page: LearnPage, scope: LineRange): Array<Record<string, unknown>> => {
  const text = textIn(page, scope);
  if (!ODATA.test(text)) {
    return [];
  }
  const maximum = TOP_MAXIMUM.exec(text)?.[1];
  return [
    { name: '$filter', in: 'query', schema: { type: 'string' } },
    {
      name: '$top',
      in: 'query',
      schema: {
        type: 'integer',
        minimum: 0,
        ...(maximum ? { maximum: Number(maximum.replace(/,/g, '')) } : {}),
      },
    },
    { name: '$skip', in: 'query', schema: { type: 'integer', minimum: 0 } },
  ];
};

const parametersOf = (
  operation: LearnOperation,
  page: LearnPage,
  scope: LineRange,
  context: LearnTypeContext
): Array<Record<string, unknown>> => {
  const [uriHeading] = headingsIn(page, scope, /^(request )?(uri|query) parameters$/i);
  const uriTable = uriHeading
    ? firstTable(page, ownLinesOf(page, uriHeading), /^(name|parameter)/i)
    : undefined;
  const uriFields = uriTable ? fieldsOf(uriTable, context) : [];
  const pathNames = [...operation.path.matchAll(/\{([^{}]+)\}/g)].map(([, name]) => name);
  return [
    ...pathNames.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: uriFields.find((field) => field.name === name)?.schema ?? { type: 'string' },
    })),
    ...uriFields
      .filter(({ name }) => !pathNames.includes(name))
      .map(({ name, schema, required }) => ({ name, in: 'query', required, schema })),
    ...odataParametersOf(page, scope),
  ];
};

const requestBodyOf = (
  page: LearnPage,
  scope: LineRange,
  context: LearnTypeContext
): Record<string, unknown> | undefined => {
  const [bodyHeading] = headingsIn(page, scope, /^request body$/i);
  const table = bodyHeading
    ? firstTable(page, ownLinesOf(page, bodyHeading), /^(parameter|name|property)/i)
    : undefined;
  if (!table) {
    return undefined;
  }
  return {
    required: true,
    content: { 'application/json': { schema: objectOf(fieldsOf(table, context)) } },
  };
};

const titleOf = (markdown: string): string | undefined =>
  /^#\s+(.+?)\s*$/m.exec(markdown)?.[1]?.replace(/\s+-\s+Microsoft [^-]+$/, '');

const operationIdOf = ({ page, method, path }: LearnOperation, reference: LearnReference) => {
  const onPage = operationsOfPage(reference, page);
  const base = camelCaseOf(page);
  return onPage.length === 1 ? base : `${base}${camelCaseOf(`${method} ${path}`)}`;
};

const toOperation = (
  reference: LearnReference,
  operation: LearnOperation,
  markdown: string,
  page: LearnPage,
  scope: LineRange,
  context: LearnTypeContext
): Record<string, unknown> => {
  const status = successStatusOf(page, scope);
  const schema = responseSchemaOf(operation.response, page, scope, operation.page);
  const requestBody = requestBodyOf(page, scope, context);
  const summary = titleOf(markdown);
  return {
    operationId: operationIdOf(operation, reference),
    ...(summary ? { summary } : {}),
    parameters: parametersOf(operation, page, scope, context),
    ...(requestBody ? { requestBody } : {}),
    responses: {
      [status]: {
        description: 'Success',
        ...(schema ? { content: { 'application/json': { schema } } } : {}),
      },
      ...(reference.errorSchema
        ? {
            default: {
              description: 'Error',
              content: { 'application/json': { schema: reference.errorSchema } },
            },
          }
        : {}),
    },
  };
};

const looksLikeHtml = (text: string): boolean => /^\s*(<!doctype html|<html)/i.test(text);

/**
 * Converts pages of a Microsoft Learn API reference, as Learn serves them to `Accept:
 * text/markdown`, to an OpenAPI 3.0 document. `LEARN_REFERENCES` lists each reference's operations
 * with the page that documents them. Each operation's method and path are read from its page's
 * "HTTP request" block, normalized, and must be the ones listed, or the page has changed. Path and
 * query parameters come from its URI parameters table and, where the page says it supports OData
 * queries, `$filter`, `$top` (with the maximum it states) and `$skip`; the request body from its
 * `Parameter | Type | Description` table; the success status from its "Response" section. The
 * answer is the entity or collection of entities the operation lists, read from the entity's
 * `Property | Type | Description` table, or for an answer no entity page describes, the page's
 * response example. Learn's type names become JSON Schema types, a `**Required**` field is required,
 * and "Possible values are" lists make a string an enum. The reference supplies what the pages
 * leave out: its servers, a bearer token, and the error every operation can answer with.
 */
export const convertLearnReference = ({
  reference,
  pages,
}: LearnReferenceOptions): OpenApiDocument => {
  const read = new Map(
    pages.map(({ name, markdown }) => {
      if (looksLikeHtml(markdown)) {
        throw new Error(`${name} was served as HTML, not Markdown; request it as text/markdown`);
      }
      return [name, readLearnPage(markdown)];
    })
  );
  const context: LearnTypeContext = { entitiesByPage: entitiesByPageOf(reference) };
  const paths: Record<string, Record<string, unknown>> = {};
  const usedEntities = new Set<string>();
  let converted = 0;

  for (const { name, markdown } of pages) {
    const operations = operationsOfPage(reference, name);
    const page = read.get(name);
    if (operations.length === 0 || !page) {
      continue;
    }
    const documented = documentedRequestsOf(page);
    for (const operation of operations) {
      const request = documented.find(
        ({ method, path }) => method === operation.method && path === operation.path
      );
      if (!request) {
        throw new Error(
          `${name} documents no ${toOperationKey(operation)}, only ${
            documented.map(toOperationKey).join(', ') || 'no request'
          }; has the reference changed?`
        );
      }
      paths[operation.path] = {
        ...paths[operation.path],
        [operation.method]: toOperation(
          reference,
          operation,
          markdown,
          page,
          scopeOf(page, request),
          context
        ),
      };
      converted += 1;
    }
  }

  if (converted === 0) {
    throw new Error(
      `No operations found in the ${reference.title} reference; are the pages those LEARN_REFERENCES lists?`
    );
  }

  // Only the entities the converted operations reference, directly or through another entity.
  const schemas: Record<string, JsonSchema> = {};
  const pending = [...JSON.stringify(paths).matchAll(/#\/components\/schemas\/(\w+)/g)].map(
    ([, entity]) => entity
  );
  while (pending.length > 0) {
    const entity = pending.pop() ?? '';
    if (usedEntities.has(entity)) {
      continue;
    }
    usedEntities.add(entity);
    const definition = reference.entities[entity];
    if (!definition) {
      throw new Error(`LEARN_REFERENCES names no entity ${entity} for ${reference.title}`);
    }
    schemas[entity] = entitySchemaOf(entity, definition, read, context);
    pending.push(
      ...[...JSON.stringify(schemas[entity]).matchAll(/#\/components\/schemas\/(\w+)/g)].map(
        ([, name]) => name
      )
    );
  }

  return {
    openapi: '3.0.3',
    info: { title: reference.title, version: reference.version },
    servers: reference.servers.map((url) => ({ url })),
    paths,
    components: {
      ...(Object.keys(schemas).length > 0 ? { schemas } : {}),
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    },
    security: [{ bearer: [] }],
  };
};
