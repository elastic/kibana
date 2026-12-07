/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiBadgeGroup, EuiToolTip } from '@elastic/eui';
import React from 'react';

const MAX_VISIBLE = 3;

/** Tags as stored (`team:search`). Nothing at all when there are none. */
export const TagBadges = ({ tags }: { tags?: string[] }) => {
  if (!tags || tags.length === 0) {
    return null;
  }
  const visible = tags.slice(0, MAX_VISIBLE);
  const hidden = tags.slice(MAX_VISIBLE);
  return (
    <EuiBadgeGroup gutterSize="xs" data-test-subj="nightshiftTagBadges">
      {visible.map((tag) => (
        <EuiBadge key={tag} color="hollow">
          {tag}
        </EuiBadge>
      ))}
      {hidden.length > 0 ? (
        <EuiToolTip content={hidden.join(', ')}>
          <EuiBadge color="hollow" tabIndex={0}>{`+${hidden.length}`}</EuiBadge>
        </EuiToolTip>
      ) : null}
    </EuiBadgeGroup>
  );
};
