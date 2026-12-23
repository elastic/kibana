/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiSwitch, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TailSamplingResponse } from '@kbn/apm-api-shared';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { callApmApi } from '../../../../services/rest/create_call_apm_api';
import { notifySaveResult } from './notify_save_result';

interface Props {
  data: TailSamplingResponse;
  hasUnsavedChanges: boolean;
  onChange: (data: TailSamplingResponse) => void;
  onConflict: () => void;
}

/**
 * Turning off calls `_disable`, which keeps the saved policies.
 * Turning on saves the stored policies again with `PUT`, which enables sampling.
 * Disabled until a config has been saved, because there is nothing to turn on.
 */
export function SamplingSwitch({ data, hasUnsavedChanges, onChange, onConflict }: Props) {
  const { core } = useApmPluginContext();
  const { toasts } = core.notifications;
  const canSave = !!core.application.capabilities.apm?.['settings:save'];
  const hasPolicies = data.saved && data.config.policies.length > 0;
  const [isUpdating, setIsUpdating] = useState(false);

  const toggle = async (enable: boolean) => {
    setIsUpdating(true);
    try {
      const response = enable
        ? await callApmApi('PUT /internal/tail_sampling', {
            signal: null,
            params: {
              body: {
                processor: data.processor,
                config: data.config,
                ...(data.version ? { version: data.version } : {}),
              },
            },
          })
        : await callApmApi('POST /internal/tail_sampling/_disable', { signal: null });
      onChange(response);
      notifySaveResult({
        toasts,
        policyState: response.policyState,
        successMessage: enable
          ? i18n.translate('xpack.apm.tailBasedSampling.switch.enabled', {
              defaultMessage: 'Tail-based sampling is on.',
            })
          : i18n.translate('xpack.apm.tailBasedSampling.switch.disabled', {
              defaultMessage: 'Tail-based sampling is off. All traces are kept.',
            }),
        failedMessage: enable
          ? i18n.translate('xpack.apm.tailBasedSampling.switch.enableNotApplied', {
              defaultMessage: 'Sampling may not be running yet. Try again in a moment.',
            })
          : i18n.translate('xpack.apm.tailBasedSampling.switch.disableNotApplied', {
              defaultMessage: 'Sampling may still be running. Try again in a moment.',
            }),
      });
    } catch (error) {
      if (error.body?.statusCode === 409) {
        toasts.addWarning(
          i18n.translate('xpack.apm.tailBasedSampling.switch.conflict', {
            defaultMessage:
              'The settings were changed by someone else. The page has been reloaded, so check them and try again.',
          })
        );
        onConflict();
      } else {
        toasts.addDanger({
          title: enable
            ? i18n.translate('xpack.apm.tailBasedSampling.switch.enableFailed', {
                defaultMessage: 'Could not turn on tail-based sampling',
              })
            : i18n.translate('xpack.apm.tailBasedSampling.switch.disableFailed', {
                defaultMessage: 'Could not turn off tail-based sampling',
              }),
          text: error.body?.message || error.message,
        });
      }
    } finally {
      setIsUpdating(false);
    }
  };

  const disabledReason = !canSave
    ? i18n.translate('xpack.apm.tailBasedSampling.switch.noPermission', {
        defaultMessage: 'You need permission to change APM settings.',
      })
    : hasUnsavedChanges
      ? i18n.translate('xpack.apm.tailBasedSampling.switch.unsavedChanges', {
          defaultMessage: 'Apply or cancel your changes first.',
        })
      : !hasPolicies
        ? i18n.translate('xpack.apm.tailBasedSampling.switch.noPolicies', {
            defaultMessage: 'You need to add at least one policy to enable sampling.',
          })
        : undefined;

  const sampleSwitch = (
    <EuiSwitch
      data-test-subj="apmTailBasedSamplingSwitch"
      label={i18n.translate('xpack.apm.tailBasedSampling.switch.label', {
        defaultMessage: 'Enable sampling',
      })}
      checked={data.enabled}
      disabled={!!disabledReason || isUpdating}
      onChange={(e) => toggle(e.target.checked)}
    />
  );

  return disabledReason ? (
    <EuiToolTip content={disabledReason}>{sampleSwitch}</EuiToolTip>
  ) : (
    sampleSwitch
  );
}
