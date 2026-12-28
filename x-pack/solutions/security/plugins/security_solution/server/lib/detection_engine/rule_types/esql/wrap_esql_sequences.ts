/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep } from 'lodash';
import type { EqlSequence, SearchTypes } from '../../../../../common/detection_engine/types';
import type {
  EqlBuildingBlockAlertLatest,
  EqlShellAlertLatest,
  WrappedAlert,
} from '../../../../../common/api/detection_engine/model/alerts';
import type { EsqlRuleParams } from '../../rule_schema';
import { buildAlertGroupFromSequence } from '../eql/build_alert_group_from_sequence';
import type { BuildReasonMessage } from '../utils/reason_formatters';
import type { SecuritySharedParams, SignalSource } from '../types';
import type { FetchedDocument } from './fetch_source_documents';
import { getSourceDocument } from './utils';

/**
 * Columns the ES|QL `EQL` source command adds to each row of a sequence query. They describe the
 * sequence the row belongs to and are not fields of the matched event.
 */
export const EQL_SEQUENCE_COLUMN = '_sequence';
export const EQL_SEQUENCE_STAGE_COLUMN = '_sequence_stage';
// the column was named `join_keys` in earlier Elasticsearch snapshot builds
export const EQL_JOIN_KEYS_COLUMNS = ['_join_keys', 'join_keys'];

const EQL_SEQUENCE_COLUMNS = [
  EQL_SEQUENCE_COLUMN,
  EQL_SEQUENCE_STAGE_COLUMN,
  ...EQL_JOIN_KEYS_COLUMNS,
];

/**
 * true if the ES|QL response comes from an `EQL` sequence query: the command then returns one row
 * per event, with the `_sequence` column telling which sequence the row belongs to
 */
export const hasEqlSequenceColumn = (columns: Array<{ name: string }>): boolean =>
  columns.some((column) => column.name === EQL_SEQUENCE_COLUMN);

/**
 * Groups the rows of an `EQL` sequence query back into sequences, in the shape the EQL rule type
 * gets them from `_eql/search`. Rows arrive ordered by sequence, then by stage.
 *
 * Each event carries the `_source` of the matched document, as it does in the EQL rule type, so
 * that building-block and shell alerts have the same form for both rule types. A row without an
 * `_id` stands for a missing event (`![...]` in the EQL query).
 */
export const buildSequencesFromEsqlRows = ({
  rows,
  sourceDocuments,
}: {
  rows: Array<Record<string, SearchTypes>>;
  sourceDocuments: Record<string, FetchedDocument[]>;
}): Array<EqlSequence<SignalSource>> => {
  const sequences = new Map<unknown, EqlSequence<SignalSource>>();

  for (const row of rows) {
    const { _id: id, _index: index, _version: version, ...columns } = row;
    const sequenceKey = row[EQL_SEQUENCE_COLUMN];

    let sequence = sequences.get(sequenceKey);
    if (sequence == null) {
      const joinKeys = EQL_JOIN_KEYS_COLUMNS.map((column) => row[column]).find(
        (value) => value != null
      );
      sequence = {
        join_keys: joinKeys == null ? [] : Array.isArray(joinKeys) ? joinKeys : [joinKeys],
        events: [],
      };
      sequences.set(sequenceKey, sequence);
    }

    if (typeof id !== 'string') {
      sequence.events.push({ _index: '', _id: '', _source: {}, missing: true });
    } else {
      const sourceDocument = getSourceDocument(
        sourceDocuments,
        id,
        typeof index === 'string' ? index : ''
      );
      // without the source document, fall back to the columns of the row
      const rowSource: SignalSource = { ...columns };
      EQL_SEQUENCE_COLUMNS.forEach((column) => delete rowSource[column]);

      sequence.events.push({
        _id: id,
        _index: (typeof index === 'string' && index) || sourceDocument?._index || '',
        // an event can be part of more than one sequence, and building an alert changes the
        // source it is given, so each sequence needs its own copy
        _source: cloneDeep(sourceDocument?._source) ?? rowSource,
        fields: cloneDeep(sourceDocument?.fields),
      });
    }
  }

  return [...sequences.values()];
};

/**
 * The ES|QL rule type counterpart of the EQL rule type's `wrapSequences`: builds a shell alert and
 * its building-block alerts for each sequence.
 */
export const wrapEsqlSequences = ({
  sharedParams,
  sequences,
  buildReasonMessage,
}: {
  sharedParams: SecuritySharedParams<EsqlRuleParams>;
  sequences: Array<EqlSequence<SignalSource>>;
  buildReasonMessage: BuildReasonMessage;
}) =>
  sequences.reduce<
    Array<WrappedAlert<EqlShellAlertLatest> | WrappedAlert<EqlBuildingBlockAlertLatest>>
  >((acc, sequence) => {
    const { shellAlert, buildingBlocks } = buildAlertGroupFromSequence({
      sharedParams,
      sequence,
      buildReasonMessage,
    });
    if (shellAlert) {
      acc.push(shellAlert, ...buildingBlocks);
    }
    return acc;
  }, []);
