/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';

import { CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS } from '../../../../common/services/cloud_connectors/test_subjects';
import {
  IAC_PROVISIONER_KEY_CHECK_ACTION_EVENT,
  type IacKeyCheckAction,
  type IacKeyCheckActionSurface,
} from '../../../../common/telemetry/iac_provisioner_events';
import type { RenderIacTemplateIntegration } from '../../../../common/types/rest_spec/iac_provisioner';
import type { CloudConnectorIacState } from '../../../../common/types/models/cloud_connector';
import type { AccountType } from '../../../types';
import { useIacProvisioner, useStartServices } from '../../../hooks';
import { useVerifyIacKey, VERIFY_IAC_KEY_QUERY_KEY } from '../hooks/use_verify_iac_key';
import type { VerifyCloudConnectorIacKeyResponse } from '../../../../common/types/rest_spec/cloud_connector';
import { updateCloudConnector } from '../hooks/use_update_cloud_connector';
import { useProvisioningCallback } from '../hooks/use_provisioning_callback';
import {
  useCloudConnectorTemplate,
  type TemplateRendered,
} from '../hooks/use_cloud_connector_template';
import type { CloudSetupForCloudConnector } from '../types';
import { AWS_PROVIDER } from '../constants';

import { IacKeyCheckCallout, IacKeyCheckUpdatedCallout } from './iac_key_check_callout';

/** Template details of a rendered template, in the shape the connector API stores it. */
export interface IacRenderedTemplate {
  iac_key: string;
  iac_blueprint_id?: string;
  iac_blueprint_version?: string;
}

/** What a rendered template belongs to: the identity and the exact integration set it was rendered for. */
export interface IacTemplateLaunchedFor {
  cloudConnectorId: string;
  integrations: RenderIacTemplateIntegration[];
}

export interface IacKeyCheckProps {
  cloudConnectorId: string | undefined;
  /** Integrations the connector will have to cover on top of its saved package policies. */
  integrations: RenderIacTemplateIntegration[];
  cloud?: CloudSetupForCloudConnector;
  accountType?: AccountType;
  iacTemplateUrl?: string;
  onValidityChange?: (isValid: boolean) => void;
  /**
   * Store the rendered key and blueprint on the connector as soon as the Update click renders
   * (default). Hosts that must not record the template before their own flow succeeds pass
   * false and take the template details from `onTemplateRecorded` instead. One writer per
   * launch: when the launch made a callback record, the stack's report records the template on
   * the connector and the host is handed nothing; the host is handed the details only for a
   * launch the stack cannot report, as the fallback.
   */
  writeOnRender?: boolean;
  /**
   * Called with the rendered template details when `writeOnRender` is false and the launch made
   * no callback record, together with the identity and the integration set the update was
   * launched for. The render is asynchronous, so by the time it lands the host may have selected
   * another identity or changed the selection; the details belong to this identity and this set.
   */
  onTemplateRecorded?: (iac: IacRenderedTemplate, launchedFor: IacTemplateLaunchedFor) => void;
  /** The UI surface reported with the check's telemetry events. */
  telemetrySurface?: IacKeyCheckActionSurface;
  /** The host saves whatever the check says, so a failed check reads "update available". */
  isUpdateOptional?: boolean;
  /**
   * Fired with true while the check waits for a launched stack update to report (its template
   * grants the inputs enabled at launch, so the host locks them), and with false when the wait
   * ends or the check unmounts.
   */
  onWaitingChange?: (isWaiting: boolean) => void;
}

/**
 * Asks the server whether the connector's deployed template covers its saved policies plus
 * `integrations`, and offers the CloudFormation update when it does not. Its telemetry reports
 * `telemetrySurface`: 'onboarding' unless the host says otherwise.
 */
