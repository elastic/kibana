/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFormRow, EuiSpacer, EuiSwitch } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useDiscoveryGraphSettings } from '../settings_context';

export const DebugSection = (): React.ReactElement => {
  const { settings, setSettings } = useDiscoveryGraphSettings();
  const { debug } = settings;

  return (
    <>
      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate('xpack.contextEngine.discoveryGraph.settings.debug.outlinesLabel', {
            defaultMessage: 'Packed circle outlines',
          })}
          checked={debug.outlines}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              debug: { ...previous.debug, outlines: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsDebugOutlines"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.debug.innerCirclesLabel',
            { defaultMessage: 'Inner circles (where children are packed)' }
          )}
          checked={debug.innerCircles}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              debug: { ...previous.debug, innerCircles: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsDebugInnerCircles"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.debug.worldBoundsLabel',
            { defaultMessage: 'World bounds' }
          )}
          checked={debug.worldBounds}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              debug: { ...previous.debug, worldBounds: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsDebugWorldBounds"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate('xpack.contextEngine.discoveryGraph.settings.debug.nodeInfoLabel', {
            defaultMessage: 'Node id and radius',
          })}
          checked={debug.nodeInfo}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              debug: { ...previous.debug, nodeInfo: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsDebugNodeInfo"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate('xpack.contextEngine.discoveryGraph.settings.debug.statsLabel', {
            defaultMessage: 'FPS, zoom, and node count',
          })}
          checked={debug.stats}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              debug: { ...previous.debug, stats: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsDebugStats"
        />
      </EuiFormRow>
    </>
  );
};
