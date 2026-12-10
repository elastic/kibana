/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventType, IncrementalSource } from '@rrweb/types';
import type { ReplayEvent } from '../../types';
import { createUrlAllowance } from './allowed_urls';
import { isUnrecordedConstructorCall } from './canvas_arguments';
import { neutralizeCss } from './css_urls';
import { isPayload, neutralizeAttributes, NEUTRALIZED_URL } from './fetch_attributes';
import type { Payload } from './fetch_attributes';

/** rrweb node types, as serialized into snapshots and mutations. */
const ELEMENT_NODE = 2;
const TEXT_NODE = 3;

/** Only these events are interpreted by rrweb; the rest are never applied to the replayed document. */
const INTERPRETED_EVENT_TYPES: ReadonlySet<number> = new Set([
  EventType.FullSnapshot,
  EventType.IncrementalSnapshot,
  EventType.Asset,
]);

/** Keys that hold a URL in non-DOM payloads, such as canvas image arguments and asset events. */
const URL_KEYS: ReadonlySet<string> = new Set(['src', 'url']);
/** Keys that hold CSS text in stylesheet payloads. */
const CSS_KEYS: ReadonlySet<string> = new Set(['rule', 'replace', 'replaceSync', 'cssText']);

const hasSameEntries = (a: Payload, b: Payload): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

const withEntry = (value: Payload, key: string, entry: unknown): Payload =>
  entry === value[key] ? value : { ...value, [key]: entry };

const mapArray = (value: unknown, visit: (entry: unknown) => unknown): unknown => {
  if (!Array.isArray(value)) {
    return value;
  }
  const visited = value.map(visit);
  return visited.every((entry, position) => entry === value[position]) ? value : visited;
};

export interface EventUrlNeutralizerOptions {
  /** Origins from which images may load; every other remote URL is neutralised. */
  allowedOrigins?: readonly string[];
}

/**
 * Creates a function that neutralises the URLs in recorded events that would make the player's
 * browser fetch remote content. Only URLs that fetch are touched: displayed URLs (the recorded page
 * address, text, links) are left as recorded.
 *
 * The DOM parts of an event are read by position, as rrweb reads them: a snapshot's node tree, and
 * the lists of a mutation in the order rrweb applies them (removals, additions, text changes,
 * attribute changes). Everything else, such as stylesheet rules, canvas commands and fonts, is
 * walked structurally by key name, so a new event kind is covered as long as it carries URLs
 * under those names. The returned function remembers which element each node id belongs to, so it
 * must see events in recording order.
 */
