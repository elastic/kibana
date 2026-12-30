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
import type { AnyNode, Element } from 'domhandler';
import type { JsonSchema } from '../../../../emulator/schema/types';
import { isRecord } from '../../../../emulator/schema/schema_walk';
import type {
  OpenRpcContentDescriptor,
  OpenRpcDocument,
  OpenRpcMethod,
} from '../../../../emulator/protocols/jsonrpc/openrpc';
import { inferSchema, parseJson } from '../../html/infer_schema';

/** A fetched page of Bitdefender's GravityZone API reference, a page per method. */
export interface BitdefenderReferencePage {
  readonly url: string;
  readonly html: string;
}

export interface ConvertBitdefenderReferenceOptions {
  readonly pages: readonly BitdefenderReferencePage[];
  /** The API version the methods are called at, such as `1.0` of `/api/v1.0/jsonrpc/network`. */
  readonly version: string;
}

interface ParamRow {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
}

const normalize = (text: string): string => text.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

// A section's title is the first one that isn't a nested section's.
const titleOf = ($: CheerioAPI, section: Element): string =>
  normalize(
    $(section)
      .find('.title')
      .filter((_, title) => $(title).closest('section')[0] === section)
      .first()
      .text()
  );

const VERSION_TITLE = /^Version (\d+\.\d+)$/;

// The version a page's top documents, when it names one: "This method has been updated to version
// 1.2" or "This article contains information for the 1.1 version of the method".
const TOP_VERSION = /updated to version (\d+\.\d+)|information for the (\d+\.\d+) version/;

// "Mandatory", "No" and "No, it is mandatory" mark required params; conditional ones aren't, nor
// ones marked required whose description sets them only in some cases ("set only when type is 4").
const isRequired = (marker: string, column: string, description: string): boolean =>
  (column === 'Optional' ? /^No\b/.test(marker) : /^Mandatory$/.test(marker)) &&
  !/\bonly (?:when|if)\b/i.test(description);

const readParamTable = ($: CheerioAPI, table: Cheerio<AnyNode>): ParamRow[] => {
  const headers = table
    .find('thead th')
    .toArray()
    .map((th) => normalize($(th).text()));
  const typeAt = headers.indexOf('Type');
  const descriptionAt = headers.findIndex((header) => header.startsWith('Description'));
  const markerAt = headers.findIndex(
    (header) => header === 'Optional' || header === 'Included in request'
  );
  if (headers[0] !== 'Parameter' || typeAt === -1 || markerAt === -1) {
    return [];
  }
  return table
    .find('tbody tr')
    .toArray()
    .flatMap((tr): ParamRow[] => {
      const cells = $(tr).children('td');
      const name = normalize(cells.eq(0).text());
      if (!/^\w+$/.test(name)) {
        return [];
      }
      const marker = normalize(cells.eq(markerAt).text());
      return [
        {
          name,
          type: normalize(cells.eq(typeAt).text()),
          required: isRequired(
            marker,
            headers[markerAt],
            descriptionAt === -1 ? '' : normalize(cells.eq(descriptionAt).text())
          ),
        },
      ];
    });
};

// Bitdefender's types, as its tables name them. It describes its API as PHP would, so a plain
// "Array" can be an associative one, an object ("Object containing information such as...").
const typeSchema = (type: string, item?: JsonSchema): JsonSchema => {
  const lower = type.toLowerCase();
  if (lower.startsWith('array of string')) return { type: 'array', items: { type: 'string' } };
  if (lower.startsWith('array of object'))
    return { type: 'array', items: item ?? { type: 'object' } };
  if (lower.startsWith('array')) return { type: ['array', 'object'] };
  if (lower.startsWith('object')) return item ?? { type: 'object' };
  if (lower.startsWith('integer')) return { type: 'integer' };
  if (lower.startsWith('number')) return { type: 'number' };
  if (lower.startsWith('bool')) return { type: 'boolean' };
  if (lower.startsWith('string')) return { type: 'string' };
  return {};
};

// Example values are typed as OpenAPI 3.0 types them, with `nullable`; OpenRPC uses JSON Schema.
const toJsonSchema = (schema: JsonSchema): JsonSchema => {
  const { nullable, type, properties, items, ...rest } = schema;
  const converted: JsonSchema = {
    ...rest,
    ...(type === undefined ? {} : { type: nullable === true ? [type, 'null'] : type }),
    ...(isRecord(properties)
      ? {
          properties: Object.fromEntries(
            Object.entries(properties).map(([name, property]) => [
              name,
              toJsonSchema(property as JsonSchema),
            ])
          ),
        }
      : {}),
    ...(isRecord(items) ? { items: toJsonSchema(items) } : {}),
  };
  return converted;
};

