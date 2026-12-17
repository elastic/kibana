/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UrlAllowance } from './allowed_urls';
import { neutralizeCss } from './css_urls';

/** An opaque rrweb payload, walked structurally without assuming its shape. */
export interface Payload {
  [key: string]: unknown;
}

export const isPayload = (value: unknown): value is Payload =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Neutral target for a URL that must not load. */
export const NEUTRALIZED_URL = 'about:blank';

const DROP = Symbol('drop');

/** Elements that start a nested browsing context; their content can fetch again, so nothing loads. */
const NESTED_CONTEXT_TAGS = new Set(['iframe', 'frame', 'embed']);
/** Attributes that carry markup or stylesheets, which can fetch on their own. */
const MARKUP_ATTRIBUTES = new Set(['srcdoc', 'imagesrcset']);
/**
 * Attributes the checks below handle. rrweb turns any attribute value into text when it rebuilds a
 * node, so a value of another type, such as `["https://evil.example"]`, would read as a URL; these
 * attributes keep only text.
 */
const TEXT_ONLY_ATTRIBUTES = new Set([
  'href',
  'xlink:href',
  'src',
  'rr_src',
  'poster',
  'background',
  'rr_dataurl',
  'srcset',
  'srcdoc',
  'imagesrcset',
  'data',
  'http-equiv',
  '_csstext',
]);
/**
 * SVG presentation attributes whose value is a CSS value: `url(...)` in them fetches a resource
 * (an external filter, mask, marker or paint server, or a cursor image) as it does in a stylesheet.
 */
const CSS_VALUE_ATTRIBUTES = new Set([
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'cursor',
]);
/** A `srcset` of one `data:` URL, whose payload has no comma that could start another candidate. */
const SINGLE_DATA_URL_CANDIDATE = /^(data:[^\s,]*,[^\s,]*)(?:\s+[^\s,]+)?$/i;

/** A style value is text, or the pair of value and priority that rrweb records for a change. */
const neutralizeStyleValue = (value: unknown, allowance: UrlAllowance): unknown => {
  if (typeof value === 'string') {
    return neutralizeCss(value, allowance);
  }
  if (value === null || value === false) {
    return value;
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value.map((entry) => neutralizeCss(entry, allowance));
  }
  return DROP;
};

const neutralizeStyleAttribute = (value: unknown, allowance: UrlAllowance): unknown => {
  if (!isPayload(value)) {
    return typeof value === 'string' ? neutralizeCss(value, allowance) : DROP;
  }
  const result: Payload = {};
  for (const [property, propertyValue] of Object.entries(value)) {
    const neutralized = neutralizeStyleValue(propertyValue, allowance);
    if (neutralized !== DROP) {
      result[property] = neutralized;
    }
  }
  return result;
};

const neutralizeAttribute = (
  tag: string | undefined,
  name: string,
  value: unknown,
  allowance: UrlAllowance
): unknown => {
  if (value === null) {
    return value;
  }
  if (name === 'style') {
    return neutralizeStyleAttribute(value, allowance);
  }
  if (typeof value !== 'string') {
    return TEXT_ONLY_ATTRIBUTES.has(name) || CSS_VALUE_ATTRIBUTES.has(name) ? DROP : value;
  }
  if (CSS_VALUE_ATTRIBUTES.has(name)) {
    return neutralizeCss(value, allowance);
  }
  if (name === '_csstext') {
    return neutralizeCss(value, allowance);
  }
  if (MARKUP_ATTRIBUTES.has(name)) {
    return DROP;
  }
  switch (name) {
    case 'href':
    case 'xlink:href':
      // Links are inert under the sandbox and only displayed; every other `href` can fetch.
      if (tag === 'a' || tag === 'area') {
        return value;
      }
      return tag === 'image' && allowance.isAllowedImageUrl(value) ? value : DROP;
    case 'src':
      // Without the element, the URL could be the source of a nested document.
      if (tag === undefined || tag === 'script' || NESTED_CONTEXT_TAGS.has(tag)) {
        return DROP;
      }
      return allowance.isAllowedImageUrl(value) ? value : DROP;
    case 'rr_src':
      // rrweb records the source of an iframe here and never applies it on rebuild, so it cannot fetch.
      // It is dropped anyway so that no disallowed origin appears anywhere in a neutralised stream.
      return DROP;
    case 'poster':
    case 'background':
    case 'rr_dataurl':
      // `rr_dataURL` is applied as the source of an image when rrweb rebuilds canvases and images.
      return allowance.isAllowedImageUrl(value) ? value : DROP;
    case 'srcset': {
      const candidate = SINGLE_DATA_URL_CANDIDATE.exec(value.trim());
      return candidate && allowance.isAllowedImageUrl(candidate[1]) ? value : DROP;
    }
    case 'data':
      return tag === undefined || tag === 'object' ? DROP : value;
    case 'http-equiv':
      // `<meta http-equiv="refresh" content="0; https://example.test">` navigates and names its
      // target with or without `url=`. Without `http-equiv`, `content` does nothing, so a meta
      // element keeps its other attributes, such as the `content` of a viewport.
      return DROP;
    default:
      return value;
  }
};

/**
 * Neutralises the attributes that make the browser fetch remote content. `tag` is the element the
 * attributes belong to; it is `undefined` for attribute changes of an element seen earlier that
 * the caller could not resolve, in which case ambiguous attributes are dropped.
 */
export const neutralizeAttributes = ({
  tag,
  attributes,
  removal,
  allowance,
}: {
  tag: string | undefined;
  attributes: Payload;
  /** `'null'` keeps a `null` entry, which rrweb applies as an attribute removal. */
  removal: 'delete' | 'null';
  allowance: UrlAllowance;
}): Payload => {
  const result: Payload = {};
  // The target of a refresh is not left in the stream beside the attribute that made it one.
  const isHttpEquivalent = Object.keys(attributes).some(
    (name) => name.toLowerCase() === 'http-equiv'
  );
  for (const [name, value] of Object.entries(attributes)) {
    const neutralized =
      isHttpEquivalent && name.toLowerCase() === 'content'
        ? DROP
        : neutralizeAttribute(tag, name.toLowerCase(), value, allowance);
    if (neutralized !== DROP) {
      result[name] = neutralized;
    } else if (removal === 'null') {
      result[name] = null;
    }
  }
  return result;
};
