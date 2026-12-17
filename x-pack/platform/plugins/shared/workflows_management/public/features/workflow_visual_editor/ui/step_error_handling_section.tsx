/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFieldNumber,
  EuiFieldText,
  EuiFormRow,
  EuiSwitch,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isMap, parseDocument, type YAMLMap } from 'yaml';
import { i18n } from '@kbn/i18n';
import { isValidDuration } from '@kbn/workflows/common/utils/duration/duration';
import { isRecord } from '@kbn/workflows-yaml';

export interface FallbackStepChip {
  readonly name: string;
}

export interface StepErrorHandlingSectionProps {
  /** The step's text, which every change is written back into. */
  readonly fragment: string;
  /** The step's `on-failure` as plain data (already parsed from `fragment`), for what is shown. */
  readonly onFailureValue: unknown;
  readonly indent: number;
  readonly onFragmentChange: (next: string) => void;
  /** The step is a loop: the engine runs retry / continue around the whole loop, not per iteration. */
  readonly isLoop?: boolean;
}

const DEFAULT_MAX_ATTEMPTS = 3;
// What turning retry on writes. A retry without a `delay` waits for nothing, so it shows no delay.
const DEFAULT_DELAY = '5s';

const readOnFailure = (
  onFailure: unknown
): {
  retryEnabled: boolean;
  maxAttempts: number;
  delay: string;
  retryCondition: string;
  continueOnFailure: boolean;
  fallbacks: FallbackStepChip[];
  configured: boolean;
} => {
  const js = isRecord(onFailure) ? onFailure : undefined;
  if (!js) {
    return {
      retryEnabled: false,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      delay: '',
      retryCondition: '',
      continueOnFailure: false,
      fallbacks: [],
      configured: false,
    };
  }
  const retry = js.retry as Record<string, unknown> | undefined;
  const fallbackRaw = js.fallback;
  const fallbacks: FallbackStepChip[] = [];
  if (Array.isArray(fallbackRaw)) {
    for (const step of fallbackRaw) {
      if (
        step &&
        typeof step === 'object' &&
        typeof (step as { name?: unknown }).name === 'string'
      ) {
        fallbacks.push({ name: (step as { name: string }).name });
      }
    }
  }
  return {
    retryEnabled: retry != null && typeof retry === 'object',
    maxAttempts:
      typeof retry?.['max-attempts'] === 'number' && retry['max-attempts'] > 0
        ? retry['max-attempts']
        : DEFAULT_MAX_ATTEMPTS,
    delay: typeof retry?.delay === 'string' ? retry.delay : '',
    retryCondition: typeof retry?.condition === 'string' ? retry.condition : '',
    continueOnFailure: js.continue === true,
    fallbacks,
    configured: true,
  };
};

const mutateOnFailure = (
  fragment: string,
  indent: number,
  mutate: (onFailure: YAMLMap, doc: ReturnType<typeof parseDocument>) => void
): string => {
  const doc = parseDocument(fragment);
  if (!isMap(doc.contents)) return fragment;
  let onFailureNode: YAMLMap;
  const existingOnFailure = doc.getIn(['on-failure']);
  if (isMap(existingOnFailure)) {
    onFailureNode = existingOnFailure;
  } else {
    onFailureNode = doc.createNode({}) as YAMLMap;
    doc.setIn(['on-failure'], onFailureNode);
  }
  mutate(onFailureNode, doc);
  if (onFailureNode.items.length === 0) {
    doc.deleteIn(['on-failure']);
  }
  return doc.toString({ indent, lineWidth: 0 });
};

/**
 * What the user is typing into a field whose stored value is always valid: the text may be empty or
 * half-written for a while. The stored value comes back when the field is left, or changes elsewhere.
 */
const useTypedText = (stored: string) => {
  const [typed, setTyped] = useState(stored);
  useEffect(() => setTyped(stored), [stored]);
  return { typed, setTyped, restore: () => setTyped(stored) };
};

/**
 * Form controls for step `on-failure` retry / continue. Fallback creation and
 * removal live on the canvas only.
 */