// The objects in an example, which can hold several with prose between them; one cut short is
// closed.
const objectsIn = (text: string): string[] => {
  const objects: string[] = [];
  const closers: string[] = [];
  let start = 0;
  let inString = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (closers.length === 0) {
      if (char === '{') {
        start = at;
        closers.push('}');
      }
    } else if (inString) {
      if (char === '\\') at++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{' || char === '[') closers.push(char === '{' ? '}' : ']');
    else if (char === '}' || char === ']') {
      closers.pop();
      if (closers.length === 0) objects.push(text.slice(start, at + 1));
    }
  }
  return closers.length === 0
    ? objects
    : [...objects, text.slice(start).trimEnd() + closers.reverse().join('')];
};

// The examples are written by hand: some have non-breaking spaces, Python's `True`, unquoted keys,
// missing commas or `"...": "..."` placeholders.
const repairJson = (text: string): string =>
  text
    .replace(/\u00a0/g, ' ')
    .replace(/:\s*True\b/g, ': true')
    .replace(/:\s*False\b/g, ': false')
    .replace(/^\s*"?\.\.\."?\s*(?::\s*"?\.\.\."?)?\s*,?\s*$/gm, '')
    .replace(/^(\s*)([A-Za-z_]\w*)\s*(:|\[)/gm, (_, indent: string, key: string, next: string) =>
      next === '[' ? `${indent}"${key}": [` : `${indent}"${key}":`
    )
    .replace(/([}\]"\w])(\s*\n\s*["{[])/g, '$1,$2')
    .replace(/,(\s*[}\]])/g, '$1');

const examplesIn = (text: string): unknown[] =>
  objectsIn(text.replace(/\u00a0/g, ' ')).flatMap((object) => {
    const parsed = parseJson(object) ?? parseJson(repairJson(object));
    return parsed === undefined ? [] : [parsed];
  });

const convertMethod = ({ url, html }: BitdefenderReferencePage, version: string): OpenRpcMethod => {
  const $ = load(html);
  const top = $('article section').first();
  const name = normalize(titleOf($, top[0] as Element));
  if (!/^\w+$/.test(name)) {
    throw new Error(`${url} names no method in its title`);
  }
  const sections = top.find('section').toArray() as Element[];
  const versionOf = (section: Element) => VERSION_TITLE.exec(titleOf($, section))?.[1];
  // A page documents the method's latest version, and earlier ones in sections of their own.
  const [, updated, current] = TOP_VERSION.exec(normalize(top.text())) ?? [];
  const topVersion = updated ?? current;
  const root =
    sections.find((section) => versionOf(section) === version) ??
    (topVersion === undefined || topVersion === version ? (top[0] as Element) : undefined);
  if (root === undefined) {
    throw new Error(
      `${url} documents ${name} at version ${topVersion} and earlier, not ${version}`
    );
  }
  const belongsToRoot = (element: AnyNode): boolean =>
    ($(element)
      .parents('section')
      .toArray()
      .find((section) => versionOf(section as Element) !== undefined) ?? top[0]) === root;
  const own = sections.filter(
    (section) => section !== root && belongsToRoot(section) && versionOf(section) === undefined
  );
  const titled = (pattern: RegExp) => own.filter((section) => pattern.test(titleOf($, section)));
  const isGeneral = (element: AnyNode) =>
    $(element)
      .parents('section')
      .toArray()
      .some((section) => titleOf($, section as Element) === 'General parameters');

  // Nested objects are described in sections named after the param, such as `rules`.
  const objects = new Map<string, JsonSchema>();
  for (const section of own) {
    const title = titleOf($, section);
    const rows = $(section)
      .find('table')
      .filter((_, table) => $(table).closest('section')[0] === section)
      .toArray()
      .flatMap((table) => readParamTable($, $(table)));
    if (/^\w+$/.test(title) && rows.length > 0) {
      objects.set(title, {
        type: 'object',
        properties: Object.fromEntries(rows.map((row) => [row.name, typeSchema(row.type)])),
      });
    }
  }

  const [parameters] = titled(/^Parameters$/);
  const rows = parameters
    ? $(parameters)
        .find('table')
        .filter((_, table) => !isGeneral(table) && $(table).closest('section')[0] === parameters)
        .toArray()
        .flatMap((table) => readParamTable($, $(table)))
    : [];
  const params = rows.map(({ name: param, type, required }): OpenRpcContentDescriptor => ({
    name: param,
    schema: typeSchema(type, objects.get(param)),
    ...(required ? { required: true } : {}),
  }));

  // Results are only shown in the examples' responses.
  const results = titled(/^Examples?\b/)
    .flatMap((section) => $(section).find('pre').toArray())
    .filter(belongsToRoot)
    .flatMap((block) => examplesIn($(block).text()))
    .flatMap((example) => (isRecord(example) && 'result' in example ? [example.result] : []));
  if (results.length === 0) {
    throw new Error(`${url} shows no response with a result for version ${version}`);
  }
  return {
    name,
    params,
    paramStructure: 'by-name',
    result: { name: 'result', schema: toJsonSchema(inferSchema(...results)) },
    ...(name.startsWith('get') ? { 'x-read-only': true as const } : {}),
  };
};

/**
 * Converts pages of Bitdefender's GravityZone API reference to OpenRPC, at one API version: a
 * method per page, with params from its parameter table, nested objects from the sections named
 * after them, and a result inferred from its examples' responses, as the reference shows no
 * result schema. A page documents a method's latest version, and earlier ones in "Version 1.0"
 * sections, which are read for that version.
 */
export const convertBitdefenderReference = ({
  pages,
  version,
}: ConvertBitdefenderReferenceOptions): OpenRpcDocument => ({
  openrpc: '1.3.2',
  info: { title: 'Bitdefender GravityZone API', version },
  methods: pages.map((page) => convertMethod(page, version)),
});
