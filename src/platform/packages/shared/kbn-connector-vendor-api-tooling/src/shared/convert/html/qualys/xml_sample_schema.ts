/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnyNode, Element } from 'cheerio';
import { load } from 'cheerio';
import { Parser } from 'xml2js';
import type { JsonSchema } from '../../../../emulator/schema/types';

interface ObjectShape {
  readonly kind: 'object';
  readonly attributes: ReadonlySet<string>;
  readonly children: ReadonlyMap<string, ChildShape>;
}

interface ScalarShape {
  readonly kind: 'scalar';
}

type Shape = ObjectShape | ScalarShape;

interface ChildShape {
  readonly shape: Shape;
  readonly repeated: boolean;
}

export interface XmlSampleShape {
  readonly rootName: string;
  readonly shape: Shape;
}

// Qualys names a list after what it holds (`SCAN_LIST` holds `SCAN`s, `IP_SET` holds `IP`s), so
// an element under one is a list even when the sample shows one item.
const LIST_PARENT = /(_LIST|_SET)$/;

const isElement = (node: AnyNode): node is Element => node.type === 'tag';

const isText = (node: AnyNode): boolean => node.type === 'text' && node.data.trim() !== '';

const SCALAR: ScalarShape = { kind: 'scalar' };

const mergeShapes = (a: Shape, b: Shape): Shape => {
  if (a.kind === 'scalar') {
    return b;
  }
  if (b.kind === 'scalar') {
    return a;
  }
  const children = new Map(a.children);
  for (const [name, child] of b.children) {
    const known = children.get(name);
    children.set(
      name,
      known
        ? {
            shape: mergeShapes(known.shape, child.shape),
            repeated: known.repeated || child.repeated,
          }
        : child
    );
  }
  return { kind: 'object', attributes: new Set([...a.attributes, ...b.attributes]), children };
};

const shapeOf = (element: Element): Shape => {
  const attributes = new Set(Object.keys(element.attribs));
  const byName = new Map<string, Element[]>();
  for (const child of element.children.filter(isElement)) {
    byName.set(child.name, [...(byName.get(child.name) ?? []), child]);
  }
  // The emulator reads an element's text as its value, so a leaf that holds text and attributes
  // (`<IP network_id="0">10.0.0.1</IP>`) is a string, which loses the attributes but keeps its value.
  if (byName.size === 0 && (attributes.size === 0 || element.children.some(isText))) {
    return SCALAR;
  }
  const inList = LIST_PARENT.test(element.name);
  const children = new Map<string, ChildShape>();
  for (const [name, elements] of byName) {
    children.set(name, {
      shape: elements.map(shapeOf).reduce(mergeShapes),
      repeated: inList || elements.length > 1,
    });
  }
  return { kind: 'object', attributes, children };
};

// The pages' examples are cut and elided by hand (`...`, a closing tag lost), and a reader of the
// shape would take what is left for structure, so only a document that parses is used.
const isWellFormed = (xml: string): boolean => {
  let failed = false;
  // With `async: false`, xml2js calls back before `parseString` returns.
  new Parser({ async: false }).parseString(xml, (error: Error | null) => {
    failed = error !== null;
  });
  return !failed;
};

/**
 * The structure of the XML in an example: its root element's name, and for each element its
 * attributes and children, whether they repeat, or that it holds text only. `undefined` when the
 * text is not a well-formed document, as the page's examples are sometimes cut short.
 */
export const xmlSampleShapeOf = (xml: string): XmlSampleShape | undefined => {
  if (!isWellFormed(xml)) {
    return undefined;
  }
  const $ = load(xml, { xmlMode: true });
  const [root] = $.root()
    .children()
    .toArray()
    .filter((node): node is Element => isElement(node));
  return root ? { rootName: root.name, shape: shapeOf(root) } : undefined;
};

/** One shape of every sample of a root element, so what one example leaves out another adds. */
export const mergeSampleShapes = (
  samples: readonly XmlSampleShape[]
): XmlSampleShape | undefined => {
  const [first] = samples;
  if (!first) {
    return undefined;
  }
  return samples
    .filter(({ rootName }) => rootName === first.rootName)
    .reduce((merged, sample) => ({
      rootName: merged.rootName,
      shape: mergeShapes(merged.shape, sample.shape),
    }));
};

// The emulator reads an element's text as its value and an attribute by `xml.attribute`; a list
// is the repeated elements themselves, named by the property, so the items need no `xml.name`.
const schemaOf = (shape: Shape): JsonSchema => {
  if (shape.kind === 'scalar') {
    return { type: 'string' };
  }
  const properties: Record<string, JsonSchema> = {};
  for (const attribute of shape.attributes) {
    properties[attribute] = { type: 'string', xml: { attribute: true } };
  }
  for (const [name, { shape: child, repeated }] of shape.children) {
    properties[name] = repeated ? { type: 'array', items: schemaOf(child) } : schemaOf(child);
  }
  return { type: 'object', properties };
};

/** The JSON Schema of a document of this shape, named for its root element. */
export const xmlSchemaOf = ({ rootName, shape }: XmlSampleShape): JsonSchema => ({
  ...schemaOf(shape),
  xml: { name: rootName },
});
