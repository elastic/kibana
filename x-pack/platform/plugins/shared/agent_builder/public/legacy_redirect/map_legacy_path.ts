/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const DROPPED_AGENT_PAGES = ['overview', 'skills', 'plugins', 'connectors', 'tools'];

/** Maps a path under the old `/app/agent_builder` prefix to its path under the Arc app. */
export const mapLegacyPath = (pathname: string): string => {
  const segments = pathname.split('/').filter((segment) => segment !== '');
  const [first, second, third, ...rest] = segments;

  if (first === 'manage') {
    return segments.length === 1 ? '/agents' : `/${segments.slice(1).join('/')}`;
  }

  if (first !== 'agents') {
    return pathname;
  }

  // Old `/agents` opened the last-used agent's chat.
  if (second === undefined) {
    return '/';
  }

  // Old `/agents/{id}` was the agent home, a new chat.
  if (third === undefined) {
    return `/agents/${second}/conversations/new`;
  }

  if (DROPPED_AGENT_PAGES.includes(third) && rest.length === 0) {
    return `/agents/${second}`;
  }

  return pathname;
};
