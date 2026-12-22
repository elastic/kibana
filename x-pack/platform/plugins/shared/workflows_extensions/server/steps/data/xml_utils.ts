/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParserOptions } from 'xml2js';
import { parseStringPromise } from 'xml2js';

export const MAX_XML_DEPTH = 100;
export const MAX_XML_ELEMENTS = 100_000;

// @ and # are not valid in XML names, so these keys never collide with child elements.
const ATTRIBUTES = '@';
const TEXT = '#text';

export type XmlDocument = Record<string, unknown>;
export type FeedFormat = 'rss' | 'atom';

export interface FeedItem {
  title: string | null;
  link: string | null;
  description: string | null;
  published_at: string | null;
  guid: string | null;
  categories: string[];
  raw: unknown;
}

export interface Feed {
  format: FeedFormat;
  feed: { title: string | null; link: string | null; description: string | null };
  items: FeedItem[];
}

// xml2js merges child elements with `in`, which corrupts names inherited from Object.prototype.
const rejectInheritedName = (name: string): string => {
  if (name in Object.prototype) {
    throw new Error(`Unsupported element name "${name}"`);
  }
  return name;
};

// xml2js uses sax in strict mode, which never reads DTDs or resolves external entities.
const PARSER_OPTIONS: ParserOptions = {
  attrkey: ATTRIBUTES,
  charkey: TEXT,
  tagNameProcessors: [rejectInheritedName],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

// sax appends "\nLine: n\nColumn: n\nChar: c" with a zero-based line.
const describeParseError = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(
    /\nLine: (\d+)\nColumn: (\d+)[\s\S]*$/,
    (_match, line: string, column: string) => ` at line ${Number(line) + 1}, column ${column}`
  );

// Walks iteratively because a deeply nested output would overflow the stack when persisted.
const assertWithinLimits = (root: unknown): void => {
  let elements = 0;
  const pending: Array<{ element: unknown; depth: number }> = [{ element: root, depth: 1 }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { element, depth } = next;
    if (depth > MAX_XML_DEPTH) {
      throw new Error(`XML exceeds the maximum depth of ${MAX_XML_DEPTH}`);
    }
    if (++elements > MAX_XML_ELEMENTS) {
      throw new Error(`XML exceeds the maximum of ${MAX_XML_ELEMENTS} elements`);
    }
    if (isRecord(element)) {
      for (const children of Object.values(element)) {
        if (Array.isArray(children)) {
          for (const child of children) {
            pending.push({ element: child, depth: depth + 1 });
          }
        }
      }
    }
  }
};

/** Parses an XML string into an object keyed by the root element name; child elements are always arrays. */
export const parseXml = async (source: string): Promise<XmlDocument> => {
  let document: unknown;
  try {
    document = await parseStringPromise(source, PARSER_OPTIONS);
  } catch (error) {
    throw new Error(`Invalid XML: ${describeParseError(error)}`);
  }
  if (!isRecord(document)) {
    throw new Error('Invalid XML: the document has no root element');
  }
  assertWithinLimits(Object.values(document)[0]);
  return document;
};

const children = (element: unknown, name: string): unknown[] => {
  const value = isRecord(element) ? element[name] : undefined;
  return Array.isArray(value) ? value : [];
};

const textOf = (element: unknown): string | null => {
  const text = isRecord(element) ? element[TEXT] : element;
  return isString(text) && text.trim() !== '' ? text.trim() : null;
};

const attributeOf = (element: unknown, name: string): string | null => {
  const attributes = isRecord(element) ? element[ATTRIBUTES] : undefined;
  const value = isRecord(attributes) ? attributes[name] : undefined;
  return isString(value) ? value : null;
};

const field = (element: unknown, ...names: string[]): string | null => {
  for (const name of names) {
    const text = textOf(children(element, name)[0]);
    if (text !== null) {
      return text;
    }
  }
  return null;
};

const toIsoDate = (value: string | null): string | null => {
  const time = value === null ? NaN : Date.parse(value);
  return Number.isNaN(time) ? value : new Date(time).toISOString();
};

const atomLink = (element: unknown): string | null => {
  const links = children(element, 'link');
  const alternate = links.find((link) => (attributeOf(link, 'rel') ?? 'alternate') === 'alternate');
  return attributeOf(alternate ?? links[0], 'href');
};

const rssItem = (item: unknown): FeedItem => ({
  title: field(item, 'title'),
  link: field(item, 'link'),
  description: field(item, 'description'),
  published_at: toIsoDate(field(item, 'pubDate', 'dc:date')),
  guid: field(item, 'guid') ?? attributeOf(item, 'rdf:about'),
  categories: children(item, 'category').map(textOf).filter(isString),
  raw: item,
});

const atomEntry = (entry: unknown): FeedItem => ({
  title: field(entry, 'title'),
  link: atomLink(entry),
  description: field(entry, 'summary', 'content'),
  published_at: toIsoDate(field(entry, 'published', 'updated')),
  guid: field(entry, 'id'),
  categories: children(entry, 'category')
    .map((category) => attributeOf(category, 'term'))
    .filter(isString),
  raw: entry,
});

const FEED_ROOTS: ReadonlyMap<string, FeedFormat> = new Map([
  ['rss', 'rss'],
  ['rdf:RDF', 'rss'],
  ['feed', 'atom'],
]);

/** Normalizes a parsed RSS (2.0 or 1.0) or Atom document into a feed and its items. */
export const normalizeFeed = (document: XmlDocument, format: FeedFormat | 'auto'): Feed => {
  const [[rootName, root]] = Object.entries(document);
  const detected = FEED_ROOTS.get(rootName);
  if (detected === undefined || (format !== 'auto' && format !== detected)) {
    const expected = { auto: 'an RSS or Atom', rss: 'an RSS', atom: 'an Atom' }[format];
    throw new Error(`Source is not ${expected} feed`);
  }
  if (detected === 'atom') {
    return {
      format: detected,
      feed: {
        title: field(root, 'title'),
        link: atomLink(root),
        description: field(root, 'subtitle'),
      },
      items: children(root, 'entry').map(atomEntry),
    };
  }
  // RSS 2.0 nests items in the channel; RSS 1.0 places them next to it.
  const channel = children(root, 'channel')[0];
  return {
    format: detected,
    feed: {
      title: field(channel, 'title'),
      link: field(channel, 'link'),
      description: field(channel, 'description'),
    },
    items: [...children(channel, 'item'), ...children(root, 'item')].map(rssItem),
  };
};
