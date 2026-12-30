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
import type { JsonSchema } from '../../../../emulator/schema/types';
import type {
  OpenRpcContentDescriptor,
  OpenRpcDocument,
  OpenRpcMethod,
} from '../../../../emulator/protocols/jsonrpc/openrpc';

/** A fetched page of Zabbix's API reference, such as `.../reference/host/get`. */
export interface ZabbixReferencePage {
  readonly url: string;
  readonly html: string;
}

export interface ConvertZabbixReferenceOptions {
  /** The method pages, such as `host/get`. */
  readonly methods: readonly ZabbixReferencePage[];
  /** The object pages of the methods' APIs, such as `host/object`. */
  readonly objects: readonly ZabbixReferencePage[];
}

/** A row of a `Parameter` or `Property` table. */
interface FieldRow {
  readonly name: string;
  readonly type: string;
  readonly lines: readonly string[];
  /** Unconditional behaviors, such as `required` or `read-only`; conditional ones are left out. */
  readonly behaviors: ReadonlySet<string>;
  /** The `api/object#anchor` the description's first line links to, naming the value's object. */
  readonly linked?: string;
}

interface ObjectPage {
  /** The API's own object, such as the host object of `host/object`. */
  readonly main: readonly FieldRow[];
  /** Every table, by its heading's anchor, such as `time-period`. */
  readonly tables: ReadonlyMap<string, readonly FieldRow[]>;
}

type Direction = 'params' | 'result';
/** Which properties of an object a `create` or `update` method takes. */
type WriteMode = 'create' | 'update';

const UNCONDITIONAL_BEHAVIORS = new Set([
  'required',
  'required for create operations',
  'required for update operations',
  'read-only',
  'write-only',
  'constant',
]);

const normalize = (text: string): string => text.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

// The `api` of a reference URL such as `.../reference/host/get`.
export const zabbixApiOf = (url: string): string => {
  const [api] = new URL(url).pathname.split('/reference/')[1]?.split('/') ?? [];
  if (!api) {
    throw new Error(
      `${url} is not a page of the Zabbix API reference: .../reference/<api>/<method>`
    );
  }
  return api;
};

const linesOf = ($: CheerioAPI, cell: Cheerio<AnyNode>): string[] =>
  (cell.html() ?? '')
    .split(/<br\s*\/?>/i)
    .map((part) => normalize(load(`<div>${part}</div>`)('div').text()))
    .filter((line) => line !== '');

const behaviorsOf = (lines: readonly string[]): Set<string> => {
  const start = lines.findIndex((line) => /behavior:$/.test(line));
  return new Set(
    start === -1
      ? []
      : lines
          .slice(start + 1)
          .filter((line) => line.startsWith('- '))
          .map((line) => line.slice(2).replace(/\.$/, '').trim())
          .filter((behavior) => UNCONDITIONAL_BEHAVIORS.has(behavior))
  );
};

