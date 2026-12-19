/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React, { useCallback } from 'react';
import { EuiButton, EuiButtonEmpty } from '@elastic/eui';
import type { IconType, EuiButtonEmptyProps } from '@elastic/eui';
import type { Filter } from '@kbn/es-query';
import type { TimeRange } from '../../store/inputs/model';
import type { DataProvider } from '../../../../common/types';
import { ACTION_INVESTIGATE_IN_TIMELINE } from '../../../detections/components/alerts_table/translations';
import { useUserPrivileges } from '../user_privileges';
import { useInvestigateInTimeline } from '../../hooks/timeline/use_investigate_in_timeline';
import type { InvestigateActionEntryPoint } from '../../lib/telemetry';

export interface InvestigateInTimelineButtonProps {
  asEmptyButton: boolean;
  /**
   * The place that renders this button, reported in telemetry.
   */
  entryPoint: InvestigateActionEntryPoint;
  /**
   * The data providers to apply to the timeline.
   */
  dataProviders: DataProvider[] | null;
  /**
   * The filters to apply to the timeline.
   */
  filters?: Filter[] | null;
  /**
   * The time range to apply to the timeline, defaults to global time range.
   */
  timeRange?: TimeRange;
  /**
   * Whether to keep the current data view or reset it to the default.
   */
  keepDataView?: boolean;
  /**
   * Optional data view id to use for the timeline.
   */
  dataViewId?: string;
  isDisabled?: boolean;
  iconType?: IconType;
  children?: React.ReactNode;
  flush?: EuiButtonEmptyProps['flush'];
  /**
   * Size of the empty button. Defaults to `xs`.
   */
  size?: EuiButtonEmptyProps['size'];
  /**
   * Data test subject string for testing
   */
  ['data-test-subj']?: string;
}

/**
 * Component that renders a EuiEmptyButton or a normal EuiButton to wrap some content and attaches a
 * investigate in timeline callback to the click event.
 */
export const InvestigateInTimelineButton: FC<
  PropsWithChildren<InvestigateInTimelineButtonProps>
> = ({
  asEmptyButton,
  entryPoint,
  children,
  dataProviders,
  filters,
  timeRange,
  keepDataView,
  dataViewId,
  iconType,
  flush,
  size = 'xs',
  isDisabled,
  'data-test-subj': dataTestSubj,
  ...rest
}) => {
  const { investigateInTimeline } = useInvestigateInTimeline({ entryPoint });
  const openTimelineCallback = useCallback(() => {
    investigateInTimeline({
      dataProviders,
      filters,
      timeRange,
      keepDataView,
      dataViewId,
    });
  }, [dataProviders, filters, timeRange, keepDataView, dataViewId, investigateInTimeline]);
  const {
    timelinePrivileges: { read: canUseTimeline },
  } = useUserPrivileges();

  const disabled = !canUseTimeline || isDisabled;

  return asEmptyButton ? (
    <EuiButtonEmpty
      aria-label={ACTION_INVESTIGATE_IN_TIMELINE}
      onClick={openTimelineCallback}
      flush={flush ?? 'right'}
      size={size}
      iconType={iconType}
      disabled={disabled}
      data-test-subj={dataTestSubj}
    >
      {children}
    </EuiButtonEmpty>
  ) : (
    <EuiButton
      aria-label={ACTION_INVESTIGATE_IN_TIMELINE}
      disabled={disabled}
      onClick={openTimelineCallback}
      data-test-subj={dataTestSubj}
      {...rest}
    >
      {children}
    </EuiButton>
  );
};

InvestigateInTimelineButton.displayName = 'InvestigateInTimelineButton';
