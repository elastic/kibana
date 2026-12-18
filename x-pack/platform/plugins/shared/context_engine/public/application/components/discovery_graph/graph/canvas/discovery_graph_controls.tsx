/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiHorizontalRule,
  EuiPanel,
  EuiToolTip,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useReactFlow, type Viewport } from '@xyflow/react';
import React from 'react';
import { ZOOM_STEP_DURATION_MS } from '../../constants';
import { useFloatingShadow } from './use_floating_shadow';
import { useIsAtHome } from './use_is_at_home';

const controlsAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.controls.ariaLabel', {
  defaultMessage: 'Graph controls',
});

const zoomInLabel = i18n.translate('xpack.contextEngine.discoveryGraph.controls.zoomInLabel', {
  defaultMessage: 'Zoom in',
});
const zoomOutLabel = i18n.translate('xpack.contextEngine.discoveryGraph.controls.zoomOutLabel', {
  defaultMessage: 'Zoom out',
});
const backOneLevelLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.controls.backOneLevelLabel',
  {
    defaultMessage: 'Back one level',
  }
);
const resetZoomLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.controls.resetZoomLabel',
  {
    defaultMessage: 'Reset zoom',
  }
);

interface ControlButtonProps {
  label: string;
  iconType: IconType;
  onClick: () => void;
  isDisabled?: boolean;
  'data-test-subj': string;
}

const ControlButton = ({ label, ...props }: ControlButtonProps): React.ReactElement => (
  <EuiToolTip content={label} position="right" disableScreenReaderOutput>
    <EuiButtonIcon display="empty" color="text" size="s" aria-label={label} {...props} />
  </EuiToolTip>
);

export interface DiscoveryGraphControlsProps {
  /** Whether a node is focused, so there is a level to go back to. */
  canFocusUp: boolean;
  onFocusUp: () => void;
  /** Clears the focus and resets the camera. */
  onHome: () => void;
  /** Called with the new viewport once a zoom button animation ends. */
  onUserMove: (viewport: Viewport) => void;
}

export const DiscoveryGraphControls = ({
  canFocusUp,
  onFocusUp,
  onHome,
  onUserMove,
}: DiscoveryGraphControlsProps): React.ReactElement => {
  const floatingShadow = useFloatingShadow();
  const { zoomIn, zoomOut, getViewport } = useReactFlow();
  const isAtHome = useIsAtHome();
  const zoomOptions = { duration: ZOOM_STEP_DURATION_MS };

  // Button zooms are programmatic, so they report the viewport once the animation ends.
  const reportViewport = () => onUserMove(getViewport());

  return (
    <EuiPanel
      hasBorder
      paddingSize="xs"
      borderRadius="m"
      grow={false}
      css={floatingShadow}
      role="group"
      aria-label={controlsAriaLabel}
      data-test-subj="contextDiscoveryGraphControls"
    >
      <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
        <ControlButton
          iconType="plusCircle"
          label={zoomInLabel}
          onClick={() => void zoomIn(zoomOptions).then(reportViewport)}
          data-test-subj="contextDiscoveryGraphZoomIn"
        />
        <ControlButton
          iconType="minusCircle"
          label={zoomOutLabel}
          onClick={() => void zoomOut(zoomOptions).then(reportViewport)}
          data-test-subj="contextDiscoveryGraphZoomOut"
        />
        <EuiHorizontalRule size="half" margin="xs" />
        <ControlButton
          iconType="undo"
          label={backOneLevelLabel}
          isDisabled={!canFocusUp}
          onClick={onFocusUp}
          data-test-subj="contextDiscoveryGraphGoUp"
        />
        <ControlButton
          iconType="bullseye"
          label={resetZoomLabel}
          isDisabled={isAtHome}
          onClick={onHome}
          data-test-subj="contextDiscoveryGraphHome"
        />
      </EuiFlexGroup>
    </EuiPanel>
  );
};
