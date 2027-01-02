'use strict';
// Quality scoring against the 8 known attack episodes (security-team#20887).
//   node score_quality.js build-map [--allow-unexpected]
//        -> data/episode_map_<ENV_LABEL>.json (alert id -> episode 1..8, read from ES; refuses an unexpected alert set)
//   node score_quality.js score <run.json> [--found-threshold 0.7] [--recall-threshold 0.5] [--allow-incomplete]
//        -> adds `quality` to run.json from raw/discoveries.json (scope rebuilt from the retrieved alert ids)
//   node score_quality.js --selftest
// Env for build-map: ES_URL, ES_USER + ES_PASSWORD (or ES_API_KEY), optional ALERTS_INDEX, ALERTS_PATTERN, ENV_LABEL (default 'local').
// For a local stack with dev certificates: NODE_EXTRA_CA_CERTS=<repo>/src/platform/packages/shared/kbn-dev-utils/certs/ca.crt
//
// ---------------------------------------------------------------------------------------------------------------
// DEFINITIONS (all thresholds are the STARTING VALUES, confirmed by the user on 2026-12-01; override per call or
// with the CLI flags; the values used are stored in `thresholds` of every result)
//
// Ground truth: every alert id belongs to one of 8 episodes (map built by build-map from the alert's source index
// name ...-ep<N>). "In scope" = the alerts that were sent to the model (`alertIdsInScope`; when it is not passed, all
// alerts of the in-scope episodes in the map, i.e. whole episodes are assumed: see `recallBasis` in the result).
//
// Per discovery (alert ids are de-duplicated inside a discovery; replacements map anonymized value -> original value
// as in the AD product helper and are applied by own-key lookup; ids that are not non-empty strings are `invalidIds`):
//   purity of episode e in a discovery = (its in-scope alerts of e) / (all its unique ids, unknown ids included)
//   kind (exclusive, the kinds sum to `discoveries`):
//     pure    some episode has purity >= foundThreshold (0.7)
//     merged  no pure episode, and >= 2 episodes each have >= mergeMinAlerts (2) in-scope alerts in it
//     diluted has in-scope alerts but is neither pure nor merged (for example 7 alerts of one episode + 4 unknown ids)
//     noise   it has ids, but none is an in-scope alert of an episode (unknown ids, or ids of out-of-scope alerts)
//     empty   it has no usable alert id
//   A discovery that is an exact duplicate of an earlier one (same id set) is flagged `duplicateOf`; it keeps its
//   kind but is ignored for matching and for fragments.
//
// Per in-scope episode e (size = its in-scope alerts):
//   Greedy one-to-one matching: candidate pairs (discovery d, episode e) with purity(e in d) >= foundThreshold,
//   from non-duplicate discoveries; sorted by recall (alerts of e in d / size) desc, purity desc, alert count desc,
//   discovery index asc, episode asc; each discovery and each episode is used at most once. The discovery matched to
//   e is its `bestDiscovery`; bestPureRecall = its recall (0 when none).
//   recallAny = fraction of e's alerts that appear in ANY discovery.
//   mergedShare = fraction of e's alerts that appear in a multi-episode discovery (>= 2 episodes with in-scope
//   alerts) in which e's purity is below foundThreshold (a small episode absorbed into another discovery).
//   state (exclusive, checked in this order; found + merged + partial + missed = scope):
//     found    bestPureRecall >= recallThreshold (0.5)
//     merged   mergedShare >= recallThreshold
//     partial  some discovery is pure for e (recall below the threshold), or recallAny >= recallThreshold
//     missed   anything else (no alert, or only stray alerts, of e reported)
//   split (an overlay, not a state) = e has >= 2 distinct non-duplicate "fragments"; a fragment is a discovery in
//   which e is the largest in-scope episode (ties count for each tied episode) with >= splitMinAlerts (2) alerts of e.
//   With `hostOf` given, `splitByHost` tells when the fragments are exactly the episode's hosts (a per-host grouping).
//
// Run level: alertCoverage = in-scope alerts reported in any discovery / in-scope alerts; pairwise precision =
// share of alert pairs that sit together in a discovery and belong to the same episode; pairwise recall = share of
// same-episode alert pairs that sit together in some discovery (null above 500 in-scope alerts).
// `merged` (existing field) now counts EPISODES in state merged; discoveries of kind merged are `mergedDiscoveries`.
// `noise` counts discoveries of kind noise; empty discoveries are `empty`; cited ids that are not in the map are `unmappedIds`, ids of alerts that were not in scope are `notInScopeIds`.
// ---------------------------------------------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DEFAULT_THRESHOLDS = Object.freeze({
  foundThreshold: 0.7, // purity: share of a discovery's ids that belong to one episode (default, to confirm)
  recallThreshold: 0.5, // recall: share of an episode's alerts a discovery must hold to count (default, to confirm)
  mergeMinAlerts: 2, // alerts an episode needs inside a discovery to count as part of a merge (default, to confirm)
  splitMinAlerts: 2, // alerts of an episode a discovery needs to count as a fragment of it (default, to confirm)
});
// Expected content of the dataset after loading (read from the 8 ep<N>alerts.ndjson files: 95 lines).
const EXPECTED_ALERTS_PER_EPISODE = Object.freeze({ 1: 9, 2: 11, 3: 32, 4: 16, 5: 5, 6: 5, 7: 6, 8: 11 });

const safeLabel = (label) => String(label ?? process.env.ENV_LABEL ?? 'local').replace(/[^A-Za-z0-9_.-]/g, '_');
const mapFileFor = (label) => path.join(DATA_DIR, `episode_map_${safeLabel(label)}.json`);
const MAP_FILE = mapFileFor();

