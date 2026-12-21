/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import { isScalar } from 'yaml';
import { i18n } from '@kbn/i18n';
import type { RunAsMode } from '@kbn/workflows';
import { findRunAsMode } from '@kbn/workflows';
import type { YamlValidationResult } from '@kbn/workflows-yaml';

/** Error message reported whenever YAML uses a Run as mode before the feature is available. */
export const getRunAsModeUnavailableMessage = (mode: RunAsMode): string =>
  i18n.translate('workflows.validateServiceAccount.runAsModeUnavailableMessage', {
    defaultMessage:
      "Run as {mode} isn't available yet. Set settings.run_as to a service account id, or remove it.",
    values: { mode },
  });

export interface ServiceAccountSummary {
  name: string;
  enabled: boolean;
  assumable: boolean;
}

/** Lookup outcome; `unknown` (feature off, no `manage_security`, request failed) never reports. */
export type ServiceAccountLookupResult<
  TAccount extends ServiceAccountSummary = ServiceAccountSummary,
> = { status: 'found'; account: TAccount } | { status: 'not_found' } | { status: 'unknown' };

export type ServiceAccountLookup = (id: string) => Promise<ServiceAccountLookupResult>;

/** Checks that `settings.run_as` names an existing, usable service account, not a Run as mode. */
export const validateServiceAccountReference = async (
  document: Document,
  lineCounter: LineCounter,
  lookup: ServiceAccountLookup
): Promise<YamlValidationResult[]> => {
  const node = document.getIn(['settings', 'run_as'], true);
  if (!isScalar(node) || typeof node.value !== 'string' || !node.range) return [];
  const id = node.value;
  if (!id) return [];

  const start = lineCounter.linePos(node.range[0]);
  const end = lineCounter.linePos(node.range[1]);
  const location = {
    id: `service-account-validation-${id}`,
    owner: 'service-account-validation' as const,
    startLineNumber: start.line,
    startColumn: start.col,
    endLineNumber: end.line,
    endColumn: end.col,
    hoverMessage: null,
  };

  const mode = findRunAsMode(id);
  if (mode) {
    return [
      {
        ...location,
        ruleId: 'runAsModeUnavailable',
        severity: 'error',
        message: getRunAsModeUnavailableMessage(mode),
      },
    ];
  }

  const result = await lookup(id);
  if (result.status === 'unknown') return [];
  if (result.status === 'found' && result.account.enabled && result.account.assumable) {
    return [];
  }

  if (result.status === 'not_found') {
    return [
      {
        ...location,
        ruleId: 'serviceAccountNotFound',
        severity: 'error',
        message: i18n.translate('workflows.validateServiceAccount.notFoundMessage', {
          defaultMessage: 'Service account "{id}" not found. Choose an existing service account.',
          values: { id },
        }),
      },
    ];
  }

  return [
    {
      ...location,
      ruleId: 'serviceAccountUnavailable',
      severity: 'warning',
      message: i18n.translate('workflows.validateServiceAccount.unavailableMessage', {
        defaultMessage:
          'Service account "{name}" is disabled or cannot be assumed. The workflow cannot run as this account.',
        values: { name: result.account.name },
      }),
    },
  ];
};
