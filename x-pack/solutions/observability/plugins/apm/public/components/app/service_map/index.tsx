/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { usePerformanceContext } from '@kbn/ebt-tools/react';
import { EuiCallOut, EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiPanel } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ReactNode } from 'react';
import React, { useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import useWindowSize from 'react-use/lib/useWindowSize';
import { cx } from '@emotion/css';
import { layoutVar } from '@kbn/core-chrome-layout/constants';
import type { BoolQuery } from '@kbn/es-query';
import {
  useServiceMapFullScreen,
  applyServiceMapFullScreenBodyClasses,
} from './use_service_map_fullscreen';
import { SERVICE_MAP_WRAPPER_FULL_SCREEN_CLASS, SERVICE_MAP_FULL_SCREEN_CLASS } from './constants';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import { isActivePlatinumLicense } from '../../../../common/license_check';
import { invalidLicenseMessage, SERVICE_MAP_TIMEOUT_ERROR } from '../../../../common/service_map';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { useLicenseContext } from '../../../context/license/use_license_context';
import { LicensePrompt } from '../../shared/license_prompt';
import { EmptyPrompt } from './empty_prompt';
import { TimeoutPrompt } from './timeout_prompt';
import { useRefDimensions } from './use_ref_dimensions';
import { useServiceName } from '../../../hooks/use_service_name';
import { useApmParams } from '../../../hooks/use_apm_params';
import type { Environment } from '../../../../common/environment_rt';
import { useTimeRange } from '../../../hooks/use_time_range';
import { DisabledPrompt } from './disabled_prompt';
import { SloOverviewFlyout, useSloOverviewFlyout } from '../../shared/slo_overview_flyout';
import { useServiceMap } from './use_service_map';
import { useServiceMapBadges } from './use_service_map_badges';
import { useServiceMapGroups } from './use_service_map_groups';
import { ServiceMapGraph } from './graph';
import { ServiceMapSloFlyoutProvider } from '../../shared/service_map/service_map_slo_flyout_context';
import { useServiceMapSearchContext } from './service_map_search_context';

function PromptContainer({ children }: { children: ReactNode }) {
  return (
    <EuiFlexGroup alignItems="center" justifyContent="spaceAround" style={{ height: '60vh' }}>
      <EuiFlexItem grow={false} style={{ width: 600, textAlign: 'center' as const }}>
        {children}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

function LoadingSpinner() {
  return (
    <EuiLoadingSpinner
      data-test-subj="serviceMapLoadingSpinner"
      size="xl"
      style={{ position: 'absolute', top: '50%', left: '50%' }}
    />
  );
}

export function ServiceMapHome() {
  const {
    query: { environment, kuery, rangeFrom, rangeTo, serviceGroup },
  } = useApmParams('/service-map');
  const { start, end } = useTimeRange({ rangeFrom, rangeTo });
  const { esQuery } = useServiceMapSearchContext();

  return (
    <ServiceMap
      environment={environment}
      kuery={kuery}
      start={start}
      end={end}
      rangeFrom={rangeFrom}
      rangeTo={rangeTo}
      serviceGroupId={serviceGroup}
      // Pass `null` through — `esQuery ?? undefined` would defeat search-bar fetch gating.
      esQuery={esQuery}
    />
  );
}

export function ServiceMap({
  environment,
  kuery,
  start,
  end,
  rangeFrom,
  rangeTo,
  serviceGroupId,
  esQuery,
}: {
  environment: Environment;
  kuery: string;
  start: string;
  end: string;
  /** Raw (possibly relative) URL range — forwarded to "Add to dashboard" for dashboard time seeding. */
  rangeFrom?: string;
  rangeTo?: string;
  serviceGroupId?: string;
  /**
   * `null` = search bar not ready yet (gate fetch).
   * `undefined` = no search provider (embeddable).
   */
  esQuery?: { bool: BoolQuery } | null;
}) {
  const license = useLicenseContext();
  const serviceName = useServiceName();
  const { highlightedServiceNames: highlightedFromControls } = useServiceMapSearchContext();
  const highlightedServiceNames = useMemo(() => {
    if (highlightedFromControls.length > 0) {
      return highlightedFromControls;
    }
    return serviceName ? [serviceName] : [];
  }, [highlightedFromControls, serviceName]);

  const { config } = useApmPluginContext();
  const { onPageReady } = usePerformanceContext();

  const { data, status, error } = useServiceMap({
    environment,
    kuery,
    start,
    end,
    serviceGroupId,
    serviceName,
    esQuery,
  });

  const { ref, height } = useRefDimensions();
  const windowHeight = useWindowSize().height;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { styles, bodyClassesToToggle } = useServiceMapFullScreen();
  const fullScreenContainerStyles = styles[SERVICE_MAP_FULL_SCREEN_CLASS];

  // Temporary hack to work around bottom padding introduced by EuiPage
  const PADDING_BOTTOM = 24;
  const heightWithPadding = height - PADDING_BOTTOM;

  /** Store height when entering fullscreen; use it when exiting so zoom/actions don't corrupt measurement */
  const heightBeforeFullscreenRef = useRef(heightWithPadding);
  const [useStoredHeight, setUseStoredHeight] = useState(false);

  if (!isFullscreen && !useStoredHeight) {
    heightBeforeFullscreenRef.current = heightWithPadding;
  }

  // The layout footer (e.g. the developer toolbar) takes space from the bottom of the page.
  // A CSS variable keeps the map in sync when the footer is toggled, without a re-render.
  const embeddedHeight = useStoredHeight ? heightBeforeFullscreenRef.current : heightWithPadding;
  const mapHeight = isFullscreen
    ? windowHeight - PADDING_BOTTOM
    : `calc(${embeddedHeight}px - ${layoutVar('footer.height', '0px')})`;

  const onToggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      if (prev) {
        setUseStoredHeight(true);
      }
      return !prev;
    });
  }, []);

  const { sloOverviewFlyout, openSloOverviewFlyout, closeSloOverviewFlyout } =
    useSloOverviewFlyout();

  useLayoutEffect(() => {
    if (isFullscreen) {
      applyServiceMapFullScreenBodyClasses(true, bodyClassesToToggle);
      return () => {
        applyServiceMapFullScreenBodyClasses(false, bodyClassesToToggle);
        setUseStoredHeight(false);
      };
    }
  }, [isFullscreen, bodyClassesToToggle]);

  const { nodes: nodesWithBadges, status: badgesStatus } = useServiceMapBadges({
    environment,
    start,
    end,
    kuery: '',
    nodes: data.nodes,
    nodesStatus: status,
  });

  const {
    nodes: nodesForGraph,
    edges: edgesForGraph,
    countLine: groupingCountLine,
    groupBy,
    openGroup,
    closeGroup,
  } = useServiceMapGroups({
    nodes: nodesWithBadges,
    edges: data.edges,
    serviceGrouping: data.serviceGrouping,
    status,
  });

  if (!license) {
    return null;
  }

  if (!isActivePlatinumLicense(license)) {
    return (
      <PromptContainer>
        <LicensePrompt text={invalidLicenseMessage} />
      </PromptContainer>
    );
  }

  if (!config.serviceMapEnabled) {
    return (
      <PromptContainer>
        <DisabledPrompt />
      </PromptContainer>
    );
  }

  const isEmpty = data.nodes.length === 0;

  if (status === FETCH_STATUS.SUCCESS && isEmpty) {
    return (
      <PromptContainer>
        <EmptyPrompt />
      </PromptContainer>
    );
  }

  if (
    status === FETCH_STATUS.FAILURE &&
    error &&
    'body' in error &&
    error.body?.statusCode === 500 &&
    error.body?.message === SERVICE_MAP_TIMEOUT_ERROR
  ) {
    return (
      <PromptContainer>
        <TimeoutPrompt isGlobalServiceMap={!serviceName} />
      </PromptContainer>
    );
  }

  // Any other fetch failure: surface a real error instead of falling through to an empty graph,
  // which reads as "no data" (review #2). Mirrors the embeddable's error callout.
  if (status === FETCH_STATUS.FAILURE) {
    return (
      <PromptContainer>
        <EuiCallOut
          announceOnMount
          color="danger"
          iconType="warning"
          title={i18n.translate('xpack.apm.serviceMap.errorTitle', {
            defaultMessage: 'Unable to load service map',
          })}
          data-test-subj="serviceMapError"
        >
          <p>
            {i18n.translate('xpack.apm.serviceMap.errorDescription', {
              defaultMessage:
                'There was a problem loading the service map. Try refreshing the view.',
            })}
          </p>
        </EuiCallOut>
      </PromptContainer>
    );
  }

  if (status === FETCH_STATUS.SUCCESS) {
    onPageReady({
      customMetrics: {
        key1: 'num_of_nodes',
        value1: data.nodesCount,
        key2: 'num_of_traces',
        value2: data.tracesCount,
      },
      meta: { rangeFrom: start, rangeTo: end },
    });
  }

  const isLoading = status === FETCH_STATUS.LOADING || badgesStatus === FETCH_STATUS.LOADING;

  return (
    <ServiceMapSloFlyoutProvider onSloBadgeClick={openSloOverviewFlyout}>
      <div
        className={cx({
          [SERVICE_MAP_WRAPPER_FULL_SCREEN_CLASS]: isFullscreen,
          [SERVICE_MAP_FULL_SCREEN_CLASS]: isFullscreen,
        })}
        css={isFullscreen ? fullScreenContainerStyles : undefined}
      >
        <EuiPanel hasBorder={true} paddingSize="none">
          <div
            data-test-subj="serviceMap"
            style={{
              height: isFullscreen ? '100%' : mapHeight,
              position: 'relative',
              ...(isFullscreen ? { minHeight: 0, flex: 1 } : {}),
            }}
            ref={ref}
          >
            {isLoading && <LoadingSpinner />}
            <ServiceMapGraph
              height={isFullscreen ? '100%' : mapHeight}
              nodes={isLoading ? [] : nodesForGraph}
              edges={isLoading ? [] : edgesForGraph}
              serviceName={serviceName}
              highlightedServiceNames={highlightedServiceNames}
              environment={environment}
              kuery={kuery}
              start={start}
              end={end}
              rangeFrom={rangeFrom}
              rangeTo={rangeTo}
              serviceGroupId={serviceGroupId}
              isFullscreen={isFullscreen}
              onToggleFullscreen={onToggleFullscreen}
              groupingCountLine={isLoading ? undefined : groupingCountLine}
              groupBy={groupBy}
              onOpenGroup={openGroup}
              onCloseGroup={closeGroup}
            />
          </div>
        </EuiPanel>
        {sloOverviewFlyout && (
          <SloOverviewFlyout
            serviceName={sloOverviewFlyout.serviceName}
            agentName={sloOverviewFlyout.agentName}
            onClose={closeSloOverviewFlyout}
          />
        )}
      </div>
    </ServiceMapSloFlyoutProvider>
  );
}
