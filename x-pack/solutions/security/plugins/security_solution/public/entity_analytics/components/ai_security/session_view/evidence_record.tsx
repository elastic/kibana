/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, type ReactNode } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { readSourceRecordApi } from '../policies/policies_api';
import type { RecordRef } from './action_model';
import { FILE_ACTIONS } from './action_evidence';
import { Code } from './code_word';
import * as e from './evidence_translations';

export type EvidenceKind =
  | 'tool_call'
  | 'process'
  | 'file'
  | 'network'
  | 'cloudtrail'
  | 'prompt'
  | 'permission';

const MAX_RECORD_HEIGHT = 320;
const CHATGPT = 'openai_chatgpt_enterprise.custom_agents_log.event_details';

type Source = Record<string, unknown>;

/** A field of a record, whether the source nests it or keeps the dotted name. The first of a list. */
const get = (source: Source, path: string): unknown => {
  const value =
    source[path] !== undefined
      ? source[path]
      : path
          .split('.')
          .reduce<unknown>(
            (node, key) => (node && typeof node === 'object' ? (node as Source)[key] : undefined),
            source
          );
  return Array.isArray(value) ? value[0] : value;
};

const text = (source: Source, ...paths: string[]): string | undefined => {
  for (const path of paths) {
    const value = get(source, path);
    if (value !== undefined && value !== null && value !== '' && typeof value !== 'object') {
      return String(value);
    }
  }
  return undefined;
};

const words = (value: string | undefined) =>
  value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : undefined;

const getS3Key = (source: Source): string | undefined => {
  const resources = get(source, 'aws.cloudtrail.resources');
  const all = Array.isArray(resources) ? resources : [resources];
  for (const resource of all) {
    const arn = resource && typeof resource === 'object' ? (resource as Source).arn : undefined;
    const match = typeof arn === 'string' ? arn.match(/^arn:aws:s3:::[^/]+\/(.+)$/) : undefined;
    if (match) return match[1];
  }
  return undefined;
};

export interface EvidenceFact {
  readonly title: string;
  /** The value, or undefined when the record doesn't have it. */
  readonly value?: ReactNode;
}

const code = (value: string | undefined) => (value ? <Code>{value}</Code> : undefined);

/**
 * The facts that say what happened, for a kind of record, in the order the list shows them. A fact the
 * record doesn't have is still listed, so two records of one kind line up.
 */
export const getEvidenceFacts = (kind: EvidenceKind, source: Source): EvidenceFact[] => {
  const stamp = text(source, '@timestamp');
  const time: EvidenceFact = {
    title: e.FACT.time,
    value: stamp ? <PreferenceFormattedDate value={new Date(stamp)} /> : undefined,
  };
  if (kind === 'tool_call' && text(source, `${CHATGPT}.connector_id`)) {
    return [
      time,
      { title: e.FACT.connector, value: code(text(source, `${CHATGPT}.connector_id`)) },
      { title: e.FACT.action, value: code(text(source, `${CHATGPT}.action_name`)) },
      { title: e.FACT.status, value: words(text(source, `${CHATGPT}.status`, 'event.outcome')) },
      { title: e.FACT.account, value: text(source, 'user.email') },
    ];
  }
  switch (kind) {
    case 'tool_call': {
      const nanos = Number(get(source, 'event.duration'));
      return [
        time,
        { title: e.FACT.tool, value: code(text(source, 'gen_ai.tool.name')) },
        { title: e.FACT.outcome, value: words(text(source, 'event.outcome')) },
        {
          title: e.FACT.duration,
          value: Number.isFinite(nanos) && nanos > 0 ? `${Math.round(nanos / 1e6)} ms` : undefined,
        },
        {
          title: e.FACT.conversationId,
          value: code(
            text(
              source,
              'claude_code.events.session.id',
              `${CHATGPT}.run_id`,
              'attributes.gen_ai.conversation.id'
            )
          ),
        },
        { title: e.FACT.callId, value: code(text(source, 'gen_ai.tool.call.id')) },
      ];
    }
    case 'process':
      return [
        time,
        { title: e.FACT.commandLine, value: code(text(source, 'process.command_line')) },
        { title: e.FACT.executable, value: code(text(source, 'process.executable')) },
        { title: e.FACT.workingDirectory, value: code(text(source, 'process.working_directory')) },
        {
          title: e.FACT.parent,
          value: code(text(source, 'process.parent.name', 'process.parent.command_line')),
        },
        { title: e.FACT.user, value: text(source, 'process.user.name', 'user.name') },
        { title: e.FACT.machine, value: text(source, 'host.name') },
        { title: e.FACT.processId, value: text(source, 'process.pid') },
      ];
    case 'prompt':
      return [
        time,
        { title: e.FACT.promptId, value: code(text(source, 'claude_code.events.prompt.id')) },
        {
          title: e.FACT.conversationId,
          value: code(text(source, 'claude_code.events.session.id', 'gen_ai.conversation.id')),
        },
      ];
    case 'permission':
      return [
        time,
        { title: e.FACT.changedTo, value: code(text(source, 'claude_code.events.to_mode')) },
        { title: e.FACT.changedFrom, value: code(text(source, 'claude_code.events.from_mode')) },
        {
          title: e.FACT.conversationId,
          value: code(text(source, 'claude_code.events.session.id', 'gen_ai.conversation.id')),
        },
      ];
    case 'file': {
      const action = text(source, 'event.action');
      return [
        time,
        { title: e.FACT.happened, value: action ? (FILE_ACTIONS[action] ?? action) : undefined },
        { title: e.FACT.path, value: code(text(source, 'file.path')) },
        { title: e.FACT.process, value: code(text(source, 'process.name')) },
      ];
    }
    case 'network': {
      const domain = text(source, 'dns.question.name', 'destination.domain');
      const address = text(source, 'destination.address', 'destination.ip');
      const port = text(source, 'destination.port');
      const where = address && port ? `${address}:${port}` : address;
      return [
        time,
        {
          title: e.FACT.destination,
          value: code(domain && where ? `${domain} (${where})` : (domain ?? where)),
        },
        { title: e.FACT.process, value: code(text(source, 'process.name')) },
      ];
    }
    default: {
      const bucket = text(source, 'aws.cloudtrail.flattened.request_parameters.bucketName');
      const key = getS3Key(source);
      const errorCode = text(source, 'aws.cloudtrail.error_code');
      const outcome = words(text(source, 'event.outcome'));
      return [
        time,
        { title: e.FACT.request, value: code(text(source, 'event.action')) },
        { title: e.FACT.bucketKey, value: code(bucket && key ? `${bucket}/${key}` : bucket) },
        { title: e.FACT.principal, value: code(text(source, 'aws.cloudtrail.user_identity.arn')) },
        { title: e.FACT.sourceAddress, value: text(source, 'source.address', 'source.ip') },
        {
          title: e.FACT.requestOutcome,
          value: outcome && errorCode ? `${outcome} (${errorCode})` : outcome,
        },
      ];
    }
  }
};

