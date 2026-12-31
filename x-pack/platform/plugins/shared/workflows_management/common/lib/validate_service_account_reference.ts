/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import { isAlias, isMap, isScalar } from 'yaml';
import { i18n } from '@kbn/i18n';
import type { RunAsMode } from '@kbn/workflows';
import { findRunAsMode } from '@kbn/workflows';
import type { WorkflowDiagnostic } from '@kbn/workflows/types/v1';
import type { YamlValidationResult } from '@kbn/workflows-yaml';

const SERVICE_ACCOUNT_ID_MAX_LENGTH = 1024;

/** Error message reported whenever YAML uses a Run as mode before the feature is available. */
export const getRunAsModeUnavailableMessage = (mode: RunAsMode): string =>
  i18n.translate('workflows.validateServiceAccount.runAsModeUnavailableMessage', {
    defaultMessage:
      "Run as {mode} isn't available yet. Set settings.run_as to a service account id, or remove it.",
    values: { mode },
  });

export interface ServiceAccountSummary {
  name: string;
  fullName?: string;
  enabled: boolean;
  assumable: boolean;
}

/**
 * Lookup outcome:
 * - `unknown` (feature off, or 401/403 lacking `manage_security`) stays silent.
 * - `error` (unexpected directory failure such as 5xx or network error) reports a warning.
 */
export type ServiceAccountLookupResult<
  TAccount extends ServiceAccountSummary = ServiceAccountSummary,
> =
  | { status: 'found'; account: TAccount }
  | { status: 'not_found' }
  | { status: 'unknown' }
  | { status: 'error' };

export type ServiceAccountLookup = (id: string) => Promise<ServiceAccountLookupResult>;

interface ServiceAccountValidationIssue {
  ruleId:
    | 'runAsModeUnavailable'
    | 'serviceAccountNotFound'
    | 'serviceAccountUnavailable'
    | 'serviceAccountLookupFailed';
  severity: 'error' | 'warning';
  message: string;
}

const collectServiceAccountIssues = async (
  id: string,
  {
    checkRunAsModeAvailability = true,
    availableRunAsModes,
    lookup,
  }: {
    checkRunAsModeAvailability?: boolean;
    availableRunAsModes?: readonly RunAsMode[];
    lookup?: ServiceAccountLookup;
  }
): Promise<ServiceAccountValidationIssue[]> => {
  const mode = findRunAsMode(id);
  if (mode) {
    if (!checkRunAsModeAvailability || availableRunAsModes?.includes(mode)) {
      return [];
    }
    return [
      {
        ruleId: 'runAsModeUnavailable',
        severity: 'error',
        message: getRunAsModeUnavailableMessage(mode),
      },
    ];
  }

  if (!lookup || id.length > SERVICE_ACCOUNT_ID_MAX_LENGTH) {
    return [];
  }

  let result: ServiceAccountLookupResult;
  try {
    result = await lookup(id);
  } catch {
    result = { status: 'error' };
  }

  if (result.status === 'unknown') return [];
  if (result.status === 'found' && result.account.enabled && result.account.assumable) {
    return [];
  }

  if (result.status === 'not_found') {
    return [
      {
        ruleId: 'serviceAccountNotFound',
        severity: 'error',
        message: i18n.translate('workflows.validateServiceAccount.notFoundMessage', {
          defaultMessage: 'Service account "{id}" not found. Choose an existing service account.',
          values: { id },
        }),
      },
    ];
  }

  if (result.status === 'error') {
    return [
      {
        ruleId: 'serviceAccountLookupFailed',
        severity: 'warning',
        message: i18n.translate('workflows.validateServiceAccount.lookupFailedMessage', {
          defaultMessage:
            'Could not verify service account "{id}". Check that the ID is valid or try again later.',
          values: { id },
        }),
      },
    ];
  }

  return [
    {
      ruleId: 'serviceAccountUnavailable',
      severity: 'warning',
      message: i18n.translate('workflows.validateServiceAccount.unavailableMessage', {
        defaultMessage:
          'Service account "{name}" is disabled or cannot be assumed. The workflow cannot run as this account.',
        // The rule of `getServiceAccountLabel` in the security plugin: the full name, else the name.
        // This is common code that the browser bundle includes, and the bundle cannot import
        // `@kbn/security-plugin/common`, because the plugin does not declare it in `extraPublicDirs`.
        values: { name: result.account.fullName?.trim() || result.account.name },
      }),
    },
  ];
};

const resolveAlias = (document: Document, node: unknown): unknown => {
  const seen = new Set<unknown>();
  let current = node;
  while (isAlias(current) && !seen.has(current)) {
    seen.add(current);
    current = current.resolve(document);
  }
  return current;
};

const getRunAsNodeValue = (
  document: Document | undefined
): { value: string; range?: readonly [number, number, number] } | undefined => {
  if (!document) return undefined;
  const root = resolveAlias(document, document.contents);
  if (!isMap(root)) return undefined;
  const settings = resolveAlias(document, root.get('settings', true));
  if (!isMap(settings)) return undefined;
  const raw = settings.get('run_as', true);
  const resolved = resolveAlias(document, raw);
  if (!isScalar(resolved) || typeof resolved.value !== 'string' || !resolved.value) {
    return undefined;
  }
  const range = isAlias(raw) || isScalar(raw) ? (raw.range ?? undefined) : undefined;
  return { value: resolved.value, range };
};

/** Checks `settings.run_as` for server-side / shared YAML validation diagnostics. */
export const collectServiceAccountDiagnostics = async (
  document: Document | undefined,
  options: {
    checkRunAsModeAvailability?: boolean;
    availableRunAsModes?: readonly RunAsMode[];
    lookupServiceAccount?: ServiceAccountLookup;
  }
): Promise<WorkflowDiagnostic[]> => {
  if (!options.checkRunAsModeAvailability && !options.lookupServiceAccount) {
    return [];
  }
  const runAs = getRunAsNodeValue(document);
  if (!runAs) {
    return [];
  }
  const issues = await collectServiceAccountIssues(runAs.value, {
    checkRunAsModeAvailability: options.checkRunAsModeAvailability,
    availableRunAsModes: options.availableRunAsModes,
    lookup: options.lookupServiceAccount,
  });
  return issues.map(({ ruleId, severity, message }) => ({
    severity,
    message,
    source: 'service-account-validation',
    path: ['settings', 'run_as'],
    ruleId,
  }));
};

/** Checks that `settings.run_as` names an existing, usable service account, not a Run as mode. */
export const validateServiceAccountReference = async (
  document: Document,
  lineCounter: LineCounter,
  lookup: ServiceAccountLookup
): Promise<YamlValidationResult[]> => {
  const runAs = getRunAsNodeValue(document);
  if (!runAs?.range) return [];
  const { value: id, range } = runAs;

  const start = lineCounter.linePos(range[0]);
  const end = lineCounter.linePos(range[1]);
  const location = {
    id: `service-account-validation-${id}`,
    owner: 'service-account-validation' as const,
    startLineNumber: start.line,
    startColumn: start.col,
    endLineNumber: end.line,
    endColumn: end.col,
    hoverMessage: null,
  };

  const issues = await collectServiceAccountIssues(id, {
    checkRunAsModeAvailability: true,
    lookup,
  });
  return issues.map((issue) => ({
    ...location,
    ...issue,
  }));
};
