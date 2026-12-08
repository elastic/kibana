/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFlyout,
  EuiFlyoutBody,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { useHistory, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useTeams } from '../../../data/ownership/use_ownership';
import { useFetchInvestigationServices } from '../../../data/investigations/use_fetch_investigation_services';
import { useDecisionTrees } from '../decision_trees/use_decision_trees';
import { useWikiPages } from './use_wiki';
import { useAllMemoryPages } from './use_all_knowledge';
import {
  UNOWNED_CLUSTER,
  buildKnowledgeGraph,
  filterGraph,
  memoryNodeId,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
  treeNodeId,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { layoutKnowledgeGraph } from './graph_layout';
import { KnowledgeMap } from './knowledge_map';
import { useAskNightshift, useAskNightshiftMessage } from './use_ask_nightshift';
import { KnowledgeList } from './knowledge_list';
import { GroupedList } from './grouped_list';
import { GroupByControl } from './group_by_control';
import { GROUP_OPTIONS, stripDimension, type GroupBy } from './grouping';
import { EntryFlyout } from './entry_flyout';
import { KIND_ICONS, useKindColors } from './kind_style';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { CONFIDENCE_LEVELS, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import {
  FILTER_KEYS,
  buildFacetIndex,
  createFacets,
  MULTI_VALUED_KEYS,
  hasKnowledge,
  valuesOf,
  type Dimension,
  type FilterKey,
  type FilterValues,
  type MatchMode,
  type MatchModes,
} from './facets';
import {
  ConfidenceBar,
  FilterList,
  ShowEmptySwitch,
  type FilterOption,
  type FilterSection,
} from './filter_list';
import { StatsRow, type WikiStats } from './stats_row';
import { NodeHoverCard } from './node_hover_card';
import { OverviewStrip, type StripTile } from './overview_strip';
import { SearchPills } from './search_bar';
import { buildVocabulary } from './suggestions';
import { useSourceResolver } from './sources';
import { useInvestigationInfos } from './use_investigation_infos';

type WikiView = 'map' | 'list';

const MAP_HEIGHT = 640;

/** The URL keys that open one entry; only one is set at a time. */
const ARTICLE_KEYS = ['service', 'team', 'page', 'memory', 'tree'] as const;
const CLEAR_ARTICLE = Object.fromEntries(ARTICLE_KEYS.map((key) => [key, undefined])) as Record<
  (typeof ARTICLE_KEYS)[number],
  undefined
>;

/**
 * Where each filter lives in the URL. `team` and `service` open entries, so the Team and Service
 * filters have keys of their own.
 */
export const FILTER_URL_KEYS: Record<FilterKey, string> = {
  type: 'type',
  team: 'teamFilter',
  service: 'svc',
  owner: 'owner',
  source: 'source',
  investigation: 'investigation',
  confidence: 'confidence',
  status: 'status',
  tag: 'tag',
  title: 'title',
  text: 'q',
};

type UrlChanges = Record<string, string | string[] | undefined>;

const VIEW_OPTIONS = [
  {
    id: 'list',
    label: i18n.translate('xpack.nightshift.knowledge.view.list', { defaultMessage: 'View list' }),
    iconType: 'list',
    toolTipContent: i18n.translate('xpack.nightshift.knowledge.view.listTooltip', {
      defaultMessage: 'View list',
    }),
    'data-test-subj': 'nightshiftKnowledgeViewList',
  },
  {
    id: 'map',
    label: i18n.translate('xpack.nightshift.knowledge.view.map', { defaultMessage: 'View map' }),
    iconType: 'graphApp',
    toolTipContent: i18n.translate('xpack.nightshift.knowledge.view.mapTooltip', {
      defaultMessage: 'View map',
    }),
    'data-test-subj': 'nightshiftKnowledgeViewMap',
  },
];

/** The URL changes that open one entry. */
export const articleChanges = (node: KnowledgeNode): UrlChanges =>
  node.kind === 'team' && node.teamSlug
    ? { team: node.teamSlug }
    : node.kind === 'service'
      ? { service: node.service ?? node.label }
      : node.memoryId
        ? { memory: node.memoryId }
        : node.treeSymptom
          ? { tree: node.treeSymptom }
          : node.pageId
            ? { page: node.pageId }
            : {};

export const filtersFromParams = (params: URLSearchParams): FilterValues => {
  const filters: FilterValues = {};
  for (const key of FILTER_KEYS) {
    const values = params.getAll(FILTER_URL_KEYS[key]).filter((value) => value.length > 0);
    if (values.length > 0) {
      filters[key] = values;
    }
  }
  return filters;
};

/** `?match.source=all` asks for entries that have every selected source, not any of them. */
export const modesFromParams = (params: URLSearchParams): MatchModes => {
  const modes: MatchModes = {};
  for (const key of MULTI_VALUED_KEYS) {
    if (params.get(`match.${key}`) === 'all') {
      modes[key] = 'all';
    }
  }
  return modes;
};

const filterChanges = (filters: FilterValues): UrlChanges =>
  Object.fromEntries(FILTER_KEYS.map((key) => [FILTER_URL_KEYS[key], filters[key] ?? []]));

export function WikiTab() {
  const history = useHistory();
  const { search } = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const serviceParam = params.get('service') ?? undefined;
  const teamParam = params.get('team') ?? undefined;
  const pageParam = params.get('page') ?? undefined;
  const memoryParam = params.get('memory') ?? undefined;
  const treeParam = params.get('tree') ?? undefined;
  const selectedId = params.get('node') ?? undefined;
  const relatedTo = params.get('related') ?? undefined;
  const showEmpty = params.get('empty') === '1';
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const modes = useMemo(() => modesFromParams(params), [params]);
  const viewParam = params.get('view');
  // Old `?view=treemap` links fall back to the list.
  const view: WikiView = viewParam === 'map' ? 'map' : 'list';
  const groupParam = params.get('group');
  // Grouped by type unless asked otherwise; `?group=none` is the flat table.
  const group: GroupBy = (GROUP_OPTIONS as readonly string[]).includes(groupParam ?? '')
    ? (groupParam as GroupBy)
    : 'type';
  // The overview strip follows the list's grouping; a flat list shows it by type.
  const groupBy: Dimension = stripDimension(group);

  const [focusKey, setFocusKey] = useState(0);
  const [expandSignal, setExpandSignal] = useState<{ open: boolean; at: number }>();
  const [reveal, setReveal] = useState<{ value: string; at: number }>();
  const isNarrow = useIsNarrower(NARROW_WIDTH);
  // `auto` follows the flyout: the filters step aside to a rail while an entry is open, until the
  // person opens or closes them themselves.
  const [sidebarPref, setSidebarPref] = useState<'auto' | 'open' | 'closed'>('auto');
  const [isFilterFlyoutOpen, setIsFilterFlyoutOpen] = useState(false);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const fillHeight = useFillHeight(root);
  const scrollerHeight = useElementHeight(scroller);
  const colors = useKindColors();
  const { euiTheme } = useEuiTheme();
  const resolveSource = useSourceResolver();

  const { data, isLoading, isError } = useWikiPages();
  const { data: ownership } = useTeams();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const ask = useAskNightshift();
  const askMessage = useAskNightshiftMessage();

  const teams = useMemo(() => ownership?.teams ?? [], [ownership]);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const trees = useMemo(() => treeData?.trees ?? [], [treeData]);
  const graph = useMemo(
    () => buildKnowledgeGraph({ pages, teams, serviceCounts, memories, trees }),
    [pages, teams, serviceCounts, memories, trees]
  );
  const index = useMemo(() => buildFacetIndex(graph, teams), [graph, teams]);
  const facets = useMemo(
    () => createFacets(graph, index, filters, { related: relatedTo, showEmpty }, modes),
    [graph, index, filters, relatedTo, showEmpty, modes]
  );
  // Every entry in scope with no filter on, for "N of M entries match".
  const totalEntries = useMemo(
    () => createFacets(graph, index, {}, { related: relatedTo, showEmpty }).matching.length,
    [graph, index, relatedTo, showEmpty]
  );
  const results = facets.matching;
  const resultsGraph = useMemo(() => {
    const ids = new Set(results.map((node) => node.id));
    return filterGraph(graph, (node) => ids.has(node.id));
  }, [graph, results]);
  const layout = useMemo(() => layoutKnowledgeGraph(resultsGraph), [resultsGraph]);
  const investigationIds = useMemo(
    () => [...new Set(graph.nodes.flatMap((node) => node.foundIn ?? []))],
    [graph]
  );
  const { infos: investigationInfos, labelOf: investigationTitle } =
    useInvestigationInfos(investigationIds);
  const vocabulary = useMemo(
    () => buildVocabulary(graph, teams, (id) => resolveSource(id).name, investigationTitle),
    [graph, teams, resolveSource, investigationTitle]
  );

  /** Changes some URL keys and keeps the rest; every change is a history entry. */
  const navigate = useCallback(
    (changes: UrlChanges) => {
      const next = new URLSearchParams(search);
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key);
        for (const item of Array.isArray(value) ? value : value ? [value] : []) {
          next.append(key, item);
        }
      }
      history.push({ search: next.toString() });
    },
    [history, search]
  );
  const setFilters = useCallback((next: FilterValues) => navigate(filterChanges(next)), [navigate]);
  const setFilter = (key: FilterKey, values: string[]) => setFilters({ ...filters, [key]: values });
  const toggleFilter = (key: FilterKey, value: string) => {
    const current = filters[key] ?? [];
    setFilter(
      key,
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    );
  };

  const filterActions = useMemo(
    () => ({
      isActive: (key: FilterKey, value: string) => (filters[key] ?? []).includes(value),
      toggle: (key: FilterKey, value: string) => toggleFilter(key, value),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filters, search]
  );

  const openEntry = useCallback(
    (node: KnowledgeNode) =>
      navigate({
        ...CLEAR_ARTICLE,
        node: view === 'map' ? node.id : undefined,
        ...articleChanges(node),
      }),
    [navigate, view]
  );
  // The entries you came through inside the flyout, so "Back to …" steps back through them.
  const [trail, setTrail] = useState<string[]>([]);
  /** From the list or map: a fresh start. */
  const open = useCallback(
    (node: KnowledgeNode) => {
      setTrail([]);
      openEntry(node);
    },
    [openEntry]
  );
  const openFromMap = useCallback(
    (id: string) => {
      const node = graph.byId.get(id);
      if (node) {
        open(node);
        setFocusKey((key) => key + 1);
      }
    },
    [graph, open]
  );

  const articleNodeId = serviceParam
    ? serviceNodeId(serviceParam)
    : teamParam
      ? teamNodeId(teamParam)
      : memoryParam
        ? memoryNodeId(memoryParam)
        : treeParam
          ? treeNodeId(treeParam)
          : pageParam
            ? pageNodeId(pageParam)
            : undefined;

  if (isLoading) {
    return <EuiLoadingSpinner size="xl" data-test-subj="nightshiftWikiLoading" />;
  }

  if (isError) {
    return (
      <EuiEmptyPrompt
        iconType="alert"
        title={
          <h2>
            <FormattedMessage
              id="xpack.nightshift.knowledge.wiki.loadErrorTitle"
              defaultMessage="Could not load Wiki"
            />
          </h2>
        }
      />
    );
  }

  const selected = selectedId ? graph.byId.get(selectedId) : undefined;
  const relatedNode = relatedTo ? graph.byId.get(relatedTo) : undefined;
  // A link to a service the wiki has never written about still opens an entry for it.
  const articleNode: KnowledgeNode | undefined = articleNodeId
    ? (graph.byId.get(articleNodeId) ??
      graph.nodes.find((node) => node.pageId !== undefined && node.pageId === pageParam) ??
      (serviceParam
        ? {
            id: articleNodeId,
            kind: 'service',
            label: serviceParam,
            service: serviceParam,
            certainty: 'unconfirmed',
            cluster: UNOWNED_CLUSTER,
            investigations: 0,
          }
        : undefined))
    : undefined;

  // Counts for the dropdowns and the strip, each within the other filters.
  const kindOptions = [...new Set(graph.nodes.map((node) => node.kind))];
  const serviceOptions = [
    ...new Set(
      graph.nodes
        .filter((node) => node.kind === 'service' && (showEmpty || hasKnowledge(graph, node)))
        .map((node) => node.service ?? node.label)
    ),
  ];
  const sourceOptions = [...new Set(graph.nodes.flatMap((node) => node.sources ?? []))];
  // Newest first, so the investigations people are working on are on top.
  const investigationOptions = [...investigationIds].sort((a, b) =>
    (investigationInfos.get(b)?.createdAt ?? '').localeCompare(
      investigationInfos.get(a)?.createdAt ?? ''
    )
  );
  const severityColor = (severity?: string): string | undefined =>
    severity === 'critical' || severity === 'high'
      ? euiTheme.colors.danger
      : severity === 'medium'
        ? euiTheme.colors.warning
        : severity === 'low'
          ? euiTheme.colors.primary
          : euiTheme.colors.mediumShade;

  const labelOf = (key: FilterKey, value: string): string => {
    switch (key) {
      case 'type':
        return getKindSingularLabel(value as KnowledgeNodeKind);
      case 'team':
      case 'owner':
        return teams.find((team) => team.slug === value)?.name ?? value;
      case 'confidence':
        return CONFIDENCE_LEVELS.includes(value as ConfidenceLevel)
          ? getConfidenceLabel(value as ConfidenceLevel)
          : value;
      case 'source':
        return resolveSource(value).name;
      case 'investigation':
        return investigationTitle(value);
      default:
        return value;
    }
  };
  const iconOf = (key: FilterKey, value: string): { icon?: IconType; color?: string } => {
    switch (key) {
      case 'type':
        return value in KIND_ICONS
          ? {
              icon: KIND_ICONS[value as KnowledgeNodeKind],
              color: colors[value as KnowledgeNodeKind],
            }
          : {};
      case 'team':
      case 'owner':
        return { icon: KIND_ICONS.team, color: colors.team };
      case 'service':
        return { icon: KIND_ICONS.service, color: colors.service };
      case 'source':
        return { icon: resolveSource(value).icon };
      case 'investigation':
        return { icon: 'dot', color: severityColor(investigationInfos.get(value)?.severity) };
      case 'text':
      case 'title':
        return { icon: 'search' };
      default:
        return {};
    }
  };

  // The same drill-down counts as the filter panel: how sure we are about what is on screen.
  const levelTotals = facets.matching.reduce(
    (totals, node) => {
      totals[index.levelOf.get(node.id) ?? 'low'] += 1;
      return totals;
    },
    { high: 0, medium: 0, low: 0 }
  );
  const stats: WikiStats = {
    entries: facets.matching.length,
    levels: levelTotals,
  };
  const levels = (filters.confidence ?? []) as ConfidenceLevel[];
  const describeGroup = (value: string) => {
    const dimension = group === 'none' ? 'type' : group;
    const icon = iconOf(dimension, value);
    return {
      label:
        dimension === 'type' ? getKindLabel(value as KnowledgeNodeKind) : labelOf(dimension, value),
      icon: icon.icon,
      iconColor: icon.color,
    };
  };

  const optionsFor = (key: Dimension, values: string[]): FilterOption[] => {
    const counts = facets.countsFor(key);
    return values.map((value) => {
      const icon = iconOf(key, value);
      return {
        value,
        label: key === 'type' ? getKindLabel(value as KnowledgeNodeKind) : labelOf(key, value),
        icon: icon.icon,
        iconColor: icon.color,
        count: counts.get(value) ?? 0,
        hint:
          key === 'investigation'
            ? (investigationInfos.get(value)?.createdAt ?? undefined)
            : undefined,
      };
    });
  };
  const section = (
    id: Dimension,
    title: string,
    values: string[],
    extra?: Partial<FilterSection>
  ) => ({
    id,
    title,
    options: optionsFor(id, values),
    selected: filters[id] ?? [],
    onToggle: (value: string) => toggleFilter(id, value),
    onClear: () => setFilter(id, []),
    ...(MULTI_VALUED_KEYS.includes(id)
      ? {
          match: {
            mode: modes[id] ?? 'any',
            onChange: (mode: MatchMode) =>
              navigate({ [`match.${id}`]: mode === 'all' ? 'all' : undefined }),
          },
        }
      : {}),
    ...extra,
  });
  const sections: FilterSection[] = [
    section(
      'type',
      i18n.translate('xpack.nightshift.knowledge.filters.type', { defaultMessage: 'Type' }),
      kindOptions
    ),
    section(
      'team',
      i18n.translate('xpack.nightshift.knowledge.filters.team', { defaultMessage: 'Team' }),
      teams.map((team) => team.slug)
    ),
    section(
      'service',
      i18n.translate('xpack.nightshift.knowledge.filters.service', { defaultMessage: 'Service' }),
      serviceOptions,
      {
        footer: (
          <ShowEmptySwitch
            checked={showEmpty}
            onChange={(show) => navigate({ empty: show ? '1' : undefined })}
          />
        ),
      }
    ),
    section(
      'confidence',
      i18n.translate('xpack.nightshift.knowledge.filters.confidence', {
        defaultMessage: 'Confidence',
      }),
      [...CONFIDENCE_LEVELS],
      {
        headerExtra: (
          <ConfidenceBar
            breakdown={levelTotals}
            height={4}
            testSubj="nightshiftKnowledgeConfidenceBar"
          />
        ),
      }
    ),
    ...(investigationOptions.length > 0
      ? [
          section(
            'investigation',
            i18n.translate('xpack.nightshift.knowledge.filters.investigation', {
              defaultMessage: 'Investigation',
            }),
            investigationOptions,
            { fixedOrder: true }
          ),
        ]
      : []),
    ...(sourceOptions.length > 0
      ? [
          section(
            'source',
            i18n.translate('xpack.nightshift.knowledge.filters.source', {
              defaultMessage: 'Source',
            }),
            sourceOptions
          ),
        ]
      : []),
  ];
  const stripBreakdown = facets.breakdownFor(groupBy);
  const stripValues: Record<Dimension, string[]> = {
    type: kindOptions,
    team: teams.map((team) => team.slug),
    service: serviceOptions,
    confidence: [...CONFIDENCE_LEVELS],
    source: sourceOptions,
    investigation: investigationOptions,
  };
  const stripTiles: StripTile[] = stripValues[groupBy].map((value) => {
    const icon = iconOf(groupBy, value);
    const entries = results
      .filter((node) => valuesOf(index, node, groupBy).includes(value))
      .slice(0, 3)
      .map((node) => node.label);
    return {
      value,
      label:
        groupBy === 'type' ? getKindLabel(value as KnowledgeNodeKind) : labelOf(groupBy, value),
      icon: icon.icon,
      color: groupBy === 'type' ? colors[value as KnowledgeNodeKind] : undefined,
      breakdown: stripBreakdown.get(value) ?? { count: 0, high: 0, medium: 0, low: 0 },
      top: entries,
    };
  });
  const labelOfDimension = (dimension: Dimension) =>
    ({
      type: i18n.translate('xpack.nightshift.knowledge.overview.dim.type', {
        defaultMessage: 'Type',
      }),
      team: i18n.translate('xpack.nightshift.knowledge.overview.dim.team', {
        defaultMessage: 'Team',
      }),
      service: i18n.translate('xpack.nightshift.knowledge.overview.dim.service', {
        defaultMessage: 'Service',
      }),
      confidence: i18n.translate('xpack.nightshift.knowledge.overview.dim.confidence', {
        defaultMessage: 'Confidence',
      }),
      source: i18n.translate('xpack.nightshift.knowledge.overview.dim.source', {
        defaultMessage: 'Source',
      }),
      investigation: i18n.translate('xpack.nightshift.knowledge.overview.dim.investigation', {
        defaultMessage: 'Investigation',
      }),
    })[dimension];
  const activeFilters = sections.reduce((total, item) => total + item.selected.length, 0);
  const clearAll = () =>
    navigate({
      ...filterChanges({
        ...filters,
        type: [],
        team: [],
        service: [],
        confidence: [],
        source: [],
        investigation: [],
      }),
      ...Object.fromEntries(MULTI_VALUED_KEYS.map((key) => [`match.${key}`, undefined])),
    });
  const panelSummary = { matching: facets.matching.length, total: totalEntries };
  const filterList = (
    <FilterList sections={sections} onClearAll={clearAll} summary={panelSummary} />
  );

  const isEntryOpen = articleNodeId !== undefined;
  const sidebarOpen =
    sidebarPref === 'open' ? true : sidebarPref === 'closed' ? false : !isEntryOpen;
  const showSidebar = !isNarrow && sidebarOpen;
  const showRail = !isNarrow && !sidebarOpen;
  const filtersButton = (
    <EuiButton
      size="s"
      color="text"
      iconType="filter"
      onClick={() => (isNarrow ? setIsFilterFlyoutOpen(true) : setSidebarPref('open'))}
      data-test-subj="nightshiftKnowledgeFiltersButton"
    >
      {i18n.translate('xpack.nightshift.knowledge.filters.button', {
        defaultMessage: 'Filters ({count})',
        values: { count: activeFilters },
      })}
    </EuiButton>
  );

  return (
    <div
      ref={setRoot}
      data-test-subj="nightshiftWikiTab"
      className={css`
        display: flex;
        flex-direction: column;
        block-size: ${fillHeight ? `${fillHeight}px` : 'auto'};
        min-block-size: 0;
      `}
    >
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        className={css`
          flex: none;
        `}
      >
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <SearchPills
            filters={filters}
            vocabulary={vocabulary}
            countWith={facets.countWith}
            labelOf={labelOf}
            iconOf={iconOf}
            onChange={setFilters}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            isIconOnly
            buttonSize="m"
            legend={i18n.translate('xpack.nightshift.knowledge.view.legend', {
              defaultMessage: 'Wiki view',
            })}
            idSelected={view}
            options={VIEW_OPTIONS}
            onChange={(id) => navigate({ view: id === 'map' ? id : undefined })}
            data-test-subj="nightshiftKnowledgeView"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {relatedNode ? (
        <>
          <EuiSpacer size="s" />
          <EuiBadge
            color="primary"
            iconType="cross"
            iconSide="right"
            iconOnClick={() => navigate({ related: undefined })}
            iconOnClickAriaLabel={i18n.translate('xpack.nightshift.knowledge.related.remove', {
              defaultMessage: 'Stop showing only what relates to {title}',
              values: { title: relatedNode.label },
            })}
            data-test-subj="nightshiftKnowledgeRelatedChip"
          >
            {i18n.translate('xpack.nightshift.knowledge.related.chip', {
              defaultMessage: 'Related to: {title}',
              values: { title: relatedNode.label },
            })}
          </EuiBadge>
        </>
      ) : null}
      <EuiSpacer size="s" />
      <div
        className={css`
          flex: none;
        `}
      >
        <StatsRow
          stats={stats}
          selectedLevels={levels}
          onToggleLevel={(level) => toggleFilter('confidence', level)}
        />
      </div>
      <EuiSpacer size="s" />
      <EuiFlexGroup
        gutterSize="m"
        alignItems="stretch"
        responsive={false}
        className={css`
          flex: 1 1 0;
          min-block-size: 0;
        `}
      >
        {showSidebar ? (
          <EuiFlexItem
            grow={false}
            className={css`
              inline-size: ${SIDEBAR_WIDTH}px;
              min-block-size: 0;
            `}
          >
            <EuiPanel
              hasBorder
              hasShadow={false}
              paddingSize="m"
              data-test-subj="nightshiftKnowledgeSidebar"
              className={css`
                block-size: 100%;
                display: flex;
                flex-direction: column;
                overflow: hidden;
              `}
            >
              <FilterList
                sections={sections}
                onClearAll={clearAll}
                summary={panelSummary}
                headerAction={
                  <EuiButtonIcon
                    iconType="chevronDoubleLeft"
                    size="xs"
                    color="text"
                    aria-label={i18n.translate('xpack.nightshift.knowledge.filters.collapse', {
                      defaultMessage: 'Hide filters',
                    })}
                    onClick={() => setSidebarPref('closed')}
                    data-test-subj="nightshiftKnowledgeSidebarCollapse"
                  />
                }
              />
            </EuiPanel>
          </EuiFlexItem>
        ) : null}
        {showRail ? (
          <EuiFlexItem
            grow={false}
            className={css`
              inline-size: 44px;
            `}
          >
            <EuiPanel
              hasBorder
              hasShadow={false}
              paddingSize="xs"
              data-test-subj="nightshiftKnowledgeRail"
              className={css`
                block-size: 100%;
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 8px;
              `}
            >
              <EuiToolTip
                content={i18n.translate('xpack.nightshift.knowledge.filters.show', {
                  defaultMessage: 'Show filters',
                })}
                position="right"
              >
                <EuiButtonIcon
                  iconType="filter"
                  size="s"
                  color="text"
                  aria-label={i18n.translate('xpack.nightshift.knowledge.filters.show', {
                    defaultMessage: 'Show filters',
                  })}
                  onClick={() => setSidebarPref('open')}
                  data-test-subj="nightshiftKnowledgeRailExpand"
                />
              </EuiToolTip>
              {activeFilters > 0 ? (
                <EuiNotificationBadge data-test-subj="nightshiftKnowledgeRailCount">
                  {activeFilters}
                </EuiNotificationBadge>
              ) : null}
              <EuiButtonIcon
                iconType="chevronDoubleRight"
                size="xs"
                color="text"
                aria-label={i18n.translate('xpack.nightshift.knowledge.filters.expand', {
                  defaultMessage: 'Expand filters',
                })}
                onClick={() => setSidebarPref('open')}
              />
            </EuiPanel>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          className={css`
            min-width: 0;
            min-block-size: 0;
          `}
        >
          <EuiPanel
            hasBorder
            hasShadow={false}
            paddingSize="s"
            data-test-subj="nightshiftKnowledgeContent"
            className={css`
              block-size: 100%;
              display: flex;
              flex-direction: column;
              overflow: hidden;
            `}
          >
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              responsive={false}
              className={css`
                flex: none;
              `}
            >
              {isNarrow ? <EuiFlexItem grow={false}>{filtersButton}</EuiFlexItem> : null}
              <EuiFlexItem />
              {view === 'list' ? (
                <>
                  {group !== 'none' ? (
                    <>
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="xs"
                          onClick={() => setExpandSignal({ open: true, at: Date.now() })}
                          data-test-subj="nightshiftKnowledgeExpandAll"
                        >
                          {i18n.translate('xpack.nightshift.knowledge.group.expandAll', {
                            defaultMessage: 'Expand all',
                          })}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="xs"
                          onClick={() => setExpandSignal({ open: false, at: Date.now() })}
                          data-test-subj="nightshiftKnowledgeCollapseAll"
                        >
                          {i18n.translate('xpack.nightshift.knowledge.group.collapseAll', {
                            defaultMessage: 'Collapse all',
                          })}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                    </>
                  ) : null}
                  <EuiFlexItem grow={false}>
                    <GroupByControl group={group} />
                  </EuiFlexItem>
                </>
              ) : null}
            </EuiFlexGroup>
            <div
              ref={setScroller}
              data-test-subj="nightshiftKnowledgeScroll"
              className={css`
                flex: 1 1 0;
                min-block-size: 0;
                overflow-y: auto;
                margin-block-start: 8px;
              `}
            >
              {view === 'map' ? (
                <KnowledgeMap
                  // A new set of results is a new picture: fit it again from scratch.
                  key={`${JSON.stringify(filters)}|${relatedTo ?? ''}|${showEmpty}`}
                  graph={resultsGraph}
                  layout={layout}
                  hidden={EMPTY}
                  selectedId={articleNode?.id ?? selected?.id}
                  focusKey={focusKey}
                  onSelect={(id) => (id ? openFromMap(id) : undefined)}
                  renderHoverCard={(node) => <NodeHoverCard graph={graph} node={node} />}
                  height={Math.max(320, (scrollerHeight ?? MAP_HEIGHT) - 4)}
                />
              ) : null}
              {view === 'list' ? (
                <OverviewStrip
                  dimension={groupBy}
                  dimensionLabel={labelOfDimension(groupBy)}
                  tiles={stripTiles}
                  selected={filters[groupBy] ?? []}
                  total={facets.matching.length}
                  onToggle={(value) => {
                    // Adding a tile's filter also opens its group in the list below.
                    if (group === groupBy && !(filters[groupBy] ?? []).includes(value)) {
                      setReveal({ value, at: Date.now() });
                    }
                    toggleFilter(groupBy, value);
                  }}
                />
              ) : null}
              {view === 'map' ? null : group !== 'none' ? (
                <GroupedList
                  graph={graph}
                  nodes={results}
                  onOpen={open}
                  onFilterInvestigation={(id) => toggleFilter('investigation', id)}
                  reveal={reveal}
                  dimension={group}
                  index={index}
                  describe={describeGroup}
                  expandSignal={expandSignal}
                />
              ) : (
                <KnowledgeList
                  graph={graph}
                  nodes={results}
                  onOpen={open}
                  onFilterInvestigation={(id) => toggleFilter('investigation', id)}
                />
              )}
            </div>
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
      {isNarrow && isFilterFlyoutOpen ? (
        <EuiFlyout
          side="left"
          size="s"
          ownFocus
          onClose={() => setIsFilterFlyoutOpen(false)}
          aria-label={i18n.translate('xpack.nightshift.knowledge.filters.title', {
            defaultMessage: 'Filters',
          })}
          data-test-subj="nightshiftKnowledgeFilterFlyout"
        >
          <EuiFlyoutBody>
            <div
              className={css`
                block-size: 100%;
              `}
            >
              {filterList}
            </div>
          </EuiFlyoutBody>
        </EuiFlyout>
      ) : null}
      {articleNodeId !== undefined ? (
        <EntryFlyout
          graph={graph}
          node={articleNode}
          onClose={() => {
            setTrail([]);
            navigate({ ...CLEAR_ARTICLE, node: undefined });
          }}
          onOpen={(node) => {
            // A link inside the flyout swaps its content and remembers where you were.
            if (articleNode) {
              setTrail((current) => [...current, articleNode.id]);
            }
            openEntry(node);
          }}
          backTo={trail.length > 0 ? graph.byId.get(trail[trail.length - 1]) : undefined}
          onBack={() => {
            const previous = graph.byId.get(trail[trail.length - 1]);
            setTrail((current) => current.slice(0, -1));
            if (previous) {
              openEntry(previous);
            }
          }}
          onAsk={ask}
          onAskMessage={askMessage}
          filters={filterActions}
          onFilterType={(kind) => toggleFilter('type', kind)}
          onShowInList={(node) => navigate({ related: node.id, view: undefined })}
        />
      ) : null}
    </div>
  );
}

const EMPTY = new Set<string>();

/** Below this width the filter list moves into a flyout so the content keeps its width. */
export const NARROW_WIDTH = 1280;
const SIDEBAR_WIDTH = 260;

/**
 * The height left between the top of an element and the bottom of the window, so the wiki fills
 * the screen and only its own panels scroll; the page behind it does not.
 */
export const useFillHeight = (
  element: HTMLElement | null,
  bottomGap = 16,
  minimum = 480
): number | undefined => {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (!element) {
      return;
    }
    const measure = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(minimum, window.innerHeight - top - bottomGap));
    };
    measure();
    window.addEventListener('resize', measure);
    // The layout above the wiki settles after load, which moves its top edge.
    const timer = window.setTimeout(measure, 600);
    return () => {
      window.removeEventListener('resize', measure);
      window.clearTimeout(timer);
    };
  }, [element, bottomGap, minimum]);
  return height;
};

/** The height of an element, kept up to date as it resizes. */
export const useElementHeight = (element: HTMLElement | null): number | undefined => {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setHeight(Math.round(entry.contentRect.height))
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return height;
};

/** True while the window is narrower than `width`. */
export const useIsNarrower = (width: number): boolean => {
  const [narrow, setNarrow] = useState(() =>
    typeof window === 'undefined' ? false : window.innerWidth < width
  );
  useEffect(() => {
    const update = () => setNarrow(window.innerWidth < width);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [width]);
  return narrow;
};
