/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFieldText,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSelect,
  EuiSpacer,
} from '@elastic/eui';
import { KbnWarningCallout, KbnInfoCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import type { Target, Targets } from './instrumentation_targets';
import { isScopedReference, parseSelectors, spanKinds } from './instrumentation_targets';

export function TargetModal({
  targets,
  original,
  onClose,
  onApply,
}: {
  targets: Targets;
  original: string;
  onClose: () => void;
  onApply: (reference: string, target: Target) => void;
}) {
  const id = React.useId();
  const target = targets[original];
  const [reference, setReference] = useState(original);
  const [events, setEvents] = useState(target?.events ?? (target ? [] : ['CALL']));
  const [kind, setKind] = useState(target?.span_kind ?? 'INTERNAL');
  const [args, setArgs] = useState(target?.capture_args?.join(', ') ?? '');
  const call = events.includes('CALL');
  const captureReturn = events.includes('RETURN');
  const selectors = parseSelectors(args);
  const duplicate = original !== reference && Object.hasOwn(targets, reference);
  const invalidReference = !isScopedReference(reference) || duplicate;
  const invalidArgs = call && !selectors;
  const toggle = (event: string) =>
    setEvents(
      events.includes(event) ? events.filter((name) => name !== event) : [...events, event]
    );
  const apply = () => {
    const updated: Target = { ...target, events };
    if (kind === 'INTERNAL') delete updated.span_kind;
    else updated.span_kind = kind;
    if (call && selectors?.length) updated.capture_args = selectors;
    else delete updated.capture_args;
    onApply(reference, updated);
  };

  return (
    <EuiModal aria-labelledby={`${id}-title`} onClose={onClose}>
      <EuiModalHeader>
        <EuiModalHeaderTitle id={`${id}-title`}>
          {original
            ? i18n.translate('xpack.apm.instrumentation.editTitle', {
                defaultMessage: 'Edit target',
              })
            : i18n.translate('xpack.apm.instrumentation.addTitle', {
                defaultMessage: 'Add target',
              })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFormRow
          id={`${id}-reference`}
          label={i18n.translate('xpack.apm.instrumentation.referenceLabel', {
            defaultMessage: 'Target reference',
          })}
          helpText={i18n.translate('xpack.apm.instrumentation.referenceHelp', {
            defaultMessage:
              'Use module:function or module:Class.method. Names are case-sensitive. Use * in method names, as in app:OrderService.checkout_*.',
          })}
          isInvalid={!!reference && invalidReference}
          error={
            duplicate
              ? i18n.translate('xpack.apm.instrumentation.duplicateError', {
                  defaultMessage: 'This target already exists.',
                })
              : i18n.translate('xpack.apm.instrumentation.referenceError', {
                  defaultMessage:
                    'Enter a function or method reference. Only method names can contain *.',
                })
          }
        >
          <EuiFieldText
            data-test-subj="apmTargetReference"
            value={reference}
            isInvalid={!!reference && invalidReference}
            onChange={(event) => setReference(event.target.value)}
          />
        </EuiFormRow>
        <EuiFormRow
          id={`${id}-kind`}
          label={i18n.translate('xpack.apm.instrumentation.kindLabel', {
            defaultMessage: 'Span kind',
          })}
        >
          <EuiSelect
            data-test-subj="TargetModalSelect"
            value={kind}
            options={spanKinds.map((text) => ({ text, value: text }))}
            onChange={(event) => setKind(spanKinds[event.target.selectedIndex])}
          />
        </EuiFormRow>
        <EuiSpacer size="m" />
        <EuiCheckbox
          id={`${id}-call`}
          checked={call}
          label={i18n.translate('xpack.apm.instrumentation.callLabel', {
            defaultMessage: 'Trace calls (CALL)',
          })}
          onChange={() => toggle('CALL')}
        />
        <EuiSpacer size="s" />
        {call && (
          <EuiFormRow
            id={`${id}-args`}
            label={i18n.translate('xpack.apm.instrumentation.argumentsLabel', {
              defaultMessage: 'Arguments to capture',
            })}
            helpText={i18n.translate('xpack.apm.instrumentation.argumentsHelp', {
              defaultMessage:
                'Leave blank to capture none. Separate names and zero-based indexes with commas (item_count, 2). Use * alone for all arguments if supported.',
            })}
            isInvalid={invalidArgs}
            error={i18n.translate('xpack.apm.instrumentation.argumentsError', {
              defaultMessage: 'Use names, non-negative whole indexes, or * by itself.',
            })}
          >
            <EuiFieldText
              data-test-subj="apmTargetArguments"
              value={args}
              isInvalid={invalidArgs}
              onChange={(event) => setArgs(event.target.value)}
            />
          </EuiFormRow>
        )}
        <EuiSpacer size="s" />
        <EuiCheckbox
          id={`${id}-return`}
          checked={captureReturn}
          label={i18n.translate('xpack.apm.instrumentation.returnLabel', {
            defaultMessage: 'Capture the result on successful return (RETURN)',
          })}
          onChange={() => toggle('RETURN')}
        />
        <EuiSpacer size="m" />
        {(kind !== 'INTERNAL' ||
          (call && selectors?.some((selector) => typeof selector === 'number'))) && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"

              title={i18n.translate('xpack.apm.instrumentation.compatibilityMessage', {
                defaultMessage:
                  'Check that your SDK supports span kinds and positional indexes for declarative instrumentation. Unsupported options can cause the SDK to reject the entire update.',
              })}
            />
            <EuiSpacer size="s" />
          </>
        )}
        {!call && !captureReturn ? (
          <KbnInfoCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.apm.instrumentation.noEventsMessage', {
              defaultMessage: 'With neither event selected, tracing is disabled for this target.',
            })}
          />
        ) : (
          <KbnWarningCallout
            announceOnMount={false}
            size="s"

            title={i18n.translate('xpack.apm.instrumentation.sensitiveMessage', {
              defaultMessage:
                'Arguments and return values can expose sensitive application data in spans.',
            })}
          />
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty data-test-subj="TargetModalCancelButton" onClick={onClose}>
          {i18n.translate('xpack.apm.instrumentation.cancelButton', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          data-test-subj="TargetModalApplyTargetButton"
          fill
          isDisabled={invalidReference || invalidArgs}
          onClick={apply}
        >
          {i18n.translate('xpack.apm.instrumentation.applyButton', {
            defaultMessage: 'Apply target',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