// Episode number from an index name such as insights-alerts-l-ep3 or insights-alerts-ep3-2026.11.30 (not 'my-step2').
const EPISODE_RE = /(?:^|[-._])ep(\d+)(?=$|[-._])/i;

const episodeFromIndex = (indexName) => {
  const match = EPISODE_RE.exec(indexName || '');
  return match ? Number(match[1]) : null;
};

const own = (object, key) => object != null && Object.hasOwn(object, key);
const round = (value) => Number(value.toFixed(3));
const EPSILON = 1e-9;
const sortNumbers = (values) => [...values].sort((a, b) => a - b);

const checkThresholds = ({ foundThreshold, recallThreshold, mergeMinAlerts, splitMinAlerts }) => {
  for (const [name, value] of Object.entries({ foundThreshold, recallThreshold })) {
    if (typeof value !== 'number' || !(value > 0 && value <= 1)) {
      throw new RangeError(`${name} must be a number in (0, 1], got ${value}`);
    }
  }
  for (const [name, value] of Object.entries({ mergeMinAlerts, splitMinAlerts })) {
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`${name} must be an integer >= 1, got ${value}`);
    }
  }
};

/**
 * discoveries: [{ title, alertIds: string[] }]  (alert_ids is accepted too)
 * episodeOf: { [alertId]: episodeNumber }
 * episodesInScope: episode numbers of the alerts sent to the model (derived from alertIdsInScope when omitted)
 * alertIdsInScope: optional ids of the alerts sent to the model (needed for recall when the scope is not whole episodes)
 * replacements: optional { anonymizedValue: originalValue }; hostOf: optional { alertId: hostName }
 * Returns the summary described in the header; see `perEpisode` and `perDiscovery` for the details.
 */
