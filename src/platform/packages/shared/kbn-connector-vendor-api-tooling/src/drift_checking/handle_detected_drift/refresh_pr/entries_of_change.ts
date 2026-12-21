/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SpecChange } from '../../drift_types';
import {
  quoted,
  requestParameterOf,
  scopeName,
  securityGrantsOf,
} from '../../spec_diff/oasdiff_text';
import type { SecurityGrant } from '../../spec_diff/oasdiff_text';
import type { Area, Entry, Sign } from './change_entry';
import { byText } from '../../../shared/common/values';
import { MAX_VARIANTS_NAMED } from './change_entry';
import { baseNameOf, fieldOf, tidy, variantNames, withoutSelectors } from './change_paths';
import { ownerOfPart } from '../../spec_diff/field_type';

const COMBINATORS = new Set(['oneOf', 'anyOf', 'allOf']);

const RESPONSE_BODY = '(response body)';

const REQUEST_BODY = '(request body)';

const isParameter = (id: string): boolean => /parameter/.test(id);

/** What a change is about, and what the text says of it: for a parameter, after its location. */
const subjectOf = ({
  id,
  text,
}: SpecChange): { name?: string; rest: string[]; location?: string } => {
  const names = quoted(text);
  const parameter = isParameter(id) ? requestParameterOf(text) : undefined;
  if (parameter !== undefined) {
    // What the text says after the parameter, such as the bound it set.
    const after = quoted(text.slice(text.indexOf(`request parameter \`${parameter.name}\``)));
    return {
      name: parameter.name,
      rest: after.slice(1),
      location: `${parameter.location} parameter`,
    };
  }
  return { name: names[0], rest: names.slice(1) };
};

const grantsOf = ({ id, text }: SpecChange): SecurityGrant[] | undefined =>
  securityGrantsOf(id, text);

export const isGrantChange = (change: SpecChange): boolean => grantsOf(change) !== undefined;

/**
 * The schemes and scopes really added or removed: a set that is only regrouped changes nothing.
 * A scope is named alone while one scheme is involved, and with its scheme when several are.
 */
export const scopeEntries = (changes: readonly SpecChange[]): Entry[] => {
  const keyOf = ({ scheme, scope }: SecurityGrant) => `${scheme}\u0000${scope ?? ''}`;
  const collect = (suffix: string) =>
    new Map(
      changes
        .filter(({ id }) => id.endsWith(suffix))
        .flatMap((change) => grantsOf(change) ?? [])
        .map((grant) => [keyOf(grant), grant] as const)
    );
  const added = collect('-added');
  const removed = collect('-removed');
  const schemes = new Set([...added.values(), ...removed.values()].map(({ scheme }) => scheme));
  const changed = [
    ...[...added].filter(([key]) => !removed.has(key)).map(([, grant]) => ['+', grant] as const),
    ...[...removed].filter(([key]) => !added.has(key)).map(([, grant]) => ['-', grant] as const),
  ];
  // Scopes are compared whole and named short, unless two different scopes would share a line.
  const shortOf = ({ scheme, scope }: SecurityGrant): string =>
    scope === undefined
      ? `${scheme} (scheme)`
      : schemes.size > 1
        ? `${scopeName(scope)} (${scheme})`
        : scopeName(scope);
  const scopesByShort = new Map<string, Set<string | undefined>>();
  for (const [, grant] of changed) {
    const short = shortOf(grant);
    scopesByShort.set(short, (scopesByShort.get(short) ?? new Set()).add(grant.scope));
  }
  const nameOf = (grant: SecurityGrant): string => {
    const short = shortOf(grant);
    const { scheme, scope } = grant;
    if (scope === undefined || (scopesByShort.get(short)?.size ?? 0) < 2) return short;
    return schemes.size > 1 ? `${scope} (${scheme})` : scope;
  };
  return changed.map(([sign, grant]) => ({
    area: 'Auth scopes' as const,
    sign,
    name: nameOf(grant),
    details: [],
  }));
};

/** The part of the API a request or response rule is about. */
const areaOf = (id: string): Area | undefined => {
  if (isParameter(id) || id.startsWith('request-') || id.startsWith('new-')) return 'Request';
  if (id.startsWith('response-')) return 'Response';
  return undefined;
};

const camelCase = (kebab: string): string =>
  kebab.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** What changed about a field, in a few words, for the rules that say more than their name. */
