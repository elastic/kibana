/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiIcon } from '@elastic/eui';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';

/** The icon of the connector type behind an external source type; a generic plug when it has none. */
export const ExternalSourceTypeIcon = ({ type }: { type: ExternalSourceType }) => {
  const icon = ConnectorIconsMap.get(EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type]);
  if (!icon) {
    return <EuiIcon type="plugs" size="m" aria-hidden="true" />;
  }

  return (
    <Suspense fallback={<EuiIcon type="empty" size="m" aria-hidden="true" />}>
      <EuiIcon type={icon} size="m" aria-hidden="true" />
    </Suspense>
  );
};