const linkedObjectOf = (cell: Cheerio<AnyNode>): string | undefined => {
  const [firstLine] = (cell.html() ?? '').split(/<br\s*\/?>/i);
  const href = load(`<div>${firstLine}</div>`)('a[href]').first().attr('href') ?? '';
  return /\/reference\/([a-z_]+\/object#[a-z0-9-]+)$/.exec(href)?.[1];
};

// Reads a table whose columns include a name (`Parameter` or `Property`), `Type` and `Description`.
// The common get parameters share one description cell, so their rows have only a name and type.
const readTable = ($: CheerioAPI, table: Cheerio<AnyNode>): FieldRow[] => {
  const headers = table
    .find('thead th')
    .toArray()
    .map((th) => normalize($(th).text()));
  const nameAt = headers.findIndex((header) => header === 'Parameter' || header === 'Property');
  const typeAt = headers.indexOf('Type');
  if (nameAt === -1 || typeAt === -1) {
    return [];
  }
  const descriptionAt = headers.indexOf('Description');
  return table
    .find('tbody tr')
    .toArray()
    .flatMap((tr): FieldRow[] => {
      const cells = $(tr).children('td');
      const name = normalize(cells.eq(nameAt).text());
      const type = normalize(cells.eq(typeAt).text());
      if (!/^\w+$/.test(name) || type === '') {
        return [];
      }
      const description = descriptionAt === -1 ? undefined : cells.eq(descriptionAt);
      const lines = description?.length ? linesOf($, description) : [];
      const linked = description?.length ? linkedObjectOf(description) : undefined;
      return [{ name, type, lines, behaviors: behaviorsOf(lines), ...(linked ? { linked } : {}) }];
    });
};

// The tables between a heading and the next heading of its level or above.
const tablesAfter = ($: CheerioAPI, heading: Cheerio<AnyNode>): Cheerio<AnyNode> => {
  const section = heading.nextUntil('h1, h2, h3');
  return section.filter('table').add(section.find('table'));
};

const comparable = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');

const readObjectPage = ({ url, html }: ZabbixReferencePage): ObjectPage => {
  const $ = load(html);
  const api = zabbixApiOf(url);
  const tables = new Map<string, FieldRow[]>();
  let main: FieldRow[] | undefined;
  $('h3[id]').each((_, element) => {
    const heading = $(element);
    const rows = tablesAfter($, heading)
      .toArray()
      .flatMap((table) => readTable($, $(table)));
    if (rows.length === 0) {
      return;
    }
    tables.set(heading.attr('id') ?? '', rows);
    if (main === undefined && comparable(heading.text()) === comparable(api)) {
      main = rows;
    }
  });
  if (tables.size === 0) {
    throw new Error(`${url} has no property tables`);
  }
  // An API with several objects and none of its own name, such as history's float, integer, string,
  // text and log history, returns any of them.
  const union = new Map<string, FieldRow>();
  for (const row of [...tables.values()].flat()) {
    union.set(row.name, union.get(row.name) ?? row);
  }
  return { main: main ?? [...union.values()], tables };
};

const withArray = (schema: JsonSchema): JsonSchema => {
  const { type } = schema;
  if (type === undefined) {
    return schema;
  }
  return { ...schema, type: [...(Array.isArray(type) ? type : [type]), 'array'], items: schema };
};

// Zabbix's data types, from its reference commentary. Requests may send numbers as numeric strings,
// and results return them as strings.
const scalarSchema = (type: string, direction: Direction): JsonSchema => {
  const result = direction === 'result';
  switch (type) {
    case 'ID':
      return result ? { type: 'string', pattern: '^[0-9]+$' } : { type: ['string', 'integer'] };
    case 'integer':
    case 'timestamp':
      return result ? { type: 'string', pattern: '^-?[0-9]+$' } : { type: ['integer', 'string'] };
    case 'float':
      return result
        ? { type: 'string', pattern: '^-?[0-9]+(\\.[0-9]+)?([eE][-+]?[0-9]+)?$' }
        : { type: ['number', 'string'] };
    case 'boolean':
      return { type: 'boolean' };
    case 'string':
    case 'text':
      return { type: 'string' };
    case 'object':
      return { type: 'object' };
    case 'array':
      return { type: 'array' };
    // Selects the properties returned: `extend`, `count`, or an array of property names.
    case 'query':
      return { type: ['string', 'array'], items: { type: 'string' } };
    // Its presence alone counts, whatever its value.
    case 'flag':
    default:
      return {};
  }
};

interface SchemaContext {
  readonly objects: ReadonlyMap<string, ObjectPage>;
  readonly direction: Direction;
}

const isRequired = (behaviors: ReadonlySet<string>, mode: WriteMode | undefined): boolean =>
  mode === 'update'
    ? behaviors.has('required for update operations')
    : behaviors.has('required') ||
      (mode === 'create' && behaviors.has('required for create operations'));

interface ObjectFields {
  readonly properties: Record<string, JsonSchema>;
  readonly required: readonly string[];
}

// The properties of an object a method takes or returns. Results select what they return, so
// none is required there.
const objectFields = (
  rows: readonly FieldRow[],
  context: SchemaContext,
  mode?: WriteMode
): ObjectFields => {
  const { direction } = context;
  const kept = rows.filter(({ behaviors }) => {
    if (direction === 'result' || mode === undefined) {
      return true;
    }
    if (mode === 'update' && behaviors.has('constant')) {
      return false;
    }
    return (
      !behaviors.has('read-only') ||
      (mode === 'update' && behaviors.has('required for update operations'))
    );
  });
  return {
    properties: Object.fromEntries(kept.map((row) => [row.name, fieldSchema(row, context)])),
    required:
      direction === 'result'
        ? []
        : kept.filter(({ behaviors }) => isRequired(behaviors, mode)).map(({ name }) => name),
  };
};

const objectSchema = (
  rows: readonly FieldRow[],
  context: SchemaContext,
  mode?: WriteMode
): JsonSchema => {
  const { properties, required } = objectFields(rows, context, mode);
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required: [...required] } : {}),
  };
};