const detailOf = (
  id: string,
  rest: readonly string[],
  type: string | undefined
): string | undefined => {
  if (/-type-(changed|specialized|generalized)$/.test(id) && rest.length >= 3) {
    return type === undefined ? `${rest[1]} → ${rest[2]}` : `was ${rest[1]}`;
  }
  if (/-default-value-changed$/.test(id) && rest.length >= 2) {
    return `default ${rest[0]} → ${rest[1]}`;
  }
  if (/-const-changed$/.test(id) && rest.length >= 2) {
    return `const ${rest[0]} → ${rest[1]}`;
  }
  if (id.endsWith('-became-required')) return 'now required';
  if (id.endsWith('-became-optional')) return 'now optional';
  if (id.endsWith('-became-not-nullable')) return 'no longer nullable';
  if (id.endsWith('-became-nullable')) return 'now nullable';
  if (id.endsWith('-became-read-only')) return 'now read-only';
  if (id.endsWith('-list-of-types-narrowed') && rest.length >= 1) return `no longer ${rest[0]}`;
  if (id.endsWith('-list-of-types-widened') && rest.length >= 1) return `now also ${rest[0]}`;
  const limit = /-(min|max|min-length|max-length|min-items|max-items)-(set|unset)$/.exec(id);
  if (limit) {
    const [, which, verb] = limit;
    return `${camelCase(which)} ${verb}${verb === 'set' && rest[0] ? ` to ${rest[0]}` : ''}`;
  }
  // "the max was decreased from `100.00` to `50.00`", which a response rule follows with its status.
  const moved = /-(min|max|min-length|max-length|min-items|max-items)-(increased|decreased)$/.exec(
    id
  );
  if (moved && rest.length >= 2) {
    const [from, to] = rest;
    return `${camelCase(moved[1])} ${from} → ${to}`;
  }
  return undefined;
};

/** A rule with no wording of its own, by what its id says changed: `max-properties increased`. */
const ruleWords = (id: string): string =>
  id
    .replace(/^(new-)?(request|response)-/, '')
    .replace(/^(required-|optional-)?(parameter|property|body|header)-/, '')
    .replace(/-/g, ' ');

/** A type and the concrete types it also is, `outlookItem | distributionList`. */
const withSubtypes = (base: string, names: Iterable<string>): string => {
  const sorted = [...new Set(names)].sort(byText);
  const more = sorted.length - MAX_VARIANTS_NAMED;
  return `${[base, ...sorted.slice(0, MAX_VARIANTS_NAMED)].join(' | ')}${
    more > 0 ? ` and ${more} more` : ''
  }`;
};

/** The keys of all the changes of a field, as one change of its type from what it was to what it is. */
export const withSubtypeChanges = (entries: readonly Entry[]): Entry[] => {
  const others = entries.filter((entry) => entry.keys === undefined);
  const fields = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (entry.keys !== undefined) {
      const key = `${entry.area}\u0000${entry.name}`;
      fields.set(key, [...(fields.get(key) ?? []), entry]);
    }
  }
  const merged = [...fields.values()].map((group): Entry => {
    const [first] = group;
    const keysOf = (sign: '+' | '-') =>
      group.flatMap(({ keys }) => (keys?.sign === sign ? keys.names : []));
    const base = first.keys?.base ?? 'object';
    return {
      area: first.area,
      sign: '!',
      name: first.name,
      type: withSubtypes(base, keysOf('+')),
      typeBefore: withSubtypes(base, keysOf('-')),
      details: [],
    };
  });
  return [...others, ...merged];
};

// An MCP tool's change, such as `search: input.limit was added` or `search: output.items[] type
// changed`, or a JSON-RPC method's, such as `host.get: params.limit was added`. A property name may
// hold spaces, so the path runs up to the words that say what changed.
const MCP_CHANGE =
  /^[^:]+: ((?:input|output|params|result).*?) (was added|was removed|is now required|may now be missing|changed from or to required|\w+ changed|changed|now only takes .+|is no longer limited to .+|no longer takes .+|can now return .+)$/;

/**
 * A change to an MCP tool's or JSON-RPC method's input or output, as a request or response line.
 */
const mcpEntriesOf = ({ id, text, type }: SpecChange): Entry[] | undefined => {
  const match = MCP_CHANGE.exec(text);
  const direction = /^(?:mcp|jsonrpc)-(input|output)-/.exec(id)?.[1];
  if (match === null || direction === undefined) return undefined;
  const [, at, what] = match;
  const path = at.replace(/\[\]/g, '').split('.');
  const name = path.length > 1 ? path[path.length - 1] : `(${direction})`;
  const area = direction === 'input' ? 'Request' : 'Response';
  if (/-property-(added|removed)$/.test(id)) {
    return [{ area, sign: id.endsWith('-added') ? '+' : '-', name, type, details: [] }];
  }
  return [{ area, sign: '!', name, type, details: [what] }];
};

/** A rule of a GraphQL, MCP or JSON-RPC source, whose text is short enough to show as it is. */
export const isProtocolRule = (id: string): boolean => /^mcp-|^jsonrpc-|^[A-Z][A-Z_]+$/.test(id);

