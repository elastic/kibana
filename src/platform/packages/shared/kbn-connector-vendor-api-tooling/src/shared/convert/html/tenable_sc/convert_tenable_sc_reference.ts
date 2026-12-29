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
import { errorMessage } from '../../../../emulator/schema/error_message';
import { isRecord } from '../../../../emulator/schema/schema_walk';
import type { JsonSchema, OpenApiDocument } from '../../../../emulator/schema/types';
import { inferSchema, parseJson } from '../infer_schema';
import type { TenableScOperation } from './tenable_sc_operations';
import { TENABLE_SC_OPERATIONS } from './tenable_sc_operations';

export const TENABLE_SC_REFERENCE_FORMAT = 'tenable-sc-html';

export interface TenableScReferencePage {
  readonly url: string;
  readonly html: string;
}

export interface TenableScReferenceOptions {
  /** The pages of the operations to convert, as the vendor serves them. */
  readonly pages: readonly TenableScReferencePage[];
  /** `info.version`; the reference states none. */
  readonly version?: string;
}

/** The file name of a page's URL, which is what the operations name their page by. */
export const pageNameOf = (url: string): string => {
  const { pathname } = new URL(url);
  return decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1));
};

/** The operations the reference's page of this name documents. */
export const operationsOfPage = (name: string): readonly TenableScOperation[] =>
  TENABLE_SC_OPERATIONS.filter(({ page }) => page === name);

const METHOD = '(GET|POST|PATCH|DELETE)';
const TITLE_MARK = '§§TITLE ';
const METHOD_MARK = '§§METHOD ';

const SERVERS = [
  {
    // Every installation is on a host of its own, and the API is under /rest.
    url: 'https://{host}/rest',
    variables: { host: { default: 'tenablesc.example.com' } },
  },
];

// A number the API takes, which it also takes as numeric text, and the connector sends either.
const NUMBER_OR_TEXT: JsonSchema = { oneOf: [{ type: 'number' }, { type: 'string' }] };

// Every answer, a failure or not, is this envelope; `response` holds what the operation returns.
// Built per response: a schema shared by two responses would be one object, so an overlay on one
// would change the other, as a snapshot (JSON) no longer has the alias.
const envelopeProperties = (): Record<string, JsonSchema> => ({
  type: { type: 'string' },
  response: {},
  error_code: { type: 'integer' },
  error_msg: { type: 'string' },
  warnings: { type: 'array', items: {} },
  timestamp: { type: 'integer' },
});

const envelope = (): JsonSchema => ({ type: 'object', properties: envelopeProperties() });

const headingOf = ($: CheerioAPI, element: Parameters<CheerioAPI>[0]): string =>
  $(element).clone().find('style,script').remove().end().text().replace(/\s+/g, ' ').trim();

/**
 * The HTML of a path's section: from its heading to the next heading of another path. A page
 * lists a path twice where it takes `{id}` or `{uuid}`; those headings belong to one section.
 */
const sectionOf = ($: CheerioAPI, path: string): string | undefined => {
  const start = $('h3')
    .toArray()
    .find((heading) => headingOf($, heading) === path);
  if (!start) {
    return undefined;
  }
  const parts: string[] = [];
  for (const element of $(start).nextAll().toArray()) {
    if ('tagName' in element && element.tagName === 'h3') {
      const text = headingOf($, element);
      if (text.startsWith('/') && text.replace(/\{uuid\}/g, '{id}') !== path) {
        break;
      }
    }
    parts.push($.html(element));
  }
  return parts.join('\n');
};

/**
 * The section's text, a line per block, with marks where a method (in a panel, a table or a
 * bare heading) or a sub-heading starts.
 */
const textOf = (html: string): string => {
  const stripped = load(`<body>${html}</body>`);
  stripped('style, script').remove();
  const marked = (stripped('body').html() ?? '')
    .replace(
      new RegExp(
        `<(th|td)[^>]*>\\s*(?:<(?:p|strong|b|span|h[1-6])[^>]*>\\s*)*${METHOD}\\s*(?:</(?:p|strong|b|span|h[1-6])>\\s*)*</\\1>`,
        'gi'
      ),
      (_, __, method: string) => `\n${METHOD_MARK}${method.toUpperCase()}\n`
    )
    .replace(
      new RegExp(`<div class="panelHeader[^>]*>\\s*<b>\\s*${METHOD}\\s*</b>`, 'gi'),
      (_, method: string) => `\n${METHOD_MARK}${method.toUpperCase()}\n`
    )
    .replace(
      new RegExp(`<h[1-6][^>]*>\\s*${METHOD}\\s*</h[1-6]>`, 'gi'),
      (_, method: string) => `\n${METHOD_MARK}${method.toUpperCase()}\n`
    )
    .replace(/<h5[^>]*>/gi, `\n${TITLE_MARK}`)
    .replace(/<\/h5>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|pre|table|h\d)>/gi, '\n')
    .replace(/<(td|th)[^>]*>/gi, ' ');
  return load(`<body>${marked}</body>`)('body')
    .text()
    .replace(/\u00a0/g, ' ');
};

