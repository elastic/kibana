/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiIcon } from '@elastic/eui';
import { useHistory, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { PopoverSelect } from '../popover_select';
import { ConfidenceMeter } from './confidence_indicator';
import type { Dimension } from './facets';
import { GROUP_OPTIONS, type GroupBy } from './grouping';
import { KIND_ICONS } from './kind_style';

export const GROUP_LABELS: Record<GroupBy, string> = {
  none: i18n.translate('xpack.nightshift.knowledge.group.none', { defaultMessage: 'None' }),
  type: i18n.translate('xpack.nightshift.knowledge.group.type', { defaultMessage: 'Type' }),
  team: i18n.translate('xpack.nightshift.knowledge.group.team', { defaultMessage: 'Team' }),
  service: i18n.translate('xpack.nightshift.knowledge.group.service', {
    defaultMessage: 'Service',
  }),
  confidence: i18n.translate('xpack.nightshift.knowledge.group.confidence', {
    defaultMessage: 'Confidence',
  }),
  source: i18n.translate('xpack.nightshift.knowledge.group.source', { defaultMessage: 'Source' }),
  investigation: i18n.translate('xpack.nightshift.knowledge.group.investigation', {
    defaultMessage: 'Investigation',
  }),
};

/** The icon of a grouping, matching the icons its group headers carry. */
const groupIcon = (dimension: Dimension) =>
  dimension === 'confidence' ? (
    <ConfidenceMeter level="high" />
  ) : (
    <EuiIcon
      type={
        dimension === 'type'
          ? 'tag'
          : dimension === 'team'
            ? KIND_ICONS.team
            : dimension === 'service'
              ? KIND_ICONS.service
              : dimension === 'investigation'
                ? 'search'
                : 'plugs'
      }
      aria-hidden
    />
  );

/** "Group by: Service ▾". The choice lives in the URL as `?group=`, one history entry each. */
export const GroupByControl = ({ group }: { group: GroupBy }) => {
  const history = useHistory();
  const { search } = useLocation();
  return (
    <PopoverSelect<GroupBy>
      label={i18n.translate('xpack.nightshift.knowledge.group.label', {
        defaultMessage: 'Group by',
      })}
      options={GROUP_OPTIONS.map((option) => ({
        value: option,
        label: GROUP_LABELS[option],
        icon: option === 'none' ? undefined : groupIcon(option),
      }))}
      value={group}
      onChange={(next) => {
        const params = new URLSearchParams(search);
        params.delete('group');
        // Type is the default; "none" has to be said out loud.
        if (next !== 'type') {
          params.set('group', next);
        }
        history.push({ search: params.toString() });
      }}
      testSubject="nightshiftKnowledgeGroupBy"
    />
  );
};
