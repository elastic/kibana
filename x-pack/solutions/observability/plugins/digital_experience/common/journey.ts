/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The sessions of a time range that a journey reads. */
export const JOURNEY_MAX_SESSIONS = 10_000;
/** The first page views of each session that a journey reads. */
export const JOURNEY_MAX_PAGE_VIEWS = 10;
export const JOURNEY_DEFAULT_DEPTH = 5;
export const JOURNEY_MAX_DEPTH = 8;
export const JOURNEY_DEFAULT_PAGES_PER_STEP = 5;
export const JOURNEY_MAX_PAGES_PER_STEP = 10;
export const JOURNEY_MAX_PAGES = 50;
export const JOURNEY_PAGE_MAX_LENGTH = 512;

export type JourneyNodeKind = 'page' | 'other' | 'exit';

export interface JourneyNode {
  /** `<step>:<page>`, `<step>:other` or `<step>:exit`. */
  id: string;
  /** Page views after the start page: 0 for the start page itself. */
  step: number;
  kind: JourneyNodeKind;
  /** The page route; empty for the `other` and `exit` nodes. */
  page: string;
  sessions: number;
}

export interface JourneyLink {
  source: string;
  target: string;
  sessions: number;
}

export interface JourneyResult {
  startPage: string;
  /** Sessions that viewed the start page. */
  sessions: number;
  /** The columns of the flow: the start page and `depth` steps after it. */
  depth: number;
  nodes: JourneyNode[];
  links: JourneyLink[];
}

/** The pages a session viewed, in the order it did, as the routes of the pages. */
export interface JourneySession {
  sessionId: string;
  pages: readonly string[];
}

export interface JourneyOptions {
  startPage: string;
  /** Steps after the start page to follow. */
  depth: number;
  /** Pages shown per step, the others of the step being grouped as `other`. */
  pagesPerStep: number;
}

export const OTHER_PAGES_LABEL = 'Other pages';
export const EXIT_LABEL = 'Exit';

const nodeId = (step: number, kind: JourneyNodeKind, page: string): string =>
  kind === 'page' ? `${step}:${page}` : `${step}:${kind}`;

/** The pages a session viewed, a reload or a repeated view of the same page counting once. */
export const withoutRepeats = (pages: readonly string[]): string[] =>
  pages.filter((page, index) => index === 0 || page !== pages[index - 1]);

/**
 * The steps a session took from the first time it viewed the start page: its pages from there on,
 * up to `depth` after the start. Null when it never viewed it.
 */
const pathFromStart = (
  { pages }: JourneySession,
  startPage: string,
  depth: number
): string[] | null => {
  const path = withoutRepeats(pages);
  const start = path.indexOf(startPage);
  return start === -1 ? null : path.slice(start, start + depth + 1);
};

/**
 * What users do after a page: for each step, the pages they go to next (the most common ones, the
 * others as one group) and how many leave the site, with the sessions that make each move.
 */
export const computeJourney = (
  sessions: readonly JourneySession[],
  { startPage, depth, pagesPerStep }: JourneyOptions
): JourneyResult => {
  const paths = sessions.flatMap((session) => {
    const path = pathFromStart(session, startPage, depth);
    return path ? [path] : [];
  });

  // The pages each step shows: the busiest ones, the rest being grouped.
  const shown: Array<Set<string>> = Array.from({ length: depth + 1 }, (_, step) => {
    const counts = new Map<string, number>();
    paths.forEach((path) => {
      if (step < path.length) {
        counts.set(path[step], (counts.get(path[step]) ?? 0) + 1);
      }
    });
    return new Set(
      [...counts.entries()]
        .sort(([pageA, a], [pageB, b]) => b - a || pageA.localeCompare(pageB))
        .slice(0, step === 0 ? 1 : pagesPerStep)
        .map(([page]) => page)
    );
  });

  const nodes = new Map<string, JourneyNode>();
  const links = new Map<string, JourneyLink>();
  const visit = (step: number, kind: JourneyNodeKind, page: string): string => {
    const id = nodeId(step, kind, page);
    const node = nodes.get(id);
    if (node) {
      node.sessions += 1;
    } else {
      nodes.set(id, { id, step, kind, page: kind === 'page' ? page : '', sessions: 1 });
    }
    return id;
  };

  paths.forEach((path) => {
    let previous: string | null = null;
    path.forEach((page, step) => {
      const id: string = shown[step].has(page) ? visit(step, 'page', page) : visit(step, 'other', '');
      if (previous) {
        addLink(links, previous, id);
      }
      previous = id;
    });
    // The session ended inside the columns shown: it left after its last page.
    if (previous && path.length <= depth) {
      addLink(links, previous, visit(path.length, 'exit', ''));
    }
  });

  return {
    startPage,
    sessions: paths.length,
    depth,
    nodes: [...nodes.values()].sort((a, b) => a.step - b.step || b.sessions - a.sessions),
    links: [...links.values()].sort((a, b) => b.sessions - a.sessions),
  };
};

const addLink = (links: Map<string, JourneyLink>, source: string, target: string) => {
  const key = `${source}>${target}`;
  const link = links.get(key);
  if (link) {
    link.sessions += 1;
  } else {
    links.set(key, { source, target, sessions: 1 });
  }
};

/** The pages that sessions open with, most common first. */
export const entryPages = (sessions: readonly JourneySession[]): Array<{ page: string; sessions: number }> => {
  const counts = new Map<string, number>();
  sessions.forEach(({ pages }) => {
    if (pages.length > 0) {
      counts.set(pages[0], (counts.get(pages[0]) ?? 0) + 1);
    }
  });
  return [...counts.entries()]
    .map(([page, count]) => ({ page, sessions: count }))
    .sort((a, b) => b.sessions - a.sessions || a.page.localeCompare(b.page));
};

export interface JourneyPage {
  path: string;
  views: number;
}

export interface JourneyResponse {
  serviceName: string;
  environments: string[];
  /** The pages viewed in the time range, most viewed first, to start a journey from. */
  pages: JourneyPage[];
  /** The page the journey starts from: the one asked for, or the busiest opening page. */
  startPage: string | null;
  journey: JourneyResult | null;
  /** Sessions with page views in the time range. */
  sessions: number;
  /** True when more sessions than a journey reads were active. */
  truncated: boolean;
}