interface Subsection {
  readonly title: string;
  readonly lines: readonly string[];
}

interface Block {
  /** What comes before the first sub-heading. */
  readonly description: readonly string[];
  readonly subsections: readonly Subsection[];
}

const blockOf = (lines: readonly string[]): Block => {
  const description: string[] = [];
  const subsections: Array<{ title: string; lines: string[] }> = [];
  for (const line of lines) {
    if (line.startsWith(TITLE_MARK)) {
      subsections.push({ title: line.slice(TITLE_MARK.length).trim(), lines: [] });
    } else if (subsections.length > 0) {
      subsections[subsections.length - 1].lines.push(line);
    } else {
      description.push(line);
    }
  }
  return { description, subsections };
};

/** The lines of the method's part of the section; a section with no method marks is all of it. */
const blockOfMethod = (text: string, method: string): Block | undefined => {
  const lines = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  const byMethod = new Map<string, string[]>();
  const preamble: string[] = [];
  let current = preamble;
  for (const line of lines) {
    if (line.startsWith(METHOD_MARK)) {
      current = byMethod.get(line.slice(METHOD_MARK.length)) ?? [];
      byMethod.set(line.slice(METHOD_MARK.length), current);
    } else {
      current.push(line);
    }
  }
  if (byMethod.size === 0) {
    return blockOf(preamble);
  }
  const own = byMethod.get(method);
  return own ? blockOf(own) : undefined;
};

const depthChange = (line: string): number => {
  let change = 0;
  let quoted = false;
  for (const character of line) {
    if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && '{[('.includes(character)) {
      change += 1;
    } else if (!quoted && '}])'.includes(character)) {
      change -= 1;
    }
  }
  return change;
};

interface Entry {
  readonly key: string;
  value: string;
}

/**
 * The properties of the objects a page writes as a template (`"port" : <number> DEFAULT 1,`), which
 * is not JSON: only the properties of the outermost object are read, with what follows the name.
 */
const entriesOf = (lines: readonly string[]): Entry[] => {
  const entries: Entry[] = [];
  let depth = 0;
  let current: Entry | undefined;
  for (const line of lines) {
    const key = depth === 1 ? /^\s*"([A-Za-z_]\w*)"\s*:\s*(.*)$/.exec(line) : null;
    if (key) {
      current = { key: key[1], value: key[2] };
      entries.push(current);
    } else if (depth >= 1 && current) {
      current.value += ` ${line.trim()}`;
    }
    depth = Math.max(0, depth + depthChange(line));
    if (depth === 0) {
      current = undefined;
    }
  }
  return entries;
};

