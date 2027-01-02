/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { primitives } from '../../primitives';
import { pendingActionsLabel } from '../labels';
import { SEVERITY_BADGES, SEVERITY_LABELS } from '../severity';
import type { NotifiableInvestigation } from '../types';
import { STATUS_BADGES, STATUS_LABELS } from './status';

const { Tags } = primitives;

/** Renders the status, severity and number of actions to review as tags, or `null` when there are none. */
export const renderStatusTags = ({
  status,
  severity,
  recommendations = [],
}: NotifiableInvestigation): ReactElement | null => {
  const pending = recommendations.length;
  if (!status && !severity && pending === 0) {
    return null;
  }
  return (
    <Tags>
      <Tags.Item
        tags={[
          ...(status ? [{ text: STATUS_LABELS[status], badge: STATUS_BADGES[status] }] : []),
          ...(severity
            ? [{ text: SEVERITY_LABELS[severity], badge: SEVERITY_BADGES[severity] }]
            : []),
          ...(pending > 0
            ? [{ text: pendingActionsLabel(pending), badge: 'warning' as const }]
            : []),
        ]}
      />
    </Tags>
  );
};