const linkedRows = (
  linked: string | undefined,
  objects: ReadonlyMap<string, ObjectPage>
): readonly FieldRow[] | undefined => {
  const [api, anchor] = linked?.split('/object#') ?? [];
  return api === undefined || anchor === undefined
    ? undefined
    : objects.get(api)?.tables.get(anchor);
};

function fieldSchema(row: FieldRow, context: SchemaContext): JsonSchema {
  const { type, lines, linked } = row;
  const [base, list] = type.split('/');
  const isList = list === 'array' || base === 'array';
  // Objects passed by reference, such as maintenance hosts: "must have only the hostid property".
  const onlyProperty = lines
    .map((line) => /must have only the (\w+) property/.exec(line)?.[1])
    .find(Boolean);
  const rows = linkedRows(linked, context.objects);
  const item: JsonSchema | undefined =
    onlyProperty !== undefined
      ? {
          type: 'object',
          properties: { [onlyProperty]: scalarSchema('ID', context.direction) },
          required: [onlyProperty],
          additionalProperties: false,
        }
      : rows !== undefined && (base === 'object' || base === 'array')
        ? objectSchema(rows, context)
        : undefined;
  if (base === 'array') {
    return item ? { type: 'array', items: item } : { type: 'array' };
  }
  const scalar = item ?? scalarSchema(base, context.direction);
  if (!isList) {
    return scalar;
  }
  // Results return lists; requests take one value or a list of them.
  return context.direction === 'result' ? { type: 'array', items: scalar } : withArray(scalar);
}

const SIGNATURE = /^(\S+) ([\w.]+)\((\S+) (\w+)\)$/;

