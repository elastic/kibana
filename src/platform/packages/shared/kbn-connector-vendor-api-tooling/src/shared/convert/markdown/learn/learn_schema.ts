/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema } from '../../../../emulator/schema/types';

/**
 * `ID` becomes `id`, `IPAddress` `ipAddress` and `CveSupportability` `cveSupportability`: the
 * leading capitals of a name, as JSON spells the properties entity pages write in Pascal case.
 */
export const lowerLeadingCapitals = (word: string): string => {
  const [capitals] = /^[A-Z]+/.exec(word) ?? [''];
  if (capitals.length === 0) {
    return word;
  }
  if (/^[A-Z0-9]+$/.test(word)) {
    return word.toLowerCase();
  }
  const lowered = capitals.length === 1 ? capitals : capitals.slice(0, -1);
  return lowered.toLowerCase() + word.slice(lowered.length);
};

/** `machine action id`, `machine_id` and `command-index` become `machineActionId`, `machineId` and `commandIndex`. */
export const camelCaseOf = (name: string): string => {
  const [first = '', ...rest] = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return [
    lowerLeadingCapitals(first),
    ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)),
  ].join('');
};

const SCALARS: ReadonlyArray<readonly [RegExp, JsonSchema]> = [
  [/^(string|str|text)$/i, { type: 'string' }],
  [/^(guid|uuid)$/i, { type: 'string', format: 'uuid' }],
  [/^(datetimeoffset|datetime)$/i, { type: 'string', format: 'date-time' }],
  [/^(int32|int|integer)$/i, { type: 'integer', format: 'int32' }],
  [/^(int64|long)$/i, { type: 'integer', format: 'int64' }],
  [/^(double|float|decimal|numeric|number)$/i, { type: 'number' }],
  [/^(bool|boolean)$/i, { type: 'boolean' }],
  [/^(class|object)$/i, { type: 'object' }],
];

const LINK = /\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g;

/** The pages a cell links to, without their fragments. */
export const linkTargetsOf = (cell: string): string[] =>
  [...cell.matchAll(LINK)].map(([, , target]) => target.split('#')[0]);

/** A cell as plain text: links as their text, without emphasis, code marks or escapes. */
export const plainTextOf = (cell: string): string =>
  cell
    .replace(LINK, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[`*]/g, '')
    .replace(/\\(?=[_*[\]<>#$@|])/g, '')
    .trim();

// `Possible values are: \`A\`, \`B\`, and \`C\`.`, `Allowed values are: **Full** or **Selective**`
// or `Allowed values are: 'Add' or 'Remove'`: the values are marked, so the list ends where a value
// no longer follows.
const VALUE_LIST = /(?:possible|allowed) values are:?\s*/i;
const NEXT_VALUE = /^(?:,|\s|and\b|or\b)*(`[^`]+`|\*\*[^*]+\*\*|'[^']+')/i;

/** The values a description lists for an enumeration, if it lists them marked as code, bold or quoted. */
export const enumValuesOf = (description: string): string[] => {
  const start = VALUE_LIST.exec(description);
  if (!start) {
    return [];
  }
  const values: string[] = [];
  let rest = description.slice(start.index + start[0].length);
  for (let next = NEXT_VALUE.exec(rest); next; next = NEXT_VALUE.exec(rest)) {
    values.push(next[1].replace(/^(`|\*\*|')|(`|\*\*|')$/g, ''));
    rest = rest.slice(next[0].length);
  }
  return values;
};

const scalarOf = (text: string): JsonSchema | undefined =>
  SCALARS.find(([pattern]) => pattern.test(text))?.[1];

// `List<Indicator>`, `array[string]`, `String[]`, `String collection`, `List of strings`,
// `List String`, or a bare `Array`.
const COLLECTIONS: readonly RegExp[] = [
  /^(?:list|array|collection)\s*<(.*)>$/i,
  /^array\s*\[(.*)\]$/i,
  /^(.+?)\s*\[\]$/,
  /^(.+?)\s+collection$/i,
  /^list\s+(?:of\s+)?(.+)$/i,
  /^(?:array|list|collection)()$/i,
];

