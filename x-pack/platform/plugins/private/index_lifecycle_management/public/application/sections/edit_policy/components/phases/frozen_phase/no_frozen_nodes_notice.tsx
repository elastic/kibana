/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { FunctionComponent } from 'react';
import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';

import type { ListNodesRouteResponse } from '../../../../../../../common/types';
import { useLoadNodes } from '../../../../../services/api';

const i18nTexts = {
  title: i18n.translate('xpack.indexLifecycleMgmt.frozenPhase.noFrozenNodesTitle', {
    defaultMessage: 'No nodes assigned to the frozen tier',
  }),
  body: i18n.translate('xpack.indexLifecycleMgmt.frozenPhase.noFrozenNodesBody', {
    defaultMessage:
      'The frozen phase mounts indices as partially mounted searchable snapshots on nodes of the frozen tier. Assign the data_frozen role to one or more nodes. Allocation will fail if there are no available nodes.',
  }),
};

/**
 * Frozen indices can only be allocated to nodes with the "data_frozen" role, or to nodes with
 * the generic "data" role, which covers all tiers.
 */
const hasNodesForFrozenTier = (nodesByRoles: ListNodesRouteResponse['nodesByRoles']) =>
  Boolean(nodesByRoles.data_frozen?.length || nodesByRoles.data?.length);

/**
 * Rendered only while the frozen phase is enabled, so the node list is only requested when the
 * notice can be shown.
 */
export const NoFrozenNodesNotice: FunctionComponent = () => {
  const { data, isLoading, error } = useLoadNodes();

  if (isLoading || error || !data || hasNodesForFrozenTier(data.nodesByRoles)) {
    return null;
  }

  return (
    <>
      <KbnWarningCallout
        data-test-subj="noFrozenNodesNotice"
        title={i18nTexts.title}
        text={i18nTexts.body}
      />
      <EuiSpacer size="m" />
    </>
  );
};
