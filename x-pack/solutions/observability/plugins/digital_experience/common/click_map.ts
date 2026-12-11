/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';

/** Edge, in CSS pixels, of the square cells clicks are counted in. */
export const CLICK_BIN_PX = 16;

/** The most cells one response holds, the busiest of the page. */
export const CLICK_MAP_MAX_BINS = 1000;

/** The most pages the page picker lists, the most clicked first. */
export const CLICK_MAP_MAX_PAGES = 25;

/** The most elements the table lists, the most clicked first. */
export const CLICK_MAP_MAX_ELEMENTS = 20;

/** How far from the backdrop's width a click's viewport width may be to be drawn over it. */
export const VIEWPORT_BAND_SLACK = 0.15;

/** The tallest page the map draws; clicks below it are only counted. */
export const CLICK_MAP_MAX_PAGE_HEIGHT = 4000;

/** The widths of the viewports whose layout is alike that of one `snapshotWidth` wide. */
export const viewportBand = (
  snapshotWidth: number,
  slack = VIEWPORT_BAND_SLACK
): { gte: number; lte: number } => ({
  gte: Math.floor(snapshotWidth * (1 - slack)),
  lte: Math.ceil(snapshotWidth * (1 + slack)),
});

/** The path of `href`, whether the page is routed by path or by `#/path`, without its query. */
export const pathFromHref = (href: string): string | null => {
  try {
    const url = new URL(href, 'http://local');
    const fragment = url.hash.replace(/^#/, '');
    return fragment.startsWith('/') ? fragment.split('?')[0] : url.pathname || '/';
  } catch {
    return null;
  }
};

/** Whether `href` is a page of the route `template`, e.g. `/products/{slug}` of `/products/a-b`. */
export const hrefMatchesPage = (href: string, template: string): boolean => {
  const path = pathFromHref(href);
  if (path === null) {
    return false;
  }
  const pattern = template
    .split(/(\{[^}]*\})/)
    .map((part) => (/^\{[^}]*\}$/.test(part) ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${pattern}/?$`).test(path);
};

/** The recorded frame a click map is drawn over: a page's Meta and FullSnapshot events. */
export interface ClickMapSnapshot {
  sessionId: string;
  viewport: { width: number; height: number };
  events: JsonObject[];
}

/** The clicks in one cell of the page's coordinate grid. `x` and `y` are the cell's top-left. */
export interface ClickMapBin {
  x: number;
  y: number;
  count: number;
}

/** The kinds of click the map can show: every click, or the ones that raised a frustration signal. */
export type ClickType = 'all' | 'dead' | 'error' | 'rage';
export const CLICK_TYPES: readonly ClickType[] = ['all', 'dead', 'error', 'rage'];
export const DEFAULT_CLICK_TYPE: ClickType = 'all';

/**
 * The element property clicks are grouped by in the table: `css_selector`, `tag_name`, or
 * `attribute:<name>` for one of the `data-otel-*` attributes of the clicked element.
 */
export const GROUP_BY_CSS_SELECTOR = 'css_selector';
export const GROUP_BY_TAG_NAME = 'tag_name';
export const GROUP_BY_ATTRIBUTE_PREFIX = 'attribute:';
export const DEFAULT_GROUP_BY = GROUP_BY_CSS_SELECTOR;

/** Names an element attribute can have: what `data-otel-*` allows, and nothing a field name could break. */
export const GROUP_BY_PATTERN = /^(css_selector|tag_name|attribute:[A-Za-z0-9_-]{1,64})$/;

export const groupByAttribute = (name: string): string => `${GROUP_BY_ATTRIBUTE_PREFIX}${name}`;

/** The most attribute names the group by picker lists. */
export const CLICK_MAP_MAX_ATTRIBUTES = 20;

/** The clicks on one group of elements, and who made them. */
export interface ClickMapElement {
  /** The value of the property the elements are grouped by, e.g. their CSS selector. */
  key: string;
  clicks: number;
  /** Distinct signed-in users who clicked. */
  users: number;
  /** Distinct sessions that clicked. */
  sessions: number;
}

/** A page of the application, by its route, and its clicks. */
export interface ClickMapPage {
  path: string;
  clicks: number;
}

export interface ClickMapResponse {
  serviceName: string;
  /** The page the map shows: the requested one, or the most clicked; `null` without any click. */
  pagePath: string | null;
  pages: ClickMapPage[];
  /** The kind of click that is mapped, and the property the elements are grouped by. */
  clickType: ClickType;
  groupBy: string;
  /** The attribute names of the clicked elements the table can be grouped by, besides the built-in ones. */
  groupByAttributes: string[];
  /** The clicks of that kind on the page, including those outside the cells returned. */
  totalClicks: number;
  /** The distinct users and sessions behind them. */
  totalUsers: number;
  totalSessions: number;
  bins: ClickMapBin[];
  elements: ClickMapElement[];
  /** The recorded frame of the page the map is drawn over; `null` when none can be found. */
  snapshot: ClickMapSnapshot | null;
  /** The device class whose clicks are mapped, that of the snapshot; `null` without clicks. */
  device: 'mobile' | 'desktop' | null;
  environments: string[];
}

/** A share of a total as a percentage with one decimal; 0 when the total is. */
export const percentOf = (part: number, total: number): number =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
