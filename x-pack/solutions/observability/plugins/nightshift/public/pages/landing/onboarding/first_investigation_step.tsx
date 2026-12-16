/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import { css } from '@emotion/react';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIllustration,
  EuiPanel,
  EuiSkeletonRectangle,
  EuiSkeletonText,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
  type IconType,
} from '@elastic/eui';
import { notFound } from '@elastic/eui-illustrations';
import { i18n } from '@kbn/i18n';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import type {
  OnboardingProgressStep,
  OnboardingSuggestion,
  OnboardingSuggestionsExecution,
} from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { ShowMoreButton } from '../../../components/ui/show_more_button';
import { useStartInvestigation } from '../../../data/investigations/use_start_investigation';
import { IconMark } from '../../../components/ui/icon_mark';
import { useStartOnboardingSuggestions } from './use_onboarding';

const SOURCE_LABELS: Record<OnboardingSuggestion['source'], string> = {
  alert: i18n.translate('xpack.nightshift.onboarding.source.alert', { defaultMessage: 'Alert' }),
  slo: i18n.translate('xpack.nightshift.onboarding.source.slo', { defaultMessage: 'SLO' }),
  case: i18n.translate('xpack.nightshift.onboarding.source.case', { defaultMessage: 'Case' }),
  error_spike: i18n.translate('xpack.nightshift.onboarding.source.errorSpike', {
    defaultMessage: 'Error spike',
  }),
  latency: i18n.translate('xpack.nightshift.onboarding.source.latency', {
    defaultMessage: 'Latency',
  }),
  code_change: i18n.translate('xpack.nightshift.onboarding.source.codeChange', {
    defaultMessage: 'Code change',
  }),
  discussion: i18n.translate('xpack.nightshift.onboarding.source.discussion', {
    defaultMessage: 'Discussion',
  }),
  other: i18n.translate('xpack.nightshift.onboarding.source.other', { defaultMessage: 'Signal' }),
};

const SOURCE_MARKS: Record<OnboardingSuggestion['source'], { icon: IconType; isLogo?: boolean }> = {
  alert: { icon: 'warning' },
  slo: { icon: 'visGauge' },
  case: { icon: 'casesApp' },
  error_spike: { icon: 'stats' },
  latency: { icon: 'stats' },
  code_change: { icon: 'logoGithub', isLogo: true },
  discussion: { icon: 'logoSlack', isLogo: true },
  other: { icon: 'stats' },
};

const SUGGESTIONS_PAGE_SIZE = 5;
const SKELETON_ROW_COUNT = 3;

const EXAMPLE_QUESTIONS = [
  i18n.translate('xpack.nightshift.onboarding.investigate.example.serviceHealth', {
    defaultMessage: "What's the overall health of my services?",
  }),
  i18n.translate('xpack.nightshift.onboarding.investigate.example.unusualPatterns', {
    defaultMessage: 'Are there any unusual patterns in my logs?',
  }),
  i18n.translate('xpack.nightshift.onboarding.investigate.example.slowestServices', {
    defaultMessage: 'Which services are the slowest?',
  }),
];

const INVESTIGATE_LABEL = i18n.translate('xpack.nightshift.onboarding.investigate.button', {
  defaultMessage: 'Investigate',
});