const convertMethod = (
  { url, html }: ZabbixReferencePage,
  objects: ReadonlyMap<string, ObjectPage>
): OpenRpcMethod => {
  const $ = load(html);
  const name = normalize($('h1[id]').first().text());
  const signature = SIGNATURE.exec(normalize($('#description').nextAll('p').first().text()));
  if (!signature || signature[2] !== name) {
    throw new Error(`${url} has no signature such as "integer/array host.get(object parameters)"`);
  }
  const [, returnType, , paramType, paramName] = signature;
  const api = zabbixApiOf(url);
  const object = objects.get(api);
  if (!object) {
    throw new Error(`${name} needs ${api}/object, which wasn't fetched`);
  }
  const verb = name.split('.')[1];
  const parametersSection = $('#parameters').nextUntil('#return-values');
  const intro = parametersSection
    .filter('p')
    .toArray()
    .map((p) => normalize($(p).text()))
    .join(' ');
  const params = (direction: Direction) => ({ objects, direction });

  const method = ((): Omit<OpenRpcMethod, 'result'> => {
    if (paramType === 'array') {
      const items = /\bIDs\b/.test(intro) ? scalarSchema('ID', 'params') : {};
      return {
        name,
        params: [{ name: paramName, schema: { type: 'array', items }, required: true }],
        'x-params-value': true,
      };
    }
    const rows = parametersSection
      .find('table')
      .add(parametersSection.filter('table'))
      .toArray()
      .flatMap((table) => readTable($, $(table)));
    const mode: WriteMode | undefined = verb === 'create' || verb === 'update' ? verb : undefined;
    const standard: ObjectFields =
      mode !== undefined || /standard \w+ properties/.test(intro)
        ? objectFields(object.main, params('params'), mode ?? 'create')
        : { properties: {}, required: [] };
    // "The hostid property must be defined for each host".
    const definedId = /The (\w+) property must be defined/.exec(intro)?.[1];
    const required = new Set([
      ...standard.required,
      ...rows.filter(({ behaviors }) => behaviors.has('required')).map((row) => row.name),
      ...(definedId ? [definedId] : []),
    ]);
    const descriptors = new Map<string, OpenRpcContentDescriptor>();
    for (const [property, schema] of Object.entries(standard.properties)) {
      descriptors.set(property, { name: property, schema });
    }
    for (const row of rows) {
      descriptors.set(row.name, { name: row.name, schema: fieldSchema(row, params('params')) });
    }
    return {
      name,
      params: [...descriptors.values()].map((descriptor) =>
        required.has(descriptor.name) ? { ...descriptor, required: true } : descriptor
      ),
      paramStructure: 'by-name',
      // "object/array": one object of named params, or a list of them.
      ...(paramType === 'object/array' ? { 'x-params-list': true as const } : {}),
      ...(verb === 'get' ? { 'x-read-only': true as const } : {}),
    };
  })();

  const returns = normalize($('#return-values').nextUntil('h3').text());
  const idsProperty = /under the (\w+) property/.exec(returns)?.[1];
  const resultSchema = ((): JsonSchema => {
    if (idsProperty !== undefined) {
      return {
        type: 'object',
        properties: { [idsProperty]: { type: 'array', items: scalarSchema('ID', 'result') } },
        required: [idsProperty],
      };
    }
    if (returnType === 'integer/array') {
      const { properties } = objectFields(object.main, params('result'));
      // `select*` parameters add a property each: "Return a tags property with ...".
      const added = parametersSection
        .find('tbody tr')
        .toArray()
        .flatMap((tr) => {
          const cells = $(tr).children('td');
          const param = normalize(cells.eq(0).text());
          const property = /^Return (?:an? )?(\w+) property/.exec(
            normalize(cells.eq(2).text())
          )?.[1];
          return param.startsWith('select') && property && !(property in properties)
            ? [property]
            : [];
        });
      // The objects, or their count as a string when `countOutput` is set.
      return {
        type: ['array', 'string'],
        items: {
          type: 'object',
          properties: {
            ...properties,
            ...Object.fromEntries(added.map((property) => [property, {}])),
          },
        },
      };
    }
    return scalarSchema(returnType.split('/')[0], 'result');
  })();
  return { ...method, result: { name: 'result', schema: resultSchema } };
};

const versionOf = (pages: readonly ZabbixReferencePage[]): string => {
  for (const { url, html } of pages) {
    const fromUrl = /\/documentation\/(\d+\.\d+)\//.exec(url)?.[1];
    if (fromUrl) {
      return fromUrl;
    }
    const selected = normalize(load(html)('.dropdown.versions .selected').first().text());
    const fromPage = /^(\d+\.\d+)/.exec(selected)?.[1];
    if (fromPage) {
      return fromPage;
    }
  }
  throw new Error('The Zabbix reference pages name no version');
};

/**
 * Converts pages of Zabbix's API reference to OpenRPC: a method per method page, with params from
 * its parameter table and, for `create` and `update`, the API's object properties; and a result
 * from its return value, typed by the object page for `get` methods. Zabbix rejects params a method
 * doesn't declare, which the emulator reports, and returns numbers as numeric strings.
 */
export const convertZabbixReference = ({
  methods,
  objects,
}: ConvertZabbixReferenceOptions): OpenRpcDocument => {
  const objectPages = new Map(objects.map((page) => [zabbixApiOf(page.url), readObjectPage(page)]));
  return {
    openrpc: '1.3.2',
    info: { title: 'Zabbix API', version: versionOf([...methods, ...objects]) },
    methods: methods.map((page) => convertMethod(page, objectPages)),
  };
};
