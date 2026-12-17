/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiStepsHorizontal,
  EuiSwitch,
} from '@elastic/eui';
import { v4 as uuidv4 } from 'uuid';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { DEFAULT_AUTOMATION_DAILY_LIMIT } from '@kbn/nightshift-investigations-plugin/common';
import { getSeverityLabel } from '@kbn/significant-events-schema';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { getEbtProps } from '@kbn/ebt-click';
import { getFormattedError } from '../../../common/errors';
import { isHttpConflictError } from '../../../common/http_error';
import { getEbtLabelProps } from '../../../common/ebt_label_props';
import { useKibana } from '../../../hooks/use_kibana';
import { useAutomationPermissions } from '../../../data/automations/edit_permission';
import {
  useCreateAutomation,
  type CreateAutomationBody,
} from '../../../data/automations/use_automations';
import {
  useCreateSources,
  type SourceDraftToCreate,
} from '../../../data/sources/use_create_sources';
import { SetupSourceSelection } from './setup_source_selection';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';

const CreateAutomationFlyout = lazy(() =>
  import('../../../components/entities/automation/create_flyout/create_automation_flyout').then(
    (m) => ({ default: m.CreateAutomationFlyout })
  )
);

const labels = {
  sources: i18n.translate('xpack.nightshift.detectionSetup.sources', { defaultMessage: 'Sources' }),
  autoInvestigate: i18n.translate('xpack.nightshift.detectionSetup.autoInvestigate', {
    defaultMessage: 'Auto-investigate',
  }),
  toggle: i18n.translate('xpack.nightshift.detectionSetup.toggle', {
    defaultMessage: 'Automatically investigate events',
  }),
  back: i18n.translate('xpack.nightshift.detectionSetup.back', { defaultMessage: 'Back' }),
  next: i18n.translate('xpack.nightshift.detectionSetup.continue', { defaultMessage: 'Continue' }),
  enable: i18n.translate('xpack.nightshift.detectionSetup.enable', {
    defaultMessage: 'Enable detection',
  }),
  retry: i18n.translate('xpack.nightshift.detectionSetup.retry', { defaultMessage: 'Try again' }),
  open: i18n.translate('xpack.nightshift.detectionSetup.open', {
    defaultMessage: 'Manage in Automations',
  }),
};
interface WizardProps {
  automationsHref: string;
  onRetainSetup: (retain: boolean) => void;
}

export const DetectionSetup = ({
  sourceOnly,
  ...props
}: WizardProps & { sourceOnly: React.ReactNode }) => {
  const { canManage, isLoading } = useAutomationPermissions();
  if (isLoading) return <EuiLoadingSpinner />;
  return canManage ? <SetupWizard {...props} /> : <>{sourceOnly}</>;
};

