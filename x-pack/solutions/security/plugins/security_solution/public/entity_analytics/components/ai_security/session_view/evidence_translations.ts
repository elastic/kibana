/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.evidence';
const t = (id: string, defaultMessage: string) => i18n.translate(`${ID}.${id}`, { defaultMessage });

export const NOT_RECORDED = t('notRecorded', 'Not recorded');
export const SHOW_FULL_RECORD = t('showFullRecord', 'Show full record');
export const HIDE_FULL_RECORD = t('hideFullRecord', 'Hide full record');
export const OPEN_IN_DOCUMENT_FLYOUT = t('openInDocumentFlyout', 'Open in document flyout');
export const RECORD_GONE = t('recordGone', 'This record is no longer in the source');
export const READ_FAILED = t('readFailed', "The record couldn't be read");
export const TRY_AGAIN = t('tryAgain', 'Try again');
export const FULL_RECORD = t('fullRecord', 'The whole record');
export const MATCHED_NOTE = t('matchedNote', 'Matched to this tool call by its command text');

export const FACT = {
  time: t('fact.time', 'Time'),
  tool: t('fact.tool', 'Tool'),
  outcome: t('fact.outcome', 'Outcome the tool reported'),
  duration: t('fact.duration', 'Duration'),
  conversationId: t('fact.conversationId', 'Conversation ID'),
  callId: t('fact.callId', 'Call ID'),
  commandLine: t('fact.commandLine', 'Command line'),
  executable: t('fact.executable', 'Executable'),
  workingDirectory: t('fact.workingDirectory', 'Working directory'),
  parent: t('fact.parent', 'Parent process'),
  user: t('fact.user', 'Operating system user'),
  machine: t('fact.machine', 'Machine'),
  processId: t('fact.processId', 'Process ID'),
  happened: t('fact.happened', 'What happened'),
  path: t('fact.path', 'Path'),
  process: t('fact.process', 'Process'),
  destination: t('fact.destination', 'Destination'),
  request: t('fact.request', 'Request'),
  bucketKey: t('fact.bucketKey', 'Bucket and key'),
  principal: t('fact.principal', 'Principal'),
  sourceAddress: t('fact.sourceAddress', 'Source address'),
  requestOutcome: t('fact.requestOutcome', 'Outcome'),
  connector: t('fact.connector', 'Connector'),
  action: t('fact.action', 'Action'),
  status: t('fact.status', 'Status'),
  account: t('fact.account', 'Account'),
  promptId: t('fact.promptId', 'Prompt ID'),
  changedTo: t('fact.changedTo', 'Changed to'),
  changedFrom: t('fact.changedFrom', 'Changed from'),
};
