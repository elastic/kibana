/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiFilterButton,
  EuiFilterGroup,
  EuiIcon,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelectable,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import type { KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { CONFIDENCE_LEVELS, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import { ConfidenceMeter } from './confidence_indicator';
import { sortOptions } from './facets';
import { useSourceResolver } from './sources';

/** The same width as the Investigations page filters, so no popover stretches across the page. */
export const FILTER_POPOVER_WIDTH = 280;
const LIST_HEIGHT = 320;
/** Lists longer than this get a search box. */
const SEARCHABLE_FROM = 8;

export const ALL_TEAMS = '__all__';

interface FacetFilterProps<Value extends string> {
  label: React.ReactNode;
  ariaLabel: string;
  options: Value[];
  selected: string[];
  counts: Map<string, number>;
  getLabel: (value: Value) => string;
  getPrepend?: (value: Value) => React.ReactNode;
  single?: boolean;
  /** Shown on the button when something is picked; defaults to the number picked. */
  activeCount?: number;
  onChange: (selected: Value[]) => void;
  testSubject: string;
}

/**
 * One filter button with its own popover, like the filters on the Investigations page: a fixed
 * width list with counts. Counts are faceted, so options that would give nothing are dimmed and last.
 */
export const FacetFilter = <Value extends string>({
  label,
  ariaLabel,
  options,
  selected,
  counts,
  getLabel,
  getPrepend,
  single = false,
  activeCount,
  onChange,
  testSubject,
}: FacetFilterProps<Value>) => {
  const [isOpen, setIsOpen] = useState(false);
  const ordered = sortOptions(options, counts);
  const selectable: Array<EuiSelectableOption<{ value: Value }>> = ordered.map((value) => {
    const count = counts.get(value) ?? 0;
    return {
      key: value,
      value,
      label: getLabel(value),
      checked: selected.includes(value) ? 'on' : undefined,
      prepend: getPrepend?.(value),
      append: (
        <EuiNotificationBadge color="subdued" size="s">
          {count}
        </EuiNotificationBadge>
      ),
      className:
        count === 0
          ? css`
              opacity: 0.5;
            `
          : undefined,
      'data-test-subj': `${testSubject}Option-${value}`,
    };
  });
  const picked = activeCount ?? selected.length;
  return (
    <EuiPopover
      aria-label={ariaLabel}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          isSelected={isOpen}
          hasActiveFilters={picked > 0}
          numActiveFilters={picked > 0 && !single ? picked : undefined}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={`${testSubject}Button`}
        >
          {label}
        </EuiFilterButton>
      }
    >
      <EuiSelectable<{ value: Value }>
        aria-label={ariaLabel}
        options={selectable}
        singleSelection={single ? 'always' : false}
        {...(options.length > SEARCHABLE_FROM
          ? {
              searchable: true as const,
              searchProps: { compressed: true, 'data-test-subj': `${testSubject}Search` },
            }
          : {})}
        onChange={(next) => {
          const values = next.filter(({ checked }) => checked === 'on').map(({ value }) => value);
          onChange(values);
          if (single) {
            setIsOpen(false);
          }
        }}
        listProps={{ isVirtualized: false, bordered: false, rowHeight: 32 }}
      >
        {(list, search) => (
          <div
            data-test-subj={`${testSubject}Panel`}
            style={{ width: FILTER_POPOVER_WIDTH }}
            className={css`
              max-block-size: ${LIST_HEIGHT + 48}px;
              display: flex;
              flex-direction: column;
            `}
          >
            {search ? (
              <div
                className={css`
                  padding: 8px;
                `}
              >
                {search}
              </div>
            ) : null}
            <div
              className={css`
                max-block-size: ${LIST_HEIGHT}px;
                overflow-y: auto;
              `}
            >
              {list}
            </div>
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};

interface WikiFiltersProps {
  teams: Team[];
  team?: string;
  kinds: KnowledgeNodeKind[];
  levels: ConfidenceLevel[];
  sources: string[];
  services: string[];
  serviceOptions: string[];
  serviceCounts: Map<string, number>;
  onServicesChange: (services: string[]) => void;
  kindOptions: KnowledgeNodeKind[];
  sourceOptions: string[];
  teamCounts: Map<string, number>;
  kindCounts: Map<string, number>;
  levelCounts: Map<string, number>;
  sourceCounts: Map<string, number>;
  allTeamsCount: number;
  onTeamChange: (team: string | undefined) => void;
  onKindsChange: (kinds: KnowledgeNodeKind[]) => void;
  onLevelsChange: (levels: ConfidenceLevel[]) => void;
  onSourcesChange: (sources: string[]) => void;
}

/** Team, Type, Confidence and Source, each its own compact popover, side by side. */
export const WikiFilters = ({
  teams,
  team,
  kinds,
  levels,
  sources,
  services,
  serviceOptions,
  serviceCounts,
  onServicesChange,
  kindOptions,
  sourceOptions,
  teamCounts,
  kindCounts,
  levelCounts,
  sourceCounts,
  allTeamsCount,
  onTeamChange,
  onKindsChange,
  onLevelsChange,
  onSourcesChange,
}: WikiFiltersProps) => {
  const colors = useKindColors();
  const resolve = useSourceResolver();
  const names = new Map(teams.map((candidate) => [candidate.slug, candidate.name]));
  const allTeams = i18n.translate('xpack.nightshift.knowledge.team.all', {
    defaultMessage: 'All teams',
  });
  return (
    <EuiFilterGroup compressed>
      <FacetFilter<string>
        label={
          <>
            <EuiIcon type="users" size="s" aria-hidden />{' '}
            {i18n.translate('xpack.nightshift.knowledge.team.label', {
              defaultMessage: 'Knowledge for: {team}',
              values: { team: team ? (names.get(team) ?? team) : allTeams },
            })}
          </>
        }
        ariaLabel={i18n.translate('xpack.nightshift.knowledge.team.legend', {
          defaultMessage: 'Team',
        })}
        options={[ALL_TEAMS, ...teams.map((candidate) => candidate.slug)]}
        selected={[team ?? ALL_TEAMS]}
        counts={new Map([...teamCounts, [ALL_TEAMS, allTeamsCount]])}
        getLabel={(slug) => (slug === ALL_TEAMS ? allTeams : (names.get(slug) ?? slug))}
        single
        activeCount={team ? 1 : 0}
        onChange={([slug]) => onTeamChange(slug === ALL_TEAMS || !slug ? undefined : slug)}
        testSubject="nightshiftKnowledgeTeam"
      />
      <FacetFilter<string>
        label={i18n.translate('xpack.nightshift.knowledge.filters.service', {
          defaultMessage: 'Service',
        })}
        ariaLabel={i18n.translate('xpack.nightshift.knowledge.filters.service', {
          defaultMessage: 'Service',
        })}
        options={serviceOptions}
        selected={services}
        counts={serviceCounts}
        getLabel={(service) => service}
        getPrepend={() => <EuiIcon type={KIND_ICONS.service} color={colors.service} aria-hidden />}
        onChange={onServicesChange}
        testSubject="nightshiftKnowledgeService"
      />
      <FacetFilter<KnowledgeNodeKind>
        label={i18n.translate('xpack.nightshift.knowledge.filters.type', {
          defaultMessage: 'Type',
        })}
        ariaLabel={i18n.translate('xpack.nightshift.knowledge.filters.type', {
          defaultMessage: 'Type',
        })}
        options={kindOptions}
        selected={kinds}
        counts={kindCounts}
        getLabel={getKindLabel}
        getPrepend={(kind) => <EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />}
        onChange={onKindsChange}
        testSubject="nightshiftKnowledgeType"
      />
      <FacetFilter<ConfidenceLevel>
        label={i18n.translate('xpack.nightshift.knowledge.filters.confidence', {
          defaultMessage: 'Confidence',
        })}
        ariaLabel={i18n.translate('xpack.nightshift.knowledge.filters.confidence', {
          defaultMessage: 'Confidence',
        })}
        options={[...CONFIDENCE_LEVELS]}
        selected={levels}
        counts={levelCounts}
        getLabel={getConfidenceLabel}
        getPrepend={(level) => <ConfidenceMeter level={level} />}
        onChange={onLevelsChange}
        testSubject="nightshiftKnowledgeConfidence"
      />
      {sourceOptions.length > 0 ? (
        <FacetFilter<string>
          label={i18n.translate('xpack.nightshift.knowledge.filters.source', {
            defaultMessage: 'Source',
          })}
          ariaLabel={i18n.translate('xpack.nightshift.knowledge.filters.source', {
            defaultMessage: 'Source',
          })}
          options={sourceOptions}
          selected={sources}
          counts={sourceCounts}
          getLabel={(id) => resolve(id).name}
          getPrepend={(id) => <EuiIcon type={resolve(id).icon} aria-hidden />}
          onChange={onSourcesChange}
          testSubject="nightshiftKnowledgeSource"
        />
      ) : null}
    </EuiFilterGroup>
  );
};
