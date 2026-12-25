/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Component, lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';

import { ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG } from '../common/constants/feature_flags';

import type { FleetAppServices } from './applications/integrations/embedded_provider';
import type {
  AddIntegrationModalProps,
  AddIntegrationModalStart,
} from './applications/integrations/add_integration_modal/types';

// Stays in Fleet's page-load bundle: import only types and what that bundle already holds.

const LoadingBody = () => (
  <EuiFlexGroup justifyContent="center" alignItems="center" css={{ height: '100%' }}>
    <EuiFlexItem grow={false}>
      <EuiLoadingSpinner size="xl" data-test-subj="fleetAddIntegrationModalLoading" />
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** Shows a callout in the modal's body if its content fails to load or render. */
class LoadErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate('xpack.fleet.addIntegrationModal.loadErrorTitle', {
          defaultMessage: 'Unable to load integrations',
        })}
        data-test-subj="fleetAddIntegrationModalLoadError"
      >
        {i18n.translate('xpack.fleet.addIntegrationModal.loadErrorBody', {
          defaultMessage: 'Reload the page and try again.',
        })}
      </KbnDangerCallout>
    );
  }
}

/**
 * Builds the Add integration modal for Fleet's start contract. Call it once.
 *
 * The modal frame and header render straight away, and stay mounted while the body loads from the
 * Integrations app chunk on first render, so the overlay and focus trap don't remount. The modal
 * keeps one size whatever it shows; its body scrolls when the cards don't fit.
 */
export const createAddIntegrationModalStart = (
  services: FleetAppServices
): AddIntegrationModalStart => {
  const useIsEnabled = (): boolean =>
    services.startServices.featureFlags.useBooleanValue(
      ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG,
      false
    );

  const LazyBody = lazy(() =>
    import(/* webpackChunkName: "fleet-integrations-app" */ './applications/integrations').then(
      ({ AddIntegrationModalBody }) => ({ default: AddIntegrationModalBody })
    )
  );

  const AddIntegrationModal: React.FC<AddIntegrationModalProps> = ({ onClose, ...bodyProps }) => {
    const isEnabled = useIsEnabled();
    const titleId = useGeneratedHtmlId({ prefix: 'fleetAddIntegrationModalTitle' });
    const { euiTheme } = useEuiTheme();

    if (!isEnabled) {
      return null;
    }

    return (
      <EuiModal
        aria-labelledby={titleId}
        onClose={onClose}
        outsideClickCloses
        maxWidth={false}
        css={css`
          width: min(${euiTheme.breakpoint.l}px, 90vw);
          height: min(800px, 85vh);
        `}
        data-test-subj="fleetAddIntegrationModal"
      >
        <EuiModalHeader>
          <EuiModalHeaderTitle id={titleId}>
            {i18n.translate('xpack.fleet.addIntegrationModal.title', {
              defaultMessage: 'Add integration',
            })}
          </EuiModalHeaderTitle>
        </EuiModalHeader>
        <EuiModalBody>
          <LoadErrorBoundary>
            <Suspense fallback={<LoadingBody />}>
              <LazyBody {...bodyProps} services={services} />
            </Suspense>
          </LoadErrorBoundary>
        </EuiModalBody>
      </EuiModal>
    );
  };
  AddIntegrationModal.displayName = 'AddIntegrationModal';

  const navigateToSelection: AddIntegrationModalStart['navigateToSelection'] = async (
    selection,
    returnTo
  ) => {
    try {
      const { navigateToSelection: navigate } = await import(
        /* webpackChunkName: "fleet-integrations-app" */ './applications/integrations'
      );
      await navigate(services.startServices.application, selection, returnTo);
    } catch (error) {
      services.startServices.notifications.toasts.addError(error, {
        title: i18n.translate('xpack.fleet.addIntegrationModal.navigationErrorTitle', {
          defaultMessage: 'Unable to open the integration',
        }),
      });
    }
  };

  return { useIsEnabled, Component: AddIntegrationModal, navigateToSelection };
};
