/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { EuiCard, EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { OBSERVABILITY_ONBOARDING_APP_ID } from '@kbn/deeplinks-observability';
import { OBLT_DEFAULT_CATEGORIES } from '@kbn/fleet-plugin/common';
import type { AddIntegrationModalSelection } from '@kbn/fleet-plugin/public';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ObservabilityOnboardingAppServices } from '../..';
import { LogoIcon, type SupportedLogo } from '../shared/logo_icon';
import { addPathParamToUrl } from '../package_list_search_form/use_card_url_rewrite';
import { useTrackTileClick } from './use_track_tile_click';

// Repeated category query params are Fleet's multi-filter encoding. A path
// category like /browse/observability drops the OpenTelemetry default.
const catalogueParams = new URLSearchParams();
for (const category of OBLT_DEFAULT_CATEGORIES) {
  catalogueParams.append('category', category);
}
const CATALOGUE_PATH = `/browse?${catalogueParams.toString()}`;

const useNoAddIntegrationModal = () => false;

const CHIP_LOGOS: readonly SupportedLogo[] = [
  'nginx',
  'logstash',
  'apache',
  'rabbitmq',
  'redis',
  'mysql',
];

export const BrowseAllIntegrationsTile = () => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { application, fleet },
  } = useKibana<ObservabilityOnboardingAppServices>();
  const { pathname, search } = useLocation();
  const trackTileClick = useTrackTileClick();

  // Fleet's Add integration modal, behind its feature flag, for users who can add integrations.
  const addIntegrationModal = fleet?.addIntegrationModal;
  const useIsAddIntegrationModalEnabled =
    addIntegrationModal?.useIsEnabled ?? useNoAddIntegrationModal;
  const isAddIntegrationModalEnabled =
    useIsAddIntegrationModalEnabled() && Boolean(fleet?.authz.integrations.all);
  const [isAddIntegrationModalOpen, setIsAddIntegrationModalOpen] = useState(false);
  const closeAddIntegrationModal = useCallback(() => setIsAddIntegrationModalOpen(false), []);
  // Set while a picked integration opens, so the tile can't reopen the modal in the meantime.
  const [isNavigating, setIsNavigating] = useState(false);
  const onSelectIntegration = useCallback(
    async (selection: AddIntegrationModalSelection) => {
      setIsAddIntegrationModalOpen(false);
      setIsNavigating(true);
      // Shows an error toast instead of rejecting.
      await addIntegrationModal?.navigateToSelection(selection, {
        appId: OBSERVABILITY_ONBOARDING_APP_ID,
        path: `${pathname}${search}`,
      });
      setIsNavigating(false);
    },
    [addIntegrationModal, pathname, search]
  );

  const handleClick = useMemo(
    () =>
      trackTileClick({ tile_id: 'browse_all', surface: 'mini_tile' }, () => {
        if (isAddIntegrationModalEnabled) {
          setIsAddIntegrationModalOpen(true);
          return;
        }
        application.navigateToApp('integrations', {
          path: addPathParamToUrl(CATALOGUE_PATH, {}),
        });
      }),
    [application, isAddIntegrationModalEnabled, trackTileClick]
  );

  return (
    <>
      <EuiCard
        data-test-subj="observabilityOnboardingBrowseAllIntegrationsTile"
        titleSize="xs"
        hasBorder
        icon={
          <EuiFlexGroup
            responsive={false}
            gutterSize="s"
            justifyContent="center"
            alignItems="center"
            aria-hidden
          >
            {CHIP_LOGOS.map((logo) => (
              <EuiFlexItem key={logo} grow={false}>
                <LogoIcon
                  logo={logo}
                  isAvatar
                  size="l"
                  avatarType="space"
                  hasBorder
                  color={euiTheme.colors.emptyShade}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        }
        title={i18n.translate(
          'xpack.observability_onboarding.integrationsGrid.moreIntegrationsSection.browseAllIntegrationsTile.title',
          { defaultMessage: 'Browse all' }
        )}
        onClick={handleClick}
        isDisabled={isNavigating}
      />
      {addIntegrationModal && isAddIntegrationModalEnabled && isAddIntegrationModalOpen && (
        <addIntegrationModal.Component
          presetFilters={{ categories: OBLT_DEFAULT_CATEGORIES }}
          onSelect={onSelectIntegration}
          onClose={closeAddIntegrationModal}
        />
      )}
    </>
  );
};
