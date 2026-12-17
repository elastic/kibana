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
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiTitle,
  useEuiTheme,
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
import { SEVERITY_TILE_ICON, SEVERITY_TILE_ICON_COLORS } from '../../../common/severity';
import { useKibana } from '../../../hooks/use_kibana';
import { useAutomationPermissions } from '../../../data/automations/edit_permission';
import {
  useCreateAutomation,
  type Automation,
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
  autoInvestigate: i18n.translate('xpack.nightshift.detectionSetup.autoInvestigate', {
    defaultMessage: 'Auto-investigate',
  }),
  enable: i18n.translate('xpack.nightshift.detectionSetup.enable', {
    defaultMessage: 'Enable detections',
  }),
  retry: i18n.translate('xpack.nightshift.detectionSetup.retry', { defaultMessage: 'Try again' }),
  open: i18n.translate('xpack.nightshift.detectionSetup.open', {
    defaultMessage: 'Manage in Automations',
  }),
};
interface SetupProps {
  automationsHref: string;
  onSetupStart: () => void;
  onSetupComplete: () => void;
}

export const DetectionSetup = ({
  sourceOnly,
  ...props
}: SetupProps & { sourceOnly: React.ReactNode }) => {
  const { canManage, isLoading } = useAutomationPermissions();
  if (isLoading) return <EuiLoadingSpinner />;
  return canManage ? <DetectionSetupForm {...props} /> : <>{sourceOnly}</>;
};

