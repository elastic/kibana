/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { CONFIDENCE_ORDER, confidenceLabel, type RecordConfidenceLevel } from './confidence';
import type { KnownState, ServiceRow, TeamRow } from './ownership_model';

/** Group by for the Services and Teams lists: rows in collapsible sections by one value. */

export type GroupBy = 'none' | 'team' | 'source' | 'state' | 'confidence';

export const SERVICE_GROUPS: GroupBy[] = ['none', 'team', 'source', 'state', 'confidence'];
export const TEAM_GROUPS: GroupBy[] = ['none', 'source', 'confidence'];

export const parseGroupBy = (
  value: string | null | undefined,
  allowed: readonly GroupBy[]
): GroupBy | undefined => allowed.find((group) => group === value);

const STORAGE_PREFIX = 'nightshift.ownership.groupBy.';

/** What a person chose last time. Storage can be blocked, so every access is guarded. */
export const readStoredGroupBy = (list: string, allowed: readonly GroupBy[]): GroupBy => {
  try {
    return parseGroupBy(window.localStorage.getItem(STORAGE_PREFIX + list), allowed) ?? 'none';
  } catch {
    return 'none';
  }
};

export const storeGroupBy = (list: string, value: GroupBy) => {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + list, value);
  } catch {
    // Not remembered; the URL still carries it.
  }
};

export type GroupableRow = Pick<ServiceRow | TeamRow, 'state' | 'connectors'> & {
  name: string;
  confidence?: { level: RecordConfidenceLevel };
  /** Services: Elasticsearch data and the connectors; Group by Source uses it before `connectors`. */
  sourceIds?: string[];
  owner?: { team: string; name: string; status: string };
};

export interface RowGroup<Row> {
  /** The value to filter by: a team id, a connector id or a state. Undefined for the "none" group. */
  value?: string;
  label: string;
  rows: Row[];
  /** How many rows are in each state; a zero is left out. */
  states: Partial<Record<KnownState, number>>;
  /** The team's own state, for a team group. */
  ownerConfirmed?: boolean;
  /** The "No owner" / "No source" group, listed last. */
  isNone?: boolean;
}

const STATE_ORDER: KnownState[] = ['confirmed', 'known', 'suggested'];

const countStates = (rows: ReadonlyArray<{ state: KnownState }>) => {
  const states: Partial<Record<KnownState, number>> = {};
  for (const row of rows) {
    states[row.state] = (states[row.state] ?? 0) + 1;
  }
  return states;
};

export const NO_OWNER_LABEL = i18n.translate('xpack.nightshift.grouping.noOwner', {
  defaultMessage: 'No owner',
});
export const NO_SOURCE_LABEL = i18n.translate('xpack.nightshift.grouping.noSource', {
  defaultMessage: 'No source',
});

/**
 * Splits rows into groups, biggest first with the "No owner" / "No source" group last. A row in
 * several connected sources is in each of their groups. `sourceName` names a connector id.
 */
export const groupRows = <Row extends GroupableRow>(
  rows: readonly Row[],
  groupBy: GroupBy,
  {
    stateLabel,
    sourceName,
  }: { stateLabel: (state: KnownState) => string; sourceName: (id: string) => string }
): Array<RowGroup<Row>> => {
  if (groupBy === 'none') {
    return [];
  }
  const groups = new Map<string, RowGroup<Row>>();
  const add = (key: string, init: Omit<RowGroup<Row>, 'rows' | 'states'>, row: Row) => {
    const group = groups.get(key) ?? { ...init, rows: [], states: {} };
    group.rows.push(row);
    groups.set(key, group);
  };
  for (const row of rows) {
    if (groupBy === 'team') {
      row.owner
        ? add(
            row.owner.team,
            {
              value: row.owner.team,
              label: row.owner.name,
              ownerConfirmed: row.owner.status !== 'suggested',
            },
            row
          )
        : add('', { label: NO_OWNER_LABEL, isNone: true }, row);
    } else if (groupBy === 'source') {
      const ids = row.sourceIds ?? row.connectors;
      if (ids.length === 0) {
        add('', { label: NO_SOURCE_LABEL, isNone: true }, row);
      }
      for (const id of ids) {
        add(id, { value: id, label: sourceName(id) }, row);
      }
    } else if (groupBy === 'confidence') {
      const level = row.confidence?.level ?? 'low';
      add(level, { value: level, label: confidenceLabel(level) }, row);
    } else {
      add(row.state, { value: row.state, label: stateLabel(row.state) }, row);
    }
  }
  const result = [...groups.values()].map((group) => ({
    ...group,
    states: countStates(group.rows),
  }));
  if (groupBy === 'confidence') {
    // High, Medium, Low: a fixed order, not the biggest first.
    return result.sort(
      (a, b) =>
        CONFIDENCE_ORDER.indexOf(a.value as RecordConfidenceLevel) -
        CONFIDENCE_ORDER.indexOf(b.value as RecordConfidenceLevel)
    );
  }
  return result.sort(
    (a, b) =>
      Number(a.isNone ?? false) - Number(b.isNone ?? false) ||
      b.rows.length - a.rows.length ||
      (groupBy === 'state'
        ? STATE_ORDER.indexOf(a.value as KnownState) - STATE_ORDER.indexOf(b.value as KnownState)
        : a.label.localeCompare(b.label))
  );
};

/** How many groups each option would make over these rows: "Team · 14 values". */
export const valueCounts = <Row extends GroupableRow>(
  rows: readonly Row[],
  options: readonly GroupBy[],
  names: { stateLabel: (state: KnownState) => string; sourceName: (id: string) => string }
): Record<GroupBy, number> => {
  const counts = { none: 0, team: 0, source: 0, state: 0, confidence: 0 } as Record<
    GroupBy,
    number
  >;
  for (const option of options) {
    counts[option] = groupRows(rows, option, names).filter((group) => !group.isNone).length;
  }
  return counts;
};