export function OnboardingFirstInvestigationStep({
  execution,
  onInvestigationStarted,
}: {
  execution: OnboardingSuggestionsExecution;
  onInvestigationStarted: (investigationId: string) => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const [message, setMessage] = useState('');
  // The prompt whose investigation is starting, to show that control loading.
  const [startingPrompt, setStartingPrompt] = useState<string | undefined>();
  const { startInvestigation, isStarting } = useStartInvestigation({
    onStarted: onInvestigationStarted,
  });
  const retry = useStartOnboardingSuggestions();
  const isRunning = execution.status === 'running';

  // A failed run and a run with nothing to suggest look the same: an empty state with a retry.
  const suggestions = useMemo(
    () => (execution.status === 'failed' ? [] : (execution.suggestions ?? [])),
    [execution.status, execution.suggestions]
  );
  const hasSuggestions = suggestions.length > 0;

  const start = useCallback(
    (prompt: string, title?: string) => {
      if (isStarting) return;
      setStartingPrompt(prompt);
      startInvestigation(prompt, title);
    },
    [isStarting, startInvestigation]
  );

  const compose = (
    <ComposeCard
      title={i18n.translate('xpack.nightshift.onboarding.investigate.customTitle', {
        defaultMessage: 'Investigate something else',
      })}
      value={message}
      onChange={setMessage}
      isStarting={isStarting}
      isLoading={isStarting && startingPrompt === message.trim()}
      onSubmit={() => start(message.trim())}
    />
  );

  // One tree for every state, so the compose card below the suggestions slot stays mounted (and
  // keeps what was typed and focused) when the run ends.
  return (
    <div
      data-test-subj="nightshiftOnboardingFirstInvestigationStep"
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.xl};
      `}
    >
      <div
        css={css`
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.base};
        `}
      >
        {isRunning ? (
          <SuggestionsSkeleton progress={execution.progress} />
        ) : hasSuggestions ? (
          <SuggestionList
            suggestions={suggestions}
            isStarting={isStarting}
            startingPrompt={startingPrompt}
            onInvestigate={(suggestion) => start(suggestion.prompt, suggestion.title)}
          />
        ) : (
          <EuiPanel
            hasBorder
            paddingSize="none"
            data-test-subj="nightshiftOnboardingSuggestionsEmpty"
          >
            <EuiEmptyPrompt
              titleSize="xs"
              paddingSize="none"
              color="transparent"
              css={css`
                max-inline-size: none;
                width: 100%;
                padding-block: ${euiTheme.size.l};
                padding-inline: ${euiTheme.size.m};
              `}
              icon={
                <EuiIllustration
                  type={notFound}
                  alt=""
                  fullWidth={false}
                  css={css`
                    max-inline-size: 80px;
                    margin-inline: auto;
                  `}
                />
              }
              title={
                <h3>
                  {i18n.translate('xpack.nightshift.onboarding.investigate.emptyTitle', {
                    defaultMessage: 'No investigation suggestions found',
                  })}
                </h3>
              }
              body={
                <p>
                  {i18n.translate('xpack.nightshift.onboarding.investigate.emptySuggestionsBody', {
                    defaultMessage:
                      "Elastic nightshift couldn't find anything worth investigating in your data. Try again later, or ask your own question below.",
                  })}
                </p>
              }
              actions={
                <EuiButton
                  size="s"
                  iconType="refresh"
                  isLoading={retry.isLoading}
                  onClick={() => retry.start()}
                  data-test-subj="nightshiftOnboardingRetryButton"
                  {...getEbtProps({
                    action: NIGHTSHIFT_EBT_ACTIONS.RETRY_ONBOARDING_SUGGESTIONS,
                    element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_FIRST_INVESTIGATION,
                  })}
                >
                  {i18n.translate('xpack.nightshift.onboarding.investigate.retryButton', {
                    defaultMessage: 'Try again',
                  })}
                </EuiButton>
              }
            />
          </EuiPanel>
        )}
      </div>
      {compose}
    </div>
  );
}

/** Fallback until the agent's first tool call says what it is doing. */
const ANALYZING_TITLE = i18n.translate('xpack.nightshift.onboarding.investigate.analyzingTitle', {
  defaultMessage: 'Gathering and triaging signals that can be investigated',
});

const toProgressLabel = ({ intent, tool_id: toolId }: OnboardingProgressStep): string =>
  intent ||
  i18n.translate('xpack.nightshift.onboarding.investigate.progressFallback', {
    defaultMessage: 'Running {toolId}',
    values: { toolId },
  });

/**
 * The suggestion list's placeholder while the agent is looking: a first row with what the agent
 * is doing right now, then skeleton rows in the layout of the suggestions.
 */
function SuggestionsSkeleton({
  progress,
}: {
  progress?: OnboardingProgressStep[];
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const latest = progress?.[progress.length - 1];
  const rowCss = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.l};
    padding: ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.l};
  `;

  return (
    <div
      data-test-subj="nightshiftOnboardingSuggestionsSkeleton"
      css={css`
        overflow: hidden;
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.panel};
        background: ${euiTheme.colors.emptyShade};
      `}
    >
      <div data-test-subj="nightshiftOnboardingAnalyzing" css={rowCss}>
        <IconMark icon="inspect" color="ai" />
        <div
          css={css`
            flex: 1;
            min-width: 0;
          `}
        >
          {/* Mounted from the start so screen readers announce every update, the first included. */}
          <p
            role="status"
            aria-live="polite"
            data-test-subj="nightshiftOnboardingAnalyzingTitle"
            css={css`
              margin: 0;
              font-size: 14px;
              line-height: 20px;
              font-weight: ${euiTheme.font.weight.medium};
              color: ${euiTheme.colors.textParagraph};
            `}
          >
            {latest ? toProgressLabel(latest) : ANALYZING_TITLE}
          </p>
          <p
            css={css`
              margin: 0;
              font-size: ${euiTheme.size.m};
              line-height: ${euiTheme.size.base};
              color: ${euiTheme.colors.textSubdued};
            `}
          >
            {i18n.translate('xpack.nightshift.onboarding.investigate.analyzingDescription', {
              defaultMessage: 'This usually takes 2 to 5 minutes',
            })}
          </p>
        </div>
      </div>
      <div aria-hidden={true}>
        {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
          <div key={index} data-test-subj="nightshiftOnboardingSuggestionSkeletonRow" css={rowCss}>
            <EuiSkeletonRectangle
              width={euiTheme.size.xxl}
              height={euiTheme.size.xxl}
              borderRadius="m"
              isLoading
              contentAriaLabel=""
            />
            <div
              css={css`
                flex: 1;
                min-width: 0;
              `}
            >
              <EuiSkeletonText lines={2} size="s" isLoading contentAriaLabel="" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SuggestionList({
  suggestions,
  isStarting,
  startingPrompt,
  onInvestigate,
}: {
  suggestions: OnboardingSuggestion[];
  isStarting: boolean;
  startingPrompt: string | undefined;
  onInvestigate: (suggestion: OnboardingSuggestion) => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const [visibleCount, setVisibleCount] = useState(SUGGESTIONS_PAGE_SIZE);
  const shown = suggestions.slice(0, visibleCount);
  const remaining = suggestions.length - shown.length;

  return (
    <div
      data-test-subj="nightshiftOnboardingSuggestions"
      css={css`
        overflow: hidden;
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.panel};
        background: ${euiTheme.colors.emptyShade};
      `}
    >
      <ul
        css={css`
          list-style: none;
          margin: 0;
          padding: 0;

          > li + li {
            border-top: ${euiTheme.border.thin};
          }
        `}
      >
        {shown.map((suggestion) => (
          <SuggestionRow
            key={suggestion.title}
            suggestion={suggestion}
            isDisabled={isStarting}
            isLoading={isStarting && startingPrompt === suggestion.prompt}
            onInvestigate={() => onInvestigate(suggestion)}
          />
        ))}
      </ul>
      {remaining > 0 && (
        <ShowMoreButton
          count={SUGGESTIONS_PAGE_SIZE}
          remaining={remaining}
          onClick={() => setVisibleCount((n) => n + SUGGESTIONS_PAGE_SIZE)}
          data-test-subj="nightshiftOnboardingSuggestionsShowMore"
        />
      )}
    </div>
  );
}

function SuggestionRow({
  suggestion,
  isDisabled,
  isLoading,
  onInvestigate,
}: {
  suggestion: OnboardingSuggestion;
  isDisabled: boolean;
  isLoading: boolean;
  onInvestigate: () => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const mark = SOURCE_MARKS[suggestion.source];
  return (
    <li
      data-test-subj="nightshiftOnboardingSuggestion"
      css={css`
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.l};
        padding: ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.base}
          ${euiTheme.size.l};
      `}
    >
      <IconMark icon={mark.icon} isLogo={mark.isLogo} />
      <div
        css={css`
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.xs};
        `}
      >
        <div
          css={css`
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: ${euiTheme.size.s};
          `}
        >
          <EuiBadge color="hollow">{SOURCE_LABELS[suggestion.source]}</EuiBadge>
          <EuiButtonEmpty
            size="xs"
            iconType="inspect"
            isDisabled={isDisabled}
            isLoading={isLoading}
            onClick={onInvestigate}
            aria-label={`${INVESTIGATE_LABEL}: ${suggestion.title}`}
            data-test-subj="nightshiftOnboardingSuggestionInvestigateButton"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.START_INVESTIGATION,
              element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_FIRST_INVESTIGATION,
            })}
          >
            {INVESTIGATE_LABEL}
          </EuiButtonEmpty>
        </div>
        <p
          title={suggestion.title}
          css={css`
            margin: 0;
            font-size: 14px;
            line-height: 20px;
            font-weight: ${euiTheme.font.weight.medium};
            color: ${euiTheme.colors.textParagraph};
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          `}
        >
          {suggestion.title}
        </p>
        <p
          data-test-subj="nightshiftOnboardingSuggestionDetails"
          css={css`
            margin: 0;
            font-size: ${euiTheme.size.m};
            line-height: ${euiTheme.size.base};
            color: ${euiTheme.colors.textSubdued};
            display: -webkit-box;
            -webkit-box-orient: vertical;
            -webkit-line-clamp: 2;
            overflow: hidden;
          `}
        >
          {suggestion.rationale || suggestion.prompt}
        </p>
      </div>
    </li>
  );
}

/** A free-text question, with example questions and its own Investigate. */
function ComposeCard({
  title,
  value,
  onChange,
  isStarting,
  isLoading,
  onSubmit,
}: {
  title: string;
  value: string;
  onChange: (value: string) => void;
  isStarting: boolean;
  isLoading: boolean;
  onSubmit: () => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showHint, setShowHint] = useState(false);
  const titleId = useGeneratedHtmlId({ prefix: 'nightshiftOnboardingComposeTitle' });
  const hintId = useGeneratedHtmlId({ prefix: 'nightshiftOnboardingComposeHint' });

  const submit = () => {
    if (value.trim().length === 0) {
      // Never an empty investigation: point at the input instead.
      setShowHint(true);
      textAreaRef.current?.focus();
      return;
    }
    onSubmit();
  };

  const fill = (example: string) => {
    onChange(example);
    setShowHint(false);
    textAreaRef.current?.focus();
  };

  return (
    <section
      aria-labelledby={titleId}
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.base};
      `}
    >
      <EuiTitle size="xs">
        <h3 id={titleId}>{title}</h3>
      </EuiTitle>
      <EuiPanel hasBorder paddingSize="l" data-test-subj="nightshiftOnboardingCompose">
        <EuiTextArea
          data-test-subj="nightshiftOnboardingCustomPrompt"
          fullWidth
          rows={2}
          resize="vertical"
          maxLength={MAX_TEXT_LENGTH}
          disabled={isStarting}
          value={value}
          aria-labelledby={titleId}
          inputRef={(element) => {
            textAreaRef.current = element;
          }}
          aria-describedby={showHint ? hintId : undefined}
          onChange={(event) => {
            onChange(event.target.value);
            setShowHint(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={i18n.translate('xpack.nightshift.onboarding.investigate.customPlaceholder', {
            defaultMessage:
              'Ask a question. Provide additional information about your system for better results.',
          })}
        />
        <div role="status" id={hintId}>
          {showHint && (
            <EuiText
              size="xs"
              color="danger"
              css={css`
                margin-top: ${euiTheme.size.xs};
              `}
              data-test-subj="nightshiftOnboardingComposeHint"
            >
              {i18n.translate('xpack.nightshift.onboarding.investigate.emptyQuestionHint', {
                defaultMessage: 'Enter a question or select an example.',
              })}
            </EuiText>
          )}
        </div>
        <EuiFlexGroup
          wrap
          responsive={false}
          gutterSize="s"
          css={css`
            margin-top: ${euiTheme.size.m};
          `}
          data-test-subj="nightshiftOnboardingExamples"
        >
          {EXAMPLE_QUESTIONS.map((example) => (
            <EuiFlexItem grow={false} key={example}>
              <EuiButton
                size="s"
                color="text"
                iconType="pivot"
                onClick={() => fill(example)}
                aria-label={i18n.translate(
                  'xpack.nightshift.onboarding.investigate.exampleAriaLabel',
                  {
                    defaultMessage: 'Use the example question: {example}',
                    values: { example },
                  }
                )}
                isDisabled={isStarting}
                data-test-subj="nightshiftOnboardingExample"
              >
                {example}
              </EuiButton>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
        <EuiButton
          size="s"
          fill
          iconType="inspect"
          isDisabled={isStarting}
          isLoading={isLoading}
          onClick={submit}
          css={css`
            margin-top: ${euiTheme.size.m};
          `}
          data-test-subj="nightshiftOnboardingInvestigateButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.START_INVESTIGATION,
            element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_FIRST_INVESTIGATION,
          })}
        >
          {INVESTIGATE_LABEL}
        </EuiButton>
      </EuiPanel>
    </section>
  );
}
