/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  EuiCodeBlock,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { parseTargets } from './instrumentation_targets';
import { TargetModal } from './target_modal';

export function DeclarativeInstrumentation({
  value,
  onChange,
}: {
  value?: string;
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState<string>();
  const targets = parseTargets(value);
  const entries = Object.entries(targets ?? {});
  const disableAll = i18n.translate('xpack.apm.instrumentation.disableAllButton', {
    defaultMessage: 'Disable all targets',
  });

  return (
    <div>
      {!targets ? (
        <>
          <EuiText size="s" color="danger">
            {i18n.translate('xpack.apm.instrumentation.invalidMessage', {
              defaultMessage:
                'This value cannot be displayed as targets. Copy it before replacing it or restoring local settings.',
            })}
          </EuiText>
          <EuiCodeBlock language="json" isCopyable>
            {value}
          </EuiCodeBlock>
        </>
      ) : (
        entries.length === 0 && (
          <EuiText size="s" color="subdued">
            {value
              ? i18n.translate('xpack.apm.instrumentation.disabledMessage', {
                  defaultMessage: 'All targets are disabled, including local targets.',
                })
              : i18n.translate('xpack.apm.instrumentation.localMessage', {
                  defaultMessage:
                    'Using local settings. Without local targets, no functions are traced.',
                })}
          </EuiText>
        )
      )}
      {entries.map(([reference, target]) => {
        const editLabel = i18n.translate('xpack.apm.instrumentation.editLabel', {
          defaultMessage: 'Edit {reference}',
          values: { reference },
        });
        const removeLabel = i18n.translate('xpack.apm.instrumentation.removeLabel', {
          defaultMessage: 'Remove {reference}',
          values: { reference },
        });
        const events =
          target.events?.filter((event) => event === 'CALL' || event === 'RETURN') ?? [];
        return (
          <React.Fragment key={reference}>
            <EuiPanel hasBorder hasShadow={false} paddingSize="s">
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                <EuiFlexItem>
                  <EuiText size="s">
                    <strong>{reference}</strong>
                  </EuiText>
                  <EuiText size="xs" color="subdued">
                    {events.length
                      ? [
                          target.span_kind ?? 'INTERNAL',
                          events.join(' + '),
                          events.includes('CALL') && target.capture_args?.join(', '),
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : i18n.translate('xpack.apm.instrumentation.disabledLabel', {
                          defaultMessage: 'Disabled',
                        })}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={editLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      data-test-subj="apmEditTargetButton"
                      iconType="pencil"
                      aria-label={editLabel}
                      onClick={() => setEditing(reference)}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={removeLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      data-test-subj="apmRemoveTargetButton"
                      iconType="trash"
                      color="danger"
                      aria-label={removeLabel}
                      onClick={() =>
                        onChange(
                          JSON.stringify(
                            Object.fromEntries(entries.filter(([key]) => key !== reference))
                          )
                        )
                      }
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
            <EuiSpacer size="s" />
          </React.Fragment>
        );
      })}
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        {targets && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="DeclarativeInstrumentationAddTargetButton"
              size="s"
              iconType="plusCircle"
              onClick={() => setEditing('')}
            >
              {i18n.translate('xpack.apm.instrumentation.addButton', {
                defaultMessage: 'Add target',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        {value && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="DeclarativeInstrumentationUseLocalSettingsButton"
              size="s"
              onClick={() => onChange('')}
            >
              {i18n.translate('xpack.apm.instrumentation.localButton', {
                defaultMessage: 'Use local settings',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        {(!value || entries.length > 0 || !targets) && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="apmDisableAllTargetsButton"
              size="s"
              color="danger"
              onClick={() => onChange('{}')}
            >
              {disableAll}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {editing !== undefined && targets && (
        <TargetModal
          targets={targets}
          original={editing}
          onClose={() => setEditing(undefined)}
          onApply={(reference, target) => {
            const updated = { ...targets };
            if (reference !== editing) delete updated[editing];
            onChange(JSON.stringify({ ...updated, [reference]: target }));
            setEditing(undefined);
          }}
        />
      )}
    </div>
  );
}
