/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import useObservable from 'react-use/lib/useObservable';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  copyToClipboard,
} from '@elastic/eui';
import { AppStatus, type ApplicationStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { AiButton, AiIcon } from '@kbn/ui-ai-components';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import type {
  CiRunExplainRequest,
  CiRunExplainResponse,
  CiRunExplanation,
} from '../../../../common/ci_runs/explain';
import { useExplainCiRun } from '../../../hooks/use_ci_runs_api';
import { aiExplanationStrings } from './translations';
import { useRunPipeline } from '../../on_demand_runs/pipelines';

/** Agent Builder's app id; it can't be imported because Agent Builder depends on this plugin. */
const AGENT_BUILDER_APP_ID = 'agent_builder';

const toPlainText = ({ headline, summary, evidence, next_steps: nextSteps }: CiRunExplanation) =>
  [
    headline,
    summary,
    ...(evidence.length ? ['', `${aiExplanationStrings.evidenceTitle}:`, ...evidence] : []),
    ...(nextSteps.length ? ['', `${aiExplanationStrings.nextStepsTitle}:`, ...nextSteps] : []),
  ].join('\n');

const useContinueInChat = () => {
  const {
    services: { application },
  } = useKibana<{ application: ApplicationStart }>();
  const applications = useObservable(application.applications$);
  const isAvailable = applications?.get(AGENT_BUILDER_APP_ID)?.status === AppStatus.accessible;

  const open = ({ explanation, context }: CiRunExplainResponse) =>
    application.navigateToApp(AGENT_BUILDER_APP_ID, {
      path: `/agents/${agentBuilderDefaultAgentId}/conversations/new`,
      state: {
        initialMessage: aiExplanationStrings.getChatMessage(
          explanation.headline,
          explanation.summary,
          context
        ),
      },
    });

  return { isAvailable, open };
};

/** Text with `backtick` spans shown as code, so quoted log lines stand out from prose. */
const InlineCode: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(/(`[^`]+`)/).map((part, index) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
        <code key={index} css={{ wordBreak: 'break-word' }}>
          {part.slice(1, -1)}
        </code>
      ) : (
        <React.Fragment key={index}>{part}</React.Fragment>
      )
    )}
  </>
);

const ExplanationList: React.FC<{ title: string; items: string[]; ordered?: boolean }> = ({
  title,
  items,
  ordered = false,
}) => {
  const ListTag = ordered ? 'ol' : 'ul';
  return (
    <>
      <EuiTitle size="xxxs">
        <h5>{title}</h5>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s">
        <ListTag>
          {items.map((item) => (
            <li key={item}>
              <InlineCode text={item} />
            </li>
          ))}
        </ListTag>
      </EuiText>
    </>
  );
};

const ExplanationResult: React.FC<{
  result: CiRunExplainResponse;
  isRegenerating: boolean;
  onRegenerate: () => void;
  onHide: () => void;
}> = ({ result, isRegenerating, onRegenerate, onHide }) => {
  const { services } = useKibana();
  const continueInChat = useContinueInChat();
  const { explanation, ai_connector: aiConnector, generated_at: generatedAt, cached } = result;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      color="subdued"
      paddingSize="m"
      data-test-subj="evalsOnDemandRunAiExplanation"
    >
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <AiIcon iconType="sparkles" size="m" />
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 200 }}>
          <EuiTitle size="xs">
            <h4>{explanation.headline}</h4>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {aiExplanationStrings.causes[explanation.cause] ?? explanation.cause}
              </EuiBadge>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {aiExplanationStrings.getConfidence(explanation.confidence)}
              </EuiBadge>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiText size="s" css={{ maxWidth: '90ch' }}>
        <p>
          <InlineCode text={explanation.summary} />
        </p>
      </EuiText>
      {(explanation.evidence.length > 0 || explanation.next_steps.length > 0) && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="xl" responsive>
            {explanation.evidence.length > 0 && (
              <EuiFlexItem>
                <ExplanationList
                  title={aiExplanationStrings.evidenceTitle}
                  items={explanation.evidence}
                />
              </EuiFlexItem>
            )}
            {explanation.next_steps.length > 0 && (
              <EuiFlexItem>
                <ExplanationList
                  title={aiExplanationStrings.nextStepsTitle}
                  items={explanation.next_steps}
                  ordered
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </>
      )}
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem css={{ minWidth: 200 }}>
          <EuiText size="xs" color="subdued">
            {aiExplanationStrings.getFooter(aiConnector.name, generatedAt, cached)}
          </EuiText>
        </EuiFlexItem>
        {continueInChat.isAvailable && (
          <EuiFlexItem grow={false}>
            <AiButton
              variant="empty"
              size="xs"
              iconType="addToChat"
              onClick={() => continueInChat.open(result)}
              data-test-subj="evalsOnDemandRunAiContinueInChat"
            >
              {aiExplanationStrings.continueInChat}
            </AiButton>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="copy"
            onClick={() => {
              copyToClipboard(toPlainText(explanation));
              services.notifications?.toasts.addSuccess(aiExplanationStrings.copied);
            }}
          >
            {aiExplanationStrings.copy}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="refresh"
            isLoading={isRegenerating}
            onClick={onRegenerate}
            data-test-subj="evalsOnDemandRunAiRegenerate"
          >
            {aiExplanationStrings.regenerate}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="xs" iconType="cross" onClick={onHide}>
            {aiExplanationStrings.hide}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

type ExplainRequest = Omit<CiRunExplainRequest, 'refresh' | 'ai_connector_id'>;

/** One "Explain with AI" request, shared by its button and its output so they can sit apart. */
export const useCiRunExplanation = (buildNumber: number, request: ExplainRequest) => {
  const explain = useExplainCiRun();
  const pipeline = useRunPipeline();
  const run = (refresh: boolean) =>
    explain.mutate({ buildNumber, pipeline, body: { ...request, refresh } });
  return { explain, run };
};

export type CiRunExplanationState = ReturnType<typeof useCiRunExplanation>;

/** Starts an explanation. Hidden while one is shown, since the result has its own actions. */
export const AiExplainButton: React.FC<{
  state: CiRunExplanationState;
  label?: string;
  /** What the explanation covers, shown on hover. */
  tooltip?: string;
  size?: 'm' | 's' | 'xs';
  variant?: 'base' | 'empty';
}> = ({ state: { explain, run }, label, tooltip, size = 's', variant = 'base' }) => {
  if (explain.data) {
    return null;
  }
  const button = (
    <AiButton
      variant={variant}
      size={size}
      iconType="sparkles"
      isLoading={explain.isLoading}
      onClick={() => run(false)}
      data-test-subj="evalsOnDemandRunAiExplain"
    >
      {explain.isLoading
        ? aiExplanationStrings.explainingButton
        : (label ?? aiExplanationStrings.explainButton)}
    </AiButton>
  );
  return tooltip ? <EuiToolTip content={tooltip}>{button}</EuiToolTip> : button;
};

/** The explanation, or why it could not be generated; nothing before one is asked for. */
export const AiExplanationOutput: React.FC<{ state: CiRunExplanationState }> = ({
  state: { explain, run },
}) => {
  if (explain.data) {
    return (
      <ExplanationResult
        result={explain.data}
        isRegenerating={explain.isLoading}
        onRegenerate={() => run(true)}
        onHide={() => explain.reset()}
      />
    );
  }
  if (explain.error) {
    return (
      <KbnDangerCallout
        size="s"
        title={aiExplanationStrings.errorTitle}
        text={<p>{(explain.error as Error).message}</p>}
      />
    );
  }
  return null;
};

/** A button with a description, and the explanation underneath once asked for. */
export const AiExplanation: React.FC<{
  buildNumber: number;
  request: ExplainRequest;
  label?: string;
  /** Shown next to the button before an explanation exists. */
  description?: React.ReactNode;
}> = ({ buildNumber, request, label, description }) => {
  const state = useCiRunExplanation(buildNumber, request);
  const isIdle = !state.explain.data;

  return (
    <>
      {isIdle && (
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <AiExplainButton state={state} label={label} />
          </EuiFlexItem>
          {description && (
            <EuiFlexItem css={{ minWidth: 200 }}>
              <EuiText size="xs" color="subdued">
                {description}
              </EuiText>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      )}
      {state.explain.error ? <EuiSpacer size="s" /> : null}
      <AiExplanationOutput state={state} />
    </>
  );
};
