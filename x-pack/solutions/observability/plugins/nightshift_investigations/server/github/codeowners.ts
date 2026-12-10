/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface GithubTeamRef {
  org: string;
  /** The team's slug, such as `serverless-core` for `@elastic/serverless-core`. */
  slug: string;
}

/** `*` or `/*` as the only pattern: the owners of everything the other lines do not claim. */
const isDefaultPattern = (pattern: string) => pattern === '*' || pattern === '/*';

/**
 * The teams that own a repository by default: the owners on the `*` line of its CODEOWNERS file.
 * Individual users and e-mail addresses are ignored, so a person's name never reaches the wiki, and
 * so are teams that own only some paths.
 */
export const parseDefaultOwnerTeams = (text: string): GithubTeamRef[] => {
  const teams = new Map<string, GithubTeamRef>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      continue;
    }
    const [pattern, ...owners] = line.split(/\s+/);
    if (!isDefaultPattern(pattern)) {
      continue;
    }
    for (const owner of owners) {
      const match = /^@([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/.exec(
        owner
      );
      if (match) {
        teams.set(`${match[1]}/${match[2]}`.toLowerCase(), {
          org: match[1].toLowerCase(),
          slug: match[2].toLowerCase(),
        });
      }
    }
  }
  return [...teams.values()];
};

/**
 * With no `*` line, the team that owns the most paths: the best answer a file with only
 * path-specific lines can give. Used only when {@link parseDefaultOwnerTeams} finds nothing.
 */
export const parseMostOwningTeam = (text: string): GithubTeamRef | undefined => {
  const counts = new Map<string, { team: GithubTeamRef; count: number }>();
  for (const rawLine of text.split(/\r?\n/)) {
    const [pattern, ...owners] = rawLine.replace(/#.*$/, '').trim().split(/\s+/);
    if (!pattern || isDefaultPattern(pattern)) {
      continue;
    }
    for (const owner of owners) {
      const match = /^@([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/.exec(
        owner
      );
      if (match) {
        const team = { org: match[1].toLowerCase(), slug: match[2].toLowerCase() };
        const key = `${team.org}/${team.slug}`;
        counts.set(key, { team, count: (counts.get(key)?.count ?? 0) + 1 });
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.team;
};
