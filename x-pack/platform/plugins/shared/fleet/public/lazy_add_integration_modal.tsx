/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Component, lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';

import { ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG } from '../common/constants/feature_flags';

import type { FleetAppServices } from './applications/integrations/embedded_provider';
import type { AddIntegrationModalProps } from './applications/integrations/add_integration_modal/types';
import { addIntegrationModalSizeCss } from './applications/integrations/add_integration_modal/modal_size';

// Stays in Fleet's page-load bundle: import only types and what that bundle already holds.

const MODAL_ARIA_LABEL = i18n.translate('xpack.fleet.addIntegrationModal.ariaLabel', {
  defaultMessage: 'Add integration',
});

/** An empty modal of the Add integration modal's size, so nothing jumps when the modal loads. */
const SizedModal = ({ onClose, children }: { onClose: () => void; children: ReactNode }) => {
  const euiThemeContext = useEuiTheme();
  return (
    <EuiModal
      aria-label={MODAL_ARIA_LABEL}
      onClose={onClose}
      outsideClickCloses
      maxWidth={false}
      css={addIntegrationModalSizeCss(euiThemeContext)}
    >
      <EuiModalBody>{children}</EuiModalBody>
    </EuiModal>
  );
};

const LoadingModal = ({ onClose }: { onClose: () => void }) => (
  <SizedModal onClose={onClose}>
    <EuiFlexGroup justifyContent="center" alignItems="center" css={{ height: '100%' }}>
      <EuiFlexItem grow={false}>
        <EuiLoadingSpinner size="xl" data-test-subj="fleetAddIntegrationModalLoading" />
      </EuiFlexItem>
    </EuiFlexGroup>
  </SizedModal>
);

interface LoadErrorBoundaryProps {
  onClose: () => void;
  children: ReactNode;
}

/** Shows a callout, in a modal the user can still close, if the modal fails to load or render. */
class LoadErrorBoundary extends Component<LoadErrorBoundaryProps, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <SizedModal onClose={this.props.onClose}>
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
      </SizedModal>
    );
  }
}

/**
 * Builds the Add integration modal for Fleet's start contract. Call it once: the modal itself is
 * loaded on first render from the Integrations app chunk, and renders nothing while
 * the `fleet.enablePortableAddIntegrations` feature flag is off.
 */
export const createLazyAddIntegrationModal = (
  services: FleetAppServices
): React.FC<AddIntegrationModalProps> => {
  const LazyModal = lazy(() =>
    import(/* webpackChunkName: "fleet-integrations-app" */ './applications/integrations').then(
      ({ AddIntegrationModal }) => ({ default: AddIntegrationModal })
    )
  );

  const LazyAddIntegrationModal: React.FC<AddIntegrationModalProps> = (props) => {
    const isEnabled = services.startServices.featureFlags.useBooleanValue(
      ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG,
      false
    );
    if (!isEnabled) {
      return null;
    }

    return (
      <LoadErrorBoundary onClose={props.onClose}>
        <Suspense fallback={<LoadingModal onClose={props.onClose} />}>
          <LazyModal {...props} services={services} />
        </Suspense>
      </LoadErrorBoundary>
    );
  };
  LazyAddIntegrationModal.displayName = 'AddIntegrationModal';

  return LazyAddIntegrationModal;
};
