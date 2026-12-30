/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { FlyoutTemplate, type FlyoutTemplateProps } from '@kbn/flyout-template';
import React, { type ReactNode } from 'react';
import { REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { ACTIONS_BUTTON_LABEL, useRequestFlyoutFooterMenu } from './footer';
import { RequestFlyoutNoMetricsMessage } from './no_metrics_message';
import { renderRequestFlyoutChild } from './render_request_flyout_child';
import { RequestFlyoutChildProvider } from './request_flyout_child';
import { RequestFlyoutMapSelectionProvider } from './latency_map';
import { RequestFlyoutBody } from './request_flyout_content';
import { useOptionalRequestFlyoutContext } from './request_flyout_context';
import type { RequestFlyoutChildSession } from './types';
import type { LatencyMapState } from '../../app/top_traces_overview/latency_map/latency_map_query';

interface RequestFlyoutLevelProps {
  title: ReactNode;
  /** Plain-text title for the EUI flyout menu, when `title` is not a string. */
  titleText?: string;
  onClose: () => void;
  /** How this flyout is attached to the EUI flyout session. */
  session: 'start' | 'inherit';
  size: 'm' | 'fill';
  /** How the child flyouts of this level are attached to the EUI flyout session. */
  childSession: RequestFlyoutChildSession;
  historyKey: symbol;
  'data-test-subj': string;
  /** Flyout menu actions. A bidirectional edge passes its direction switch here. */
  flyoutMenuProps?: FlyoutTemplateProps['flyoutMenuProps'];
  /** Changing this closes the open child flyout. */
  childFlyoutKey?: string;
  /** The latency map selection of the group flyout this connection was opened from. */
  inheritedSelection?: LatencyMapState;
}

/**
 * A level of the request flyout system: the flyout of an edge, or of one resource of a grouped
 * edge. Each level owns one child flyout slot. The template only recognizes zones that are its
 * direct JSX children, so the tree is authored here.
 */
export function RequestFlyoutLevel({ inheritedSelection, ...props }: RequestFlyoutLevelProps) {
  const context = useOptionalRequestFlyoutContext();
  if (!context) {
    return <RequestFlyoutLevelContent {...props} />;
  }
  return (
    <RequestFlyoutMapSelectionProvider
      resetKey={props.childFlyoutKey}
      inheritedSelection={inheritedSelection}
    >
      <RequestFlyoutLevelContent {...props} />
    </RequestFlyoutMapSelectionProvider>
  );
}

function RequestFlyoutLevelContent({
  title,
  titleText,
  onClose,
  session,
  size,
  childSession,
  historyKey,
  'data-test-subj': dataTestSubj,
  flyoutMenuProps,
  childFlyoutKey,
}: Omit<RequestFlyoutLevelProps, 'inheritedSelection'>) {
  const context = useOptionalRequestFlyoutContext();
  const panels = useRequestFlyoutFooterMenu();

  return (
    <RequestFlyoutChildProvider
      selectionKey={childFlyoutKey}
      render={(child, close) =>
        context
          ? renderRequestFlyoutChild({ child, close, context, childSession, historyKey })
          : null
      }
    >
      <FlyoutTemplate
        data-test-subj={dataTestSubj}
        onClose={onClose}
        ownFocus={false}
        size={size}
        session={session}
        historyKey={historyKey}
        flyoutMenuProps={flyoutMenuProps}
      >
        <FlyoutTemplate.Header title={title} titleText={titleText} />
        <FlyoutTemplate.Body>
          {context ? <RequestFlyoutBody /> : <RequestFlyoutNoMetricsMessage />}
        </FlyoutTemplate.Body>
        <FlyoutTemplate.Footer>
          <FlyoutTemplate.Footer.PrimaryActionMenu
            label={ACTIONS_BUTTON_LABEL}
            panels={panels}
            data-test-subj="requestFlyoutActionsButton"
            {...getEbtProps({
              action: EBT_CLICK_ACTIONS.OPEN_ACTIONS,
              element: REQUEST_FLYOUT_EBT_ELEMENTS.ACTIONS_MENU,
            })}
          />
        </FlyoutTemplate.Footer>
      </FlyoutTemplate>
    </RequestFlyoutChildProvider>
  );
}
