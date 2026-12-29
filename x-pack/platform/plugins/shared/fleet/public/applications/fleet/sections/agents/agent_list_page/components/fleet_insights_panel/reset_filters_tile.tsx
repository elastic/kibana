/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiPanel, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

/**
 * A button as big as a tile, next to the tiles, that clears the search and the filters of the
 * list. It is shown while there is something to clear, which is when the tiles show a part of the
 * agents only and a way back is needed.
 */
export const ResetFiltersTile: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const label = i18n.translate('xpack.fleet.agentList.insights.resetFiltersTile', {
    defaultMessage: 'Reset filters',
  });

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      color="transparent"
      onClick={onClick}
      aria-label={i18n.translate('xpack.fleet.agentList.insights.resetFiltersTileAria', {
        defaultMessage: 'Reset search and filters',
      })}
      data-test-subj="fleetInsightsResetFilters"
      css={{ borderStyle: 'dashed', flex: '0 0 175px' }}
    >
      <EuiFlexGroup
        direction="column"
        alignItems="center"
        justifyContent="center"
        gutterSize="s"
        responsive={false}
        css={{ height: '100%', minHeight: 96 }}
      >
        <EuiFlexItem grow={false}>
          <EuiIcon type="cross" size="xl" color="primary" aria-hidden="true" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="primary">
            <strong>{label}</strong>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
