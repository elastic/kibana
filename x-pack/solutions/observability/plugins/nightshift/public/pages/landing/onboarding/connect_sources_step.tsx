/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  ConnectSourcesGrid,
  isAdditionalType,
} from '../../../components/entities/sandbox_connector/connect_sources_grid';
import { EuiText, EuiSpacer } from '@elastic/eui';
import { useSessionScanIds } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { ScanMapPanel } from '../../../components/entities/sandbox_connector/scan_map_panel';

export const CONNECT_SOURCES_TITLE = i18n.translate(
  'xpack.nightshift.onboarding.connectSources.title',
  { defaultMessage: 'Connect other sources' }
);

/** Map height, as CSS: about 21:9 on desktop, never taller than the first row of cards allows. */
export const ONBOARDING_MAP_HEIGHT_CSS = 'clamp(260px, 34vh, 400px)';
/** Narrow widths (below the EUI `m` breakpoint): 16:10 of the width, 240px at least. */
export const ONBOARDING_MAP_HEIGHT_NARROW_CSS = 'clamp(240px, 62.5vw, 400px)';
const NARROW_BELOW_PX = 768;

/**
 * The same clamps in pixels: the map canvas takes a number. Narrow widths are 16:10 of the width
 * (62.5vw), desktop is 34vh.
 */
export const getOnboardingMapHeight = (width: number, height: number): number =>
  width < NARROW_BELOW_PX
    ? Math.min(400, Math.max(240, Math.round(width * 0.625)))
    : Math.min(400, Math.max(260, Math.round(height * 0.34)));

const useOnboardingMapHeight = (): number => {
  const read = () => getOnboardingMapHeight(window.innerWidth, window.innerHeight);
  const [mapHeight, setMapHeight] = useState(read);
  useEffect(() => {
    const onResize = () => setMapHeight(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return mapHeight;
};

/**
 * The optional "Connect other sources" step: the other sandbox-capable connector types. Once a scan
 * runs, the live map of what the scans are finding comes first (a wide, short canvas), and the
 * cards sit directly under it in one compact row so they stay in view.
 */
export function OnboardingConnectSourcesStep(): React.ReactElement {
  const scanning = useSessionScanIds().length > 0;
  const mapHeight = useOnboardingMapHeight();
  return (
    <div data-test-subj="nightshiftOnboardingConnectSourcesStep">
      <ScanMapPanel height={mapHeight} />
      {scanning ? (
        <>
          <EuiSpacer size="m" />
          <EuiText size="s" color="subdued" data-test-subj="nightshiftOnboardingConnectMore">
            <strong>
              {i18n.translate('xpack.nightshift.onboarding.connectSources.connectMore', {
                defaultMessage: 'Connect more sources',
              })}
            </strong>
          </EuiText>
          <EuiSpacer size="s" />
        </>
      ) : null}
      <ConnectSourcesGrid
        ebtElement={NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_CONNECTORS}
        filter={isAdditionalType}
        compact={scanning}
      />
    </div>
  );
}