const scoreDiscoveries = ({
  discoveries,
  episodeOf,
  episodesInScope,
  alertIdsInScope,
  replacements,
  hostOf,
  discoveriesSource,
  foundThreshold = DEFAULT_THRESHOLDS.foundThreshold,
  recallThreshold = DEFAULT_THRESHOLDS.recallThreshold,
  mergeMinAlerts = DEFAULT_THRESHOLDS.mergeMinAlerts,
  splitMinAlerts = DEFAULT_THRESHOLDS.splitMinAlerts,
}) => {
  if (!Array.isArray(discoveries)) {
    throw new TypeError('scoreDiscoveries: discoveries must be an array');
  }
  if (episodeOf == null || typeof episodeOf !== 'object') {
    throw new TypeError('scoreDiscoveries: episodeOf must be an object { alertId: episode }');
  }
  const thresholds = { foundThreshold, recallThreshold, mergeMinAlerts, splitMinAlerts };
  checkThresholds(thresholds);
  // replacements maps anonymized value -> original value (the AD direction). Alert ids (_id) are not anonymized by default and the
  // pipeline looks ids up as they are, so it should rarely apply; the lookup uses own keys only (ids like 'constructor' are unknown ids).
  const replace = replacements != null && typeof replacements === 'object' ? replacements : {};
  const warnings = [];
  const episodeNumber = (id) => (own(episodeOf, id) && Number.isInteger(episodeOf[id]) ? episodeOf[id] : null);

  // ---- scope: which alerts were sent to the model
  const providedIds = Array.isArray(alertIdsInScope)
    ? [...new Set(alertIdsInScope.filter((id) => typeof id === 'string' && id.trim() !== ''))]
    : null;
  let scopeCandidates = null;
  if (Array.isArray(episodesInScope)) {
    scopeCandidates = [...new Set(episodesInScope.map(Number).filter(Number.isInteger))];
  } else if (providedIds) {
    scopeCandidates = [...new Set(providedIds.map(episodeNumber).filter((episode) => episode != null))];
  } else {
    scopeCandidates = [];
    warnings.push('no episodesInScope and no alertIdsInScope: nothing to score against');
  }
  const candidateSet = new Set(scopeCandidates);
  const inScope = new Map(); // alert id -> episode
  let alertsNotInMap = null;
  if (providedIds) {
    alertsNotInMap = 0;
    for (const id of providedIds) {
      const episode = episodeNumber(id);
      if (episode == null) {
        alertsNotInMap += 1;
      } else if (candidateSet.has(episode)) {
        inScope.set(id, episode);
      }
    }
    if (alertsNotInMap > 0) {
      warnings.push(`${alertsNotInMap} of ${providedIds.length} in-scope alert ids are not in the episode map (other stack, or map built before the alerts existed?)`);
    }
  } else {
    for (const id of Object.keys(episodeOf)) {
      const episode = episodeNumber(id);
      if (episode != null && candidateSet.has(episode)) {
        inScope.set(id, episode);
      }
    }
  }
  const sizeOf = {};
  for (const episode of inScope.values()) {
    sizeOf[episode] = (sizeOf[episode] || 0) + 1;
  }
  const scopeEpisodes = sortNumbers(scopeCandidates.filter((episode) => sizeOf[episode] > 0));
  const emptyScope = scopeCandidates.filter((episode) => !(sizeOf[episode] > 0));
  if (emptyScope.length > 0) {
    warnings.push(`episodes ${emptyScope.join(',')} have no in-scope alert in the map and are left out of the scope`);
  }
  if (scopeEpisodes.length === 0) {
    warnings.push('no in-scope episode: the episode map does not cover the alerts of this run; quality is not valid');
  }
  const recallBasis = providedIds ? 'alertIdsInScope' : 'map (whole episodes assumed)';

  // ---- per discovery
  const outOfScopeEpisodes = new Set();
  const seenKeys = new Map();
  const perDiscovery = discoveries.map((discovery, index) => {
    const given = discovery != null ? discovery.alertIds ?? discovery.alert_ids : null;
    if (given != null && !Array.isArray(given)) {
      warnings.push(`discovery ${index}: alert ids are not an array; treated as empty`);
    }
    const rawIds = Array.isArray(given) ? given : [];
    let invalidIds = 0;
    const ids = new Set();
    let usable = 0;
    for (const raw of rawIds) {
      if (typeof raw !== 'string' || raw.trim() === '') {
        invalidIds += 1;
        continue;
      }
      usable += 1;
      ids.add(own(replace, raw) && typeof replace[raw] === 'string' ? replace[raw] : raw);
    }
    const byEpisode = new Map(); // episode -> in-scope ids
    let unmapped = 0;
    let notInScope = 0;
    for (const id of ids) {
      if (inScope.has(id)) {
        const episode = inScope.get(id);
        if (!byEpisode.has(episode)) byEpisode.set(episode, []);
        byEpisode.get(episode).push(id);
      } else if (episodeNumber(id) != null) {
        notInScope += 1;
        outOfScopeEpisodes.add(episodeNumber(id));
      } else {
        unmapped += 1;
      }
    }
    const total = ids.size;
    const inScopeAlerts = [...byEpisode.values()].reduce((sum, list) => sum + list.length, 0);
    const episodes = [...byEpisode.entries()]
      .map(([episode, list]) => ({
        episode,
        count: list.length,
        share: round(list.length / total),
        recall: round(list.length / sizeOf[episode]),
      }))
      .sort((a, b) => b.count - a.count || a.episode - b.episode);
    const pureEpisodes = episodes.filter((entry) => entry.count / total + EPSILON >= foundThreshold).map((entry) => entry.episode);
    let kind;
    if (total === 0) {
      kind = 'empty';
    } else if (inScopeAlerts === 0) {
      kind = 'noise';
    } else if (pureEpisodes.length > 0) {
      kind = 'pure';
    } else if (episodes.filter((entry) => entry.count >= mergeMinAlerts).length >= 2) {
      kind = 'merged';
    } else {
      kind = 'diluted';
    }
    let duplicateOf = null;
    if (total > 0) {
      const key = [...ids].sort().join('\u0000');
      if (seenKeys.has(key)) {
        duplicateOf = seenKeys.get(key);
      } else {
        seenKeys.set(key, index);
      }
    }
    const topCount = episodes.length ? episodes[0].count : 0;
    return {
      index,
      title: discovery?.title ?? null,
      alertCount: total,
      idsGiven: rawIds.length,
      duplicateIds: usable - total,
      invalidIds,
      inScopeAlerts,
      unmapped,
      notInScope,
      episodes,
      episodeCount: episodes.length,
      dominantEpisode: episodes.length ? episodes[0].episode : null,
      dominantShare: episodes.length ? episodes[0].share : 0,
      kind,
      duplicateOf,
      matchedEpisode: null,
      isFound: false,
      isMerged: kind === 'merged',
      isNoise: kind === 'noise',
      _byEpisode: byEpisode,
      _pure: pureEpisodes,
      _dominant: new Set(episodes.filter((entry) => entry.count === topCount).map((entry) => entry.episode)),
    };
  });

  // ---- greedy one-to-one matching of discoveries to episodes
  const candidates = [];
  for (const entry of perDiscovery) {
    if (entry.duplicateOf != null) continue;
    for (const episode of entry._pure) {
      if (!sizeOf[episode]) continue;
      const stats = entry.episodes.find((item) => item.episode === episode);
      candidates.push({ discovery: entry.index, episode, recall: stats.count / sizeOf[episode], share: stats.count / entry.alertCount, count: stats.count });
    }
  }
  candidates.sort((a, b) => b.recall - a.recall || b.share - a.share || b.count - a.count || a.discovery - b.discovery || a.episode - b.episode);
  const matchOfEpisode = {};
  const usedDiscoveries = new Set();
  for (const candidate of candidates) {
    if (matchOfEpisode[candidate.episode] || usedDiscoveries.has(candidate.discovery)) continue;
    matchOfEpisode[candidate.episode] = candidate;
    usedDiscoveries.add(candidate.discovery);
  }

  // ---- per episode
  const perEpisode = scopeEpisodes.map((episode) => {
    const size = sizeOf[episode];
    const reported = new Set();
    const absorbed = new Set();
    const touching = [];
    const pureDiscoveries = [];
    const fragments = [];
    for (const entry of perDiscovery) {
      const list = entry._byEpisode.get(episode);
      if (!list) continue;
      touching.push(entry.index);
      list.forEach((id) => reported.add(id));
      if (entry._pure.includes(episode)) pureDiscoveries.push(entry.index);
      if (entry.episodeCount >= 2 && !entry._pure.includes(episode)) {
        list.forEach((id) => absorbed.add(id));
      }
      if (entry.duplicateOf == null && list.length >= splitMinAlerts && entry._dominant.has(episode)) {
        fragments.push(entry.index);
      }
    }
    const match = matchOfEpisode[episode] || null;
    const bestPureRecall = match ? match.recall : 0;
    const recallAny = reported.size / size;
    const mergedShare = absorbed.size / size;
    let state;
    if (match && bestPureRecall + EPSILON >= recallThreshold) {
      state = 'found';
    } else if (mergedShare + EPSILON >= recallThreshold) {
      state = 'merged';
    } else if (pureDiscoveries.length > 0 || recallAny + EPSILON >= recallThreshold) {
      state = 'partial';
    } else {
      state = 'missed';
    }
    let splitByHost = null;
    if (fragments.length >= 2 && hostOf != null && typeof hostOf === 'object') {
      const hostSets = fragments.map((index) => new Set(perDiscovery[index]._byEpisode.get(episode).map((id) => (own(hostOf, id) ? hostOf[id] : null))));
      const allHosts = hostSets.flatMap((set) => [...set]);
      splitByHost = hostSets.every((set) => set.size === 1) && new Set(allHosts).size === allHosts.length && !allHosts.includes(null);
    }
    return {
      episode,
      size,
      state,
      bestDiscovery: match ? match.discovery : null,
      bestPureRecall: round(bestPureRecall),
      bestPurity: match ? round(match.share) : 0,
      recallAny: round(recallAny),
      alertsReported: reported.size,
      mergedShare: round(mergedShare),
      pureDiscoveries,
      fragments,
      split: fragments.length >= 2,
      splitByHost,
      discoveriesTouching: touching,
    };
  });
  for (const entry of perEpisode) {
    if (entry.bestDiscovery != null) {
      perDiscovery[entry.bestDiscovery].matchedEpisode = entry.episode;
      perDiscovery[entry.bestDiscovery].isFound = entry.state === 'found';
    }
  }

  // ---- run level
  const episodesWith = (state) => perEpisode.filter((entry) => entry.state === state).map((entry) => entry.episode);
  const splitEpisodes = perEpisode.filter((entry) => entry.split).map((entry) => entry.episode);
  const kinds = { pure: 0, merged: 0, diluted: 0, noise: 0, empty: 0 };
  for (const entry of perDiscovery) kinds[entry.kind] += 1;
  const reportedAll = new Set();
  for (const entry of perDiscovery) for (const list of entry._byEpisode.values()) list.forEach((id) => reportedAll.add(id));

  let pairwise = null;
  if (inScope.size > 0 && inScope.size <= 500) {
    const together = new Set();
    for (const entry of perDiscovery) {
      const list = [...entry._byEpisode.values()].flat().sort();
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) together.add(`${list[i]}\u0000${list[j]}`);
      }
    }
    let sameEpisode = 0;
    for (const key of together) {
      const [a, b] = key.split('\u0000');
      if (inScope.get(a) === inScope.get(b)) sameEpisode += 1;
    }
    const truePairs = Object.values(sizeOf).reduce((sum, size) => sum + (size * (size - 1)) / 2, 0);
    pairwise = {
      precision: together.size ? round(sameEpisode / together.size) : null,
      recall: truePairs ? round(sameEpisode / truePairs) : null,
      pairsTogether: together.size,
    };
  }
  const unmappedIds = perDiscovery.reduce((sum, entry) => sum + entry.unmapped, 0);
  const lowerBound = typeof discoveriesSource === 'string' && /generations API/i.test(discoveriesSource);
  if (lowerBound) {
    warnings.push('discoveries come from the generations API fallback: a discovery stored by an earlier run with the same alert set is not returned again, so quality is a lower bound');
  }
  if (kinds.empty > 0) warnings.push(`${kinds.empty} discoveries have no usable alert id`);
  if (unmappedIds > 0) warnings.push(`${unmappedIds} cited ids are not in the episode map`);

  const cleanDiscoveries = perDiscovery.map(({ _byEpisode, _pure, _dominant, ...rest }) => rest);
  return {
    scope: scopeEpisodes.length,
    scopeEpisodes,
    qualityValid: scopeEpisodes.length > 0,
    found: episodesWith('found').length,
    foundEpisodes: episodesWith('found'),
    merged: episodesWith('merged').length,
    mergedEpisodes: episodesWith('merged'),
    partial: episodesWith('partial').length,
    partialEpisodes: episodesWith('partial'),
    split: splitEpisodes.length,
    splitEpisodes,
    missed: episodesWith('missed').length,
    missedEpisodes: episodesWith('missed'),
    noise: kinds.noise,
    empty: kinds.empty,
    mergedDiscoveries: kinds.merged,
    discoveries: perDiscovery.length,
    discoveriesByKind: kinds,
    discoveriesWithUnknownIds: perDiscovery.filter((entry) => entry.alertCount > 0 && entry.unmapped > 0).length,
    duplicateDiscoveries: perDiscovery.filter((entry) => entry.duplicateOf != null).length,
    unmappedIds,
    notInScopeIds: perDiscovery.reduce((sum, entry) => sum + entry.notInScope, 0),
    duplicateIds: perDiscovery.reduce((sum, entry) => sum + entry.duplicateIds, 0),
    invalidIds: perDiscovery.reduce((sum, entry) => sum + entry.invalidIds, 0),
    outOfScopeEpisodes: sortNumbers(outOfScopeEpisodes),
    alertsInScope: inScope.size,
    alertsReported: reportedAll.size,
    alertCoverage: inScope.size ? round(reportedAll.size / inScope.size) : null,
    alertsNotInMap,
    pairwise,
    largestDiscoveryAlerts: perDiscovery.reduce((max, entry) => Math.max(max, entry.alertCount), 0),
    episodesPerDiscovery: perDiscovery.map((entry) => entry.episodeCount),
    inScopeAlertsPerEpisode: { ...sizeOf },
    recallBasis,
    lowerBound,
    discoveriesSource: discoveriesSource ?? null,
    warnings,
    thresholds,
    perEpisode,
    perDiscovery: cleanDiscoveries,
  };
};

