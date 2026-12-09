/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiLink,
  EuiPanel,
  EuiProgress,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import type {
  OnboardingSuggestion,
  OnboardingSuggestionsExecution,
} from '@kbn/nightshift-investigations-plugin/common';
import { ShowMoreButton } from '../../../components/ui/show_more_button';
import { useStartInvestigation } from '../../../data/investigations/use_start_investigation';
import {
  ConnectSourcesGrid,
  isAdditionalType,
} from '../../../components/entities/sandbox_connector/connect_sources_grid';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { IconMark } from '../../../components/ui/icon_mark';
import { CONNECT_SOURCES_TITLE } from './connect_sources_step';
import { useOnboarding, useStartOnboardingSuggestions } from './use_onboarding';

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

const INVESTIGATE_LABEL = i18n.translate('xpack.nightshift.onboarding.investigate.button', {
  defaultMessage: 'Investigate',
});

export function OnboardingFirstInvestigationStep({
  execution,
  onInvestigationStarted,
  investigationsHref,
}: {
  execution: OnboardingSuggestionsExecution;
  onInvestigationStarted: (investigationId: string) => void;
  investigationsHref?: string;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const [message, setMessage] = useState('');
  // The prompt whose investigation is starting, to show that control loading.
  const [startingPrompt, setStartingPrompt] = useState<string | undefined>();
  const { startInvestigation, isStarting } = useStartInvestigation({
    onStarted: onInvestigationStarted,
  });
  const isRunning = execution.status === 'running';

  // Kept here, not in the list, so they survive the switch to the analyzing view and back.
  const candidates = useRetainedSuggestions(execution);
  const refresh = useCandidateRefresh(execution);
  const hasCandidates = candidates.length > 0;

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
      key="compose"
      title={i18n.translate('xpack.nightshift.onboarding.investigate.customTitle', {
        defaultMessage: 'Ask your own question',
      })}
      value={message}
      onChange={setMessage}
      isStarting={isStarting}
      isLoading={isStarting && startingPrompt === message.trim()}
      onSubmit={() => {
        const prompt = message.trim();
        if (prompt) start(prompt);
      }}
    />
  );

  // A refresh over an existing list keeps the list (dimmed) instead of the analyzing view.
  if (isRunning && !hasCandidates) {
    return (
      <div
        data-test-subj="nightshiftOnboardingFirstInvestigationStep"
        css={css`
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.xl};
        `}
      >
        <AnalyzingBanner />
        <section data-test-subj="nightshiftOnboardingAnalyzingSources">
          <EuiTitle size="xs">
            <h4>{CONNECT_SOURCES_TITLE}</h4>
          </EuiTitle>
          <EuiSpacer size="m" />
          <ConnectSourcesGrid
            ebtElement={NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_CONNECTORS}
            filter={isAdditionalType}
          />
        </section>
        {compose}
      </div>
    );
  }

  return (
    <div
      data-test-subj="nightshiftOnboardingFirstInvestigationStep"
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.base};
      `}
    >
      <InvestigationCandidates
        suggestions={candidates}
        refresh={refresh}
        isStarting={isStarting}
        startingPrompt={startingPrompt}
        onInvestigate={(suggestion) => start(suggestion.prompt, suggestion.title)}
        investigationsHref={investigationsHref}
      />
      {compose}
    </div>
  );
}

const CANDIDATES_TITLE = i18n.translate('xpack.nightshift.onboarding.candidates.title', {
  defaultMessage: 'Things to investigate',
});
const CHECK_LABEL = i18n.translate('xpack.nightshift.onboarding.candidates.checkButton', {
  defaultMessage: 'Check for new things to investigate',
});
const CHECKING_LABEL = i18n.translate('xpack.nightshift.onboarding.candidates.checking', {
  defaultMessage: 'Checking…',
});

/** A list older than this is regenerated on landing; a younger one is only refetched. */
export const CANDIDATES_STALE_AFTER_MS = 60 * 60 * 1000;

/**
 * The last candidates seen. A regeneration starts a new execution without suggestions, and the
 * list should stay on screen (dimmed) until the new results replace it.
 */
const useRetainedSuggestions = (execution: OnboardingSuggestionsExecution) => {
  const retained = useRef<OnboardingSuggestion[]>([]);
  if (execution.status === 'succeeded' && execution.suggestions) {
    retained.current = execution.suggestions;
  } else if (execution.status === 'failed') {
    retained.current = [];
  }
  return retained.current;
};

/**
 * Candidates are the onboarding agent's suggestions (the latest onboarding workflow execution).
 * On landing: regenerate when the list is empty or old, otherwise just refetch it. Regenerating
 * is one request at a time, so neither the button nor landing can start a duplicate.
 */
const useCandidateRefresh = (execution: OnboardingSuggestionsExecution) => {
  const { refetch } = useOnboarding();
  const { regenerate, isLoading } = useStartOnboardingSuggestions();
  const hasLanded = useRef(false);

  useEffect(() => {
    if (hasLanded.current) return;
    hasLanded.current = true;
    if (execution.status === 'running') return;
    const finishedAt = Date.parse(execution.finished_at ?? execution.started_at ?? '');
    const isOld = !Number.isNaN(finishedAt) && Date.now() - finishedAt > CANDIDATES_STALE_AFTER_MS;
    const isEmpty = execution.status === 'failed' || (execution.suggestions ?? []).length === 0;
    if (isEmpty || isOld) {
      regenerate();
    } else {
      void refetch();
    }
  }, [execution, refetch, regenerate]);

  return { regenerate, isRefreshing: isLoading || execution.status === 'running' };
};

/**
 * Up to five things to investigate, with a button to ask the agent for a fresh list, a calm empty
 * state, and a link to all investigations.
 */
export function InvestigationCandidates({
  suggestions,
  refresh: { regenerate, isRefreshing },
  isStarting,
  startingPrompt,
  onInvestigate,
  investigationsHref,
}: {
  /** The candidates to list, kept by the caller while a refresh runs. */
  suggestions: OnboardingSuggestion[];
  refresh: ReturnType<typeof useCandidateRefresh>;
  isStarting: boolean;
  startingPrompt: string | undefined;
  onInvestigate: (suggestion: OnboardingSuggestion) => void;
  investigationsHref?: string;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const seeAll = investigationsHref ? (
    <EuiLink href={investigationsHref} data-test-subj="nightshiftOnboardingSeeAllInvestigations">
      {i18n.translate('xpack.nightshift.onboarding.candidates.seeAll', {
        defaultMessage: 'See all investigations',
      })}
    </EuiLink>
  ) : null;

  return (
    <section data-test-subj="nightshiftOnboardingCandidates" aria-busy={isRefreshing}>
      <div
        css={css`
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: ${euiTheme.size.s};
          margin-bottom: ${euiTheme.size.s};
        `}
      >
        <EuiTitle size="xs">
          <h4>{CANDIDATES_TITLE}</h4>
        </EuiTitle>
        <EuiButtonEmpty
          size="xs"
          color="text"
          iconType="sparkles"
          isDisabled={isRefreshing}
          isLoading={isRefreshing}
          onClick={regenerate}
          data-test-subj="nightshiftOnboardingCheckForNewButton"
        >
          {isRefreshing ? CHECKING_LABEL : CHECK_LABEL}
        </EuiButtonEmpty>
      </div>
      {suggestions.length > 0 ? (
        <div
          css={css`
            opacity: ${isRefreshing ? 0.6 : 1};
            transition: opacity ${euiTheme.animation.normal};
          `}
          data-test-subj={isRefreshing ? 'nightshiftOnboardingCandidatesLoading' : undefined}
        >
          <SuggestionList
            suggestions={suggestions}
            isStarting={isStarting || isRefreshing}
            startingPrompt={startingPrompt}
            onInvestigate={onInvestigate}
          />
        </div>
      ) : (
        <EuiPanel hasBorder paddingSize="m" data-test-subj="nightshiftOnboardingSuggestionsEmpty">
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('xpack.nightshift.onboarding.candidates.empty', {
                defaultMessage: 'Nothing new to investigate right now. Nightshift keeps watching.',
              })}{' '}
              {seeAll}
            </p>
          </EuiText>
        </EuiPanel>
      )}
      {suggestions.length > 0 && seeAll && (
        <>
          <EuiSpacer size="s" />
          {seeAll}
        </>
      )}
    </section>
  );
}

/** The candidates on the automation step, above the investigation that already ran. */
export function AutomationStepCandidates({
  execution,
  excludeTitle,
  investigationsHref,
  isInvestigationRunning = false,
  onInvestigationStarted,
}: {
  execution: OnboardingSuggestionsExecution;
  excludeTitle?: string;
  investigationsHref?: string;
  /** While true the suggestions fold away so the running investigation has the room. */
  isInvestigationRunning?: boolean;
  onInvestigationStarted: (investigationId: string) => void;
}): React.ReactElement {
  const [startingPrompt, setStartingPrompt] = useState<string | undefined>();
  const { startInvestigation, isStarting } = useStartInvestigation({
    onStarted: onInvestigationStarted,
  });
  const retained = useRetainedSuggestions(execution);
  const refresh = useCandidateRefresh(execution);
  const suggestions = useMemo(
    () => retained.filter((suggestion) => suggestion.title !== excludeTitle),
    [retained, excludeTitle]
  );
  const [showWhileRunning, setShowWhileRunning] = useState(false);
  // A new run folds the list again, even if the last one was opened.
  useEffect(() => {
    if (isInvestigationRunning) setShowWhileRunning(false);
  }, [isInvestigationRunning, excludeTitle]);
  if (isInvestigationRunning && !showWhileRunning) {
    return (
      <EuiButtonEmpty
        size="xs"
        iconType="arrowDown"
        flush="left"
        onClick={() => setShowWhileRunning(true)}
        data-test-subj="nightshiftOnboardingShowSuggestions"
      >
        {i18n.translate('xpack.nightshift.onboarding.candidates.show', {
          defaultMessage: 'Show suggestions',
        })}
      </EuiButtonEmpty>
    );
  }
  return (
    <InvestigationCandidates
      suggestions={suggestions}
      refresh={refresh}
      isStarting={isStarting}
      startingPrompt={startingPrompt}
      investigationsHref={investigationsHref}
      onInvestigate={(suggestion) => {
        if (isStarting) return;
        setStartingPrompt(suggestion.prompt);
        startInvestigation(suggestion.prompt, suggestion.title);
      }}
    />
  );
}

/**
 * Banner-style layout (not EuiBanner) with Arturo's indeterminate EuiProgress.
 * AI accents on the Mark plate, icon, and progress only — body stays plain.
 */
function AnalyzingBanner(): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const title = i18n.translate('xpack.nightshift.onboarding.investigate.analyzingTitle', {
    defaultMessage: 'Gathering and triaging signals that can be investigated',
  });
  const description = i18n.translate(
    'xpack.nightshift.onboarding.investigate.analyzingDescription',
    {
      defaultMessage:
        'This might take a couple of minutes. Meanwhile, consider connecting additional knowledge sources.',
    }
  );
  // Same AI tokens as prototype analyzing chrome / Nightshift hero surfaces.
  const aiSurface = `linear-gradient(99.4deg, ${euiTheme.colors.backgroundLightPrimary} 3.97%, ${euiTheme.colors.backgroundLightAssistance} 65.6%)`;
  const aiProgressTrack = `linear-gradient(97.76deg, ${euiTheme.colors.borderBasePrimary} 17%, ${euiTheme.colors.borderBaseAssistance} 83%)`;
  const aiProgressFill = `linear-gradient(90deg, ${euiTheme.colors.backgroundFilledPrimary} 0%, ${euiTheme.colors.backgroundFilledAssistance} 100%)`;

  return (
    <div
      data-test-subj="nightshiftOnboardingAnalyzing"
      role="status"
      aria-label={title}
      css={css`
        position: relative;
        overflow: hidden;
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.panel};
        background: ${euiTheme.colors.emptyShade};
      `}
    >
      <EuiProgress
        size="xs"
        color="primary"
        position="absolute"
        css={css`
          background-color: transparent;
          background-image: ${aiProgressTrack};

          /* EUI defaults to 1s — slow the sweep a bit for the analyzing state. */
          &::before {
            background-color: transparent !important;
            background-image: ${aiProgressFill};
            animation-duration: 2.75s;
            border-radius: ${euiTheme.border.radius.medium};
          }
        `}
      />
      <div
        css={css`
          display: flex;
          align-items: flex-start;
          gap: ${euiTheme.size.base};
          padding: ${euiTheme.size.base};
        `}
      >
        <IconMark icon="inspect" color="ai" surface={aiSurface} />
        <EuiText size="s">
          <p
            css={css`
              margin: 0;
            `}
          >
            <strong>{title}</strong>
            <span
              css={css`
                display: inline-block;
                inline-size: calc(${euiTheme.size.s} + ${euiTheme.size.xxs});
                text-align: center;
                color: ${euiTheme.colors.textHeading};
              `}
            >
              ·
            </span>
            <span
              css={css`
                color: ${euiTheme.colors.textParagraph};
              `}
            >
              {description}
            </span>
          </p>
        </EuiText>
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
        flex-wrap: wrap;
        align-items: center;
        gap: ${euiTheme.size.m} ${euiTheme.size.l};
        padding: ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.base}
          ${euiTheme.size.l};
      `}
    >
      <IconMark icon={mark.icon} isLogo={mark.isLogo} />
      <div
        css={css`
          flex: 1 1 200px;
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

/** A free-text question, with its own Investigate. */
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
  const hasDraft = value.trim().length > 0;

  return (
    <div
      data-test-subj="nightshiftOnboardingCompose"
      css={css`
        display: flex;
        align-items: flex-start;
        /* Match SuggestionRow: 24px left + gap, 16px other sides. */
        gap: ${euiTheme.size.l};
        margin-top: ${euiTheme.size.m};
        padding: ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.base}
          ${euiTheme.size.l};
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.panel};
        background: ${euiTheme.colors.emptyShade};
      `}
    >
      <IconMark icon="reporter" />
      <div
        css={css`
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.m};
        `}
      >
        <div
          css={css`
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: ${euiTheme.size.s};
          `}
        >
          <div
            css={css`
              min-width: 0;
              display: flex;
              flex-direction: column;
              gap: ${euiTheme.size.xs};
            `}
          >
            <h3
              css={css`
                margin: 0;
                font-size: 14px;
                line-height: 20px;
                font-weight: ${euiTheme.font.weight.semiBold};
                color: ${euiTheme.colors.textParagraph};
              `}
            >
              {title}
            </h3>
            <p
              css={css`
                margin: 0;
                font-size: ${euiTheme.size.m};
                line-height: ${euiTheme.size.base};
                color: ${euiTheme.colors.textSubdued};
              `}
            >
              {i18n.translate('xpack.nightshift.onboarding.investigate.customDescription', {
                defaultMessage:
                  'Describe the problem you want to look at. Any additional information about your system is helpful.',
              })}
            </p>
          </div>
          <EuiButtonEmpty
            size="xs"
            iconType="inspect"
            isDisabled={!hasDraft || isStarting}
            isLoading={isLoading}
            onClick={onSubmit}
            css={css`
              flex-shrink: 0;
              margin-top: -2px;
            `}
            data-test-subj="nightshiftOnboardingInvestigateButton"
          >
            {INVESTIGATE_LABEL}
          </EuiButtonEmpty>
        </div>
        <EuiTextArea
          data-test-subj="nightshiftOnboardingCustomPrompt"
          fullWidth
          rows={2}
          resize="vertical"
          maxLength={MAX_TEXT_LENGTH}
          disabled={isStarting}
          value={value}
          aria-label={title}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={i18n.translate('xpack.nightshift.onboarding.investigate.customPlaceholder', {
            defaultMessage:
              "For example, why is checkout latency up? Or what caused last night's error spike?",
          })}
        />
      </div>
    </div>
  );
}