const SetupWizard = ({ automationsHref, onRetainSetup }: WizardProps) => {
  const { notifications, rendering } = useKibana().services;
  const [step, setStep] = useState<'sources' | 'automation'>('sources');
  const [drafts, setDrafts] = useState<SourceDraftToCreate[]>([]);
  const [autoInvestigate, setAutoInvestigate] = useState(true);
  const [createdDraftIds, setCreatedDraftIds] = useState<string[]>([]);
  const savedSources = createdDraftIds.length > 0;
  const [submitting, setSubmitting] = useState(false);
  const [configuration, setConfiguration] = useState<CreateAutomationBody>(() => ({
    name: i18n.translate('xpack.nightshift.detectionSetup.automationName', {
      defaultMessage: 'Investigate significant events',
    }),
    trigger: { rows: [{ kind: 'significant_event', severities: ['critical', 'high'] }] },
    execution: {},
    completions: [],
    runtime: { dailyDispatchLimit: DEFAULT_AUTOMATION_DAILY_LIMIT },
  }));
  const [requestId] = useState(() => uuidv4());
  const createAutomation = useCreateAutomation();
  const createSources = useCreateSources({ successContext: 'sources' });
  const openLink = (href: string) => (
    <EuiLink
      data-test-subj="nightshiftDetectionSetupCompletionLink"
      href={href}
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
        element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
      })}
    >
      {labels.open}
    </EuiLink>
  );
  const next = () => {
    onRetainSetup(true);
    setStep('automation');
  };
  const finish = async (withAutomation: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (drafts.length) {
        const { failed, created } = await createSources.mutateAsync(drafts);
        if (created.length) {
          const succeeded = drafts.filter(
            (item) => !failed.some((f) => f.draftId === item.draftId)
          );
          setCreatedDraftIds((current) => [...current, ...succeeded.map((item) => item.draftId)]);
        }
        setDrafts((current) =>
          current.filter((item) => failed.some((f) => f.draftId === item.draftId))
        );
        if (failed.length) {
          setStep('sources');
          return;
        }
      }
      let automationId: string | undefined;
      if (withAutomation) {
        try {
          const automation = await createAutomation.mutateAsync({
            ...configuration,
            requestId,
            isEnabled: true,
          });
          automationId = automation.id;
        } catch {
          // The mutation reports the error. Keep the saved sources and configuration for retry.
          return;
        }
      }
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.detectionSetup.completed', {
          defaultMessage: 'Detection is enabled',
        }),
        text: automationId
          ? toMountPoint(openLink(automationsHref + '/' + automationId), rendering)
          : i18n.translate('xpack.nightshift.detectionSetup.sourcesOnlySuccess', {
              defaultMessage: 'Automatic investigation setup was skipped.',
            }),
      });
      onRetainSetup(false);
    } catch (error) {
      notifications.toasts.addError(error, {
        title: i18n.translate('xpack.nightshift.detectionSetup.finishError', {
          defaultMessage: 'Could not finish detection setup',
        }),
      });
    } finally {
      setSubmitting(false);
    }
  };
  const canContinue = drafts.length > 0 || savedSources;
  return (
    <div css={{ maxInlineSize: 1000, marginInline: 'auto' }}>
      <EuiStepsHorizontal
        size="s"
        steps={[
          {
            title: labels.sources,
            status: step === 'sources' ? 'current' : 'complete',
            disabled: submitting || savedSources,
            onClick: () => setStep('sources'),
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.BACK_TO_SOURCE_SETUP,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            }),
          },
          {
            title: labels.autoInvestigate,
            status: step === 'automation' ? 'current' : 'incomplete',
            disabled: submitting || !canContinue,
            onClick: () => {
              if (step === 'sources') next();
            },
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.CONTINUE_DETECTION_SETUP,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            }),
          },
        ]}
      />
      <EuiSpacer size="xl" />
      {step === 'sources' ? (
        <>
          <SetupSourceSelection
            drafts={drafts}
            onChange={setDrafts}
            createdDraftIds={createdDraftIds}
          />
          <EuiSpacer size="m" />
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiButton
              data-test-subj="nightshiftDetectionSetupContinue"
              fill
              disabled={!canContinue}
              onClick={next}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.CONTINUE_DETECTION_SETUP,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
              })}
            >
              {labels.next}
            </EuiButton>
          </EuiFlexGroup>
        </>
      ) : (
        <>
          <InvestigationChoice
            configuration={configuration}
            onSave={setConfiguration}
            checked={autoInvestigate}
            disabled={submitting || createAutomation.isError}
            onChange={setAutoInvestigate}
          />
          {createAutomation.isError && (
            <KbnWarningCallout
              announceOnMount
              title={i18n.translate('xpack.nightshift.detectionSetup.createFailed', {
                defaultMessage:
                  'Detection is enabled. Try again to create the automation, or continue with sources only.',
              })}
              {...(isHttpConflictError(createAutomation.error) && {
                text: getFormattedError(createAutomation.error).message,
                actionProps: {
                  primary: {
                    children: labels.open,
                    href: automationsHref,
                    target: '_blank',
                    ...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
                      element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                    }),
                  },
                },
              })}
            />
          )}
          <EuiSpacer size="l" />
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiButtonEmpty
              data-test-subj="nightshiftDetectionSetupBack"
              disabled={submitting || savedSources}
              onClick={() => setStep('sources')}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.BACK_TO_SOURCE_SETUP,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
              })}
            >
              {labels.back}
            </EuiButtonEmpty>
            {createAutomation.isError && autoInvestigate && (
              <EuiButtonEmpty
                data-test-subj="nightshiftSetupWizardContinueWithSourcesOnlyButton"
                disabled={submitting}
                onClick={() => void finish(false)}
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_DETECTION,
                  element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                  detail: 'sources_only',
                })}
              >
                {i18n.translate('xpack.nightshift.detectionSetup.sourcesOnly', {
                  defaultMessage: 'Continue with sources only',
                })}
              </EuiButtonEmpty>
            )}
            <EuiButton
              data-test-subj="nightshiftDetectionSetupFinish"
              fill
              isLoading={submitting}
              disabled={submitting}
              onClick={() => void finish(autoInvestigate)}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_DETECTION,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                detail: autoInvestigate ? 'auto_investigate' : 'sources_only',
              })}
            >
              {createAutomation.isError && autoInvestigate ? labels.retry : labels.enable}
            </EuiButton>
          </EuiFlexGroup>
        </>
      )}
    </div>
  );
};

const InvestigationChoice = ({
  configuration,
  onSave,
  checked,
  disabled,
  onChange,
}: {
  configuration: CreateAutomationBody;
  onSave: (configuration: CreateAutomationBody) => void;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) => {
  const [editing, setEditing] = useState(false);
  const row = configuration.trigger.rows[0];
  const severities = row?.kind === 'significant_event' ? row.severities : undefined;
  const summary = severities?.length
    ? i18n.translate('xpack.nightshift.detectionSetup.filteredSummary', {
        defaultMessage: 'Investigate significant events with {severities} severity',
        values: { severities: i18n.formatList('disjunction', severities.map(getSeverityLabel)) },
      })
    : i18n.translate('xpack.nightshift.detectionSetup.unfilteredSummary', {
        defaultMessage: 'Investigate significant events of any severity',
      });
  return (
    <EuiPanel hasBorder>
      <EuiSwitch
        label={labels.toggle}
        labelProps={getEbtLabelProps(
          {
            action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTO_INVESTIGATION,
            element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
          },
          disabled
        )}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTO_INVESTIGATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
        })}
      />
      <EuiSpacer size="m" />
      <EuiLink
        data-test-subj="nightshiftDetectionSetupSummary"
        onClick={() => setEditing(true)}
        disabled={disabled}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
        })}
      >
        {summary}
      </EuiLink>
      {editing && (
        <Suspense fallback={<EuiLoadingSpinner />}>
          <CreateAutomationFlyout
            detectionSetup
            initialConfiguration={configuration}
            onClose={() => setEditing(false)}
            onSave={(updated) => {
              onSave(updated);
              setEditing(false);
            }}
          />
        </Suspense>
      )}
    </EuiPanel>
  );
};
