/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import {
  getAllowedAutonomyLevels,
  isWorkerScheduleIntervalReadOnly,
  isWorkerEnableBlocked,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  type Worker,
  type WorkerSettings,
  type WorkerSettingsWrite,
} from '@kbn/alertzero-common';
import type { CoreStart } from '@kbn/core/public';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { FormattedMessage } from '@kbn/i18n-react';
import { WorkerDependenciesCallout } from '../../../components/worker_dependencies/worker_dependencies_callout';
import type { AlertZeroStartDependencies } from '../../../types';
import { AutonomyLevelControl } from './autonomy_level_control';
import { getAutonomyLevelCards } from './autonomy_level_cards_data';
import { ScheduleIntervalField } from './schedule_interval_field';
import { SettingRow } from './setting_row';
import { FeatureSettingsLink } from './feature_settings_link';
import { ViewExecutionsLink } from '../../../components/view_executions_link/view_executions_link';
import { ThreatIntelSupplySection } from '../../../workers/continuous_threat_hunt/threat_intel_supply_section';
import { HuntIndexCoverageCallout } from '../../../workers/continuous_threat_hunt/hunt_index_coverage_callout';
import { useHuntWorkerIndexCoverage } from '../../../hooks/hunt/use_hunt_worker_index_coverage';
import { getWorkerCustomSettingsComponent } from '../custom_settings/registry';
import * as settingsI18n from '../settings_translations';
import { workerDescription, workerName } from '../workers/translations';
import { workerScheduleCadenceLabel } from './worker_trigger_cadence';
import { getBlockingWarningReasons } from './blocking_warning_reasons';
import { WorkerWarningContent, type WorkerWarningReason } from './worker_warning_content';
import { WorkerWarningIcon } from './worker_warning_icon';

interface WorkerSettingsPanelProps {
  worker: Worker;
  /** Accordion when a Watch has several Workers; a static panel when it has exactly one. */
  isAccordion: boolean;
  isExpanded: boolean;
  onToggle: (workerId: string, isOpen: boolean) => void;
  enabled: boolean;
  settings: WorkerSettings;
  error?: string;
  warningReasons: WorkerWarningReason[];
  /** Settings could not be read for this Worker; controls are locked and the subtitle says why. */
  settingsLocked: boolean;
  /** A Watch save is in flight; controls are locked so edits cannot slip into a draft about to be cleared. */
  isSaving: boolean;
  /** False for read-only AlertZero roles; settings stay visible but cannot be changed. */
  canWrite: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onSettingsChange: (patch: WorkerSettingsWrite) => void;
  /** Raised when this Worker's trigger control holds an amount that cannot be committed. */
  onTriggerValidityChange?: (isValid: boolean) => void;
  /** Bumped by the page on Discard so controls holding a flagged draft clear it. */
  draftResetKey?: number;
}

/**
 * A single Worker's settings. The header doubles as the accordion button when a Watch has several
 * Workers, so collapsed panels still summarise their state. Every control writes into the page
 * draft; Save and Discard live on the page header.
 */
