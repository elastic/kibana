/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { EuiPopover, EuiHeaderLink } from '@elastic/eui';
import {
  DeploymentDetailsKibanaProvider,
  DeploymentDetails as DeploymentDetailsComponent,
} from '@kbn/cloud/deployment_details';

import { useStartServices } from '../../hooks';

// Bound the content to the viewport so the popover reflows (and scrolls) instead of
// overflowing off-screen at high zoom levels (WCAG 1.4.10 Reflow).
const popoverContentStyles = css({
  width: 450,
  maxWidth: 'calc(100vw - 64px)',
  overflowY: 'auto',
});

// Popover panel padding (2 x 16px) + EUI's distance from the anchor (16px) + a small margin.
const POPOVER_VERTICAL_SPACING = 64;
const MIN_CONTENT_HEIGHT = 48;

export const DeploymentDetails = () => {
  const [isOpen, setIsOpen] = React.useState(false);
  const [contentMaxHeight, setContentMaxHeight] = React.useState<number>();
  const { share, cloud, docLinks, application } = useStartServices();

  // If the cloud plugin isn't enabled, we can't display the flyout.
  if (!cloud) {
    return null;
  }

  const { isCloudEnabled, cloudId } = cloud;

  // If cloud isn't enabled or we don't have a cloudId we don't render the button.
  if (!isCloudEnabled || !cloudId) {
    return null;
  }

  const button = (
    <EuiHeaderLink
      onClick={(e: React.MouseEvent<HTMLElement>) => {
        // Fit the content in the space below the button so that the popover stays below it
        // (and scrolls) instead of overflowing the viewport when there is little room.
        const { bottom } = e.currentTarget.getBoundingClientRect();
        setContentMaxHeight(
          Math.max(MIN_CONTENT_HEIGHT, window.innerHeight - bottom - POPOVER_VERTICAL_SPACING)
        );
        setIsOpen(!isOpen);
      }}
      isActive
    >
      {i18n.translate('xpack.fleet.integrations.connectionDetailsButton', {
        defaultMessage: 'Connection details',
      })}
    </EuiHeaderLink>
  );

  return (
    <DeploymentDetailsKibanaProvider
      core={{ application }}
      share={share}
      cloud={cloud}
      docLinks={docLinks}
    >
      <EuiPopover
        aria-label={i18n.translate('xpack.fleet.integrations.connectionDetailsPopoverAriaLabel', {
          defaultMessage: 'Connection details',
        })}
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        button={button}
        anchorPosition="downCenter"
        // Keep the popover below the button: flipping it to the left or right can push it
        // partly off-screen when there is little horizontal room.
        repositionToCrossAxis={false}
      >
        <div css={popoverContentStyles} style={{ maxHeight: contentMaxHeight }}>
          <DeploymentDetailsComponent />
        </div>
      </EuiPopover>
    </DeploymentDetailsKibanaProvider>
  );
};
