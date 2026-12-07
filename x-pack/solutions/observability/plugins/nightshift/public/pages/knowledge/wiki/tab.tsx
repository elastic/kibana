/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonGroup,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { useHistory, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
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
import { EntryFlyout } from './entry_flyout';
import { KIND_ICONS, useKindColors } from './kind_style';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { CONFIDENCE_LEVELS, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import {
  FILTER_KEYS,
  buildFacetIndex,
  createFacets,
  hasKnowledge,
  hasRunbook,
  isNew,
  needsReview,
  tabNodes,
  type Breakdown,
  type Dimension,
  type FilterKey,
  type FilterValues,
  type WikiTabId,
} from './facets';
import { WikiFilters } from './toolbar';
import { CompositionStrip, SummaryLine, type Tile } from './overview_bar';
import { SearchPills } from './search_bar';
import { buildVocabulary } from './suggestions';
import { useSourceResolver } from './sources';
import { TeamGroupedList } from './team_grouped_list';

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

const filterChanges = (filters: FilterValues): UrlChanges =>
  Object.fromEntries(FILTER_KEYS.map((key) => [FILTER_URL_KEYS[key], filters[key] ?? []]));

const EMPTY_BREAKDOWN: Breakdown = { count: 0, high: 0, medium: 0, low: 0 };

export function WikiTab() {
  const { nightshift } = useKibana().services.application.capabilities;
  const { canManage } = getNightshiftCapabilities(nightshift);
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
  const gap = params.get('gap') === 'runbook' ? 'runbook' : undefined;
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const tabParam = params.get('tab');
  const tab: WikiTabId = tabParam === 'review' || tabParam === 'new' ? tabParam : 'all';
  const byParam = params.get('by');
  const dimension: Dimension =
    byParam === 'team' || byParam === 'service' || byParam === 'confidence' || byParam === 'source'
      ? byParam
      : 'type';
  const view: WikiView = params.get('view') === 'map' ? 'map' : 'list';

  const [focusKey, setFocusKey] = useState(0);
  const [now] = useState(() => Date.now());
  const colors = useKindColors();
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
    () => createFacets(graph, index, filters, { related: relatedTo, showEmpty, gap }),
    [graph, index, filters, relatedTo, showEmpty, gap]
  );
  const results = useMemo(() => tabNodes(facets.matching, tab, now), [facets, tab, now]);
  const resultsGraph = useMemo(() => {
    const ids = new Set(results.map((node) => node.id));
    return filterGraph(graph, (node) => ids.has(node.id));
  }, [graph, results]);
  const layout = useMemo(() => layoutKnowledgeGraph(resultsGraph), [resultsGraph]);
  const vocabulary = useMemo(
    () => buildVocabulary(graph, teams, (id) => resolveSource(id).name),
    [graph, teams, resolveSource]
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

  const open = useCallback(
    (node: KnowledgeNode) =>
      navigate({
        ...CLEAR_ARTICLE,
        node: view === 'map' ? node.id : undefined,
        ...articleChanges(node),
      }),
    [navigate, view]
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
      case 'text':
      case 'title':
        return { icon: 'search' };
      default:
        return {};
    }
  };

  const tileValues: Record<Dimension, string[]> = {
    type: kindOptions,
    team: teams.map((team) => team.slug),
    service: serviceOptions,
    confidence: [...CONFIDENCE_LEVELS],
    source: sourceOptions,
  };
  const breakdown = facets.breakdownFor(dimension);
  const tiles: Tile[] = tileValues[dimension].map((value) => {
    const icon = iconOf(dimension, value);
    return {
      value,
      label:
        dimension === 'type' ? getKindLabel(value as KnowledgeNodeKind) : labelOf(dimension, value),
      icon: icon.icon,
      iconColor: icon.color,
      breakdown: breakdown.get(value) ?? EMPTY_BREAKDOWN,
    };
  });

  // The summary line describes what the tab shows.
  const levelTotals = results.reduce(
    (totals, node) => {
      totals[index.levelOf.get(node.id) ?? 'low'] += 1;
      return totals;
    },
    { high: 0, medium: 0, low: 0 }
  );
  const servicesShown = results.filter((node) => node.kind === 'service');
  const runbookGaps = servicesShown.filter(
    (node) => !hasRunbook(graph, node) && hasKnowledge(graph, node)
  ).length;
  const pickedTeam =
    filters.team?.length === 1 ? teams.find((team) => team.slug === filters.team![0]) : undefined;

  const tabs: Array<{ id: WikiTabId; label: string; count: number }> = [
    {
      id: 'all',
      label: i18n.translate('xpack.nightshift.knowledge.tabs.all', { defaultMessage: 'All' }),
      count: facets.matching.length,
    },
    {
      id: 'review',
      label: i18n.translate('xpack.nightshift.knowledge.tabs.review', {
        defaultMessage: 'Needs review',
      }),
      count: facets.matching.filter(needsReview).length,
    },
    {
      id: 'new',
      label: i18n.translate('xpack.nightshift.knowledge.tabs.new', {
        defaultMessage: 'New this week',
      }),
      count: facets.matching.filter((node) => isNew(node, now)).length,
    },
  ];

  return (
    <div data-test-subj="nightshiftWikiTab">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem
          className={css`
            min-width: 320px;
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
          <WikiFilters
            teams={teams}
            team={filters.team?.[0]}
            kinds={(filters.type ?? []) as KnowledgeNodeKind[]}
            levels={(filters.confidence ?? []) as ConfidenceLevel[]}
            sources={filters.source ?? []}
            services={filters.service ?? []}
            serviceOptions={serviceOptions}
            serviceCounts={facets.countsFor('service')}
            kindOptions={kindOptions}
            sourceOptions={sourceOptions}
            teamCounts={facets.countsFor('team')}
            kindCounts={facets.countsFor('type')}
            levelCounts={facets.countsFor('confidence')}
            sourceCounts={facets.countsFor('source')}
            allTeamsCount={facets.countWithout('team')}
            onTeamChange={(team) => setFilter('team', team ? [team] : [])}
            onServicesChange={(next) => setFilter('service', next)}
            onKindsChange={(next) => setFilter('type', next)}
            onLevelsChange={(next) => setFilter('confidence', next)}
            onSourcesChange={(next) => setFilter('source', next)}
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
            onChange={(id) => navigate({ view: id === 'map' ? 'map' : undefined })}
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
      <SummaryLine
        services={servicesShown.length}
        entries={results.length - servicesShown.length}
        breakdown={levelTotals}
        runbookGaps={runbookGaps}
        isGapActive={gap !== undefined}
        showEmpty={showEmpty}
        onShowGaps={() => navigate({ gap: gap ? undefined : 'runbook' })}
        onShowEmptyChange={(show) => navigate({ empty: show ? '1' : undefined })}
      />
      <EuiSpacer size="s" />
      <CompositionStrip
        dimension={dimension}
        tiles={tiles}
        selected={filters[dimension] ?? []}
        total={facets.matching.length}
        onToggle={(value) => toggleFilter(dimension, value)}
        onDimensionChange={(next) => navigate({ by: next === 'type' ? undefined : next })}
      />
      <EuiSpacer size="s" />
      <EuiTabs size="s" bottomBorder>
        {tabs.map((item) => (
          <EuiTab
            key={item.id}
            isSelected={tab === item.id}
            onClick={() => navigate({ tab: item.id === 'all' ? undefined : item.id })}
            append={
              <EuiNotificationBadge color="subdued" size="s">
                {item.count}
              </EuiNotificationBadge>
            }
            data-test-subj={`nightshiftKnowledgeTab-${item.id}`}
          >
            {item.label}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="s" />
      {view === 'map' ? (
        <EuiPanel hasBorder hasShadow={false} paddingSize="none">
          <KnowledgeMap
            // A new set of results is a new picture: fit it again from scratch.
            key={`${tab}|${JSON.stringify(filters)}|${relatedTo ?? ''}|${showEmpty}|${gap ?? ''}`}
            graph={resultsGraph}
            layout={layout}
            hidden={EMPTY}
            selectedId={articleNode?.id ?? selected?.id}
            focusKey={focusKey}
            onSelect={(id) => (id ? openFromMap(id) : undefined)}
            height={MAP_HEIGHT}
          />
        </EuiPanel>
      ) : pickedTeam && tab === 'all' ? (
        <TeamGroupedList
          graph={graph}
          team={pickedTeam}
          nodes={results}
          onOpen={open}
          onAskMessage={askMessage}
        />
      ) : (
        <EuiPanel hasBorder hasShadow={false} paddingSize="s">
          <KnowledgeList
            graph={graph}
            nodes={results}
            onOpen={open}
            mode={tab}
            teams={teams}
            canManage={canManage}
            onAsk={ask}
          />
        </EuiPanel>
      )}
      {articleNodeId !== undefined ? (
        <EntryFlyout
          graph={graph}
          node={articleNode}
          onClose={() => navigate({ ...CLEAR_ARTICLE, node: undefined })}
          onOpen={open}
          onAsk={ask}
          onAskMessage={askMessage}
          onShowRelated={(node) => navigate({ related: node.id })}
        />
      ) : null}
    </div>
  );
}

const EMPTY = new Set<string>();