export const WorkerSettingsPanel = React.memo(function WorkerSettingsPanel({
  worker,
  isAccordion,
  isExpanded,
  onToggle,
  enabled,
  settings,
  error,
  warningReasons,
  settingsLocked,
  isSaving,
  canWrite,
  onEnabledChange,
  onSettingsChange,
  onTriggerValidityChange,
  draftResetKey,
}: WorkerSettingsPanelProps) {
  const { euiTheme } = useEuiTheme();
  const {
    services: { application, docLinks },
  } = useKibana<CoreStart & AlertZeroStartDependencies>();
  const name = workerName(worker.id, worker.name);
  const description = workerDescription(worker.id);
  const autonomyLabel = settingsI18n.autonomyLevelName(settings.autonomy);
  const scheduleLabel =
    settings.scheduleInterval != null
      ? workerScheduleCadenceLabel(settings.scheduleInterval)
      : undefined;
  const controlsDisabled = settingsLocked || isSaving || !canWrite;
  const isHuntWorker = worker.id === SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID;
  const docsHref = isHuntWorker
    ? docLinks.links.securitySolution.alertZero.continuousThreatHunt
    : undefined;
  // The accordion body is always mounted, so `enabled` keeps the route idle while collapsed.
  const { data: indexCoverage } = useHuntWorkerIndexCoverage(isHuntWorker && isExpanded);
  // Start locked until supply status says the hard-gate is ok. Already-on workers can
  // still turn off because cannotEnable requires !enabled.
  const [hardGateOk, setHardGateOk] = useState(false);
  const handleHardGateChange = useCallback((ok: boolean) => {
    setHardGateOk(ok);
  }, []);
  const isEnableBlocked = isWorkerEnableBlocked(worker.blockingReasons);
  // Hunt hard-blocks turning on when ML/bootstrap supply prerequisites are unmet, and every
  // Worker blocks on no available model. `worker.enabled` (not the draft `enabled`) so an
  // already-on Worker can still be turned off, and toggling the draft on cannot itself
  // unlock a switch that is blocked.
  const cannotEnable = ((isHuntWorker && !hardGateOk) || isEnableBlocked) && !worker.enabled;
  // Says why the switch is disabled: the server's reasons for this Worker, with where to fix each.
  const enableBlockedReasons =
    isEnableBlocked && !worker.enabled
      ? getBlockingWarningReasons(worker, { withLink: false })
      : [];
  const executionsHref = worker.workflowId
    ? application.getUrlForApp(WORKFLOWS_APP_ID, {
        path: `/${encodeURIComponent(worker.workflowId)}?tab=executions`,
      })
    : undefined;
  const CustomSettings = getWorkerCustomSettingsComponent(worker.id);
  const autonomyIntro = getAutonomyLevelCards(worker.id)?.intro;

  const accordionHeaderStyles = useMemo(
    () => css`
      align-self: flex-start;
      width: 100%;
      min-width: 0;
      padding-block: ${euiTheme.size.base};
      padding-inline-end: ${euiTheme.size.base};
      padding-inline-start: 0;
      text-align: left;
    `,
    [euiTheme]
  );

  const accordionArrowStyles = useMemo(
    () => css`
      align-self: flex-start;
      margin-left: ${euiTheme.size.base};
      margin-top: ${euiTheme.size.base};
    `,
    [euiTheme]
  );

  const accordionButtonStyles = useMemo(
    () => css`
      width: auto;
      /*
       * EuiAccordion's trigger is itself a flex item with min-width: auto, whose automatic minimum
       * size is the band's min-content width. With white-space: nowrap on the title the whole name
       * is atomic, so that floor is the full name: without this relief the button cannot shrink
       * below it, neither the badge wrap nor the title ellipsis fires, and a long name pushes the
       * header past its panel.
       */
      min-width: 0;

      &,
      &:hover,
      &:focus,
      &:hover *,
      &:focus * {
        text-decoration: none;
      }
    `,
    []
  );

  const accordionBodyStyles = useMemo(
    () => css`
      padding: ${euiTheme.size.base};
      /* Full-width rule under the header, mirroring the static single-Worker band. */
      border-top: ${isExpanded ? euiTheme.border.thin : 'none'};
    `,
    [euiTheme, isExpanded]
  );

  const bandContentStyles = useMemo(
    () => ({
      description: css`
        margin-top: calc(${euiTheme.size.xs} + 4px);
        width: 100%;
      `,
    }),
    [euiTheme]
  );

  const stopAccordionToggle = (event: React.MouseEvent | React.KeyboardEvent) => {
    event.stopPropagation();
  };

  const headerBandContent = (titleId: string, titleAs: 'span' | 'h2') => {
    const TitleTag = titleAs;
    return (
      <div
        css={css`
          width: 100%;
          min-width: 0;
          text-align: left;
        `}
      >
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          wrap
          css={css`
            width: 100%;
            min-width: 0;
          `}
        >
          <EuiFlexItem grow={false} css={{ maxWidth: '100%' }}>
            <EuiTitle size="s">
              {/*
                The accordion band gives the trailing actions (View executions + Enabled switch)
                width precedence, which used to squeeze the title until EUI's `overflow-wrap` stacked
                the name one character per line. `nowrap` keeps it on one line, the group's `wrap`
                moves the badges to their own line first, and the 100% clamp ellipsizes a name that
                alone exceeds the band (`title` keeps the full name recoverable).
              */}
              <TitleTag
                id={titleId}
                title={name}
                css={{
                  margin: 0,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {name}
              </TitleTag>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{autonomyLabel}</EuiBadge>
          </EuiFlexItem>
          {scheduleLabel ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow" data-test-subj={`alertZeroWorkerScheduleBadge-${worker.id}`}>
                {scheduleLabel}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          {warningReasons.length > 0 ? (
            // The band is the accordion's click target; clicking the icon must not collapse it.
            <EuiFlexItem grow={false} onClick={stopAccordionToggle}>
              <WorkerWarningIcon workerId={worker.id} workerName={name} reasons={warningReasons} />
            </EuiFlexItem>
          ) : null}
          {/* Carried on the band itself so a collapsed Worker still reports a failed save. */}
          {error ? (
            <EuiFlexItem grow={false}>
              <EuiBadge
                color="danger"
                data-test-subj={`alertZeroWorkerHeaderSaveError-${worker.id}`}
              >
                {settingsI18n.WORKER_SETTINGS_SAVE_ERROR}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem />
          <EuiFlexItem grow={false} onClick={stopAccordionToggle} onKeyDown={stopAccordionToggle}>
            {headerActions}
          </EuiFlexItem>
        </EuiFlexGroup>
        {description ? (
          <EuiText size="s" color="subdued" css={bandContentStyles.description}>
            <p css={{ margin: 0 }}>
              {description}
              {docsHref ? (
                <>
                  {' '}
                  {/* The band is the accordion's click target; following the link must not collapse it. */}
                  <EuiLink
                    href={docsHref}
                    target="_blank"
                    external
                    onClick={stopAccordionToggle}
                    data-test-subj={`alertZeroWorkerDocsLink-${worker.id}`}
                  >
                    {settingsI18n.WORKER_DOCS_LINK_LABEL}
                  </EuiLink>
                </>
              ) : null}
            </p>
          </EuiText>
        ) : null}
      </div>
    );
  };

  const enabledSwitch = (
    <EuiSwitch
      compressed
      label={settingsI18n.ENABLED_SWITCH_LABEL}
      checked={enabled}
      disabled={controlsDisabled || cannotEnable}
      onChange={(event) => onEnabledChange(event.target.checked)}
      data-test-subj={`alertZeroWorkerEnabledSwitch-${worker.id}`}
    />
  );

  const headerActions = (
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap={false}>
      {executionsHref ? (
        <EuiFlexItem grow={false}>
          <ViewExecutionsLink
            workerId={worker.id}
            workerName={name}
            executionsHref={executionsHref}
          />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        {enableBlockedReasons.length > 0 ? (
          <EuiToolTip
            content={<WorkerWarningContent reasons={enableBlockedReasons} />}
            data-test-subj={`alertZeroWorkerEnableBlockedTooltip-${worker.id}`}
          >
            {/* A disabled switch can't take focus, so a focusable wrapper lets keyboard users reach the reason. */}
            <span
              tabIndex={0}
              role="group"
              aria-label={name}
              data-test-subj={`alertZeroWorkerEnableBlockedAnchor-${worker.id}`}
            >
              {enabledSwitch}
            </span>
          </EuiToolTip>
        ) : (
          enabledSwitch
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const settingsBody = (
    <>
      <WorkerDependenciesCallout worker={worker} surface="settings" />
      {settingsLocked ? (
        <EuiText size="s" color="subdued">
          <p>{settingsI18n.WORKER_SETTINGS_UNAVAILABLE}</p>
        </EuiText>
      ) : null}
      {error ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="danger" data-test-subj={`alertZeroWorkerSaveError-${worker.id}`}>
            <p>{error}</p>
          </EuiText>
        </>
      ) : null}
      {isHuntWorker ? <HuntIndexCoverageCallout coverage={indexCoverage} /> : null}
      {isHuntWorker ? (
        <ThreatIntelSupplySection
          canWrite={canWrite}
          isSaving={isSaving}
          onHardGateChange={handleHardGateChange}
        />
      ) : null}
      <SettingRow
        label={settingsI18n.AUTONOMY_SECTION_TITLE}
        labelHelp={autonomyIntro}
        data-test-subj={`alertZeroAutonomyRow-${worker.id}`}
      >
        <AutonomyLevelControl
          workerId={worker.id}
          current={settings.autonomy}
          allowedAutonomyLevels={getAllowedAutonomyLevels(worker.id)}
          isDisabled={controlsDisabled}
          onChange={(autonomy) => onSettingsChange({ autonomy })}
        />
      </SettingRow>
      {/* Only schedule-driven Workers project an interval; its presence is the signal. */}
      {settings.scheduleInterval != null ? (
        <SettingRow
          label={settingsI18n.TRIGGER_LABEL}
          labelHelp={
            isWorkerScheduleIntervalReadOnly(worker.id)
              ? settingsI18n.TRIGGER_HELP_READ_ONLY_4H
              : settingsI18n.TRIGGER_HELP_TEXT
          }
          data-test-subj={`alertZeroTriggerRow-${worker.id}`}
        >
          <ScheduleIntervalField
            workerId={worker.id}
            current={settings.scheduleInterval}
            isDisabled={controlsDisabled || isWorkerScheduleIntervalReadOnly(worker.id)}
            onChange={(scheduleInterval) => onSettingsChange({ scheduleInterval })}
            onValidityChange={onTriggerValidityChange}
            resetKey={draftResetKey}
          />
        </SettingRow>
      ) : null}
      <SettingRow
        label={settingsI18n.MODELS_LABEL}
        data-test-subj={`alertZeroModelsRow-${worker.id}`}
      >
        <EuiText size="s">
          <p>
            <FormattedMessage
              id="xpack.alertzero.watches.settings.models.description"
              defaultMessage="This Worker uses the models configured in {featureSettingsLink}."
              values={{
                featureSettingsLink: (
                  <FeatureSettingsLink data-test-subj={`alertZeroModelsLink-${worker.id}`} />
                ),
              }}
            />
          </p>
        </EuiText>
      </SettingRow>
      {/* Worker-owned settings for this Worker's `extras`; extras replaces whole-object on save. */}
      {CustomSettings ? (
        <CustomSettings
          worker={worker}
          settings={settings}
          isDisabled={controlsDisabled}
          onExtrasChange={(extras) => onSettingsChange({ extras })}
        />
      ) : null}
    </>
  );

  if (isAccordion) {
    return (
      <EuiPanel hasBorder hasShadow={false} paddingSize="none">
        <EuiAccordion
          id={`${worker.id}-settings`}
          arrowDisplay="left"
          paddingSize="none"
          initialIsOpen
          forceState={isExpanded ? 'open' : 'closed'}
          onToggle={(isOpen) => onToggle(worker.id, isOpen)}
          // `div` so the Worker name can be a real `h2` (a heading inside a `<button>` is
          // invalid HTML). EUI keeps the arrow as the interactive control in this mode.
          buttonElement="div"
          buttonContentClassName="alertZeroWorkerAccordion__buttonContent"
          buttonContent={
            <div
              css={accordionHeaderStyles}
              data-test-subj={`alertZeroWorkerAccordionHeader-${worker.id}`}
            >
              {headerBandContent(`${worker.id}-heading`, 'h2')}
            </div>
          }
          // Layout rides on EuiAccordion's props and our own nodes, not EUI's internal class
          // names, which are not public contract.
          buttonProps={{ css: accordionButtonStyles }}
          arrowProps={{ css: accordionArrowStyles }}
          data-test-subj={`alertZeroWatchWorkerAccordion-${worker.id}`}
          css={css`
            .alertZeroWorkerAccordion__buttonContent {
              flex: 1;
              min-width: 0;
              width: 100%;
            }
          `}
        >
          <div
            css={accordionBodyStyles}
            data-test-subj={`alertZeroWorkerSettingsBody-${worker.id}`}
          >
            {settingsBody}
          </div>
        </EuiAccordion>
      </EuiPanel>
    );
  }

  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="none">
      <div
        css={css`
          width: 100%;
          padding: ${euiTheme.size.base};
          border-bottom: ${euiTheme.border.thin};
        `}
      >
        {headerBandContent(`${worker.id}-heading`, 'h2')}
      </div>
      <div css={{ padding: euiTheme.size.base }}>{settingsBody}</div>
    </EuiPanel>
  );
});