const itemTypeOf = (text: string): string | undefined => {
  for (const pattern of COLLECTIONS) {
    const match = pattern.exec(text);
    if (match) {
      return match[1].trim();
    }
  }
  return undefined;
};

export interface LearnTypeContext {
  /** Component schema names, by the page of the entity. */
  readonly entitiesByPage: ReadonlyMap<string, string>;
}

const elementSchemaOf = (text: string, entity: string | undefined): JsonSchema => {
  if (entity !== undefined) {
    return { $ref: `#/components/schemas/${entity}` };
  }
  return scalarOf(text) ?? scalarOf(text.replace(/s$/i, '')) ?? {};
};

/**
 * The JSON Schema of a Learn type name (`String`, `DateTimeOffset`, `Nullable long`, `Enum`,
 * `String collection`, `List<Indicator>`), with the enumeration its description lists for a string.
 * A type that links to an entity page references the entity's component. Types the reference
 * doesn't define, such as `IpAddress`, allow any value.
 */
export const schemaOfLearnType = (
  typeCell: string,
  description: string,
  { entitiesByPage }: LearnTypeContext
): JsonSchema => {
  const entity = linkTargetsOf(typeCell)
    .map((target) => entitiesByPage.get(target))
    .find((name) => name !== undefined);
  let text = plainTextOf(typeCell);
  const nullable = /^nullable\s+/i.test(text);
  text = text.replace(/^nullable\s+(representation\s+)?/i, '');
  const itemType = itemTypeOf(text);
  if (itemType !== undefined) {
    return {
      type: 'array',
      items: itemType === '' ? {} : elementSchemaOf(itemType, entity),
      ...(nullable ? { nullable: true } : {}),
    };
  }
  // An `Enum` is a string of the values its description lists; one that lists none says nothing of
  // its type (the Indicator's `generateAlert` is a boolean).
  const isEnum = /^enum$/i.test(text);
  const schema = isEnum ? { type: 'string' } : elementSchemaOf(text, entity);
  if (schema.$ref !== undefined) {
    return schema;
  }
  const values = schema.type === 'string' ? enumValuesOf(description) : [];
  if (isEnum && values.length === 0) {
    return nullable ? { nullable: true } : {};
  }
  return {
    ...schema,
    ...(values.length > 0 ? { enum: values } : {}),
    ...(nullable ? { nullable: true } : {}),
  };
};

/** Whether a description marks its field required (`**Required**`). */
export const isRequired = (description: string): boolean => /\*\*required\*\*/i.test(description);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Whether a line ends inside a string: an odd number of unescaped quotes. */
const endsInString = (line: string): boolean =>
  (line.replace(/\\./g, '').match(/"/g) ?? []).length % 2 === 1;

/**
 * Reads a response example, which the pages write by hand: the status line and headers an `http`
 * block starts with are skipped, as are `...` elisions, Markdown escapes (`\@odata`, `\$metadata`)
 * are dropped, and a string that wraps onto the next line is joined. Returns `undefined` for one
 * that still isn't JSON, such as `"Windows10" "Windows11"` for one value.
 */
export const readJsonExample = (lines: readonly string[]): unknown => {
  const joined: string[] = [];
  for (const line of lines) {
    if (/^\s*HTTP\/\d/i.test(line) || /^\s*content-type:/i.test(line)) {
      continue;
    }
    const cleaned = line.replace(/\\(?=[@$#])/g, '');
    if (/^\s*(\.\.\.|…)\s*,?\s*$/.test(cleaned)) {
      continue;
    }
    const previous = joined[joined.length - 1];
    if (previous !== undefined && endsInString(previous)) {
      joined[joined.length - 1] = `${previous}${cleaned.trim()}`;
    } else {
      joined.push(cleaned);
    }
  }
  const text = joined.join('\n').replace(/,(\s*[\]}])/g, '$1');
  return text.trim() === '' ? undefined : parseJson(text);
};