export const createEventUrlNeutralizer = ({
  allowedOrigins = [],
}: EventUrlNeutralizerOptions = {}): (<TEvent extends ReplayEvent>(event: TEvent) => TEvent) => {
  const allowance = createUrlAllowance(allowedOrigins);
  const tagByNodeId = new Map<number, string>();
  /** Text nodes whose parent is a `<style>` element: the browser reads their text as CSS. */
  const cssTextNodeIds = new Set<number>();

  const tagOf = (id: unknown): string | undefined =>
    typeof id === 'number' ? tagByNodeId.get(id) : undefined;

  const neutralizeAttributeMap = (
    node: Payload,
    tag: string | undefined,
    removal: 'delete' | 'null'
  ): Payload => {
    if (!isPayload(node.attributes)) {
      return node;
    }
    const attributes = neutralizeAttributes({
      tag,
      attributes: node.attributes,
      removal,
      allowance,
    });
    return hasSameEntries(attributes, node.attributes) ? node : { ...node, attributes };
  };

  /** Records the tag of every element of a subtree, so that a node can be read before its parent. */
  const registerTags = (node: unknown): void => {
    if (!isPayload(node)) {
      return;
    }
    if (
      node.type === ELEMENT_NODE &&
      typeof node.id === 'number' &&
      typeof node.tagName === 'string'
    ) {
      tagByNodeId.set(node.id, node.tagName.toLowerCase());
    }
    if (Array.isArray(node.childNodes)) {
      node.childNodes.forEach(registerTags);
    }
  };

  const visitText = (text: Payload, parentTag: string | undefined): Payload => {
    if (text.isStyle !== true && parentTag !== undefined && parentTag !== 'style') {
      return text;
    }
    if (typeof text.id === 'number') {
      cssTextNodeIds.add(text.id);
    }
    // rrweb turns the value into text, so a value of another type is dropped, not read as CSS.
    return withEntry(
      text,
      'textContent',
      typeof text.textContent === 'string' ? neutralizeCss(text.textContent, allowance) : ''
    );
  };

  /**
   * A serialized node and its descendants. `parentTag` is the element the node sits in; it is
   * undefined when that element is not known, in which case text is treated as CSS.
   */
  const visitNode = (node: unknown, parentTag: string | undefined): unknown => {
    if (!isPayload(node)) {
      return node;
    }
    if (node.type === ELEMENT_NODE) {
      const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : undefined;
      if (tag !== undefined && typeof node.id === 'number') {
        tagByNodeId.set(node.id, tag);
      }
      const element = neutralizeAttributeMap(node, tag, 'delete');
      return withEntry(
        element,
        'childNodes',
        mapArray(element.childNodes, (child) => visitNode(child, tag))
      );
    }
    if (node.type === TEXT_NODE) {
      return visitText(node, parentTag);
    }
    return withEntry(
      node,
      'childNodes',
      mapArray(node.childNodes, (child) => visitNode(child, undefined))
    );
  };

  const visitRemoves = (removes: unknown): void => {
    if (!Array.isArray(removes)) {
      return;
    }
    for (const removed of removes) {
      if (isPayload(removed) && typeof removed.id === 'number') {
        tagByNodeId.delete(removed.id);
        cssTextNodeIds.delete(removed.id);
      }
    }
  };

  const visitAdds = (adds: unknown): unknown => {
    if (Array.isArray(adds)) {
      adds.forEach((added) => registerTags(isPayload(added) ? added.node : undefined));
    }
    return mapArray(adds, (added) =>
      isPayload(added)
        ? withEntry(added, 'node', visitNode(added.node, tagOf(added.parentId)))
        : added
    );
  };

  const visitTexts = (texts: unknown): unknown =>
    mapArray(texts, (changed) => {
      if (
        !isPayload(changed) ||
        typeof changed.id !== 'number' ||
        !cssTextNodeIds.has(changed.id)
      ) {
        return changed;
      }
      if (changed.value === null) {
        return changed;
      }
      return withEntry(
        changed,
        'value',
        typeof changed.value === 'string' ? neutralizeCss(changed.value, allowance) : ''
      );
    });

  const visitAttributeChanges = (changes: unknown): unknown =>
    mapArray(changes, (change) =>
      isPayload(change) ? neutralizeAttributeMap(change, tagOf(change.id), 'null') : change
    );

  /** The lists of a mutation, in the order rrweb applies them. */
  const visitMutation = (data: Payload): Payload => {
    visitRemoves(data.removes);
    const adds = visitAdds(data.adds);
    const texts = visitTexts(data.texts);
    const attributes = visitAttributeChanges(data.attributes);
    return withEntry(
      withEntry(withEntry(data, 'adds', adds), 'texts', texts),
      'attributes',
      attributes
    );
  };

  /** A style declaration names its property; `value` is its CSS whatever the property holds. */
  const isCssKey = (parent: Payload, key: string): boolean =>
    CSS_KEYS.has(key) ||
    (key === 'value' && Object.prototype.hasOwnProperty.call(parent, 'property'));

  const isUrlKey = (parent: Payload, key: string): boolean =>
    URL_KEYS.has(key) || (key === 'fontSource' && parent.buffer !== true);

  const visitString = (parent: Payload, key: string, value: string): string => {
    if (isUrlKey(parent, key)) {
      return allowance.isAllowedImageUrl(value) ? value : NEUTRALIZED_URL;
    }
    return isCssKey(parent, key) ? neutralizeCss(value, allowance) : value;
  };

  /**
   * rrweb hands URL and CSS keys to DOM APIs that turn any value into text, so a value that is not
   * text is replaced as well; `["https://evil.example"]` reads as that address. `null` stays: it
   * reads as "null", and a declaration that removes a property carries it.
   */
  const visitEntry = (parent: Payload, key: string, entry: unknown): unknown => {
    if (typeof entry === 'string') {
      return visitString(parent, key, entry);
    }
    if (entry === undefined) {
      return visitStructure(entry);
    }
    if (isUrlKey(parent, key)) {
      return NEUTRALIZED_URL;
    }
    return isCssKey(parent, key) && entry !== null ? '' : visitStructure(entry);
  };

  /**
   * Payloads that are not DOM, walked by key name. Every object is checked for a constructor call
   * the recorder never emits, whatever else it holds.
   */
  const visitStructure = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return mapArray(value, visitStructure);
    }
    if (!isPayload(value)) {
      return value;
    }
    if (isUnrecordedConstructorCall(value)) {
      return null;
    }
    let result: Payload | undefined;
    for (const [key, entry] of Object.entries(value)) {
      const visited = visitEntry(value, key, entry);
      if (visited !== entry) {
        result = result ?? { ...value };
        result[key] = visited;
      }
    }
    return result ?? value;
  };

  const visitEvent = (event: Payload): unknown => {
    const { data } = event;
    if (event.type === EventType.FullSnapshot && isPayload(data)) {
      return withEntry(event, 'data', withEntry(data, 'node', visitNode(data.node, undefined)));
    }
    if (
      event.type === EventType.IncrementalSnapshot &&
      isPayload(data) &&
      data.source === IncrementalSource.Mutation
    ) {
      return withEntry(event, 'data', visitMutation(data));
    }
    return visitStructure(event);
  };

  const neutralizeEvent = <TEvent extends ReplayEvent>(event: TEvent): TEvent => {
    if (!INTERPRETED_EVENT_TYPES.has(event.type) || !isPayload(event)) {
      return event;
    }
    // Intentional `as TEvent` type assertion as the walk is generic over opaque payloads and rebuilds the event with the same shape;
    return visitEvent(event) as TEvent;
  };

  return neutralizeEvent;
};
