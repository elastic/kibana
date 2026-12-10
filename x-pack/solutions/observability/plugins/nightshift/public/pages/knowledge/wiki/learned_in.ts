/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  LearnedIn,
  LearnedInChange,
  LearnedInKind,
  LearnedInRun,
} from '@kbn/nightshift-investigations-plugin/common';

/**
 * "Learned in": which Nightshift work (an investigation, a scan, a chat) produced a piece of
 * knowledge. Source is where the information lives; the two are different things.
 *
 * The URL says it with `learned_in=<run id>` (several ids joined by commas) and
 * `learned_in_kind=investigation|scan|chat` for every run of a kind. The older `investigation=`
 * param is read as `learned_in`.
 */
export const LEARNED_IN_PARAM = 'learned_in';
export const LEARNED_IN_KIND_PARAM = 'learned_in_kind';
export const LEGACY_INVESTIGATION_PARAM = 'investigation';

export const LEARNED_IN_KIND_VALUES: readonly LearnedInKind[] = ['investigation', 'scan', 'chat'];

export const isLearnedInKind = (value: string | null | undefined): value is LearnedInKind =>
  (LEARNED_IN_KIND_VALUES as readonly string[]).includes(value ?? '');

/** Where a group of entries sits when nothing says which work wrote them. */
export const ADDED_IN_NIGHTSHIFT = i18n.translate('xpack.nightshift.learnedIn.addedInNightshift', {
  defaultMessage: 'Added in Nightshift',
});

export const LEARNED_IN_LABEL = i18n.translate('xpack.nightshift.learnedIn.label', {
  defaultMessage: 'Learned in',
});

export const KIND_LABELS: Record<LearnedInKind, { all: string; recent: string; one: string }> = {
  investigation: {
    all: i18n.translate('xpack.nightshift.learnedIn.allInvestigations', {
      defaultMessage: 'All investigations',
    }),
    recent: i18n.translate('xpack.nightshift.learnedIn.recentInvestigations', {
      defaultMessage: 'Recent investigations',
    }),
    one: i18n.translate('xpack.nightshift.learnedIn.investigation', {
      defaultMessage: 'Investigation',
    }),
  },
  scan: {
    all: i18n.translate('xpack.nightshift.learnedIn.allScans', { defaultMessage: 'All scans' }),
    recent: i18n.translate('xpack.nightshift.learnedIn.recentScans', {
      defaultMessage: 'Recent scans',
    }),
    one: i18n.translate('xpack.nightshift.learnedIn.scan', { defaultMessage: 'Scan' }),
  },
  chat: {
    all: i18n.translate('xpack.nightshift.learnedIn.allChats', { defaultMessage: 'All chats' }),
    recent: i18n.translate('xpack.nightshift.learnedIn.recentChats', {
      defaultMessage: 'Recent chats',
    }),
    one: i18n.translate('xpack.nightshift.learnedIn.chat', { defaultMessage: 'Chat' }),
  },
};

/** Something a record or wiki page carries: the latest run and every run that touched it. */
export interface LearnedInCarrier {
  learnedIn?: LearnedIn;
  learnedInChanges?: LearnedInChange[];
}

