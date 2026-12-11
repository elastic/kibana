/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManifestSource } from '../manifest';

export interface NewerVersion {
  /** The version the source's URL names. */
  readonly current: string;
  /** The highest version the vendor's page names. */
  readonly latest: string;
  /** Everything the pattern matched around that version in the page, for `{match}` in `next`. */
  readonly match?: string;
}

const compareText = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

// A version and a pre-release suffix, which starts with a dash and a letter: `2024-03-01-preview`,
// `v2.0-beta`. The dashes of a date stay in the version.
const PRERELEASE = /^(.*?)(?:-([a-z].*))?$/i;

/**
 * Versions compared by their numbers, with a pre-release below its release, as semver orders them:
 * `2024-03-01-preview` < `2024-03-01` < `2024-04-01-preview`.
 */
export const compareVersions = (a: string, b: string): number => {
  const [, versionA = a, prereleaseA] = PRERELEASE.exec(a) ?? [];
  const [, versionB = b, prereleaseB] = PRERELEASE.exec(b) ?? [];
  const byVersion = compareText(versionA, versionB);
  if (byVersion !== 0 || prereleaseA === prereleaseB) {
    return byVersion;
  }
  if (prereleaseA === undefined || prereleaseB === undefined) {
    return prereleaseA === undefined ? 1 : -1;
  }
  return compareText(prereleaseA, prereleaseB);
};

/**
 * Whether the vendor names a version above the one in the source's URL: the highest version that
 * the source's `latest` pattern finds in the page it names, against the version it finds in the
 * URL. Throws when the page names no version, which means the page changed, not the vendor's API.
 */
export const findNewerVersion = async (
  {
    url,
    latest,
  }: Pick<ManifestSource, 'url'> & { readonly latest: NonNullable<ManifestSource['latest']> },
  fetchText: (url: string) => Promise<string>
): Promise<NewerVersion | undefined> => {
  const current = new RegExp(latest.pattern).exec(url)?.[1];
  if (current === undefined) {
    throw new Error(`${latest.pattern} finds no version in ${url}`);
  }
  const page = await fetchText(latest.url);
  const found = [...page.matchAll(new RegExp(latest.pattern, 'g'))].flatMap(([match, version]) =>
    version === undefined ? [] : [{ version, match }]
  );
  const [highest] = found.sort((a, b) => compareVersions(b.version, a.version));
  if (highest === undefined) {
    throw new Error(`${latest.pattern} finds no version in ${latest.url}`);
  }
  return compareVersions(highest.version, current) > 0
    ? { current, latest: highest.version, match: highest.match }
    : undefined;
};

type LatestSource = Pick<ManifestSource, 'url'> & {
  readonly latest: NonNullable<ManifestSource['latest']>;
};

/** The version the source's `latest` pattern finds in a URL, if any. */
export const versionIn = (
  url: string,
  { latest }: Pick<LatestSource, 'latest'>
): string | undefined => new RegExp(latest.pattern).exec(url)?.[1];

/**
 * The URL of a newer version of the source: `latest.next` with the version, and the text the
 * pattern matched around it, in it, or else the source's URL with the version its pattern finds
 * there replaced.
 */
export const newerUrlOf = (
  { url, latest }: LatestSource,
  version: string,
  match: string = version
): string => {
  if (latest.next !== undefined) {
    return latest.next.replaceAll('{version}', version).replaceAll('{match}', match);
  }
  const [start, end] = new RegExp(latest.pattern, 'd').exec(url)?.indices?.[1] ?? [];
  if (start === undefined || end === undefined) {
    throw new Error(`${latest.pattern} finds no version in ${url}`);
  }
  return `${url.slice(0, start)}${version}${url.slice(end)}`;
};