/**
 * One record, read when its row first opens through the route the finding flyout reads its record
 * with. The result is kept, so opening the row again reads nothing.
 */
export const useEvidenceRecord = ({ index, id }: RecordRef) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.evidenceRecord, spaceId, index, id],
    enabled: !!spaceId,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) => readSourceRecordApi(http, { index, id }, signal),
  });
};

const OpenDocumentLink = ({
  record,
  onOpen,
}: {
  record: RecordRef;
  onOpen: (trigger: HTMLElement, record: RecordRef) => void;
}) => (
  <EuiButtonEmpty
    size="xs"
    flush="left"
    onClick={(event: React.MouseEvent<HTMLElement>) => onOpen(event.currentTarget, record)}
    data-test-subj="aiEvidenceOpenDocument"
  >
    {e.OPEN_IN_DOCUMENT_FLYOUT}
  </EuiButtonEmpty>
);

/** What an open row shows: the facts, the whole record behind a toggle, and the way to the document flyout. */
export const EvidenceDetails = ({
  kind,
  record,
  note,
  onOpen,
}: {
  kind: EvidenceKind;
  record: RecordRef;
  /** In a sentence, what a tag on the row means. */
  note?: string;
  onOpen: (trigger: HTMLElement, record: RecordRef) => void;
}) => {
  const read = useEvidenceRecord(record);
  const { euiTheme } = useEuiTheme();
  const [showFull, setShowFull] = useState(false);
  const fullId = useGeneratedHtmlId({ prefix: 'aiEvidenceFullRecord' });
  if (read.isLoading) {
    return <EuiSkeletonText lines={2} size="s" data-test-subj="aiEvidenceLoading" />;
  }
  if (read.isError) {
    return (
      <EuiText size="s" data-test-subj="aiEvidenceFailed">
        <p>{e.READ_FAILED}</p>
        <EuiButton
          size="s"
          color="text"
          onClick={() => read.refetch()}
          data-test-subj="aiEvidenceRetry"
        >
          {e.TRY_AGAIN}
        </EuiButton>
        <OpenDocumentLink record={record} onOpen={onOpen} />
      </EuiText>
    );
  }
  const source = read.data?.source;
  if (!read.data?.found || !source) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="aiEvidenceGone">
        {e.RECORD_GONE}
      </EuiText>
    );
  }
  return (
    <div data-test-subj="aiEvidenceDetails" css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <EuiDescriptionList
        type="column"
        compressed
        columnWidths={[1, 3]}
        titleProps={{ css: { color: euiTheme.colors.textSubdued, fontWeight: 'normal' } }}
        listItems={getEvidenceFacts(kind, source).map(({ title, value }) => ({
          title,
          description: value ?? e.NOT_RECORDED,
        }))}
      />
      {note && (
        <>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued">
            {note}
          </EuiText>
        </>
      )}
      <EuiSpacer size="xs" />
      <EuiButtonEmpty
        size="xs"
        flush="left"
        iconType={showFull ? 'chevronSingleDown' : 'chevronSingleRight'}
        iconSide="left"
        aria-expanded={showFull}
        aria-controls={fullId}
        onClick={() => setShowFull((shown) => !shown)}
        data-test-subj="aiEvidenceShowFull"
      >
        {showFull ? e.HIDE_FULL_RECORD : e.SHOW_FULL_RECORD}
      </EuiButtonEmpty>
      {showFull && (
        <EuiCodeBlock
          id={fullId}
          language="json"
          fontSize="s"
          paddingSize="s"
          isCopyable
          overflowHeight={MAX_RECORD_HEIGHT}
          aria-label={e.FULL_RECORD}
          data-test-subj="aiEvidenceFullRecord"
        >
          {JSON.stringify(source, null, 2)}
        </EuiCodeBlock>
      )}
      <EuiSpacer size="xs" />
      <OpenDocumentLink record={record} onOpen={onOpen} />
    </div>
  );
};
