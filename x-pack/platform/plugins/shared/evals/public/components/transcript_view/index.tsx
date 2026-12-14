/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { EvaluationTurnScore, Transcript, TranscriptTurn } from '@kbn/evals-common';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useExampleTranscript } from '../../hooks/use_evals_api';
import * as i18n from './translations';

const formatScore = (score: number | null | undefined) =>
  score == null ? i18n.SCORE_NOT_AVAILABLE : score.toFixed(2);

const TurnScoreBadge: React.FC<{ turnScore: EvaluationTurnScore }> = ({ turnScore }) => {
  const { evaluator } = turnScore;
  const badge = (
    <EuiBadge color="hollow" tabIndex={evaluator.explanation ? 0 : undefined}>
      {`${evaluator.name}: ${formatScore(evaluator.score)}${
        evaluator.label ? ` (${evaluator.label})` : ''
      }`}
    </EuiBadge>
  );
  return evaluator.explanation ? (
    <EuiToolTip content={evaluator.explanation}>{badge}</EuiToolTip>
  ) : (
    badge
  );
};

const TurnPanel: React.FC<{
  turn: TranscriptTurn;
  turnScores: EvaluationTurnScore[];
  onTraceClick?: (traceId: string) => void;
}> = ({ turn, turnScores, onTraceClick }) => {
  const stepsAccordionId = useGeneratedHtmlId({ prefix: `transcriptSteps-${turn.id}` });
  const steps = turn.steps ?? [];

  return (
    <EuiPanel hasBorder paddingSize="s" data-test-subj={`evalsTranscriptTurn-${turn.id}`}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <strong>{i18n.getTurnTitle(turn.index, turn.id)}</strong>
          </EuiText>
        </EuiFlexItem>
        {turn.status !== 'completed' && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="danger">{i18n.getStatusBadge(turn.status)}</EuiBadge>
          </EuiFlexItem>
        )}
        {turn.truncated && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={i18n.TRUNCATED_TOOLTIP}>
              <EuiBadge color="warning" tabIndex={0}>
                {i18n.TRUNCATED_BADGE}
              </EuiBadge>
            </EuiToolTip>
          </EuiFlexItem>
        )}
        <EuiFlexItem />
        {onTraceClick &&
          turn.trace_ids.map((traceId) => (
            <EuiFlexItem grow={false} key={traceId}>
              <EuiToolTip content={i18n.getTraceButtonLabel(traceId)} disableScreenReaderOutput>
                <EuiButtonIcon
                  size="xs"
                  iconType="chartWaterfall"
                  onClick={() => onTraceClick(traceId)}
                  aria-label={i18n.getTraceButtonLabel(traceId)}
                />
              </EuiToolTip>
            </EuiFlexItem>
          ))}
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" css={{ whiteSpace: 'pre-wrap' }}>
        <p>
          <strong>{i18n.USER_LABEL}: </strong>
          {turn.message}
        </p>
        <p>
          <strong>{i18n.AGENT_LABEL}: </strong>
          {turn.reply ?? <em>{i18n.NO_REPLY}</em>}
        </p>
      </EuiText>
      {steps.length > 0 && (
        <EuiAccordion
          id={stepsAccordionId}
          buttonContent={<EuiText size="xs">{i18n.getToolCallsLabel(steps.length)}</EuiText>}
          paddingSize="xs"
        >
          <EuiCodeBlock
            language="json"
            fontSize="s"
            paddingSize="s"
            overflowHeight={300}
            isCopyable
          >
            {JSON.stringify(steps, null, 2)}
          </EuiCodeBlock>
        </EuiAccordion>
      )}
      {turnScores.length > 0 && (
        <>
          <EuiSpacer size="xs" />
          <EuiFlexGroup gutterSize="xs" wrap responsive={false} aria-label={i18n.TURN_SCORES_LABEL}>
            {turnScores.map((turnScore) => (
              <EuiFlexItem grow={false} key={`${turnScore.turn_id}-${turnScore.evaluator.name}`}>
                <TurnScoreBadge turnScore={turnScore} />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
};

export interface TranscriptViewProps {
  transcript: Transcript;
  turnScores: EvaluationTurnScore[];
  onTraceClick?: (traceId: string) => void;
}

/** Every conversation and turn of a multi-turn example in order, with each turn's scores. */
export const TranscriptView: React.FC<TranscriptViewProps> = ({
  transcript,
  turnScores,
  onTraceClick,
}) => {
  const scoresByTurn = useMemo(() => {
    const byTurn = new Map<string, EvaluationTurnScore[]>();
    for (const turnScore of turnScores) {
      byTurn.set(turnScore.turn_id, [...(byTurn.get(turnScore.turn_id) ?? []), turnScore]);
    }
    return byTurn;
  }, [turnScores]);
  const { conversations, failure } = transcript;

  return (
    <div data-test-subj="evalsTranscriptView">
      {failure && (
        <>
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.getFailureTitle(failure.phase)}
            text={<p>{failure.message}</p>}
            data-test-subj="evalsTranscriptFailure"
          />
          <EuiSpacer size="m" />
        </>
      )}
      {conversations.map((conversation) => (
        <section key={conversation.id}>
          {conversations.length > 1 && (
            <>
              <EuiTitle size="xxs">
                <h3>{i18n.getConversationTitle(conversation.id)}</h3>
              </EuiTitle>
              <EuiSpacer size="xs" />
            </>
          )}
          <EuiFlexGroup direction="column" gutterSize="s">
            {conversation.turns.map((turn) => (
              <EuiFlexItem key={turn.id}>
                <TurnPanel
                  turn={turn}
                  turnScores={scoresByTurn.get(turn.id) ?? []}
                  onTraceClick={onTraceClick}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
          <EuiSpacer size="m" />
        </section>
      ))}
    </div>
  );
};

export interface ExampleRepetitionRef {
  experimentId: string;
  datasetId: string;
  executionId?: string;
  exampleId: string;
  repetitionIndex: number;
}

export const TranscriptFlyout: React.FC<{
  example: ExampleRepetitionRef;
  onClose: () => void;
  onTraceClick?: (traceId: string) => void;
}> = ({ example, onClose, onTraceClick }) => {
  const titleId = useGeneratedHtmlId({ prefix: 'evalsTranscriptFlyoutTitle' });
  const { experimentId, datasetId, executionId, exampleId, repetitionIndex } = example;
  const { data, isLoading, error } = useExampleTranscript(
    experimentId,
    datasetId,
    exampleId,
    repetitionIndex,
    executionId,
    { enabled: true }
  );

  return (
    <EuiFlyout onClose={onClose} size="m" aria-labelledby={titleId} ownFocus>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{i18n.FLYOUT_TITLE}</h2>
        </EuiTitle>
        <EuiText size="xs" color="subdued">
          {i18n.getFlyoutSubtitle(exampleId, repetitionIndex)}
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isLoading && <EuiLoadingSpinner size="l" />}
        {error ? <KbnDangerCallout announceOnMount size="s" title={i18n.LOAD_ERROR} /> : null}
        {data && !data.transcript && <EuiText size="s">{i18n.NO_TRANSCRIPT}</EuiText>}
        {data?.transcript && (
          <TranscriptView
            transcript={data.transcript}
            turnScores={data.turn_scores}
            onTraceClick={onTraceClick}
          />
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

interface TurnScoreRow {
  turn_id: string;
  score: number | null;
  label?: string;
}

const isTurnScoreRow = (value: unknown): value is TurnScoreRow =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { turn_id?: unknown }).turn_id === 'string';

/** The turn scores a combined per-turn score was built from, as recorded in its metadata. */
export const getCombinedTurnScores = (
  metadata: Record<string, unknown> | null | undefined
): TurnScoreRow[] | undefined => {
  const turns = metadata?.turns;
  return Array.isArray(turns) && turns.every(isTurnScoreRow) ? turns : undefined;
};

const TURN_SCORE_COLUMNS: Array<EuiBasicTableColumn<TurnScoreRow>> = [
  { field: 'turn_id', name: i18n.COLUMN_TURN },
  { field: 'score', name: i18n.COLUMN_SCORE, render: (score: number | null) => formatScore(score) },
  { field: 'label', name: i18n.COLUMN_LABEL, render: (label?: string) => label ?? '-' },
];

export const TurnScoresTable: React.FC<{ turns: TurnScoreRow[] }> = ({ turns }) => (
  <EuiBasicTable
    items={turns}
    columns={TURN_SCORE_COLUMNS}
    tableCaption={i18n.TURN_SCORES_LABEL}
    compressed
    data-test-subj="evalsTurnScoresTable"
  />
);