// ---------------------------------------------------------------------------------------------------------------
// build-map

const authHeader = () => {
  if (process.env.ES_API_KEY) {
    return `ApiKey ${process.env.ES_API_KEY}`;
  }
  const user = process.env.ES_USER;
  const password = process.env.ES_PASSWORD;
  if (!user || !password) {
    throw new Error('Set ES_USER and ES_PASSWORD (or ES_API_KEY)');
  }
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
};

const describeFetchError = (error) => {
  const code = error?.cause?.code || '';
  if (/CERT|SELF_SIGNED|TLS/i.test(code)) {
    return `${error.message} (${code}): for dev certificates set NODE_EXTRA_CA_CERTS=<repo>/src/platform/packages/shared/kbn-dev-utils/certs/ca.crt`;
  }
  return `${error.message}${code ? ` (${code})` : ''}`;
};

const samePerEpisode = (actual, expected) => {
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  return [...keys].every((key) => (actual[key] || 0) === (expected[key] || 0));
};

const buildMap = async ({ allowUnexpected = false } = {}) => {
  const esUrl = process.env.ES_URL;
  if (!esUrl) {
    throw new Error('Set ES_URL');
  }
  const index = process.env.ALERTS_INDEX || '.alerts-security.alerts-default';
  const pattern = process.env.ALERTS_PATTERN || 'insights-alerts-l-*';
  const label = safeLabel();
  let body;
  let ok;
  let status;
  try {
    // One request: 10000 is the default max_result_window; the expected set is 95 alerts.
    const response = await fetch(`${esUrl.replace(/\/+$/, '')}/${index}/_search`, {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        size: 10000,
        track_total_hits: true,
        _source: false,
        fields: ['kibana.alert.ancestors.index', 'kibana.alert.rule.uuid', 'host.name'],
        query: { bool: { filter: [{ wildcard: { 'kibana.alert.ancestors.index': pattern } }] } },
      }),
    });
    ok = response.ok;
    status = response.status;
    body = await response.json();
  } catch (error) {
    throw new Error(`ES search failed: ${describeFetchError(error)}`);
  }
  if (!ok) {
    throw new Error(`ES search failed: ${status} ${JSON.stringify(body).slice(0, 400)}`);
  }
  const total = body.hits.total?.value;
  if (body.hits.total?.relation === 'gte' || total > body.hits.hits.length) {
    throw new Error(`${total}+ alerts matched but only ${body.hits.hits.length} were returned; narrow ALERTS_PATTERN (map not written)`);
  }
  const map = {};
  const hostOf = {};
  const perEpisode = {};
  const rules = new Set();
  let skipped = 0;
  for (const hit of body.hits.hits) {
    const indices = hit.fields?.['kibana.alert.ancestors.index'] ?? [];
    const episode = indices.map(episodeFromIndex).find((value) => value != null);
    if (episode == null) {
      skipped += 1;
      continue;
    }
    // The alert document _id equals kibana.alert.uuid, which is what the pilot's ES|QL retrieval returns as _id.
    map[hit._id] = episode;
    perEpisode[episode] = (perEpisode[episode] || 0) + 1;
    const host = hit.fields?.['host.name']?.[0];
    if (host) hostOf[hit._id] = host;
    (hit.fields?.['kibana.alert.rule.uuid'] ?? []).forEach((uuid) => rules.add(uuid));
  }
  const mapped = Object.keys(map).length;
  console.log(`episode map: ${mapped} alerts (hits total ${total}), skipped ${skipped} without an ep<N> index name; rules: ${rules.size}`);
  console.log('alerts per episode:', JSON.stringify(perEpisode));
  const expected = samePerEpisode(perEpisode, EXPECTED_ALERTS_PER_EPISODE) && skipped === 0 && rules.size <= 1;
  if (!expected) {
    const message = `unexpected alert set: expected ${JSON.stringify(EXPECTED_ALERTS_PER_EPISODE)} (95 alerts, one rule), got ${JSON.stringify(perEpisode)}, skipped ${skipped}, rules ${rules.size}`;
    if (!allowUnexpected) {
      throw new Error(`${message}; map not written (two rules on the same docs, a partial load, a wrong pattern or space, or alerts not created yet; --allow-unexpected writes it anyway)`);
    }
    console.warn(`WARNING: ${message}; written because --allow-unexpected was given`);
  }
  let origin = esUrl;
  try {
    origin = new URL(esUrl).origin;
  } catch {
    // keep the raw value if it is not a URL
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = mapFileFor(label);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ label, esUrl: origin, builtAt: new Date().toISOString(), index, pattern, perEpisode, rules: [...rules], map, hostOf }, null, 2));
  fs.renameSync(tmp, file);
  console.log(`written ${file}`);
};

