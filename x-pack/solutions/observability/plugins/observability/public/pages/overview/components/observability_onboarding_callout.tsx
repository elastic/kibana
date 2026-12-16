/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { ObservabilityOnboardingLocatorParams } from '@kbn/deeplinks-observability';
import type { AddIntegrationModalSelection } from '@kbn/fleet-plugin/public';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useUiTracker } from '@kbn/observability-shared-plugin/public';
import React, { useCallback, useState } from 'react';
import { observabilityAppId } from '../../../../common';
import { OVERVIEW_PATH } from '../../../../common/locators/paths';
import type { ObservabilityPublicPluginsStart } from '../../../plugin';
import { useObservabilityOnboarding } from '../../../hooks/use_observability_onboarding';

const useNoAddIntegrationModal = () => false;

export function ObservabilityOnboardingCallout() {
  const { application, share, fleet } = useKibana<ObservabilityPublicPluginsStart>().services;
  const onboardingHref = share?.url.locators
    .get<ObservabilityOnboardingLocatorParams>('OBSERVABILITY_ONBOARDING_LOCATOR')
    ?.useUrl({ category: 'host' });

  const trackMetric = useUiTracker({ app: 'observability-overview' });
  const { isObservabilityOnboardingDismissed, dismissObservabilityOnboarding } =
    useObservabilityOnboarding();

  const dismissOnboarding = useCallback(() => {
    dismissObservabilityOnboarding();
    trackMetric({ metric: 'observability_onboarding_dismiss' });
  }, [dismissObservabilityOnboarding, trackMetric]);

  // Fleet's Add integration modal, behind its feature flag, for users who can add integrations.
  const addIntegrationModal = fleet?.addIntegrationModal;
  const useIsAddIntegrationModalEnabled =
    addIntegrationModal?.useIsEnabled ?? useNoAddIntegrationModal;
  const isAddIntegrationModalEnabled =
    useIsAddIntegrationModalEnabled() && Boolean(fleet?.authz.integrations.all);
  const [isAddIntegrationModalOpen, setIsAddIntegrationModalOpen] = useState(false);
  const closeAddIntegrationModal = useCallback(() => setIsAddIntegrationModalOpen(false), []);
  // Set while a picked integration opens, so the button shows progress and can't reopen the modal.
  const [isNavigating, setIsNavigating] = useState(false);
  const onSelectIntegration = useCallback(
    async (selection: AddIntegrationModalSelection) => {
      setIsAddIntegrationModalOpen(false);
      setIsNavigating(true);
      // Shows an error toast instead of rejecting.
      await addIntegrationModal?.navigateToSelection(selection, {
        appId: observabilityAppId,
        path: OVERVIEW_PATH,
      });
      setIsNavigating(false);
    },
    [addIntegrationModal]
  );

  const addData = () => {
    trackMetric({ metric: 'observability_onboarding_get_started' });
    if (isAddIntegrationModalEnabled) {
      setIsAddIntegrationModalOpen(true);
      return;
    }
    application?.navigateToUrl(onboardingHref!);
  };

  return !isObservabilityOnboardingDismissed ? (
    <>
      <EuiPanel color="primary" data-test-subj="observability-onboarding-callout">
        <EuiFlexGroup>
          <EuiFlexItem>
            <EuiTitle size="xxs">
              <h2>
                <FormattedMessage
                  id="xpack.observability.overview.observabilityOnboarding"
                  defaultMessage="Want to observe more?"
                />
              </h2>
            </EuiTitle>
            <EuiText size="xs" color="subdued">
              <p>
                <FormattedMessage
                  id="xpack.observability.overview.observabilityOnboarding.description"
                  defaultMessage="Add more data so you can detect and resolve problems with your systems."
                />
              </p>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup responsive={false} direction="row" alignItems="center">
              <EuiFlexItem>
                <EuiButtonEmpty
                  data-test-subj="o11yObservabilityOnboardingDismissButton"
                  size="s"
                  onClick={dismissOnboarding}
                >
                  <FormattedMessage
                    id="xpack.observability.overview.observabilityOnboarding.dismiss"
                    defaultMessage="Dismiss"
                  />
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiButton
                  data-test-subj="o11yObservabilityOnboardingAddDataButton"
                  size="s"
                  isLoading={isNavigating}
                  isDisabled={isNavigating}
                  onClick={addData}
                >
                  <FormattedMessage
                    id="xpack.observability.overview.observabilityOnboarding.action"
                    defaultMessage="Add data"
                  />
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiSpacer />
      {addIntegrationModal && isAddIntegrationModalEnabled && isAddIntegrationModalOpen && (
        <addIntegrationModal.Component
          onSelect={onSelectIntegration}
          onClose={closeAddIntegrationModal}
        />
      )}
    </>
  ) : null;
}
