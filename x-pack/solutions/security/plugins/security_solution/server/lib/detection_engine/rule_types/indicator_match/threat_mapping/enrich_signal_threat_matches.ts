/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, isObject } from 'lodash';
import { ENRICHMENT_TYPES, FEED_NAME_PATH } from '../../../../../../common/cti/constants';
import { robustGet } from '../../utils/source_fields_merging/utils/robust_field_access';
import { robustGetSubtree } from './robust_get_subtree';

import type { SignalSourceHit } from '../../types';
import type { ThreatEnrichment } from './types';
import type {
  MatchedHitAndQuery,
  SignalIdToMatchedQueriesMap,
} from './get_signal_id_to_matched_queries_map';
import type {
  ThreatMapping,
  ThreatMappingEntry,
} from '../../../../../../common/api/detection_engine';

export const MAX_NUMBER_OF_SIGNAL_MATCHES = 200;

const ENRICHMENTS_PATH = 'threat.enrichments';

/**
 * Builds one enrichment per non-negated threat mapping entry for every threat hit that matched a signal.
 *
 * The indicator is read with `robustGetSubtree`, so the threat document can be in nested notation
 * (standard index), dotted notation (`logsdb_columnar` index, where `_source` is one dotted key per
 * leaf and the `threat.indicator` object does not exist) or a mix of both, and the enrichment comes
 * out in nested notation either way.
 *
 * Threat documents holding an array of indicator objects:
 *  - standard index: `_source` keeps the objects and, as before, the first one is used.
 *  - columnar index: Elasticsearch rebuilds `_source` from doc values as one array per leaf
 *    (`threat.indicator.type: ['a', 'b']`, `threat.indicator.domain: ['x', 'y']`). The values keep
 *    their insertion order, but a leaf missing from one object shortens only that leaf's array, so
 *    positions cannot be trusted to line up and the original pairing is unrecoverable. Rather than
 *    guess, the enrichment carries one indicator whose leaves are multi-valued: nothing is dropped,
 *    nothing is fabricated, and the result is deterministic. Mapping `threat.indicator` as `nested`
 *    is the only way to keep the objects on a columnar index, and that case is handled like a
 *    standard index.
 */
export const buildEnrichments = ({
  hitsAndQueries,
  indicatorPath,
  threatMappings,
}: {
  hitsAndQueries: MatchedHitAndQuery[];
  indicatorPath: string;
  threatMappings: ThreatMapping;
}): ThreatEnrichment[] =>
  hitsAndQueries.flatMap((hitAndQuery) => {
    const { threatHit, query } = hitAndQuery;
    const threatSource = threatHit?._source ?? {};
    const indicatorValue = robustGetSubtree({ path: indicatorPath, document: threatSource });
    const feedName = (robustGet({ key: FEED_NAME_PATH, document: threatSource }) ?? '') as string;
    const indicator = ([indicatorValue].flat()[0] ?? {}) as Record<string, unknown>;
    if (!isObject(indicator)) {
      throw new Error(`Expected indicator field to be an object, but found: ${indicator}`);
    }
    const feed: { name?: string } = {};
    if (feedName) {
      feed.name = feedName;
    }

    const filteredEntries = threatMappings[query.threatMappingIndex].entries.filter(
      (entry) => entry.negate !== true
    );

    const dedupedThreatMappingEntries = filteredEntries.reduce<ThreatMappingEntry[]>(
      (accum, entry) => {
        if (!accum.some((addedEntry) => isEqual(addedEntry, entry))) {
          accum.push(entry);
        }
        return accum;
      },
      []
    );
    return dedupedThreatMappingEntries.map((entry) => ({
      indicator,
      feed,
      matched: {
        atomic: undefined,
        field: entry.field,
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        id: threatHit._id!,
        index: threatHit._index,
        type: ENRICHMENT_TYPES.IndicatorMatchRule,
      },
    }));
  });