/** The newest run last, as stored; the latest `learned_in` is added when the list lacks it. */
export const mergeChanges = (
  ...lists: Array<readonly LearnedInChange[] | undefined>
): LearnedInChange[] => {
  const byId = new Map<string, LearnedInChange>();
  for (const change of lists.flatMap((list) => list ?? [])) {
    const existing = byId.get(change.id);
    // A run that created it stays `created`; the later time and label win.
    byId.set(change.id, {
      ...change,
      change: existing?.change === 'created' ? 'created' : change.change,
    });
  }
  return [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
};

/** Every run id that wrote the record, plus the investigations a page was found in. */
export const learnedInIdsOf = (
  carrier: LearnedInCarrier,
  investigationIds: readonly string[] = []
): string[] => [
  ...new Set([
    ...(carrier.learnedInChanges ?? []).map(({ id }) => id),
    ...(carrier.learnedIn ? [carrier.learnedIn.id] : []),
    ...investigationIds,
  ]),
];

/** The kinds of run that wrote it. An older page found in an investigation counts as one. */
export const learnedInKindsOf = (
  carrier: LearnedInCarrier,
  investigationIds: readonly string[] = []
): LearnedInKind[] => [
  ...new Set<LearnedInKind>([
    ...(carrier.learnedInChanges ?? []).map(({ kind }) => kind),
    ...(carrier.learnedIn ? [carrier.learnedIn.kind] : []),
    ...(investigationIds.length > 0 ? (['investigation'] as const) : []),
  ]),
];

/**
 * Learn method: how a piece of knowledge was learned, not which run: an investigation, a chat or a
 * scan (one method, whichever source was scanned).
 */
export const LEARN_METHOD_PARAM = 'method';

/** The learn method of one run. */
export const learnMethodOf = (run: Pick<LearnedIn, 'kind'>): LearnedInKind => run.kind;

/** Every way the record was learned. An older page found in an investigation counts as one. */
export const learnMethodsOf = (
  carrier: LearnedInCarrier,
  investigationIds: readonly string[] = []
): LearnedInKind[] => learnedInKindsOf(carrier, investigationIds);

/** "Investigation", "Chat", "Scan". */
export const learnMethodLabel = (method: string): string =>
  isLearnedInKind(method) ? KIND_LABELS[method].one : method;

/** What a run did to the record: created it (New) or changed it (Updated). */
export const changeOf = (
  carrier: LearnedInCarrier,
  runId: string
): LearnedInChange['change'] | undefined =>
  carrier.learnedInChanges?.find(({ id }) => id === runId)?.change ??
  (carrier.learnedIn?.id === runId ? 'updated' : undefined);

/** The label a run is shown under, from the records that carry it. */
export const labelsFrom = (carriers: readonly LearnedInCarrier[]): Map<string, string> => {
  const labels = new Map<string, string>();
  for (const carrier of carriers) {
    for (const run of [
      ...(carrier.learnedInChanges ?? []),
      ...(carrier.learnedIn ? [carrier.learnedIn] : []),
    ]) {
      if (run.label) {
        labels.set(run.id, run.label);
      }
    }
  }
  return labels;
};

/**
 * The scans the connectors have run (latest and earlier), by scan id. A rescan that finds nothing
 * new stamps no entry, so a link to that scan would otherwise match nothing the wiki has seen and
 * fall back to being read as an investigation.
 */
export const scanRunsOf = (
  connectors: ReadonlyArray<{
    latest: { scan_id: string; label?: string };
    history?: ReadonlyArray<{ scan_id: string; label?: string }>;
  }>
): Map<string, { label?: string }> => {
  const runs = new Map<string, { label?: string }>();
  for (const { latest, history = [] } of connectors) {
    for (const scan of [latest, ...history]) {
      runs.set(scan.scan_id, { label: scan.label });
    }
  }
  return runs;
};

/** `a,b` in the URL to ids. */
export const splitRunIds = (values: readonly string[]): string[] => [
  ...new Set(
    values
      .flatMap((value) => value.split(','))
      .map((id) => id.trim())
      .filter(Boolean)
  ),
];

/**
 * The dropdown's picked rows: `kind:<kind>` for a whole kind and `run:<id>` for one run. They are
 * kept in one list so the dropdown can show both; the URL splits them again.
 */
export const KIND_ROW = 'kind:';
export const RUN_ROW = 'run:';

export const toRows = (runIds: readonly string[], kinds: readonly string[]): string[] => [
  ...kinds.map((kind) => `${KIND_ROW}${kind}`),
  ...runIds.map((id) => `${RUN_ROW}${id}`),
];

export const fromRows = (
  rows: readonly string[]
): { runIds: string[]; kinds: LearnedInKind[] } => ({
  kinds: rows
    .filter((row) => row.startsWith(KIND_ROW))
    .map((row) => row.slice(KIND_ROW.length))
    .filter(isLearnedInKind),
  runIds: rows.filter((row) => row.startsWith(RUN_ROW)).map((row) => row.slice(RUN_ROW.length)),
});

/** How many entries a run holds, in words: "9 teams · 140 services · 12 wiki entries". */
export const describeRunCounts = (run: Pick<LearnedInRun, 'counts' | 'count'>): string => {
  const parts = [
    run.counts.teams > 0
      ? i18n.translate('xpack.nightshift.learnedIn.countTeams', {
          defaultMessage: '{count, plural, one {# team} other {# teams}}',
          values: { count: run.counts.teams },
        })
      : undefined,
    run.counts.services > 0
      ? i18n.translate('xpack.nightshift.learnedIn.countServices', {
          defaultMessage: '{count, plural, one {# service} other {# services}}',
          values: { count: run.counts.services },
        })
      : undefined,
    run.counts.wiki > 0
      ? i18n.translate('xpack.nightshift.learnedIn.countWiki', {
          defaultMessage: '{count, plural, one {# wiki entry} other {# wiki entries}}',
          values: { count: run.counts.wiki },
        })
      : undefined,
  ].filter(Boolean);
  return parts.join(' · ');
};

/**
 * What a record learned in a run may do when `Confirm all` is pressed: only suggested records.
 * Kept here so the banner and the group headers agree on the wording.
 */
export const confirmAllLabel = (count: number): string =>
  i18n.translate('xpack.nightshift.learnedIn.confirmAll', {
    defaultMessage: 'Confirm all {count}',
    values: { count },
  });

/** A stored record's Learned in, as the carrier the helpers above read. */
export const carrierOf = (record: {
  learned_in?: LearnedIn;
  learned_in_changes?: LearnedInChange[];
}): LearnedInCarrier => ({
  learnedIn: record.learned_in,
  learnedInChanges: record.learned_in_changes,
});

/**
 * Whether a record was learned in one of the runs, or in one of the kinds of run; with both, it
 * has to be both. Nothing picked is every record.
 */
export const matchesLearnedIn = (
  carrier: LearnedInCarrier,
  runIds: readonly string[] = [],
  kinds: readonly string[] = [],
  investigationIds: readonly string[] = []
): boolean =>
  (runIds.length === 0 ||
    learnedInIdsOf(carrier, investigationIds).some((id) => runIds.includes(id))) &&
  (kinds.length === 0 ||
    learnedInKindsOf(carrier, investigationIds).some((kind) => kinds.includes(kind)));

/** How many of the records were learned in each kind of run. */
export const countByKind = (
  carriers: readonly LearnedInCarrier[]
): Record<LearnedInKind, number> => {
  const counts: Record<LearnedInKind, number> = { investigation: 0, scan: 0, chat: 0 };
  for (const carrier of carriers) {
    for (const kind of learnedInKindsOf(carrier)) {
      counts[kind] += 1;
    }
  }
  return counts;
};

/** The Learned in values of a list's URL: `learned_in=a,b` and `learned_in_kind=scan`. */
export const learnedInFromParams = (
  params: URLSearchParams
): { runIds: string[]; kinds: LearnedInKind[] } => ({
  runIds: splitRunIds(params.getAll(LEARNED_IN_PARAM)),
  kinds: splitRunIds(params.getAll(LEARNED_IN_KIND_PARAM)).filter(isLearnedInKind),
});