const schemaOfTemplate = (raw: string): JsonSchema => {
  const value = raw.replace(/\s+/g, ' ').trim();
  const head = value.split(/\bDEFAULT\b|\bOPTIONAL\b|\(/)[0].trim();
  if (head.startsWith('{')) {
    return { type: 'object' };
  }
  if (head.startsWith('[')) {
    return { type: 'array', items: {} };
  }
  const quoted = [...head.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const number = /<(number|integer)/.test(head);
  const text = /<string/.test(head);
  if (number && (text || quoted.length > 0)) {
    return {};
  }
  if (number) {
    return NUMBER_OR_TEXT;
  }
  if (/<boolean/.test(head)) {
    return { type: 'boolean' };
  }
  if (text) {
    return quoted.length > 0 ? { type: 'string', enum: quoted } : { type: 'string' };
  }
  const onlyLiterals = head.replace(/"[^"]*"|\||\s|\.\.\./g, '') === '';
  return quoted.length > 0 && onlyLiterals ? { type: 'string', enum: quoted } : {};
};

const isRequestSubsection = ({ title }: Subsection): boolean =>
  !/response|^fields? parameter|^allowed|^expand|^filter|^template|^methods/i.test(title);

/** A property the several templates of a request describe differently has no type. */
const propertiesOf = (block: Block): Record<string, JsonSchema> => {
  const seen = new Map<string, JsonSchema[]>();
  const answers = block.subsections.findIndex(({ title }) => /^example.*response/i.test(title));
  const requests = answers < 0 ? block.subsections : block.subsections.slice(0, answers);
  for (const subsection of requests.filter(isRequestSubsection)) {
    for (const { key, value } of entriesOf(subsection.lines)) {
      seen.set(key, [...(seen.get(key) ?? []), schemaOfTemplate(value)]);
    }
  }
  return Object.fromEntries(
    [...seen].map(([key, schemas]) => [
      key,
      schemas.every((schema) => JSON.stringify(schema) === JSON.stringify(schemas[0]))
        ? schemas[0]
        : {},
    ])
  );
};

/** The query parameters the block names: `?name=<value>`, `name=<value>` and `name <number>` lines. */
const queryNamesOf = (block: Block): string[] => {
  const names = new Set<string>();
  const lines = block.subsections
    .filter(({ title }) => !/response/i.test(title))
    .flatMap(({ lines: subsectionLines }) => subsectionLines);
  for (const line of lines) {
    for (const match of line.matchAll(/[?&]([A-Za-z]\w*)=/g)) {
      names.add(match[1]);
    }
    const listed = /^\s*([A-Za-z]\w*)\s*(?:=\s*<|<(?:number|string|boolean))/.exec(line);
    if (listed) {
      names.add(listed[1]);
    }
  }
  for (const { title } of block.subsections) {
    if (/^fields? parameter/i.test(title)) names.add('fields');
    if (/^expand parameter/i.test(title)) names.add('expand');
    if (/^filter parameters?\b/i.test(title)) names.add('filter');
  }
  return [...names];
};

// The examples are typed by hand: a comma or a colon is sometimes missing, and \`...\` stands for more.
const repairedJson = (text: string): string =>
  text
    .replace(/,?[ \t]*\.\.\.[ \t]*(,?)(?=[ \t]*\n|$)/g, '$1')
    .replace(/("(?:[^"\\]|\\.)*"|[\]}]|\d|true|false|null)([ \t]*\n\s*)(["{[])/g, '$1,$2$3')
    .replace(/("[A-Za-z_]\w*")\s*(?=[{[])/g, '$1 : ')
    .replace(/,(\s*[}\]])/g, '$1');

/**
 * What of an example that still isn't JSON (a bracket missing in the middle) comes before the
 * mistake, closed at the point where it went wrong.
 */
const salvagedJson = (text: string): unknown => {
  let failure: number | undefined;
  try {
    JSON.parse(text);
  } catch (error) {
    failure = Number(/position (\d+)/.exec(errorMessage(error))?.[1]);
  }
  if (failure === undefined || Number.isNaN(failure)) {
    return undefined;
  }
  const kept = text
    .slice(0, failure)
    .replace(/[\s,]+$/, '')
    .replace(/([{,])\s*"[^"]*"\s*:?$/, '$1')
    .replace(/,$/, '');
  const open: string[] = [];
  let quoted = false;
  for (let index = 0; index < kept.length; index += 1) {
    const character = kept[index];
    if (quoted) {
      if (character === '\\') index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{' || character === '[') {
      open.push(character === '{' ? '}' : ']');
    } else if (character === '}' || character === ']') {
      open.pop();
    }
  }
  return quoted ? undefined : parseJson(kept + open.reverse().join(''));
};

/** The JSON objects in the text, which are the examples a page gives of an answer. */
const jsonObjectsIn = (text: string): unknown[] => {
  const found: unknown[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '\\') index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"' && depth > 0) {
      quoted = true;
    } else if (character === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        const example = text.slice(start, index + 1);
        const repaired = repairedJson(example);
        const parsed = parseJson(example) ?? parseJson(repaired) ?? salvagedJson(repaired);
        if (parsed !== undefined) found.push(parsed);
      }
    }
  }
  if (depth > 0) {
    // A bracket missing in the example leaves its object open to the end of the text.
    const parsed = salvagedJson(repairedJson(text.slice(start)));
    if (parsed !== undefined) found.push(parsed);
  }
  return found;
};

// A success has `error_code` 0: the pages' examples all show it, and a connector reads anything
// else as a failure, which the 200 schema must not allow.
const successProperties = (): Record<string, JsonSchema> => ({
  ...envelopeProperties(),
  error_code: { type: 'integer', enum: [0] },
});

const responseSchemaOf = (block: Block): JsonSchema => {
  const first = block.subsections.findIndex(({ title }) => /^example.*response/i.test(title));
  const text =
    first < 0
      ? ''
      : block.subsections
          .slice(first)
          .flatMap(({ lines }) => lines)
          .join('\n');
  const examples = jsonObjectsIn(text).filter(
    (example) => isRecord(example) && ('response' in example || 'error_code' in example)
  );
  if (examples.length === 0) {
    return { type: 'object', properties: successProperties() };
  }
  // An example cut short by a mistake still answers with the envelope's other properties.
  const inferred = inferSchema(...examples);
  const success = successProperties();
  return {
    ...inferred,
    properties: {
      ...success,
      ...(inferred.properties as Record<string, JsonSchema>),
      error_code: success.error_code,
    },
  };
};

const queryParameterOf = (name: string, schema: JsonSchema | undefined) => ({
  name,
  in: 'query',
  required: false,
  schema: schema?.enum ? schema : { type: 'string' },
});

const toOperation = (operation: TenableScOperation, block: Block) => {
  const { operationId, method, path } = operation;
  const properties = propertiesOf(block);
  const inBody = method === 'POST' || method === 'PATCH';
  const queryNames = [
    ...new Set([...queryNamesOf(block), ...(inBody ? [] : Object.keys(properties))]),
  ];
  const description = block.description
    .map((line) => line.replace(/^\s*\|\s*/, '').trim())
    .filter((line) => line !== '')
    .join(' ')
    .slice(0, 400);
  return {
    operationId,
    ...(description ? { description } : {}),
    parameters: [
      ...[...path.matchAll(/\{(\w+)\}/g)].map((match) => ({
        name: match[1],
        in: 'path',
        required: true,
        schema: { type: 'string' },
      })),
      ...queryNames.map((name) => queryParameterOf(name, properties[name])),
    ],
    ...(inBody && Object.keys(properties).length > 0
      ? {
          requestBody: {
            content: { 'application/json': { schema: { type: 'object', properties } } },
          },
        }
      : {}),
    responses: {
      '200': {
        description: 'OK',
        content: { 'application/json': { schema: responseSchemaOf(block) } },
      },
      default: {
        description: 'Tenable Security Center error',
        content: { 'application/json': { schema: envelope() } },
      },
    },
  };
};

/**
 * Converts pages of the Tenable Security Center API reference to an OpenAPI 3.0 document. A page
 * is converted with the operations `TENABLE_SC_OPERATIONS` lists for it: each one's section gives
 * the description, the query parameters (the `fields`, `expand` and `filter` parameters its
 * sub-headings introduce, and those its text names), the properties of the JSON request, and
 * the answer, inferred from the examples. The pages write requests as templates, not as schemas:
 * a property is typed only where its template is clear, a number is also taken as text, and none
 * is required, so a schema can be looser than the API and is corrected with an overlay. A page
 * that has no operations, or no section for one of its operations, is an error.
 */
export const convertTenableScReference = ({
  pages,
  version = '1',
}: TenableScReferenceOptions): OpenApiDocument => {
  const paths: Record<string, Record<string, unknown>> = {};
  let converted = 0;
  for (const page of pages) {
    const operations = operationsOfPage(pageNameOf(page.url));
    if (operations.length === 0) {
      continue;
    }
    const $ = load(page.html);
    for (const operation of operations) {
      const section = sectionOf($, operation.path);
      const block = section ? blockOfMethod(textOf(section), operation.method) : undefined;
      if (!block) {
        throw new Error(
          `${page.url} has no section for ${operation.method} ${operation.path}; has the reference changed?`
        );
      }
      paths[operation.path] = {
        ...paths[operation.path],
        [operation.method.toLowerCase()]: toOperation(operation, block),
      };
      converted += 1;
    }
  }
  // A landing page served with a 200, or a layout change that breaks the selectors above, would
  // otherwise load as an API with no operations, and drift would report them all missing.
  if (converted === 0) {
    throw new Error(
      'No operations found in the Tenable Security Center API reference; are the pages those TENABLE_SC_OPERATIONS names?'
    );
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Tenable Security Center API', version },
    servers: SERVERS,
    paths,
    components: {
      securitySchemes: { ApiKey: { type: 'apiKey', in: 'header', name: 'x-apikey' } },
    },
    security: [{ ApiKey: [] }],
  };
};
