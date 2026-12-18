/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface BundleListEntry {
  name: string;
  /** Absolute URL. */
  uri: string;
  creationToken: number;
  /** A checkpoint has no prerequisites: `<seq>-full.bundle`. */
  full: boolean;
}

/**
 * Parses the subset of the git `bundle-uri` list format the feed uses (git-config syntax):
 *
 *   [bundle]
 *     version = 1
 *     mode = all
 *     heuristic = creationToken
 *   [bundle "1"]
 *     uri = 1.bundle
 *     creationToken = 1
 */
export function parseBundleList(text: string, listUrl: string): BundleListEntry[] {
  const sections = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;

  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#') && !line.startsWith(';'));

  for (const line of lines) {
    const section = line.match(/^\[bundle(?:\s+"([^"]+)")?\]$/);

    if (section) {
      current = {};
      sections.set(section[1] ?? '', current);
    } else {
      const pair = line.match(/^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/);

      if (!pair || !current) {
        throw new Error(`Unrecognized line in bundle list: "${line}"`);
      }

      current[pair[1].toLowerCase()] = pair[2];
    }
  }

  const global = sections.get('');

  if (global?.heuristic !== 'creationToken') {
    throw new Error('Bundle list must use the creationToken heuristic');
  }

  const entries: BundleListEntry[] = [];

  for (const [name, values] of [...sections].filter(([sectionName]) => sectionName !== '')) {
    const creationToken = Number(values.creationtoken);

    if (!values.uri || !Number.isSafeInteger(creationToken) || creationToken < 1) {
      throw new Error(`Bundle "${name}" needs a uri and a positive integer creationToken`);
    }

    entries.push({
      name,
      uri: new URL(values.uri, listUrl).toString(),
      creationToken,
      full: name.endsWith('-full'),
    });
  }

  return entries;
}

/**
 * Chooses the bundles to apply, in order, to get from `fromSeq` (undefined: nothing synced yet) to
 * `toSeq`. Prefers incrementals only. Falls back to the newest checkpoint at or below `toSeq`
 * plus the incrementals after it when the chain from `fromSeq` is incomplete or there is no
 * `fromSeq`.
 */
export function selectBundles(
  entries: readonly BundleListEntry[],
  fromSeq: number | undefined,
  toSeq: number
): BundleListEntry[] {
  const incrementals = new Map(
    entries.filter((entry) => !entry.full).map((entry) => [entry.creationToken, entry])
  );

  if (fromSeq !== undefined) {
    const chain = collectChain(incrementals, fromSeq, toSeq);

    if (chain) {
      return chain;
    }
  }

  const checkpoint = entries
    .filter((entry) => entry.full && entry.creationToken <= toSeq)
    .sort((a, b) => b.creationToken - a.creationToken)[0];

  if (checkpoint) {
    const chain = collectChain(incrementals, checkpoint.creationToken, toSeq);

    if (chain) {
      return [checkpoint, ...chain];
    }
  } else if (fromSeq === undefined) {
    // No checkpoint: a feed that was never checkpointed is read from its first publication.
    const chain = collectChain(incrementals, 0, toSeq);

    if (chain) {
      return chain;
    }
  }

  throw new Error(`Bundle list cannot cover seq ${fromSeq ?? 'start'}..${toSeq}`);
}

function collectChain(
  incrementals: ReadonlyMap<number, BundleListEntry>,
  afterSeq: number,
  toSeq: number
): BundleListEntry[] | undefined {
  const chain: BundleListEntry[] = [];

  for (let seq = afterSeq + 1; seq <= toSeq; seq++) {
    const entry = incrementals.get(seq);

    if (!entry) {
      return undefined;
    }

    chain.push(entry);
  }

  return chain;
}
