/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiCode,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSkeletonText,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';

import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { getRouterLinkProps } from '@kbn/router-utils';
import type { CustomCellRenderer } from '@kbn/unified-data-table';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import { DURATION_LOWER_BOUND_FIELD } from '@kbn/alerting-v2-common-queries';
import { getValueByFieldPath, parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import type { SnoozeCondition, SnoozeConditionOperator } from '@kbn/response-ops-alerts-apis/types';
import type { EpisodeActionState, EpisodeStatusGroupAction } from '../types/action';
import { isNativeV2Rule, isSourceEpisode, type AlertEpisode } from '../queries/episodes_query';
import { formatGroupingValue, getNonEmptyGroupingFields } from '../utils/episode_grouping_data';
import { AlertingEpisodeGroupingTags } from './grouping/alerting_episode_grouping_tags';
import { AlertEpisodeStatusBadges } from './status/status_badges';
import { TagBadges } from './actions/tags';
import { AlertEpisodeSeverityBadge } from './severity/episode_severity_badge';
import type { EpisodeSeverity } from './severity/severity_utils';
import { EMPTY_VALUE } from '../constants';
import { getConnectorSource, useEpisodeSource } from '../source_labels';
import * as i18n from './translations';

type Rule = FindRulesResponse['items'][number];
type CellRendererProps = Parameters<CustomCellRenderer[string]>[0];

/** Characters of the rule id shown when a rule has no name to display. */
const SHORT_RULE_ID_LENGTH = 7;

const getEpisodeGroupingFromRow = (
  row: CellRendererProps['row'],
  ruleGroupingFields: readonly string[] = [],
  dataView?: DataView
): { groupingFields: readonly string[]; groupingData: Record<string, unknown> } => {
  const episode = row.flattened as unknown as AlertEpisode;
  const isSource = isSourceEpisode(episode);
  const groupingData = isSource
    ? (episode.source_grouping ?? {})
    : parseEpisodeDataJson(episode.episode_data);
  const rawFields = isSource ? Object.keys(groupingData) : ruleGroupingFields;

  return {
    groupingFields: getNonEmptyGroupingFields(rawFields, groupingData, dataView),
    groupingData,
  };
};

/** The connector an alert came from: its icon, when one exists, followed by its name. */
const EpisodeConnectorSource = ({ source }: { source: string }) => {
  const IconComponent = ConnectorIconsMap.get(`.${source}`);

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {IconComponent && (
        <EuiFlexItem grow={false}>
          <Suspense fallback={null}>
            <EuiIcon
              type={IconComponent}
              size="m"
              aria-hidden={true}
              data-test-subj="episodeConnectorSourceIcon"
            />
          </Suspense>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <span data-test-subj="episodeConnectorSourceName">{source}</span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export interface EpisodeSourceDisplayProps {
  sourceId?: string;
  connectorSource?: string;
}

export const EpisodeSourceDisplay = ({ sourceId, connectorSource }: EpisodeSourceDisplayProps) => {
  const { label, icon } = useEpisodeSource(sourceId);

  if (connectorSource) {
    return <EpisodeConnectorSource source={connectorSource} />;
  }

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {icon && (
        <EuiFlexItem grow={false}>
          <EuiIcon type={icon} size="m" data-test-subj="episodeSourceIcon" aria-hidden={true} />
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <span data-test-subj="episodeSourceCell">{label}</span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * Where an episode came from: the connector for alerts ingested from an external source,
 * otherwise the alerting system (Classic or Universal).
 */
export const EpisodeSourceCell = ({ row }: CellRendererProps) => {
  const connectorSource = getConnectorSource((row.flattened as unknown as AlertEpisode).source);
  return (
    <EpisodeSourceDisplay
      sourceId={row.flattened.source_id as string | undefined}
      connectorSource={connectorSource}
    />
  );
};

export const EpisodeStatusCell = ({ row, columnId }: CellRendererProps) => {
  const status = row.flattened[columnId] as AlertEpisodeStatus;
  const isFlapping = row.flattened.is_flapping === true;

  const episodeAction: EpisodeActionState = {
    episodeId: row.flattened['episode.id'] as string,
    ruleId: row.flattened['rule.id'] as string | null,
    groupHash: row.flattened.group_hash as string | null,
    lastAckAction: (row.flattened.last_ack_action as string | undefined) ?? null,
    lastAssigneeUid: (row.flattened.last_assignee_uid as string | undefined) ?? null,
    lastAckActor: (row.flattened.last_ack_actor as string | undefined) ?? null,
    lastDeactivateAction: null,
    lastDeactivateActor: null,
  };

  const groupAction: EpisodeStatusGroupAction = {
    lastSnoozeAction: (row.flattened.last_snooze_action as string | undefined) ?? null,
    snoozedUntil: (row.flattened.snoozed_until as string | undefined) ?? null,
    snoozeConditions: row.flattened.snooze_conditions as SnoozeCondition[] | undefined,
    snoozeConditionOperator: row.flattened.snooze_condition_operator as
      | SnoozeConditionOperator
      | undefined,
    isMuted: row.flattened.is_muted as boolean | undefined,
  };

  return (
    <AlertEpisodeStatusBadges
      status={status}
      episodeAction={episodeAction}
      groupAction={groupAction}
      isFlapping={isFlapping}
    />
  );
};

export const formatAlertDuration = (
  row: CellRendererProps['row'],
  columnId: string,
  dataView: DataView
): string | undefined => {
  const duration = row.flattened[columnId];
  if (typeof duration !== 'number') {
    return undefined;
  }
  const field = dataView.getFieldByName(columnId);
  const formatted = field
    ? dataView.getFormatterForField(field).convertToText(duration)
    : `${duration}`;
  return row.flattened[DURATION_LOWER_BOUND_FIELD]
    ? i18n.getDurationLowerBoundLabel(formatted)
    : formatted;
};

/**
 * Renders the episode duration, marked as a lower bound when the query did not
 * see the episode start because it predates the selected time range.
 */
export const EpisodeDurationCell = ({ row, columnId, dataView }: CellRendererProps) => {
  const formatted = formatAlertDuration(row, columnId, dataView);
  if (formatted == null) {
    return <>{EMPTY_VALUE}</>;
  }
  if (!row.flattened[DURATION_LOWER_BOUND_FIELD]) {
    return <>{formatted}</>;
  }
  return (
    <EuiToolTip content={i18n.DURATION_LOWER_BOUND_TOOLTIP}>
      <span tabIndex={0} data-test-subj="episodeDurationLowerBound">
        {formatted}
      </span>
    </EuiToolTip>
  );
};

export const EpisodeTagsCell = ({ row }: CellRendererProps) => {
  const tags = (row.flattened.last_tags as string[] | undefined) ?? [];

  return <TagBadges tags={tags} data-test-subj="episodeTagsCell" />;
};

export interface EpisodeRuleTagsCellProps extends CellRendererProps {
  rulesCache: Record<string, Rule>;
  isLoadingRules: boolean;
}

export const EpisodeRuleTagsCell = ({
  row,
  rulesCache,
  isLoadingRules,
}: EpisodeRuleTagsCellProps) => {
  const ruleId = row.flattened['rule.id'] as string | undefined;
  const rule = ruleId ? rulesCache[ruleId] : undefined;

  if (isLoadingRules && ruleId && !rule) {
    return <EuiSkeletonText lines={1} />;
  }

  return <TagBadges tags={rule?.metadata.tags ?? []} data-test-subj="episodeRuleTagsCell" />;
};

export const EpisodeSuppressedCell = ({ row }: CellRendererProps) => {
  const ids = row.flattened.maintenance_window_ids;

  if (!Array.isArray(ids) || ids.length === 0) {
    return <>{EMPTY_VALUE}</>;
  }

  return (
    <EuiBadge color="hollow" data-test-subj="episodeSuppressedCell">
      {i18n.SUPPRESSED_BY_MAINTENANCE_WINDOW}
    </EuiBadge>
  );
};

/**
 * Renders the reason (the source alert's, or the text rendered from the rule's reason template)
 * as inline text so the grid's line clamp truncates it; the full value is reachable through the
 * cell popover, the row height setting and the flyout. `dir="auto"` lets a reason that starts in a
 * right-to-left script, or mixes it with Latin text, render in its own direction.
 */
export const EpisodeReasonCell = ({ row }: CellRendererProps) => {
  const reason = row.flattened.reason;

  if (typeof reason !== 'string' || reason.length === 0) {
    return <>{EMPTY_VALUE}</>;
  }

  return (
    <span data-test-subj="episodeReasonCell" dir="auto">
      {reason}
    </span>
  );
};

export const EpisodeSeverityCell = ({ row }: CellRendererProps) => {
  const severity = row.flattened.severity as EpisodeSeverity | undefined | null;

  return <AlertEpisodeSeverityBadge severity={severity} />;
};

export interface EpisodeGroupingCellProps extends CellRendererProps {
  rulesCache: Record<string, Rule>;
  isLoadingRules: boolean;
  /** Source data views keyed by rule id, used to format grouping values via `fieldFormats`. */
  sourceDataViewsByRule?: Map<string, DataView>;
}

export const getAlertGroupingCopyValues = (
  row: CellRendererProps['row'],
  rulesCache: Record<string, Rule>,
  sourceDataViewsByRule?: Map<string, DataView>
): string[] | undefined => {
  const rawRuleId = row.flattened['rule.id'];
  const ruleId = typeof rawRuleId === 'string' ? rawRuleId : undefined;
  const rule = ruleId && Object.hasOwn(rulesCache, ruleId) ? rulesCache[ruleId] : undefined;
  const dataView = ruleId ? sourceDataViewsByRule?.get(ruleId) : undefined;
  const { groupingFields, groupingData } = getEpisodeGroupingFromRow(
    row,
    rule?.grouping?.fields ?? [],
    dataView
  );

  if (groupingFields.length === 0) {
    return undefined;
  }

  return groupingFields.map((field) =>
    formatGroupingValue(field, getValueByFieldPath(groupingData, field), dataView)
  );
};

/** Renders the episode's grouping values in a dedicated column. */
export const EpisodeGroupingCell = ({
  row,
  isDetails,
  rulesCache,
  isLoadingRules,
  sourceDataViewsByRule,
}: EpisodeGroupingCellProps) => {
  const episode = row.flattened as unknown as AlertEpisode;
  const ruleId = row.flattened['rule.id'] as string | undefined;
  const rule = ruleId ? rulesCache[ruleId] : undefined;

  if (!isSourceEpisode(episode) && isLoadingRules && ruleId && !rule) {
    return <EuiSkeletonText lines={1} />;
  }

  const dataView = ruleId ? sourceDataViewsByRule?.get(ruleId) : undefined;
  const { groupingFields, groupingData } = getEpisodeGroupingFromRow(
    row,
    rule?.grouping?.fields ?? [],
    dataView
  );

  if (groupingFields.length === 0) {
    return <>{EMPTY_VALUE}</>;
  }

  return (
    <AlertingEpisodeGroupingTags
      inline={!isDetails}
      fields={groupingFields}
      data={groupingData}
      dataView={dataView}
      data-test-subj="episodeGroupingCell"
    />
  );
};

interface EpisodeRuleCellDetailsProps {
  ruleName: React.ReactNode;
  groupingFields: readonly string[];
  groupingData: Record<string, unknown>;
  dataView?: DataView;
  breachQuery?: string;
}

const EpisodeRuleCellDetails = ({
  ruleName,
  groupingFields,
  groupingData,
  dataView,
  breachQuery,
}: EpisodeRuleCellDetailsProps) => {
  const { euiTheme } = useEuiTheme();
  const hasBreachQuery = Boolean(breachQuery?.trim());

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      responsive={false}
      css={css`
        font-family: ${euiTheme.font.family};
        min-inline-size: 0;
      `}
      data-test-subj="episodeRuleCellDetails"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <span data-test-subj="episodeRuleCell">{ruleName}</span>
        </EuiText>
      </EuiFlexItem>
      {groupingFields.length > 0 && (
        <EuiFlexItem grow={false}>
          <AlertingEpisodeGroupingTags
            fields={groupingFields}
            data={groupingData}
            dataView={dataView}
            data-test-subj="episodeRuleCellGroupingTags"
          />
        </EuiFlexItem>
      )}
      {hasBreachQuery && breachQuery && (
        <EuiFlexItem grow={false} css={{ minInlineSize: 0 }}>
          <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                <strong>{i18n.RULE_CELL_DETAILS_QUERY_LABEL}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ minInlineSize: 0 }}>
              <EuiCodeBlock
                language="esql"
                fontSize="s"
                paddingSize="s"
                isCopyable
                overflowHeight={200}
                data-test-subj="episodeRuleCellBreachQuery"
              >
                {breachQuery}
              </EuiCodeBlock>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

export interface EpisodeRuleCellProps extends CellRendererProps {
  rulesCache: Record<string, Rule>;
  isLoadingRules: boolean;
  /** Builds the href of the rule details page for a rule id. Omit when there is no details route. */
  getRuleDetailsHref: (ruleId: string, isSourceRule?: boolean) => string | undefined;
  /**
   * Called when the rule name is clicked, for hosts that show the rule somewhere on the page
   * instead of navigating to it. Modified and non-left clicks still follow the link.
   */
  onRuleNameClick?: (ruleId: string, sourceRuleInfo?: { category?: string }) => void;
  /** Source data views keyed by rule id, used to format grouping values in the expanded cell view. */
  sourceDataViewsByRule?: Map<string, DataView>;
}

const getFallbackRuleDisplayName = (row: CellRendererProps['row']): string | undefined => {
  const rawEventRuleName = row.flattened['rule.name'];
  const eventRuleName =
    typeof rawEventRuleName === 'string' && rawEventRuleName.length > 0
      ? rawEventRuleName
      : undefined;
  const alertData = parseEpisodeDataJson(row.flattened.episode_data);
  const dataRuleName =
    typeof alertData.rule_name === 'string' && alertData.rule_name.length > 0
      ? alertData.rule_name
      : undefined;
  return dataRuleName ?? eventRuleName;
};

export const getAlertRuleCopyValue = (
  row: CellRendererProps['row'],
  columnId: string,
  rulesCache: Record<string, Rule>
): string | undefined => {
  const rawRuleId = row.flattened[columnId];
  const ruleId = typeof rawRuleId === 'string' ? rawRuleId : undefined;
  const rule = ruleId && Object.hasOwn(rulesCache, ruleId) ? rulesCache[ruleId] : undefined;
  return rule?.metadata.name || getFallbackRuleDisplayName(row) || ruleId || undefined;
};

/**
 * Rule name in the table cell, and rule name + grouping + breach query in the expanded cell view
 * (`isDetails`). Grouping values live in their own column, see `EpisodeGroupingCell`.
 */
export const EpisodeRuleCell = ({
  row,
  columnId,
  isDetails,
  closePopover,
  rulesCache,
  isLoadingRules,
  getRuleDetailsHref,
  onRuleNameClick,
  sourceDataViewsByRule,
}: EpisodeRuleCellProps) => {
  const { euiTheme } = useEuiTheme();

  const ruleId = row.flattened[columnId] as string | undefined;
  const rule = ruleId ? rulesCache[ruleId] : undefined;

  const nameCss = css`
    font-weight: ${euiTheme.font.weight.semiBold};
  `;

  if (isLoadingRules && !rule) {
    return <EuiSkeletonText />;
  }

  if (!rule || !ruleId) {
    const displayName = getFallbackRuleDisplayName(row);

    if (displayName) {
      const displayNameNode = <span css={nameCss}>{displayName}</span>;
      if (isDetails) {
        const { groupingFields, groupingData } = getEpisodeGroupingFromRow(row);
        return (
          <EpisodeRuleCellDetails
            ruleName={displayNameNode}
            groupingFields={groupingFields}
            groupingData={groupingData}
          />
        );
      }

      return <span data-test-subj="episodeRuleCell">{displayNameNode}</span>;
    }

    if (!ruleId) {
      return <span>{i18n.RULE_CELL_EMPTY_RULE}</span>;
    }

    const missingRuleNode = (
      <span
        css={css`
          display: inline-flex;
          align-items: center;
          block-size: 1lh;
          vertical-align: top;
          gap: ${euiTheme.size.xs};
          max-inline-size: 100%;
          color: ${euiTheme.colors.textSubdued};
        `}
        data-test-subj="episodeRuleCellMissingRule"
      >
        <EuiToolTip content={i18n.RULE_CELL_MISSING_RULE_TOOLTIP}>
          <span
            tabIndex={0}
            css={css`
              display: inline-flex;
              align-items: center;
              gap: ${euiTheme.size.xs};
              min-inline-size: 0;
            `}
          >
            <EuiIcon type="linkSlash" size="s" aria-hidden={true} />
            <span
              css={css`
                overflow: hidden;
                white-space: nowrap;
                text-overflow: ellipsis;
              `}
            >
              {i18n.RULE_CELL_MISSING_RULE_LABEL}
            </span>
          </span>
        </EuiToolTip>
        <EuiCopy
          textToCopy={ruleId}
          beforeMessage={i18n.getRuleCellCopyRuleIdTooltip(ruleId)}
          afterMessage={i18n.RULE_CELL_RULE_ID_COPIED}
        >
          {(copy) => (
            // eslint-disable-next-line @elastic/eui/require-href-for-link
            <EuiLink color="subdued" onClick={copy} data-test-subj="episodeRuleCellCopyRuleId">
              <EuiCode
                css={css`
                  display: inline-flex;
                  align-items: center;
                  padding-block: 0;
                  padding-inline: ${euiTheme.size.xs};
                  line-height: ${euiTheme.size.base};
                  font-weight: ${euiTheme.font.weight.regular};
                  color: ${euiTheme.colors.textSubdued};
                `}
              >
                {ruleId.slice(0, SHORT_RULE_ID_LENGTH)}
              </EuiCode>
            </EuiLink>
          )}
        </EuiCopy>
      </span>
    );

    if (isDetails) {
      const { groupingFields, groupingData } = getEpisodeGroupingFromRow(row);
      if (groupingFields.length > 0) {
        return (
          <EpisodeRuleCellDetails
            ruleName={missingRuleNode}
            groupingFields={groupingFields}
            groupingData={groupingData}
          />
        );
      }
    }

    return missingRuleNode;
  }

  const episode = row.flattened as unknown as AlertEpisode;
  // `source_id` means the row came from a source fetch, not that the rule is classic. Mixed
  // rows (classic alert, native v2 rule) keep the v2 href and flyout.
  const sourceRuleInfo =
    isSourceEpisode(episode) && !isNativeV2Rule(rule)
      ? { category: episode.rule_category }
      : undefined;
  // The href stays on the link either way, so opening the rule page in a new tab keeps working.
  const detailsHref = getRuleDetailsHref(ruleId, !!sourceRuleInfo) || undefined;
  const nameLinkProps = onRuleNameClick
    ? getRouterLinkProps({
        href: detailsHref,
        onClick: () => {
          if (isDetails) {
            closePopover();
          }
          onRuleNameClick(ruleId, sourceRuleInfo);
        },
      })
    : { href: detailsHref };

  const ruleNameLink = (
    // eslint-disable-next-line @elastic/eui/require-href-for-link -- source rules may have no details route
    <EuiLink {...nameLinkProps} css={nameCss} data-test-subj="episodeRuleCellNameLink">
      {rule.metadata.name}
    </EuiLink>
  );

  if (isDetails) {
    const dataView = sourceDataViewsByRule?.get(ruleId);
    const { groupingFields, groupingData } = getEpisodeGroupingFromRow(
      row,
      rule.grouping?.fields ?? [],
      dataView
    );
    const breachQuery = rule.query ? getBreachEsqlQuery(rule.query) : undefined;

    return (
      <EpisodeRuleCellDetails
        ruleName={ruleNameLink}
        groupingFields={groupingFields}
        groupingData={groupingData}
        dataView={dataView}
        breachQuery={breachQuery}
      />
    );
  }

  return <span data-test-subj="episodeRuleCell">{ruleNameLink}</span>;
};