export function StepErrorHandlingSection({
  fragment,
  onFailureValue,
  indent,
  onFragmentChange,
  isLoop = false,
}: StepErrorHandlingSectionProps) {
  const { euiTheme } = useEuiTheme();
  const retrySwitchId = useGeneratedHtmlId({ prefix: 'workflowStepErrorRetry' });
  const continueSwitchId = useGeneratedHtmlId({ prefix: 'workflowStepErrorContinue' });
  const state = useMemo(() => readOnFailure(onFailureValue), [onFailureValue]);
  const maxAttemptsText = useTypedText(String(state.maxAttempts));
  const delayText = useTypedText(state.delay);
  const delayInvalid = delayText.typed.trim() !== '' && !isValidDuration(delayText.typed.trim());
  const conditionText = useTypedText(state.retryCondition);

  const setRetryEnabled = useCallback(
    (enabled: boolean) => {
      onFragmentChange(
        mutateOnFailure(fragment, indent, (onFailure, doc) => {
          if (!isMap(onFailure)) return;
          if (!enabled) {
            onFailure.delete('retry');
            return;
          }
          onFailure.set(
            'retry',
            doc.createNode({
              'max-attempts': DEFAULT_MAX_ATTEMPTS,
              delay: DEFAULT_DELAY,
            })
          );
        })
      );
    },
    [fragment, indent, onFragmentChange]
  );

  const setMaxAttempts = useCallback(
    (value: number) => {
      onFragmentChange(
        mutateOnFailure(fragment, indent, (onFailure) => {
          if (!isMap(onFailure)) return;
          const retry = onFailure.get('retry');
          if (!isMap(retry)) return;
          retry.set('max-attempts', value);
        })
      );
    },
    [fragment, indent, onFragmentChange]
  );

  /** `undefined` removes the delay. */
  const setDelay = useCallback(
    (value: string | undefined) => {
      onFragmentChange(
        mutateOnFailure(fragment, indent, (onFailure) => {
          if (!isMap(onFailure)) return;
          const retry = onFailure.get('retry');
          if (!isMap(retry)) return;
          if (value === undefined) retry.delete('delay');
          else retry.set('delay', value);
        })
      );
    },
    [fragment, indent, onFragmentChange]
  );

  const setRetryCondition = useCallback(
    (value: string) => {
      onFragmentChange(
        mutateOnFailure(fragment, indent, (onFailure) => {
          if (!isMap(onFailure)) return;
          const retry = onFailure.get('retry');
          if (!isMap(retry)) return;
          if (value.trim() === '') retry.delete('condition');
          else retry.set('condition', value);
        })
      );
    },
    [fragment, indent, onFragmentChange]
  );

  const setContinue = useCallback(
    (enabled: boolean) => {
      onFragmentChange(
        mutateOnFailure(fragment, indent, (onFailure) => {
          if (!isMap(onFailure)) return;
          if (!enabled) onFailure.delete('continue');
          else onFailure.set('continue', true);
        })
      );
    },
    [fragment, indent, onFragmentChange]
  );

  const compactSwitchCss = {
    display: 'flex',
    flexDirection: 'column' as const,
    rowGap: euiTheme.size.xs,
  };

  return (
    <div
      data-test-subj="workflowStepConfigErrorHandling"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: euiTheme.size.l,
      }}
    >
      <div css={compactSwitchCss} data-test-subj="workflowStepConfigErrorRetryRow">
        <div
          css={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: euiTheme.size.s,
          }}
        >
          <label
            htmlFor={retrySwitchId}
            css={{ fontWeight: euiTheme.font.weight.medium, cursor: 'pointer' }}
          >
            {i18n.translate('workflows.stepConfigPanel.errorHandling.retryLabel', {
              defaultMessage: 'Retry on failure',
            })}
          </label>
          <EuiSwitch
            id={retrySwitchId}
            label=""
            compressed
            checked={state.retryEnabled}
            onChange={(e) => setRetryEnabled(e.target.checked)}
            data-test-subj="workflowStepConfigErrorRetry"
          />
        </div>
        <EuiText size="xs" color="subdued">
          {isLoop
            ? i18n.translate('workflows.stepConfigPanel.errorHandling.loopRetryHelp', {
                defaultMessage: 'Re-run the whole loop automatically when it fails',
              })
            : i18n.translate('workflows.stepConfigPanel.errorHandling.retryHelp', {
                defaultMessage: 'Re-run this step automatically when it fails',
              })}
        </EuiText>
        {state.retryEnabled ? (
          <div
            css={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: euiTheme.size.m,
              marginTop: euiTheme.size.s,
              alignItems: 'start',
            }}
          >
            <div>
              <EuiFormRow
                label={i18n.translate('workflows.stepConfigPanel.errorHandling.maxAttempts', {
                  defaultMessage: 'Max attempts',
                })}
                display="rowCompressed"
                fullWidth
              >
                <EuiFieldNumber
                  compressed
                  fullWidth
                  min={1}
                  value={maxAttemptsText.typed}
                  onChange={(e) => {
                    maxAttemptsText.setTyped(e.target.value);
                    const next = Number(e.target.value);
                    if (e.target.value !== '' && Number.isFinite(next) && next >= 1) {
                      setMaxAttempts(Math.floor(next));
                    }
                  }}
                  onBlur={maxAttemptsText.restore}
                  data-test-subj="workflowStepConfigErrorMaxAttempts"
                />
              </EuiFormRow>
            </div>
            <div>
              <EuiFormRow
                label={i18n.translate('workflows.stepConfigPanel.errorHandling.delay', {
                  defaultMessage: 'Delay',
                })}
                display="rowCompressed"
                fullWidth
                isInvalid={delayInvalid}
                error={i18n.translate('workflows.stepConfigPanel.errorHandling.delayInvalid', {
                  defaultMessage: 'Use a duration such as 30s, 5m or 1h30m.',
                })}
              >
                <EuiFieldText
                  compressed
                  fullWidth
                  isInvalid={delayInvalid}
                  value={delayText.typed}
                  placeholder={i18n.translate(
                    'workflows.stepConfigPanel.errorHandling.delayPlaceholder',
                    { defaultMessage: 'No delay' }
                  )}
                  onChange={(e) => {
                    const text = e.target.value;
                    delayText.setTyped(text);
                    // Only a duration, or nothing, is a delay the engine accepts.
                    if (text.trim() === '') setDelay(undefined);
                    else if (isValidDuration(text.trim())) setDelay(text.trim());
                  }}
                  onBlur={delayText.restore}
                  data-test-subj="workflowStepConfigErrorDelay"
                />
              </EuiFormRow>
            </div>
            <div css={{ gridColumn: '1 / -1' }}>
              <EuiFormRow
                label={i18n.translate('workflows.stepConfigPanel.errorHandling.retryCondition', {
                  defaultMessage: 'Retry condition',
                })}
                helpText={i18n.translate(
                  'workflows.stepConfigPanel.errorHandling.retryConditionHelp',
                  {
                    defaultMessage:
                      'Retry only when this is true, for example {example}. Leave empty to retry every error that can be retried.',
                    values: { example: "${{ error.type == 'TimeoutError' }}" },
                  }
                )}
                display="rowCompressed"
                fullWidth
              >
                <EuiFieldText
                  compressed
                  fullWidth
                  value={conditionText.typed}
                  onChange={(e) => {
                    conditionText.setTyped(e.target.value);
                    setRetryCondition(e.target.value);
                  }}
                  data-test-subj="workflowStepConfigErrorRetryCondition"
                />
              </EuiFormRow>
            </div>
          </div>
        ) : null}
      </div>

      <div css={compactSwitchCss} data-test-subj="workflowStepConfigErrorContinueRow">
        <div
          css={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: euiTheme.size.s,
          }}
        >
          <label
            htmlFor={continueSwitchId}
            css={{ fontWeight: euiTheme.font.weight.medium, cursor: 'pointer' }}
          >
            {i18n.translate('workflows.stepConfigPanel.errorHandling.continueLabel', {
              defaultMessage: 'Continue on failure',
            })}
          </label>
          <EuiSwitch
            id={continueSwitchId}
            label=""
            compressed
            checked={state.continueOnFailure}
            onChange={(e) => setContinue(e.target.checked)}
            data-test-subj="workflowStepConfigErrorContinue"
          />
        </div>
        <EuiText size="xs" color="subdued">
          {isLoop
            ? i18n.translate('workflows.stepConfigPanel.errorHandling.loopContinueHelp', {
                defaultMessage:
                  'The workflow keeps running after the loop even if it (and its retries) fail. A failing iteration stops the loop.',
              })
            : i18n.translate('workflows.stepConfigPanel.errorHandling.continueHelp', {
                defaultMessage:
                  'The workflow keeps running even if this step (and its retries) fail',
              })}
        </EuiText>
      </div>
    </div>
  );
}