export const IacKeyCheck: React.FC<IacKeyCheckProps> = ({
  cloudConnectorId,
  integrations,
  cloud,
  accountType,
  iacTemplateUrl,
  onValidityChange,
  writeOnRender = true,
  onTemplateRecorded,
  telemetrySurface = 'onboarding',
  isUpdateOptional = false,
  onWaitingChange,
}) => {
  const { isIacProvisionerEnabled } = useIacProvisioner();
  const { analytics, http, notifications } = useStartServices();

  const isCheckEnabled = isIacProvisionerEnabled && integrations.length > 0;

  // The updated stack reports back to a record of its own, as a new stack does: the stack's
  // callback custom resource only runs again when one of its properties changes, and the record's
  // URL and token are the only ones Kibana can change on an update. The report records the
  // rendered template on the identity, so Kibana sees the update applied instead of only trusting
  // the launch. Without the callback (no public https URL) the launch alone lifts the block, as
  // before. The record outlives the poll: applying an update often takes longer than the poll
  // allows once someone has reviewed the IAM changes, and its report makes nothing a user has to
  // be watching for, so it is left for the server to apply whenever the stack reports.
  const {
    available: isCallbackAvailable,
    status: callbackStatus,
    created: callbackReported,
    start: startCallback,
    cancel: cancelCallback,
  } = useProvisioningCallback({
    enabled: isCheckEnabled,
    provider: 'aws',
    retireAtDeadline: false,
  });

  const { data, isInitialLoading } = useVerifyIacKey({
    cloudConnectorId,
    integrations,
    enabled: isCheckEnabled,
  });

  const queryClient = useQueryClient();

  // The host remounts this check when the inputs change, with a new query key, so there is no
  // verdict until the new one lands. Showing the identity's latest verdict for any input set in
  // the meantime keeps its callout in place instead of it disappearing and coming back. It is
  // only shown: it reports no validity and offers no Update, since it was computed for another set.
  const pendingPlaceholder = useMemo(() => {
    if (!isInitialLoading || !cloudConnectorId) return undefined;
    const [latest] = queryClient
      .getQueryCache()
      .findAll([VERIFY_IAC_KEY_QUERY_KEY, cloudConnectorId], {
        // Comparing checks only: the flyout's `compare: false` reads carry no verdict.
        predicate: ({ queryKey, state }) => queryKey[3] === undefined && state.data !== undefined,
      })
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
    return latest?.state.data as VerifyCloudConnectorIacKeyResponse | undefined;
  }, [isInitialLoading, cloudConnectorId, queryClient]);

  // What the user launched the stack update for: the identity AND the integration set the
  // template was rendered for. Bound to both rather than a bare boolean so a change of either
  // resets it on its own: a launch says nothing about another identity, nor about a set widened
  // after the click (the host also keys this component by both).
  const integrationsKey = useMemo(() => JSON.stringify(integrations), [integrations]);
  const [launchedFor, setLaunchedFor] = useState<
    { connectorId: string; integrationsKey: string } | undefined
  >(undefined);
  const updateLaunched =
    launchedFor !== undefined &&
    launchedFor.connectorId === cloudConnectorId &&
    launchedFor.integrationsKey === integrationsKey;

  const onTemplateRecordedRef = useRef(onTemplateRecorded);
  onTemplateRecordedRef.current = onTemplateRecorded;

  // A render can finish after the host has unmounted this check (it keys the check by identity),
  // for example when the user switched identity while the update was rendering.
  const isMountedRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const onTemplateRendered = useCallback(
    ({ key, blueprintId, blueprintVersion }: TemplateRendered) => {
      // Runs on the "Update CloudFormation stack" click, once the render succeeded and the console
      // has opened on it (never when a pop-up blocker kept it closed). Kibana cannot observe the
      // user applying the update in AWS, so the launch itself is what lifts the block ("let them
      // finish"): the callout switches to its launched state and the host is told the identity is
      // ready.
      if (!key || !cloudConnectorId) {
        return;
      }
      const launchMadeRecord = launchHoldsRecordRef.current;
      launchHoldsRecordRef.current = false;
      setLaunchedFor({ connectorId: cloudConnectorId, integrationsKey });

      if (!writeOnRender) {
        // The host stores these once its own flow succeeds; a launch from a check it has since
        // unmounted (the user switched identity mid-render) no longer belongs to that flow.
        if (!isMountedRef.current) {
          return;
        }
        // One writer per launch. With a record, the stack's report records the template, once
        // the stack really runs it; the host has nothing to write, and an update launched but
        // never applied leaves the connector as it is. Without a record (the stack cannot report
        // back to this Kibana) the host records the details once its own flow succeeds (a Save,
        // a Deploy), as manual Create is the fallback for a new identity.
        if (launchMadeRecord) {
          return;
        }
        onTemplateRecordedRef.current?.(
          {
            iac_key: key,
            iac_blueprint_id: blueprintId,
            iac_blueprint_version: blueprintVersion,
          },
          { cloudConnectorId, integrations }
        );
        return;
      }

      // Click-time write. Raw request: no success toast, the user only asked to open the console.
      updateCloudConnector(http, cloudConnectorId, {
        iac_key: key,
        iac_blueprint_id: blueprintId,
        iac_blueprint_version: blueprintVersion,
      })
        .then(() => {
          queryClient.invalidateQueries(['get-cloud-connectors']);
          queryClient.invalidateQueries(['cloud-connector-usage', cloudConnectorId]);
        })
        .catch(() => {
          // Silent: the daily iac_upgrade_check task self-heals key mismatches.
        });
    },
    [cloudConnectorId, http, integrations, integrationsKey, queryClient, writeOnRender]
  );

  // The identity whose report was last handled: every record of this check names the same
  // identity, so the ref is cleared at each launch for the new record's report to count.
  const handledReportIdRef = useRef<string | undefined>(undefined);
  // True from the moment the launch in progress has made its record until the console opened on
  // it. A launch that fails in between is the only one whose record has to be retired: a failure
  // before the record exists (the render failed) must leave an earlier launch's record alone.
  const launchHoldsRecordRef = useRef(false);

  // The record carries the rendered template details, which the report writes to the identity.
  // Hosts that defer the click-time write (`writeOnRender` false) defer it because a launch is
  // no proof the template was applied. The report is that proof, so it is written on arrival
  // even when the host's own flow (a Save, a Deploy) has not happened yet, or never does, and
  // the host is handed nothing for a launch that has a record.
  const getLaunchStackParams = useCallback(
    async (iac: CloudConnectorIacState | undefined) => {
      handledReportIdRef.current = undefined;
      const stackParams = await startCallback({
        cloudConnectorId: cloudConnectorId!,
        iacKey: iac?.iac_key,
        iacBlueprintId: iac?.iac_blueprint_id,
        iacBlueprintVersion: iac?.iac_blueprint_version,
      });
      launchHoldsRecordRef.current = stackParams !== undefined;
      return stackParams;
    },
    [cloudConnectorId, startCallback]
  );

  const { launchButtonProps, isGeneratingTemplate, templateGenerationError } =
    useCloudConnectorTemplate({
      provider: AWS_PROVIDER,
      cloud,
      accountType: accountType ?? 'single-account',
      iacTemplateUrl,
      integrations: data?.integrations,
      deploymentId: data?.deploymentId,
      // This identity already has a generated template; sending the user to the static one
      // would downgrade it.
      staticTemplateFallback: false,
      onTemplateRendered,
      // Only an update of the identity's own stack can report to the record: a launch without a
      // stack ARN on record would create a new stack, whose role is not this identity's, so its
      // report would be refused and the wait would be for nothing. The callout offers no Update
      // in that case; the record is not wired in for it either.
      getLaunchStackParams:
        isCallbackAvailable && cloudConnectorId && data?.deploymentId
          ? getLaunchStackParams
          : undefined,
    });

  // The record is made once the template has rendered, before the console opens on it. A launch
  // that fails after that (the console tab was blocked, or the stack ARN makes no update link)
  // never reaches the stack, so nothing will report to the record: retire it, as the New Identity
  // form does. Only the failing launch's own record: a click that failed to render made none, and
  // the record of the launch before it may still be reported to. Best effort: a record that
  // cannot be retired expires on its own.
  useEffect(() => {
    if (callbackStatus === 'pending' && templateGenerationError && launchHoldsRecordRef.current) {
      launchHoldsRecordRef.current = false;
      cancelCallback();
    }
  }, [callbackStatus, templateGenerationError, cancelCallback]);

  // Once the stack has reported, the template it runs is on record: fetch the verdict again so
  // the callout settles on what is stored, and let the identity lists pick the change up. The
  // check remembers the report: a verdict that matches because of it keeps a callout in place,
  // in a success state, for whoever looked away while CloudFormation ran, since the toast is
  // gone in seconds. The host keys the check by identity and set, so either change forgets it.
  const [hasReported, setHasReported] = useState(false);
  useEffect(() => {
    if (!callbackReported || handledReportIdRef.current === callbackReported.id) {
      return;
    }
    handledReportIdRef.current = callbackReported.id;
    setHasReported(true);
    queryClient.invalidateQueries([VERIFY_IAC_KEY_QUERY_KEY]);
    queryClient.invalidateQueries(['get-cloud-connectors']);
    queryClient.invalidateQueries(['cloud-connector-usage', callbackReported.id]);
    notifications.toasts.addSuccess({
      title: i18n.translate('xpack.fleet.cloudConnector.iacCheck.stackUpdatedToast', {
        defaultMessage: 'CloudFormation stack updated',
      }),
    });
  }, [callbackReported, notifications, queryClient]);

  // Waiting on the stack, or on the server recording its report. Only for an update launched
  // from this check: the hook's status alone says nothing about this identity and set.
  const isWaitingForReport =
    updateLaunched && (callbackStatus === 'pending' || callbackStatus === 'receiving');
  const onWaitingChangeRef = useRef(onWaitingChange);
  onWaitingChangeRef.current = onWaitingChange;
  useEffect(() => {
    onWaitingChangeRef.current?.(isWaitingForReport);
  }, [isWaitingForReport]);
  useEffect(() => () => onWaitingChangeRef.current?.(false), []);

  // The way out of a wait the user does not want to see through, since the host locks the
  // inputs for it: the record is retired, the launch still counts ("let them finish").
  const [isStoppingWait, setIsStoppingWait] = useState(false);
  const handleStopWaiting = useCallback(async () => {
    setIsStoppingWait(true);
    const outcome = await cancelCallback();
    setIsStoppingWait(false);
    if (outcome === 'failed') {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.fleet.cloudConnector.iacCheck.stopWaitingFailed', {
          defaultMessage:
            'Could not stop waiting for CloudFormation. Try again, or wait for the stack to report back.',
        }),
      });
    }
  }, [cancelCallback, notifications]);

  // A missing key blocks like a mismatched one: either way the deployed template is not known to
  // cover the selection.
  const isBlocking =
    data?.matches === false && (data.reason === 'key_mismatch' || data.reason === 'no_key');
  // The block lasts until the user has launched the update; Kibana cannot see them apply it.
  const isValid = !isBlocking || updateLaunched;
  // No verdict yet and one is on its way. Not the same as "no data": a failed check (fail open)
  // and a check waiting for a connector to be selected both leave `data` undefined without
  // being pending.
  const isAwaitingFirstVerdict = isInitialLoading;

  // Report validity only when it changes. Hosts may re-create the callback on every update, so
  // depending on its identity here would re-fire this effect after each update it causes — an
  // infinite render loop (seen as a "page unresponsive" prompt during the 2026-09-09 walkthrough).
  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;
  const lastReportedValidityRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (!isCheckEnabled) {
      return;
    }
    // Say nothing until the first verdict lands. Reporting "valid" on mount would let a host
    // enable Save/Deploy for the whole verify round-trip; reporting "invalid" would hand hosts
    // that only forward a block (extension forms via cloud_connector_setup.tsx) a false that no
    // verdict backs and that they cannot clear. Hosts that must block during the round-trip start
    // pessimistic themselves, as AwsIdentityFederationSetup does.
    if (isAwaitingFirstVerdict) {
      return;
    }
    if (lastReportedValidityRef.current === isValid) {
      return;
    }
    lastReportedValidityRef.current = isValid;
    onValidityChangeRef.current?.(isValid);
  }, [isAwaitingFirstVerdict, isValid, isCheckEnabled]);

  const reportAction = useCallback(
    (action: IacKeyCheckAction) => {
      if (data?.reason) {
        analytics.reportEvent(IAC_PROVISIONER_KEY_CHECK_ACTION_EVENT.eventType, {
          surface: telemetrySurface,
          action,
          reason: data.reason,
          hasDeploymentId: Boolean(data.deploymentId),
        });
      }
    },
    [analytics, data, telemetrySurface]
  );

  const shown = data ?? pendingPlaceholder;
  if (!shown || shown.matches) {
    // A verdict that matched from the start says nothing happened; one that matches after the
    // stack reported is the update landing, and stays on screen.
    return hasReported && data?.matches ? (
      <IacKeyCheckUpdatedCallout integrationCount={integrations.length} />
    ) : null;
  }

  return (
    <>
      <IacKeyCheckCallout
        result={shown}
        integrationCount={integrations.length}
        onUpdateStack={
          data
            ? () => {
                reportAction('update_stack_clicked');
                if ('onClick' in launchButtonProps) {
                  launchButtonProps.onClick();
                }
              }
            : undefined
        }
        isUpdating={isGeneratingTemplate}
        updateLaunched={updateLaunched}
        isUpdateOptional={isUpdateOptional}
        isWaitingForReport={isWaitingForReport}
        onStopWaiting={handleStopWaiting}
        isStoppingWait={isStoppingWait}
        isReportUnwatched={updateLaunched && callbackStatus === 'unwatched'}
      />
      {templateGenerationError && (
        <>
          <EuiSpacer size="m" />
          <KbnDangerCallout
            announceOnMount
            data-test-subj={
              CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.IAC_CHECK_TEMPLATE_ERROR_CALLOUT
            }
            title={templateGenerationError}
            size="s"
          />
        </>
      )}
    </>
  );
};
