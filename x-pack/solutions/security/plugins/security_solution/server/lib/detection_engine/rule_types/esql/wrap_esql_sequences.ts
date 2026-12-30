/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray, cloneDeep, omit } from 'lodash';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import type { EqlSequence, SearchTypes } from '../../../../../common/detection_engine/types';
import type {
  EqlBuildingBlockAlertLatest,
  EqlShellAlertLatest,
  WrappedAlert,
} from '../../../../../common/api/detection_engine/model/alerts';
import type { EsqlRuleParams } from '../../rule_schema';
import { buildAlertGroupFromSequence } from '../eql/build_alert_group_from_sequence';
import { buildReasonMessageForEqlAlert } from '../utils/reason_formatters';
import type { BuildReasonMessage } from '../utils/reason_formatters';
import type {
  SearchAfterAndBulkCreateReturnType,
  SecurityRuleServices,
  SecuritySharedParams,
  SignalSource,
} from '../types';
import { addToSearchAfterReturn, getMaxSignalsWarning } from '../utils/utils';
import { bulkCreate } from '../factories';
import { bulkCreateSuppressedSequencesInMemory } from '../utils/bulk_create_suppressed_alerts_in_memory';
import {
  alertSuppressionTypeGuard,
  getIsAlertSuppressionActive,
} from '../utils/get_is_alert_suppression_active';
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

// columns of a row that are not fields of the matched event
const NON_EVENT_COLUMNS = [
  '_id',
  '_index',
  '_version',
  EQL_SEQUENCE_COLUMN,
  EQL_SEQUENCE_STAGE_COLUMN,
  ...EQL_JOIN_KEYS_COLUMNS,
];

type EsqlRow = Record<string, SearchTypes>;
type SequenceEvent = EqlSequence<SignalSource>['events'][number];

/**
 * true if the ES|QL response comes from an `EQL` sequence query: the command then returns one row
 * per event, with the `_sequence` column telling which sequence the row belongs to
 */
export const isEqlSequenceResponse = ({
  isEqlQuery,
  columns,
}: {
  isEqlQuery: boolean;
  columns: Array<{ name: string }>;
}): boolean => isEqlQuery && columns.some((column) => column.name === EQL_SEQUENCE_COLUMN);

/** The join keys of a sequence: no value, one value or a list of values in the row */
const getJoinKeys = (row: EsqlRow): SearchTypes[] => {
  const [joinKeys = []] = EQL_JOIN_KEYS_COLUMNS.map((column) => row[column]).filter(
    (value) => value != null
  );
  return castArray(joinKeys);
};

/**
 * The event of a row, with the `_source` of the matched document as in the EQL rule type. A row
 * without an `_id` stands for a missing event (`![...]` in the EQL query).
 */
const buildSequenceEvent = (
  row: EsqlRow,
  sourceDocuments: Record<string, FetchedDocument[]>
): SequenceEvent => {
  const { _id: id, _index: index } = row;
  if (typeof id !== 'string') {
    return { _index: '', _id: '', _source: {}, missing: true };
  }

  const sourceDocument = getSourceDocument(sourceDocuments, id, String(index ?? ''));

  return {
    _id: id,
    _index: String(index || sourceDocument?._index || ''),
    // Elasticsearch returns a hit of its own for each event of each sequence. A fetched document is
    // shared by the sequences its event is part of, and building an alert changes the source it is
    // given, so each event gets its own copy. Without the document, the event is the row itself.
    _source: cloneDeep(sourceDocument?._source) ?? omit(row, NON_EVENT_COLUMNS),
    fields: cloneDeep(sourceDocument?.fields),
  };
};

/**
 * Groups the rows of an `EQL` sequence query back into sequences, in the shape the EQL rule type
 * gets them from `_eql/search`.
 *
 * It is the reverse of what Elasticsearch does to build the rows: it walks the sequences in order
 * and writes one row for each event of a sequence, in stage order. The rows of a sequence
 * therefore follow one another, and a new value of `_sequence` starts the next sequence.
 */
export const buildSequencesFromEsqlRows = ({
  rows,
  sourceDocuments,
}: {
  rows: EsqlRow[];
  sourceDocuments: Record<string, FetchedDocument[]>;
}): Array<EqlSequence<SignalSource>> => {
  const sequences: Array<EqlSequence<SignalSource>> = [];
  let currentSequence: SearchTypes | undefined;

  for (const row of rows) {
    if (sequences.length === 0 || row[EQL_SEQUENCE_COLUMN] !== currentSequence) {
      currentSequence = row[EQL_SEQUENCE_COLUMN];
      sequences.push({ join_keys: getJoinKeys(row), events: [] });
    }
    sequences[sequences.length - 1].events.push(buildSequenceEvent(row, sourceDocuments));
  }

  return sequences;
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

/**
 * Creates the alerts of an `EQL` sequence query: for each sequence a shell alert and its
 * building-block alerts, as the EQL rule type does. With alert suppression, the shell alerts are
 * suppressed by the EQL rule type's own sequence suppression.
 *
 * @returns the number of sequences alerted on
 */
export const createEqlSequenceAlerts = async ({
  rows,
  sourceDocuments,
  rowLimit,
  sharedParams,
  services,
  result,
  licensing,
}: {
  rows: EsqlRow[];
  sourceDocuments: Record<string, FetchedDocument[]>;
  rowLimit: number;
  sharedParams: SecuritySharedParams<EsqlRuleParams>;
  services: SecurityRuleServices;
  result: SearchAfterAndBulkCreateReturnType;
  licensing: LicensingPluginSetup;
}): Promise<number> => {
  const { completeRule, tuple, ruleExecutionLogger } = sharedParams;
  const allSequences = buildSequencesFromEsqlRows({ rows, sourceDocuments });
  // when the row limit is reached, the rows of the last sequence may be cut off
  const isLastSequenceCut = rows.length >= rowLimit;
  if (isLastSequenceCut) {
    allSequences.pop();
  }
  // The EQL engine returns the most recent sequences, oldest first. The extra sequence requested
  // to detect the limit is therefore the oldest one: keep the most recent ones, as the EQL rule
  // type does.
  const sequences = allSequences.slice(-tuple.maxSignals);

  result.alertsCandidateCount = sequences.length;

  const { alertSuppression } = completeRule.ruleParams;
  const isAlertSuppressionActive = await getIsAlertSuppressionActive({
    alertSuppression,
    licensing,
  });

  if (isAlertSuppressionActive && alertSuppressionTypeGuard(alertSuppression)) {
    await bulkCreateSuppressedSequencesInMemory({
      sharedParams,
      sequences,
      toReturn: result,
      services,
      buildReasonMessage: buildReasonMessageForEqlAlert,
      alertSuppression,
    });
  } else {
    const wrappedAlerts = wrapEsqlSequences({
      sharedParams,
      sequences,
      buildReasonMessage: buildReasonMessageForEqlAlert,
    });

    if (wrappedAlerts.length > 0) {
      const bulkCreateResult = await bulkCreate({ wrappedAlerts, services, sharedParams });
      addToSearchAfterReturn({ current: result, next: bulkCreateResult });
      ruleExecutionLogger.debug(
        `Alerts bulk creation completed. Sequences found: ${sequences.length}. Alerts created: ${bulkCreateResult.createdItemsCount}.`
      );
    }
  }

  if (isLastSequenceCut || allSequences.length > tuple.maxSignals) {
    result.warningMessages.push(getMaxSignalsWarning());
  }

  return sequences.length;
};