export const entriesOf = (change: SpecChange): Entry[] | undefined => {
  const { id, text, type } = change;
  const names = quoted(text);
  const area = areaOf(id);

  if (isGrantChange(change)) {
    return []; // Netted out over every security change of the endpoint, in `scopeEntries`.
  }
  if (id.startsWith('mcp-') || id.startsWith('jsonrpc-')) {
    return mcpEntriesOf(change);
  }
  if (id === 'response-non-success-status-added' || id === 'response-non-success-status-removed') {
    return names[0] === undefined
      ? undefined
      : [
          {
            area: 'Error responses',
            sign: id.endsWith('-added') ? '+' : '-',
            name: names[0],
            details: [],
          },
        ];
  }
  if (id === 'api-schema-removed') {
    return names[0] === undefined
      ? undefined
      : [{ area: 'Schemas', sign: '-', name: tidy(names[0]), details: [] }];
  }

  // An enum value or a variant is a change of the field it is of, which has its new type.
  const isEnum = /-enum-value-(added|removed)$/.test(id);
  const isVariant = /discriminator-mapping|-(one|any|all)-of-(added|removed)$/.test(id);
  if (isEnum || isVariant) {
    // A parameter is named after its location: the value, then `query`, then the parameter.
    const parameter = isParameter(id) ? subjectOf(change) : undefined;
    const [list] = names;
    const second = parameter === undefined ? names[1] : parameter.name;
    if (list === undefined) return undefined;
    const body = second === undefined || COMBINATORS.has(second);
    const sign = /-added$/.test(id) ? '+' : '-';
    const entryArea = id.startsWith('request-') ? 'Request' : 'Response';
    const fieldName = body
      ? entryArea === 'Request'
        ? REQUEST_BODY
        : RESPONSE_BODY
      : fieldOf(second);
    const location = parameter?.location === undefined ? [] : [parameter.location];
    const partOf =
      /discriminator-mapping/.test(id) && !body && second !== undefined ? second : undefined;
    const owner = partOf === undefined ? undefined : ownerOfPart(partOf);
    if (partOf !== undefined && owner !== undefined) {
      // Keys added to a part of the field, such as the base type a chat extends, say what that part
      // may be elsewhere in the API, not what the field holds: they go in brackets, by the part.
      const part = baseNameOf(partOf);
      // The owner as the snapshot resolves it, else as the text reads; only the schema tells a
      // property named `items` from an array's items.
      const resolved = change.owner;
      const unselected = (path: string): string => withoutSelectors(path).replace(/\/{2,}/g, '/');
      // Only parts left once the owner's selectors go: the part is of the body itself.
      const ofBody =
        resolved === undefined
          ? unselected(owner)
              .replace(/(^|\/)items(?=\/|$)/g, '')
              .replace(/\//g, '') === ''
          : unselected(resolved).replace(/\//g, '') === '';
      const ownerName =
        resolved === undefined
          ? fieldName
          : /(^|\/)items$/.test(unselected(resolved))
            ? 'items'
            : fieldOf(resolved);
      return [
        {
          area: entryArea,
          sign: '!',
          name: ofBody ? (entryArea === 'Request' ? REQUEST_BODY : RESPONSE_BODY) : ownerName,
          type,
          typeBefore: change.typeBefore,
          details: [
            ...location,
            // An unnamed part is still named, so its keys aren't taken for a change of the type.
            ...variantNames(list).map((key) => `${part ?? 'base'}: ${sign} ${key}`),
          ],
        },
      ];
    }
    if (/discriminator-mapping/.test(id)) {
      // The keys of a discriminator aren't a part of the type: they are more concrete types the
      // field can have, and are put with its type once all the changes of the field are known.
      return [
        {
          area: entryArea,
          sign: '!',
          name: fieldName,
          details: location,
          keys: {
            sign,
            names: variantNames(list),
            base: (body ? undefined : baseNameOf(second)) ?? change.typeBefore ?? type ?? 'object',
          },
        },
      ];
    }
    const what = isEnum ? list : variantNames(list).join(', ');
    // A value or variant is in the type, unless it is unknown, cut short or unchanged.
    const visible = type !== undefined && !type.includes('…') && type !== change.typeBefore;
    return [
      {
        area: entryArea,
        sign: '!',
        name: fieldName,
        type,
        typeBefore: change.typeBefore,
        details: visible ? location : [...location, `${sign} ${what}`],
      },
    ];
  }

  const { name, rest, location } = subjectOf(change);
  if (area === undefined || name === undefined) {
    return undefined;
  }
  const entry = (sign: Sign, details: ReadonlyArray<string | undefined>): Entry[] => [
    {
      area,
      sign,
      name: fieldOf(name),
      type,
      typeBefore: change.typeBefore,
      details: [location, ...details].filter((detail): detail is string => detail !== undefined),
    },
  ];
  if (id.endsWith('-deprecated')) {
    return entry('!', ['deprecated']);
  }
  if (
    /^new-(optional|required)-request-(property|parameter)$/.test(id) ||
    /^response-(optional|required)-property-added$/.test(id)
  ) {
    return entry('+', []);
  }
  if (/-(removed|deleted)$/.test(id)) {
    return entry('-', []);
  }
  return entry('!', [detailOf(id, rest, type) ?? ruleWords(id)]);
};
