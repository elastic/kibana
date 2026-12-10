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
import { GROUP_OPTIONS, saveGroup, type GroupBy } from './grouping';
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
  connector: i18n.translate('xpack.nightshift.knowledge.group.connector', {
    defaultMessage: 'Connector',
  }),
  tag: i18n.translate('xpack.nightshift.knowledge.group.tag', { defaultMessage: 'Tag' }),
  learn_method: i18n.translate('xpack.nightshift.knowledge.group.learnMethod', {
    defaultMessage: 'Learn method',
  }),
};

const TAG_NOTE = i18n.translate('xpack.nightshift.knowledge.group.tagNote', {
  defaultMessage: 'Only memory entries have tags',
});

/** The icon of a grouping, matching the icons its group headers carry. */
const groupIcon = (dimension: Dimension) =>
  dimension === 'confidence' ? (
    <ConfidenceMeter level="high" />
  ) : (
    <EuiIcon
      type={
        dimension === 'type'
          ? 'apps'
          : dimension === 'team'
            ? KIND_ICONS.team
            : dimension === 'service'
              ? KIND_ICONS.service
              : dimension === 'learn_method' || dimension === 'learned_in'
                ? 'search'
                : dimension === 'tag'
                  ? 'tag'
                  : 'plugs'
      }
      aria-hidden
    />
  );

/**
 * "Group by: Service ▾", with how many values each option would split the list into, over the
 * entries that match the filters. An option with one value is dimmed: grouping by it changes
 * nothing. The choice lives in the URL as `?group=` (one history entry each) and is remembered
 * in the browser as the person's own default.
 */
export const GroupByControl = ({
  group,
  valueCounts,
  onChange,
}: {
  group: GroupBy;
  /** Distinct values per grouping among the matching entries. */
  valueCounts?: Partial<Record<GroupBy, number>>;
  /** Called with a choice made by hand, so drill-downs know not to undo it. */
  onChange?: (group: GroupBy) => void;
}) => {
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
        badge: option === 'none' ? undefined : valueCounts?.[option],
        dimmed: option !== 'none' && valueCounts?.[option] === 1,
        title: option === 'tag' ? TAG_NOTE : undefined,
      }))}
      value={group}
      onChange={(next) => {
        const params = new URLSearchParams(search);
        // Always said out loud: the default can change, a link should keep its grouping.
        params.set('group', next);
        saveGroup(next);
        onChange?.(next);
        history.push({ search: params.toString() });
      }}
      testSubject="nightshiftKnowledgeGroupBy"
    />
  );
};
