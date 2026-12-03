/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment, useMemo } from 'react';
import {
  EuiText,
  EuiTextColor,
  EuiSpacer,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { AskUserQuestionItem, AskUserQuestionAnswer } from '@kbn/agent-builder-common/agents';
import { useConversation } from '../../../../../hooks/use_conversation';

const customLabel = i18n.translate('xpack.agentBuilder.eventSteps.askUserQuestionStep.custom', {
  defaultMessage: 'Custom',
});

const skippedLabel = i18n.translate('xpack.agentBuilder.eventSteps.askUserQuestionStep.skipped', {
  defaultMessage: 'Skipped',
});

interface QuestionAnswerListProps {
  questions: AskUserQuestionItem[];
  answers: AskUserQuestionAnswer[];
}

export const QuestionAnswerList: React.FC<QuestionAnswerListProps> = ({ questions, answers }) => {
  const { euiTheme } = useEuiTheme();
  const { conversation } = useConversation();
  // `file` answers carry the attachment id in `custom`; resolve it back to the uploaded file.
  const attachmentsById = useMemo(
    () =>
      new Map((conversation?.attachments ?? []).map((attachment) => [attachment.id, attachment])),
    [conversation?.attachments]
  );
  return (
    <>
      {questions.map((q, i) => {
        const a = answers[i] ?? {};
        const isSkipped = !!a.skipped;
        const choiceText = (a.choice ?? [])
          .map((idx) => (q.options ?? [])[idx]?.label ?? '')
          .filter(Boolean)
          .join(', ');
        const hasChoice = choiceText.length > 0;
        const hasCustom = !!a.custom;
        const isLast = i === questions.length - 1;

        const fileAttachment =
          q.response_type === 'file' && a.custom ? attachmentsById.get(a.custom) : undefined;

        const primaryText = hasChoice ? choiceText : a.custom ?? '';

        return (
          <Fragment key={i}>
            <EuiText size="s">
              <p>
                <strong>{q.question}</strong>
              </p>
            </EuiText>
            <EuiSpacer size="s" />
            {isSkipped ? (
              <EuiText size="s" color="subdued">
                <p>
                  <em>{skippedLabel}</em>
                </p>
              </EuiText>
            ) : fileAttachment ? (
              <EuiFlexGroup
                gutterSize="xs"
                alignItems="center"
                responsive={false}
                data-test-subj="agentBuilderQuestionFileAnswer"
              >
                <EuiFlexItem grow={false}>
                  <EuiIcon type="document" size="m" aria-hidden={true} />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <p>{fileAttachment.description ?? a.custom}</p>
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
            ) : (
              <EuiText size="s">
                <p>
                  {primaryText}
                  {hasCustom && (
                    <EuiTextColor color={euiTheme.colors.textDisabled}>
                      {' • '}
                      {customLabel}
                    </EuiTextColor>
                  )}
                </p>
              </EuiText>
            )}
            {!isLast && <EuiSpacer size={isSkipped ? 'm' : 'l'} />}
          </Fragment>
        );
      })}
    </>
  );
};
