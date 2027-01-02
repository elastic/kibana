/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toPagePath } from '../../../common/sessions';

/**
 * Splits the route and the URL of a page in a page reference. A tab is in neither: a browser
 * strips it from the URL, and a route is a path template.
 */
const PAGE_REF_SEPARATOR = '\t';

/**
 * The ES|QL expression of a page reference: the route the app reports for a page and its URL in one
 * string, so a list of pages keeps each route with its URL while it is ordered, deduplicated and
 * capped by the page. Either part is empty when the event has none.
 */
export const pageRefOf = (routeColumn: string, urlColumn: string): string =>
  `CONCAT(COALESCE(TO_STRING(${routeColumn}), ""), "\\t", COALESCE(TO_STRING(${urlColumn}), ""))`;

export interface PageRef {
  route: string | null;
  url: string | null;
}

/** A page reference read back; a plain URL, as written before routes were kept, has no route. */
export const parsePageRef = (ref: string): PageRef => {
  const separator = ref.indexOf(PAGE_REF_SEPARATOR);
  if (separator < 0) {
    return { route: null, url: ref.trim() === '' ? null : ref };
  }
  const route = ref.substring(0, separator).trim();
  const url = ref.substring(separator + 1);
  return { route: route === '' ? null : route, url: url.trim() === '' ? null : url };
};

/** The path of the page a reference is for, as the journey labels it. */
export const pathOfPageRef = (ref: string): string | null => toPagePath(parsePageRef(ref).url);

/**
 * The page's name as Top pages groups it: the route the app reports, or the path of its URL when
 * it reports none, as for an SDK that sets no routes.
 */
export const routeKeyOfPageRef = (ref: string): string | null => {
  const { route, url } = parsePageRef(ref);
  return route ?? toPagePath(url);
};

/**
 * The page as the journey and the entry and exit pages name it: the path of its URL, or its route
 * for a page known by its route alone, as where a session started without a page load.
 */
export const pageNameOfPageRef = (ref: string): string | null => {
  const { route, url } = parsePageRef(ref);
  return toPagePath(url) ?? route;
};

/**
 * The references without the one for the page a session started on, when the first page view with
 * a URL is a page load of that same page: its route alone repeats the page load, which names the
 * page with its URL. A navigation inside the app to a page of the same route, as to another order,
 * does not show that the session started on it, so the start page stays. `loadedRefs` are the
 * references first seen by a page load. The references are in the order the pages were first seen.
 */
export const withoutRepeatedStart = (refs: string[], loadedRefs: string[]): string[] => {
  const parsed = refs.map(parsePageRef);
  const firstIndex = parsed.findIndex(({ url }) => url !== null);
  const first = parsed[firstIndex];
  if (!first?.route || !loadedRefs.includes(refs[firstIndex])) {
    return refs;
  }
  return refs.filter(
    (_, index) =>
      index >= firstIndex || parsed[index].url !== null || parsed[index].route !== first.route
  );
};