const loadMap = (label) => {
  const file = mapFileFor(label);
  if (!fs.existsSync(file)) {
    return null;
  }
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (stored == null || typeof stored.map !== 'object' || stored.map === null) {
    throw new Error(`${file} has no 'map' object; rebuild it with build-map`);
  }
  return stored;
};

// ---------------------------------------------------------------------------------------------------------------
// score <run.json>

const readJsonIfExists = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

const scoreRunFile = (runFile, options = {}) => {
  const runDir = path.dirname(runFile);
  const run = JSON.parse(fs.readFileSync(runFile, 'utf8'));
  if (!options.allowIncomplete && typeof run.status === 'string' && run.status !== 'completed') {
    throw new Error(`run status is '${run.status}': not scored (a failed run would show as 0 found; --allow-incomplete scores it anyway)`);
  }
  const stored = loadMap(run.env);
  if (!stored) {
    throw new Error(`No ${mapFileFor(run.env)}; run: node score_quality.js build-map (with ENV_LABEL=${safeLabel(run.env)})`);
  }
  const raw = readJsonIfExists(path.join(runDir, 'raw', 'discoveries.json'));
  if (!raw) {
    throw new Error(`No ${path.join(runDir, 'raw', 'discoveries.json')}`);
  }
  // In-scope ids: saved by the driver when present, else the output of retrieve_alert_ids in raw/execution.json.
  let alertIdsInScope = Array.isArray(raw.alertIdsInScope) ? raw.alertIdsInScope : null;
  if (!alertIdsInScope) {
    const execution = readJsonIfExists(path.join(runDir, 'raw', 'execution.json'));
    const step = (execution?.stepExecutions || []).find((item) => item.stepId === 'retrieve_alert_ids');
    alertIdsInScope = Array.isArray(step?.output?.values) ? step.output.values.map((row) => row[0]) : null;
  }
  const quality = scoreDiscoveries({
    discoveries: raw.discoveries,
    episodeOf: stored.map,
    hostOf: stored.hostOf,
    episodesInScope: alertIdsInScope ? undefined : run.episodesInScope,
    alertIdsInScope: alertIdsInScope ?? undefined,
    replacements: raw.replacements || {},
    discoveriesSource: run.discoveriesSource,
    ...options.thresholds,
  });
  if (!quality.qualityValid) {
    throw new Error(`no in-scope episode: the episode map does not cover the alerts of this run (other stack, or map built before the alerts existed?). ${quality.warnings.join('; ')}`);
  }
  run.episodesInScope = quality.scopeEpisodes;
  if (quality.alertsNotInMap != null) run.alertsNotInMap = quality.alertsNotInMap;
  run.quality = quality;
  const tmp = `${runFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(run, null, 2));
  fs.renameSync(tmp, runFile);
  return quality;
};

// ---------------------------------------------------------------------------------------------------------------
// self-test

const selfTest = () => {
  const failures = [];
  let checks = 0;
  const expectEqual = (label, actual, expected) => {
    checks += 1;
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };
  const expectThrows = (label, fn) => {
    checks += 1;
    try {
      fn();
      failures.push(`${label}: expected a throw`);
    } catch {
      // expected
    }
  };

  // Real dataset sizes: 9 11 32 16 5 5 6 11. Alert ids are e<episode>_<i>; ep3 and ep8 have two hosts (21+11, 8+3).
  const sizes = EXPECTED_ALERTS_PER_EPISODE;
  const episodeOf = {};
  const hostOf = {};
  for (const [episode, size] of Object.entries(sizes)) {
    for (let i = 0; i < size; i += 1) {
      episodeOf[`e${episode}_${i}`] = Number(episode);
      hostOf[`e${episode}_${i}`] = (episode === '3' && i >= 21) || (episode === '8' && i >= 8) ? `h${episode}b` : `h${episode}a`;
    }
  }
  const ep = (episode, from = 0, to = sizes[episode]) => Array.from({ length: to - from }, (_, i) => `e${episode}_${from + i}`);
  const all = [1, 2, 3, 4, 5, 6, 7, 8];
  const score = (discoveries, extra = {}) => scoreDiscoveries({ discoveries, episodeOf, episodesInScope: all, ...extra });
  const summary = (q) => [q.found, q.merged, q.partial, q.missed, q.split, q.noise, q.discoveries];

  // 1. perfect output: one discovery per episode
  let q = score(all.map((n) => ({ title: `ep${n}`, alertIds: ep(n) })));
  expectEqual('perfect: found merged partial missed split noise discoveries', summary(q), [8, 0, 0, 0, 0, 0, 8]);
  expectEqual('perfect: coverage and pairwise', [q.alertCoverage, q.pairwise.precision, q.pairwise.recall], [1, 1, 1]);
  expectEqual('perfect: kinds', q.discoveriesByKind, { pure: 8, merged: 0, diluted: 0, noise: 0, empty: 0 });

  // 2. old scenario (ep1 clean, ep2 in two pieces, one ep1+ep3 mix, one unknown id), scope 1..3
  q = scoreDiscoveries({
    episodesInScope: [1, 2, 3],
    episodeOf,
    discoveries: [
      { title: 'ep1 clean', alertIds: ep(1) },
      { title: 'ep2 part 1', alertIds: ep(2, 0, 6) },
      { title: 'ep2 part 2', alertIds: ep(2, 6, 11) },
      { title: 'ep1+ep3 mix', alertIds: [...ep(1, 0, 3), ...ep(3, 0, 4)] },
      { title: 'noise', alertIds: ['zzz'] },
    ],
  });
  expectEqual('old scenario: found merged partial missed split noise discoveries', summary(q), [2, 0, 0, 1, 1, 1, 5]);
  expectEqual('old scenario: found/missed episodes', [q.foundEpisodes, q.missedEpisodes, q.splitEpisodes], [[1, 2], [3], [2]]);
  expectEqual('old scenario: merged discoveries', q.mergedDiscoveries, 1);

  // 3. RAN examples of the review: 8 discoveries with 2 alerts each must not score found 8/8
  q = score(all.map((n) => ({ alertIds: ep(n, 0, 2) })));
  expectEqual('8 x 2 alerts: found merged partial missed', summary(q).slice(0, 4), [0, 0, 8, 0]);
  expectEqual('8 x 2 alerts: coverage', [q.alertsReported, q.alertCoverage], [16, 0.168]);
  q = score(all.map((n) => ({ alertIds: ep(n, 0, 1) })));
  expectEqual('8 x 1 alert: found partial', [q.found, q.partial], [0, 8]);

  // 4. one 95-alert discovery: a merge of all episodes, not 'missed 8'
  q = score([{ alertIds: all.flatMap((n) => ep(n)) }]);
  expectEqual('all 95 in one: found merged partial missed', summary(q).slice(0, 4), [0, 8, 0, 0]);
  expectEqual('all 95 in one: kind, coverage, largest, episodes per discovery', [q.mergedDiscoveries, q.alertCoverage, q.largestDiscoveryAlerts, q.episodesPerDiscovery], [1, 1, 95, [8]]);

  // 5. ep3 + ep5 + ep6 whole in one discovery, scope 3,5,6: ep3 is pure (76%), ep5 and ep6 are absorbed
  q = score([{ alertIds: [...ep(3), ...ep(5), ...ep(6)] }], { episodesInScope: [3, 5, 6] });
  expectEqual('ep3+ep5+ep6: found merged missed', [q.foundEpisodes, q.mergedEpisodes, q.missedEpisodes], [[3], [5, 6], []]);

  // 6. merge by shared user: {1,2,3,4,6,7} and {5,8}
  q = score([{ alertIds: [1, 2, 3, 4, 6, 7].flatMap((n) => ep(n)) }, { alertIds: [5, 8].flatMap((n) => ep(n)) }]);
  expectEqual('merge by user: found merged missed mergedDiscoveries', [q.found, q.merged, q.missed, q.mergedDiscoveries, q.alertCoverage], [0, 8, 0, 2, 1]);

  // 7. two whole episodes in one discovery
  q = score([{ alertIds: [...ep(1), ...ep(2)] }], { episodesInScope: [1, 2] });
  expectEqual('ep1+ep2 in one: merged missed', [q.merged, q.missed, q.discoveriesByKind.merged], [2, 0, 1]);

  // 8. five-way even merge: a merged discovery, no pure episode, the counters add up
  q = score([{ alertIds: [1, 2, 3, 4, 5].flatMap((n) => ep(n, 0, 5)) }], { episodesInScope: [1, 2, 3, 4, 5] });
  expectEqual('five-way merge: kind and sum', [q.discoveriesByKind.merged, q.found + q.merged + q.partial + q.missed], [1, 5]);

  // 9. 70/30: pure for ep1 (found), the 3 ep2 alerts (27%) are not enough for merged or partial
  q = score([{ alertIds: [...ep(1, 0, 7), ...ep(2, 0, 3)] }], { episodesInScope: [1, 2] });
  expectEqual('70/30: found missed kinds', [q.foundEpisodes, q.missedEpisodes, q.discoveriesByKind.pure], [[1], [2], 1]);

  // 10. absorbed small episode: one pure 1-alert ep5 discovery, the other 4 ep5 alerts inside an ep8 discovery
  q = score([{ alertIds: ep(5, 0, 1) }, { alertIds: [...ep(8), ...ep(5, 1, 5)] }], { episodesInScope: [5, 8] });
  expectEqual('absorbed ep5: found merged', [q.foundEpisodes, q.mergedEpisodes], [[8], [5]]);

  // 11. scope filter: scope [5] with two pure ep3 discoveries; ep3 is not counted anywhere
  q = score([{ alertIds: ep(3, 0, 16) }, { alertIds: ep(3, 16, 32) }], { episodesInScope: [5] });
  expectEqual('scope [5]: found split missed noise out-of-scope', [q.found, q.split, q.missed, q.noise, q.outOfScopeEpisodes], [0, 0, 1, 2, [3]]);

  // 12. split with a mixed fragment (60%) still counts as split
  q = score([{ alertIds: ep(2, 0, 6) }, { alertIds: [...ep(2, 6, 9), 'x1', 'x2'] }], { episodesInScope: [2] });
  expectEqual('mixed fragment: found split kinds', [q.found, q.split, q.discoveriesByKind.diluted], [1, 1, 1]);

  // 13. per-host output: ep3 as 21 + 11 is split, and says so with hostOf
  q = score([{ alertIds: ep(3, 0, 21) }, { alertIds: ep(3, 21, 32) }], { episodesInScope: [3], hostOf });
  expectEqual('per-host ep3: found split byHost recall', [q.found, q.split, q.perEpisode[0].splitByHost, q.perEpisode[0].bestPureRecall], [1, 1, true, 0.656]);

  // 14. the same discovery twice is not a split
  q = score([{ alertIds: ep(6) }, { alertIds: ep(6) }], { episodesInScope: [6] });
  expectEqual('duplicate: split duplicates', [q.split, q.duplicateDiscoveries, q.found], [0, 1, 1]);

  // 15. empty, missing, null ids; unknown ids; kinds sum to discoveries
  q = score([{ alertIds: [] }, { title: 'none' }, { alertIds: null }, { alertIds: ['zzz'] }, { alertIds: [...ep(1, 0, 7), 'u1', 'u2', 'u3', 'u4'] }, { alertIds: [...ep(2, 0, 7), 'u1', 'u2', 'u3'] }], { episodesInScope: [1, 2] });
  expectEqual('unknown ids: kinds', q.discoveriesByKind, { pure: 1, merged: 0, diluted: 1, noise: 1, empty: 3 });
  expectEqual('unknown ids: counters', [q.unmappedIds, q.discoveriesWithUnknownIds, Object.values(q.discoveriesByKind).reduce((a, b) => a + b, 0) === q.discoveries], [8, 3, true]);

  // 16. replacements: anonymized -> original (the AD direction); a reversed map does not resolve; prototype-named ids
  q = score([{ alertIds: ['tok1', ...ep(1, 1, 9)] }], { episodesInScope: [1], replacements: { tok1: 'e1_0' } });
  expectEqual('replacements AD direction', [q.found, q.unmappedIds], [1, 0]);
  q = score([{ alertIds: ['tok1', ...ep(1, 1, 9)] }], { episodesInScope: [1], replacements: { e1_0: 'tok1' } });
  expectEqual('replacements reversed: unknown id', q.unmappedIds, 1);
  q = score([{ alertIds: ['constructor', '__proto__', 'toString', '', 7, null, ...ep(5)] }], { episodesInScope: [5], replacements: {} });
  expectEqual('prototype ids and invalid ids (5 of 8 ids = diluted)', [q.unmappedIds, q.invalidIds, q.partial, q.discoveriesByKind.diluted], [3, 3, 1, 1]);

  // 17. alertIdsInScope: a subset of an episode gives its real recall; without it whole episodes are assumed
  q = score([{ alertIds: ep(8, 0, 5) }], { episodesInScope: [8], alertIdsInScope: ep(8, 0, 5) });
  expectEqual('subset with ids', [q.found, q.perEpisode[0].bestPureRecall, q.recallBasis], [1, 1, 'alertIdsInScope']);
  q = score([{ alertIds: ep(8, 0, 5) }], { episodesInScope: [8] });
  expectEqual('subset without ids', [q.found, q.perEpisode[0].bestPureRecall, q.recallBasis], [0, 0.455, 'map (whole episodes assumed)']);
  q = score([{ alertIds: ep(8, 0, 5) }], { alertIdsInScope: [...ep(8, 0, 5), 'gone'] });
  expectEqual('scope from ids', [q.scopeEpisodes, q.alertsNotInMap, q.found], [[8], 1, 1]);

  // 18. no scope: not valid, no throw; bad input
  q = scoreDiscoveries({ discoveries: [{ alertIds: ep(1) }], episodeOf, episodesInScope: null });
  expectEqual('null scope', [q.qualityValid, q.scope, q.warnings.length > 0], [false, 0, true]);
  q = scoreDiscoveries({ discoveries: [{ alert_ids: ep(1) }], episodeOf, episodesInScope: [1] });
  expectEqual('alert_ids shape', q.found, 1);
  expectThrows('discoveries null', () => scoreDiscoveries({ discoveries: null, episodeOf, episodesInScope: [1] }));
  expectThrows('bad threshold', () => score([], { foundThreshold: 0 }));
  q = scoreDiscoveries({ discoveries: [{ alertIds: 'abc' }], episodeOf, episodesInScope: [1] });
  expectEqual('ids as string', [q.discoveriesByKind.empty, q.warnings.some((w) => /not an array/.test(w))], [1, true]);

  // 19. greedy one-to-one: a discovery pure for two episodes (threshold 0.5) is matched once
  q = score([{ alertIds: [...ep(5), ...ep(6)] }], { episodesInScope: [5, 6], foundThreshold: 0.5 });
  expectEqual('one-to-one', [q.found, q.partial], [1, 1]);

  // 20. discoveries from the fallback are marked as a lower bound
  q = score([{ alertIds: ep(6) }], { episodesInScope: [6], discoveriesSource: 'attack_discovery generations API' });
  expectEqual('lower bound', q.lowerBound, true);

  // 21. episode number from index names
  expectEqual('episodeFromIndex', ['insights-alerts-l-ep3', 'insights-alerts-ep3-2026.11.30', 'my-step2', 'insights-alerts-l-ep12', null].map(episodeFromIndex), [3, 3, null, 12, null]);

  if (failures.length > 0) {
    throw new Error(`selftest failed (${failures.length} of ${checks} checks):\n  ${failures.join('\n  ')}`);
  }
  console.log(`selftest ok (${checks} checks)`);
};

module.exports = {
  scoreDiscoveries,
  episodeFromIndex,
  loadMap,
  scoreRunFile,
  buildMap,
  mapFileFor,
  MAP_FILE,
  DATA_DIR,
  DEFAULT_THRESHOLDS,
  EXPECTED_ALERTS_PER_EPISODE,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const [command, arg] = argv;
  const main = async () => {
    if (command === '--selftest') {
      return selfTest();
    }
    if (command === 'build-map') {
      return buildMap({ allowUnexpected: argv.includes('--allow-unexpected') });
    }
    if (command === 'score' && arg) {
      const thresholds = {};
      if (flag('--found-threshold') !== undefined) thresholds.foundThreshold = Number(flag('--found-threshold'));
      if (flag('--recall-threshold') !== undefined) thresholds.recallThreshold = Number(flag('--recall-threshold'));
      const quality = scoreRunFile(path.resolve(arg), { thresholds, allowIncomplete: argv.includes('--allow-incomplete') });
      const { perDiscovery, perEpisode, episodesPerDiscovery, inScopeAlertsPerEpisode, ...summary } = quality;
      const episodes = perEpisode.map(({ episode, size, state, bestPureRecall, recallAny }) => ({ episode, size, state, bestPureRecall, recallAny }));
      return console.log(JSON.stringify({ ...summary, episodes }));
    }
    return console.log('usage: node score_quality.js build-map [--allow-unexpected] | score <run.json> [--found-threshold x] [--recall-threshold x] [--allow-incomplete] | --selftest');
  };
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