const DetectionSetupForm = ({ automationsHref, onSetupStart, onSetupComplete }: SetupProps) => {
  const { notifications, rendering } = useKibana().services;
  const [drafts, setDrafts] = useState<SourceDraftToCreate[]>([]);
  const [autoInvestigate, setAutoInvestigate] = useState(true);
  const [createdDraftIds, setCreatedDraftIds] = useState<string[]>([]);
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
  const finish = async (withAutomation: boolean) => {
    if (submitting || !drafts.length) return;
    onSetupStart();
    setSubmitting(true);
    try {
      const pending = drafts.filter(({ draftId }) => !createdDraftIds.includes(draftId));
      if (pending.length) {
        const { failed, created } = await createSources.mutateAsync(pending);
        if (created.length) {
          const succeeded = pending.filter(
            (item) => !failed.some((f) => f.draftId === item.draftId)
          );
          setCreatedDraftIds((current) => [...current, ...succeeded.map((item) => item.draftId)]);
        }
        if (failed.length) return;
      }
      let automation: Pick<Automation, 'id' | 'isEnabled'> | undefined;
      if (withAutomation) {
        try {
          automation = await createAutomation.mutateAsync({
            ...configuration,
            requestId,
            isEnabled: true,
          });
        } catch {
          // The mutation reports the error. Keep the saved sources and configuration for retry.
          return;
        }
      }
      const manageLink = toMountPoint(
        openLink(automation ? automationsHref + '/' + automation.id : automationsHref),
        rendering
      );
      if (automation && !automation.isEnabled) {
        notifications.toasts.addWarning({
          title: i18n.translate('xpack.nightshift.detectionSetup.paused', {
            defaultMessage: 'Detection is enabled, but the automation is paused.',
          }),
          text: manageLink,
        });
      } else if (!withAutomation && createAutomation.isError) {
        notifications.toasts.addWarning({
          title: i18n.translate('xpack.nightshift.detectionSetup.unconfirmed', {
            defaultMessage: 'Detection is enabled. Check whether the automation was created.',
          }),
          text: manageLink,
        });
      } else {
        notifications.toasts.addSuccess({
          title: i18n.translate('xpack.nightshift.detectionSetup.completed', {
            defaultMessage: 'Detection is enabled',
          }),
          text: automation
            ? manageLink
            : i18n.translate('xpack.nightshift.detectionSetup.sourcesOnlySuccess', {
                defaultMessage: 'Automatic investigation setup was skipped.',
              }),
        });
      }
      onSetupComplete();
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
  return (
    <div css={{ width: '100%', maxInlineSize: 1000, marginInline: 'auto' }}>
      <SetupSourceSelection
        drafts={drafts}
        onChange={setDrafts}
        createdDraftIds={createdDraftIds}
        disabled={submitting || createAutomation.isError}
      />
      <EuiSpacer size="xl" />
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
              'Detection is enabled. We couldn’t confirm whether the automation was created.',
          })}
          text={
            isHttpConflictError(createAutomation.error)
              ? getFormattedError(createAutomation.error).message
              : i18n.translate('xpack.nightshift.detectionSetup.checkAutomation', {
                  defaultMessage:
                    'Try again or check Automations before continuing with sources only.',
                })
          }
          actionProps={{
            primary: {
              children: labels.open,
              href: automationsHref,
              target: '_blank',
              ...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
                element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
              }),
            },
          }}
        />
      )}
      <EuiSpacer size="l" />
      <EuiFlexGroup justifyContent="flexEnd">
        {createAutomation.isError && autoInvestigate && (
          <EuiButtonEmpty
            data-test-subj="nightshiftDetectionSetupContinueWithSourcesOnly"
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
          disabled={submitting || !drafts.length}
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
  const { euiTheme } = useEuiTheme();
  return (
    <section aria-label={labels.autoInvestigate}>
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiTitle size="s">
          <h2>{labels.autoInvestigate}</h2>
        </EuiTitle>
        <EuiSwitch
          label={labels.autoInvestigate}
          showLabel={false}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          data-test-subj="nightshiftDetectionSetupAutoInvestigate"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTO_INVESTIGATION,
            element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
          })}
        />
      </EuiFlexGroup>
      {checked && (
        <>
          <EuiSpacer size="s" />
          <EuiPanel hasBorder data-test-subj="nightshiftDetectionSetupSummary">
            <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m">
              <EuiIcon type="significantEvents" size="xl" aria-hidden={true} />
              <EuiFlexItem>
                <EuiText size="s">
                  <strong>
                    {i18n.translate('xpack.nightshift.detectionSetup.triggerSummary', {
                      defaultMessage: 'Investigate significant events',
                    })}
                  </strong>
                </EuiText>
                <EuiSpacer size="xs" />
                <EuiFlexGroup alignItems="center" responsive={false} wrap gutterSize="s">
                  {severities?.length ? (
                    <>
                      <EuiText size="s" color="subdued">
                        {i18n.translate('xpack.nightshift.detectionSetup.severityLabel', {
                          defaultMessage: 'Severity',
                        })}
                      </EuiText>
                      {severities.map((severity) => (
                        <EuiFlexGroup
                          key={severity}
                          alignItems="center"
                          gutterSize="xs"
                          responsive={false}
                          css={{ flex: '0 0 auto' }}
                        >
                          <EuiIcon
                            type={SEVERITY_TILE_ICON[severity].type}
                            color={euiTheme.colors[SEVERITY_TILE_ICON_COLORS[severity].color]}
                            css={
                              SEVERITY_TILE_ICON[severity].rotateUp
                                ? { transform: 'rotate(-90deg)' }
                                : undefined
                            }
                            aria-hidden={true}
                          />
                          <EuiText size="s">{getSeverityLabel(severity)}</EuiText>
                        </EuiFlexGroup>
                      ))}
                    </>
                  ) : (
                    <EuiText size="s" color="subdued">
                      {i18n.translate('xpack.nightshift.detectionSetup.anySeverity', {
                        defaultMessage: 'Any severity',
                      })}
                    </EuiText>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  iconType="pencil"
                  disabled={disabled}
                  onClick={() => setEditing(true)}
                  data-test-subj="nightshiftDetectionSetupEdit"
                  {...getEbtProps({
                    action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
                    element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                  })}
                >
                  {i18n.translate('xpack.nightshift.detectionSetup.edit', {
                    defaultMessage: 'Edit',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        </>
      )}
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
    </section>
  );
};
