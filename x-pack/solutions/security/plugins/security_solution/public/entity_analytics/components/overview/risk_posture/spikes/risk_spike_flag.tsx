/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiBadge, EuiPopover } from '@elastic/eui';
import { FLYOUT_ORIGIN } from '../../../../../common/lib/telemetry';
import { useFlyoutApi } from '../../../../../flyout_v2/use_flyout_api';
import { getEntityAnalyticsOverviewScopeId } from '../../../../common/scope_time_ranges';
import type { TimeRange } from '../../../home/queries/time_range';
import type { RiskSpikeMover } from '../queries/risk_spike_movers_query';
import { SPIKE_BADGE, SPIKE_POPOVER_TITLE } from '../translations';
import type { RiskSpike } from './detect_risk_spikes';
import { RiskSpikeSummary } from './risk_spike_summary';
import { useInvestigateRiskSpike } from './use_investigate_risk_spike';
import { useRiskSpikeDetails } from './use_risk_spike_details';

const HOVER_OPEN_DELAY_MS = 150;
const HOVER_CLOSE_DELAY_MS = 250;

// The popover is drawn in a portal, but in React it is a child of the chart, so its mouse moves
// bubble to the chart, which reads them as the pointer being over the chart and shows its tooltip.
const stopPointerMoveBubbling = (event: React.SyntheticEvent) => event.stopPropagation();

interface RiskSpikeFlagProps {
  spike: RiskSpike;
  startTimeLabel: string;
  endTimeLabel: string;
  endsOnNewestPoint: boolean;
  timeRange: TimeRange;
  isPinned: boolean;
  onUnpin: () => void;
}

export const RiskSpikeFlag: React.FC<RiskSpikeFlagProps> = ({
  spike,
  startTimeLabel,
  endTimeLabel,
  endsOnNewestPoint,
  timeRange,
  isPinned,
  onUnpin,
}) => {
  const { openEntityFlyout } = useFlyoutApi();

  const [isHovered, setIsHovered] = useState(false);
  const isShown = isHovered || isPinned;

  const timer = useRef<ReturnType<typeof setTimeout>>();
  const anchorElement = useRef<HTMLDivElement>(null);
  const panelElement = useRef<HTMLElement | null>(null);

  const summaryState = useRiskSpikeDetails(spike, endsOnNewestPoint, isShown);
  const { isAvailable: canInvestigate, investigate } = useInvestigateRiskSpike({
    spike,
    startTimeLabel,
    endTimeLabel,
    state: summaryState,
  });

  const schedule = useCallback((delay: number, action: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(action, delay);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Unpinning also ends the hover, so the popover closes even with the pointer still on the flag.
  const unpin = useCallback(() => {
    clearTimeout(timer.current);
    setIsHovered(false);
    onUnpin();
  }, [onUnpin]);

  // While pinned, a press anywhere outside the marker and the panel unpins it. The chart does not
  // pass the press on to the popover's own outside-click handling, so this listens on the document,
  // before the chart can stop the event. A press on the marker is its click, which the chart toggles.
  useEffect(() => {
    if (!isPinned) return;
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!(target instanceof Element)) return;
      const marker = target.closest('button');
      const isOnMarker = Boolean(anchorElement.current && marker?.contains(anchorElement.current));
      if (isOnMarker || anchorElement.current?.contains(target)) return;
      if (panelElement.current?.contains(target)) return;
      unpin();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [isPinned, unpin]);

  const onPointerEnter = () => {
    if (!isHovered) schedule(HOVER_OPEN_DELAY_MS, () => setIsHovered(true));
    else clearTimeout(timer.current);
  };
  const onPointerLeave = () => schedule(HOVER_CLOSE_DELAY_MS, () => setIsHovered(false));

  const onOpenEntity = ({ entityId, name, type }: RiskSpikeMover) => {
    const scopeId = getEntityAnalyticsOverviewScopeId(timeRange);
    openEntityFlyout({
      entityId,
      entityName: name,
      engineType: type,
      scopeId,
      contextID: scopeId,
      origin: FLYOUT_ORIGIN.ENTITY_ANALYTICS_OVERVIEW,
      mode: 'resolved',
    });
    unpin();
  };

  return (
    <EuiPopover
      isOpen={isShown}
      // A click on the marker pins or unpins the popover, so the hover ends here, so that unpinning closes it with the pointer still on the marker.
      onClick={() => setIsHovered(false)}
      closePopover={unpin}
      ownFocus={isPinned}
      panelPaddingSize="m"
      aria-label={SPIKE_POPOVER_TITLE}
      onMouseEnter={onPointerEnter}
      onMouseLeave={onPointerLeave}
      popoverRef={anchorElement}
      panelRef={(node: HTMLElement | null) => {
        panelElement.current = node;
      }}
      panelProps={{
        onMouseEnter: onPointerEnter,
        onMouseLeave: onPointerLeave,
        onMouseMove: stopPointerMoveBubbling,
        onPointerMove: stopPointerMoveBubbling,
      }}
      button={
        <EuiBadge color="danger" iconType="flag">
          {SPIKE_BADGE}
        </EuiBadge>
      }
    >
      {/* A click in the popover bubbles (in React) up to the marker's button and would toggle the pin. */}
      <div role="presentation" onClick={(event) => event.stopPropagation()}>
        <RiskSpikeSummary
          spike={spike}
          startTimeLabel={startTimeLabel}
          endTimeLabel={endTimeLabel}
          state={summaryState}
          onOpenEntity={onOpenEntity}
          onInvestigate={
            canInvestigate
              ? () => {
                  investigate();
                  unpin();
                }
              : undefined
          }
        />
      </div>
    </EuiPopover>
  );
};
