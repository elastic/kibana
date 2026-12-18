/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * PROTOTYPE ONLY. Mocks the "Explain with AI" help Discover offers on a failed ES|QL query
 * (`EsqlErrorHelp`): the same button, which swaps for an "AI explanation" panel, but with a canned
 * explanation after a short delay instead of a request to an AI connector.
 *
 * The trigger and the panel are rendered apart: the button goes in the error prompt's actions,
 * right under the main action, and the panel in its body, under the error it explains.
 */

import React, { useCallback, useEffect, useState, type ReactElement } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { css } from '@emotion/react';

import { errorAiHelpStrings } from './create_dataset_wizard_i18n';
import type { EsErrorDetails } from './es_error_details';
import { getPrototypeErrorExplanation } from './prototype_error_explanations';
import type { SimulatedErrorId } from './prototype_error_states';

/** How long the mocked explanation takes to "load". */
export const PROTOTYPE_AI_EXPLANATION_DELAY_MS = 800;

type Stage = 'idle' | 'explaining' | 'explained';

const leftAlignedCss = css`
  text-align: left;
`;

const centeredCss = css`
  display: flex;
  justify-content: center;
`;

export interface UseErrorAiHelpParams {
  error: EsErrorDetails;
  /** The simulated scenario, if any. Real errors get a generic explanation. */
  errorId?: SimulatedErrorId;
  /** Renders in the `data-test-subj` of the button (`<prefix>AiButton`) and the panel (`<prefix>AiExplanation`). */
  testSubjPrefix: string;
}

export interface ErrorAiHelp {
  isOpen: boolean;
  open: () => void;
  dismiss: () => void;
  /** The trigger, for the prompt's actions. `null` while the panel is open. */
  button: ReactElement | null;
  /** The explanation, for the prompt's body. `null` until the button is clicked. */
  panel: ReactElement | null;
}

export const useErrorAiHelp = ({
  error,
  errorId,
  testSubjPrefix,
}: UseErrorAiHelpParams): ErrorAiHelp => {
  const [stage, setStage] = useState<Stage>('idle');

  // A different error gets its own explanation, so go back to the button.
  useEffect(() => {
    setStage('idle');
  }, [errorId, error.type, error.reason]);

  useEffect(() => {
    if (stage !== 'explaining') {
      return;
    }
    const timeout = setTimeout(() => setStage('explained'), PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [stage]);

  const open = useCallback(() => setStage('explaining'), []);
  const dismiss = useCallback(() => setStage('idle'), []);

  if (stage === 'idle') {
    return {
      isOpen: false,
      open,
      dismiss,
      button: (
        <div key="ai-help" css={centeredCss}>
          <EuiButtonEmpty
            size="s"
            iconType="sparkles"
            onClick={open}
            data-test-subj={`${testSubjPrefix}AiButton`}
          >
            {errorAiHelpStrings.explainButton}
          </EuiButtonEmpty>
        </div>
      ),
      panel: null,
    };
  }

  const { summary, suggestions } = getPrototypeErrorExplanation({ errorId, esError: error });

  return {
    isOpen: true,
    open,
    dismiss,
    button: null,
    panel: (
      <>
        <EuiSpacer size="s" />
        <EuiPanel
          color="subdued"
          hasBorder
          hasShadow={false}
          paddingSize="s"
          css={leftAlignedCss}
          data-test-subj={`${testSubjPrefix}AiExplanation`}
        >
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type="sparkles" size="s" aria-hidden={true} />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="s">
                <strong>{errorAiHelpStrings.title}</strong>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          {stage === 'explaining' ? (
            <EuiSkeletonText
              lines={3}
              size="s"
              contentAriaLabel={errorAiHelpStrings.explaining}
              data-test-subj={`${testSubjPrefix}AiLoading`}
            />
          ) : (
            <>
              <EuiText size="s">
                <p data-test-subj={`${testSubjPrefix}AiSummary`}>{summary}</p>
                <p>
                  <strong>{errorAiHelpStrings.suggestionsLabel}</strong>
                </p>
                <ul data-test-subj={`${testSubjPrefix}AiSuggestions`}>
                  {suggestions.map((suggestion) => (
                    <li key={suggestion}>{suggestion}</li>
                  ))}
                </ul>
              </EuiText>
              <EuiText size="xs" color="subdued">
                {errorAiHelpStrings.disclaimer}
              </EuiText>
              <EuiSpacer size="s" />
              <EuiButtonEmpty
                size="xs"
                flush="left"
                onClick={dismiss}
                data-test-subj={`${testSubjPrefix}AiDismiss`}
              >
                {errorAiHelpStrings.dismiss}
              </EuiButtonEmpty>
            </>
          )}
        </EuiPanel>
      </>
    ),
  };
};
