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
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { getSeverityLabel } from '@kbn/significant-events-schema';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { getEbtProps } from '@kbn/ebt-click';
import { getFormattedError } from '../../../common/errors';
import { getEbtLabelProps } from '../../../common/ebt_label_props';
import { useKibana } from '../../../hooks/use_kibana';
import { useAutomationPermissions } from '../../../data/automations/edit_permission';
import {
  useAutomationDetail,
  useEnsureDetectionAutomation,
  useToggleAutomation,
  type Automation,
} from '../../../data/automations/use_automations';
import {
  useCreateSources,
  type SourceDraftToCreate,
} from '../../../data/sources/use_create_sources';
import { SetupSourceSelection } from './setup_source_selection';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';

const EditDetectionAutomation = lazy(() =>
  import('./edit_detection_automation').then((m) => ({ default: m.EditDetectionAutomation }))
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
  ensureFailed: i18n.translate('xpack.nightshift.detectionSetup.ensureFailed', {
    defaultMessage: 'Could not prepare the investigation automation',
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
  const [activationFailed, setActivationFailed] = useState(false);
  const ensure = useEnsureDetectionAutomation();
  const createSources = useCreateSources({ successContext: 'sources' });
  const toggle = useToggleAutomation();
  const detail = useAutomationDetail(ensure.data?.id ?? '', Boolean(ensure.data));
  const missingWorkflow = detail.data?.isWorkflowMissing === true;
  const draftUnavailable = ensure.isError || missingWorkflow;
  const draft = missingWorkflow ? undefined : ensure.data && (detail.data ?? ensure.data);
  const openLink = (href: string, target?: '_blank') => (
    <EuiLink
      data-test-subj="nightshiftDetectionSetupCompletionLink"
      href={href}
      target={target}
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
    ensure.mutate();
  };
  const finish = async () => {
    if (submitting || (!draft && !draftUnavailable)) return;
    setSubmitting(true);
    if (!draft) setAutoInvestigate(false);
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
      if (draft && autoInvestigate && isEditableDraft(draft)) {
        try {
          await toggle.mutateAsync({ id: draft.id, name: draft.name, isEnabled: true });
        } catch {
          setActivationFailed(true);
          return;
        }
      }
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.detectionSetup.completed', {
          defaultMessage: 'Detection is enabled',
        }),
        text: draft
          ? toMountPoint(openLink(automationsHref + '/' + draft.id), rendering)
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
            disabled: submitting || savedSources || ensure.isLoading,
            onClick: () => setStep('sources'),
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.BACK_TO_SOURCE_SETUP,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            }),
          },
          {
            title: labels.autoInvestigate,
            status: step === 'automation' ? 'current' : 'incomplete',
            disabled: submitting || !canContinue || ensure.isLoading,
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
              disabled={!canContinue || ensure.isLoading}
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
          {ensure.isLoading && <EuiLoadingSpinner />}
          {draftUnavailable && (
            <KbnDangerCallout
              announceOnMount
              title={labels.ensureFailed}
              text={
                <>
                  <p>
                    {missingWorkflow
                      ? i18n.translate('xpack.nightshift.detectionSetup.missingWorkflow', {
                          defaultMessage:
                            'Repair the missing workflow in Automations, then try again.',
                        })
                      : getFormattedError(ensure.error).message}
                  </p>
                  {openLink(
                    ensure.data ? automationsHref + '/' + ensure.data.id : automationsHref,
                    '_blank'
                  )}
                  <EuiButtonEmpty
                    data-test-subj="nightshiftDetectionSetupRetry"
                    onClick={() => ensure.mutate()}
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.RETRY_DETECTION_AUTOMATION,
                      element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                    })}
                  >
                    {labels.retry}
                  </EuiButtonEmpty>
                </>
              }
            />
          )}
          {draft && (
            <InvestigationChoice
              draft={draft}
              automationsHref={automationsHref}
              checked={autoInvestigate}
              disabled={submitting}
              onChange={setAutoInvestigate}
            />
          )}
          {activationFailed && (
            <KbnWarningCallout
              announceOnMount
              title={i18n.translate('xpack.nightshift.detectionSetup.activationFailed', {
                defaultMessage:
                  'Detection is enabled. Try again to enable the automation, or turn off automatic investigations to finish.',
              })}
            />
          )}
          <EuiSpacer size="l" />
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiButtonEmpty
              data-test-subj="nightshiftDetectionSetupBack"
              disabled={submitting || savedSources || ensure.isLoading}
              onClick={() => setStep('sources')}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.BACK_TO_SOURCE_SETUP,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
              })}
            >
              {labels.back}
            </EuiButtonEmpty>
            <EuiButton
              data-test-subj="nightshiftDetectionSetupFinish"
              fill
              isLoading={submitting}
              disabled={(!draft && !draftUnavailable) || submitting}
              onClick={() => void finish()}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_DETECTION,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                detail:
                  draft && isEditableDraft(draft) && autoInvestigate
                    ? 'auto_investigate'
                    : 'sources_only',
              })}
            >
              {draftUnavailable
                ? i18n.translate('xpack.nightshift.detectionSetup.sourcesOnly', {
                    defaultMessage: 'Continue with sources only',
                  })
                : labels.enable}
            </EuiButton>
          </EuiFlexGroup>
        </>
      )}
    </div>
  );
};

const isEditableDraft = (draft: Automation) =>
  !draft.isEnabled &&
  draft.trigger.rows.length === 1 &&
  draft.trigger.rows[0].kind === 'significant_event';

const InvestigationChoice = ({
  draft: automation,
  automationsHref,
  checked,
  disabled,
  onChange,
}: {
  draft: Automation;
  automationsHref: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) => {
  const [editing, setEditing] = useState(false);
  const row = automation.trigger.rows[0];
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
      {isEditableDraft(automation) ? (
        <>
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
              <EditDetectionAutomation
                automation={automation}
                onClose={() => setEditing(false)}
                onSaved={() => setEditing(false)}
              />
            </Suspense>
          )}
        </>
      ) : (
        <>
          <EuiTitle size="xs">
            <h2>{automation.name}</h2>
          </EuiTitle>
          <EuiText size="s">
            <p>
              {automation.isEnabled
                ? i18n.translate('xpack.nightshift.detectionSetup.alreadyActive', {
                    defaultMessage:
                      'This automation is already active. You can finish setting up your sources.',
                  })
                : i18n.translate('xpack.nightshift.detectionSetup.changedTrigger', {
                    defaultMessage:
                      'This automation has been reconfigured. You can finish setting up your sources.',
                  })}
            </p>
          </EuiText>
          <EuiLink
            data-test-subj="nightshiftDetectionSetupExistingAutomation"
            href={automationsHref + '/' + automation.id}
            target="_blank"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            })}
          >
            {labels.open}
          </EuiLink>
        </>
      )}
    </EuiPanel>
  );
};
