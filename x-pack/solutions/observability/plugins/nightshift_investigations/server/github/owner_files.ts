/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse as parseYaml } from 'yaml';
import { parseDefaultOwnerTeams, parseMostOwningTeam } from './codeowners';

/** Who a repository says owns it, as the file names them. */
export interface OwnerRef {
  /** What to call the team: its display name when the file has one, else its slug. */
  name: string;
  /** The GitHub team slug, when the file gives one. */
  slug?: string;
  slack?: string;
  email?: string;
  /** A PagerDuty service or escalation policy the file names. */
  pagerduty?: string;
  /** The service the file describes, when it names one. Never a team. */
  service?: string;
}

/** What is known about the repository the file was read from. */
export interface OwnerFileContext {
  repo?: string;
}

const unquote = (raw: string) => raw.trim().replace(/^['"]|['"]$/g, '');

/** A team reference reduced to its slug: "@elastic/payments", "group:default/payments". */
const cleanSlug = (raw: string): string | undefined => {
  const owner = unquote(raw)
    .replace(/^(group|user):/i, '')
    .replace(/^default\//i, '')
    .replace(/^@?[A-Za-z0-9-]+\//, '')
    .replace(/^@/, '');
  // A person or an address is never a team.
  return owner && !owner.includes('@') && !/^user:/i.test(raw.trim()) ? owner : undefined;
};

const lineOf = (raw: string) => raw.replace(/\s#.*$/, '').replace(/^#.*$/, '');

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && unquote(value) ? unquote(value) : undefined;

/** The first of `keys` in `doc` that holds a string. */
const firstText = (doc: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const key of keys) {
    const found = text(doc[key]);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/** The first entry of a list: a string, or an object with a `team` or `name`. */
const firstOf = (value: unknown): unknown => (Array.isArray(value) ? value[0] : undefined);

/** Normalises a key's case, so `Team:` and `team:` read the same. */
const lowered = (doc: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(doc).map(([key, value]) => [key.toLowerCase(), value]));

const sameName = (a: string | undefined, b: string | undefined) =>
  Boolean(
    a &&
    b &&
    a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '')
  );

/**
 * What a repository's OWNERS.yaml says. The team comes from `team:`, then `team_name:`, then a
 * `team` or `name` inside `owner:`, then `github_team:` or the first of `owners:` / `teams:`. A bare
 * `name:` is only used when nothing else names a team, and never when it is the service's or the
 * repository's own name: that says what the file describes, not who owns it.
 */
const parseOwnersYamlDoc = (
  raw: Record<string, unknown>,
  context: OwnerFileContext
): OwnerRef | undefined => {
  const doc = lowered(raw);
  const ownerValue = doc.owner;
  const ownerObject = asRecord(ownerValue) ? lowered(asRecord(ownerValue)!) : undefined;
  const listItem = firstOf(doc.owners) ?? firstOf(doc.teams);
  const listObject = asRecord(listItem) ? lowered(asRecord(listItem)!) : undefined;

  const service = firstText(doc, ['service', 'service_name', 'component']);
  const slugSource =
    firstText(doc, ['github_team', 'github']) ??
    (ownerObject ? firstText(ownerObject, ['github_team', 'github', 'slug']) : text(ownerValue)) ??
    text(listItem) ??
    (listObject ? firstText(listObject, ['github_team', 'github', 'slug']) : undefined);
  const slug = slugSource ? cleanSlug(slugSource) : undefined;

  const explicit =
    firstText(doc, ['team', 'team_name']) ??
    (asRecord(doc.team) ? firstText(lowered(asRecord(doc.team)!), ['name', 'team']) : undefined) ??
    (ownerObject ? firstText(ownerObject, ['team', 'team_name', 'name']) : undefined) ??
    (listObject ? firstText(listObject, ['team', 'team_name', 'name']) : undefined);
  const bare = firstText(doc, ['name']);
  const bareIsTeam =
    bare && !sameName(bare, service) && !sameName(bare, context.repo) ? bare : undefined;
  const display = explicit ?? (slug ? undefined : bareIsTeam);
  const name = display && !display.includes('@') ? display : slug;
  if (!name) {
    return undefined;
  }

  const contacts = asRecord(doc.contacts) ? lowered(asRecord(doc.contacts)!) : {};
  const source = ownerObject ?? {};
  const slackRaw =
    firstText(doc, ['slack', 'slack_channel']) ??
    firstText(source, ['slack', 'slack_channel']) ??
    firstText(contacts, ['slack', 'slack_channel']);
  const emailRaw =
    firstText(doc, ['email', 'contact_email', 'mailing_list']) ??
    firstText(source, ['email', 'contact_email', 'mailing_list']) ??
    firstText(contacts, ['email', 'contact_email', 'mailing_list']);
  const pagerduty =
    firstText(doc, ['pagerduty', 'pagerduty_service', 'escalation']) ??
    firstText(source, ['pagerduty', 'pagerduty_service', 'escalation']) ??
    firstText(contacts, ['pagerduty', 'pagerduty_service', 'escalation']);
  return {
    name,
    ...(slug ? { slug } : {}),
    ...(slackRaw ? { slack: slackRaw } : {}),
    ...(emailRaw && /^[^\s@]+@[^\s@]+$/.test(emailRaw) ? { email: emailRaw } : {}),
    ...(pagerduty ? { pagerduty } : {}),
    ...(service ? { service } : {}),
  };
};

/** The line-by-line reading, for a file that is not valid YAML. */
const parseOwnersLines = (body: string, context: OwnerFileContext): OwnerRef | undefined => {
  const doc: Record<string, unknown> = {};
  for (const line of body.split(/\r?\n/).map(lineOf)) {
    const match = /^([A-Za-z_]+)\s*:\s*(\S.*)$/.exec(line);
    if (match && doc[match[1].toLowerCase()] === undefined && unquote(match[2])) {
      doc[match[1].toLowerCase()] = unquote(match[2]);
    }
  }
  return parseOwnersYamlDoc(doc, context);
};

export const parseOwnersFile = (
  body: string,
  context: OwnerFileContext = {}
): OwnerRef | undefined => {
  try {
    const doc = asRecord(parseYaml(body));
    return doc ? parseOwnersYamlDoc(doc, context) : undefined;
  } catch {
    return parseOwnersLines(body, context);
  }
};

/** The owner a repository's OWNERS.yaml names, as a team name. */
export const parseOwnersYaml = (body: string): string | undefined => parseOwnersFile(body)?.name;

/** `spec.owner` of a Backstage catalog-info.yaml. */
export const parseCatalogOwner = (text: string): string | undefined => {
  let inSpec = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = lineOf(raw);
    if (/^spec\s*:/.test(line)) {
      inSpec = true;
    } else if (/^\S/.test(line) && line.trim()) {
      inSpec = false;
    } else if (inSpec) {
      const match = /^\s+owner\s*:\s*(\S.*)$/.exec(line);
      if (match) {
        return cleanSlug(match[1]);
      }
    }
  }
  return undefined;
};

/** Who the file at `path` names as the owner, when it names one. */
export const ownerFromFile = (
  path: string,
  body: string,
  context: OwnerFileContext = {}
): OwnerRef | undefined => {
  if (/catalog-info\.yaml$/i.test(path)) {
    const name = parseCatalogOwner(body);
    return name ? { name } : undefined;
  }
  if (/OWNERS\.ya?ml$/i.test(path)) {
    return parseOwnersFile(body, context);
  }
  const slug = (parseDefaultOwnerTeams(body)[0] ?? parseMostOwningTeam(body))?.slug;
  return slug ? { name: slug, slug } : undefined;
};