/**
 * Appends the new enrichments to the signal's `threat.enrichments`.
 *
 * The signal's `_source` may be in nested notation (standard index) or dotted notation (`logsdb_columnar`
 * index), so existing enrichments and the matched atomic value are read with `robustGet`, and the
 * enrichments are written back in the notation the document already uses for `threat`:
 *  - a `threat` object (or array of objects) exists: write inside it, folding in a stray dotted
 *    `threat.enrichments` key
 *  - only dotted `threat.*` keys exist: write the dotted `threat.enrichments` key
 *  - no `threat` at all: create the `threat` object
 * This keeps the alert from carrying both flat `threat.*` keys and a nested `threat` object at once.
 */
const enrichSignalWithThreatMatches = (
  signalHit: SignalSourceHit,
  enrichmentsWithoutAtomic: ThreatEnrichment[]
) => {
  const source = signalHit._source ?? {};
  const threat = source.threat;
  if (threat != null && !isObject(threat)) {
    throw new Error(`Expected threat field to be an object, but found: ${threat}`);
  }
  // We are not using ENRICHMENT_DESTINATION_PATH here because the code above
  // and below make assumptions about its current value, 'threat.enrichments',
  // and making this code dynamic on an arbitrary path would introduce several
  // new issues.
  // existing enrichments may live under a dotted key, inside the `threat` object, or (if a
  // document was indexed in mixed notation) both; `robustGet` would return only the first,
  // so both are read and kept, each coerced to an array
  const dottedEnrichments = source[ENRICHMENTS_PATH];
  const nestedEnrichments = isObject(threat)
    ? (threat as Record<string, unknown>).enrichments
    : undefined;
  const existingEnrichments = [
    ...[dottedEnrichments ?? []].flat(),
    ...[nestedEnrichments ?? []].flat(),
  ];
  const newEnrichments = enrichmentsWithoutAtomic.map((enrichment) => ({
    ...enrichment,
    matched: {
      ...enrichment.matched,
      atomic: robustGet({ key: enrichment.matched.field, document: source }),
    },
  }));
  const enrichments = [...existingEnrichments, ...newEnrichments];

  if (isObject(threat)) {
    // `threat` is an object or, as Elasticsearch allows for object fields, an array of objects;
    // spreading keeps everything it held (array elements stay under their numeric keys, as
    // before). A dotted `threat.enrichments` key next to it was already read above and is
    // dropped so the alert does not end up with the enrichments in both notations.
    const { [ENRICHMENTS_PATH]: strayDottedEnrichments, ...rest } = source;
    return {
      ...signalHit,
      _source: { ...rest, threat: { ...(threat as Record<string, unknown>), enrichments } },
    };
  }

  const hasDottedThreatKeys = Object.keys(source).some((key) => key.startsWith('threat.'));
  if (hasDottedThreatKeys) {
    return { ...signalHit, _source: { ...source, [ENRICHMENTS_PATH]: enrichments } };
  }

  return { ...signalHit, _source: { ...source, threat: { enrichments } } };
};

/**
 * enrich signals threat matches using signalsMap(Map<string, ThreatMatchNamedQuery[]>) that has match named query results
 */
export const enrichSignalThreatMatchesFromSignalsMap = async (
  signals: SignalSourceHit[],
  indicatorPath: string,
  signalIdToMatchedQueriesMap: SignalIdToMatchedQueriesMap,
  threatMappings: ThreatMapping
): Promise<SignalSourceHit[]> => {
  if (signals.length === 0) {
    return [];
  }

  const enrichedSignals: SignalSourceHit[] = signals.map((signal) => {
    const enrichmentsForSignal = buildEnrichments({
      indicatorPath,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      hitsAndQueries: signalIdToMatchedQueriesMap.get(signal._id!) ?? [],
      threatMappings,
    });
    return enrichSignalWithThreatMatches(signal, enrichmentsForSignal);
  });

  return enrichedSignals;
};
