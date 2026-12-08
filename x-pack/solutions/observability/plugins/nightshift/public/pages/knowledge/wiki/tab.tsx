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
  EuiCallOut,
  EuiFlyout,
  EuiFlyoutBody,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiText,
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
import { KnowledgeMap } from './knowledge_map';
import { useAskNightshift, useAskNightshiftMessage } from './use_ask_nightshift';
import { KnowledgeList } from './knowledge_list';
import { GroupedList } from './grouped_list';
import { GroupByControl } from './group_by_control';
import {
  drillTarget,
  groupNodes,
  resolveGroup,
  stripDimension,
  undoDrills,
  type Drill,
  type GroupBy,
} from './grouping';
import { ResizeHandle, usePanelWidth } from './resize_handle';
import { entryFilter } from './entry_filter';
import { buildMapClusters, mapLayout } from './map_grouping';
import {
  MAX_RELATIONSHIP_LEVEL,
  parseRelationshipLevel,
  relationshipLabel,
  relationshipLevels,
} from './relationships';
import { OwnershipStateBadge } from '../../ownership/state_badge';
import { EntryFlyout } from './entry_flyout';
import { ObjectFlyoutContext, type ObjectRef } from '../../ownership/object_flyout';
import { ServiceFlyout } from '../../ownership/service_flyout';
import { TeamFlyout } from '../../ownership/team_flyout';
import { KIND_ICONS, useKindColors } from './kind_style';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { CONFIDENCE_LEVELS, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import {
  DIMENSIONS,
  FILTER_KEYS,
  GROUP_DIMENSIONS,
  NO_VALUE,
  buildFacetIndex,
  createFacets,
  createViewFacets,
  MULTI_VALUED_KEYS,
  countEmptyServices,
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
import { WIKI_LIST_CEILING } from './types';
import { NodeHoverCard } from './node_hover_card';
import { OverviewStrip, type StripTile } from './overview_strip';
import { SearchPills } from './search_bar';
import { buildVocabulary, getKeyLabel } from './suggestions';
import { useSourceResolver } from './sources';
import { useInvestigationInfos } from './use_investigation_infos';

/**
 * Teams and services with a record open in that record's flyout rather than as a wiki entry. One
 * the wiki only wrote about has no record to show, so it keeps the entry layout.
 */
const isRecordNode = (node: KnowledgeNode) =>
  (node.kind === 'team' || node.kind === 'service') &&
  (node.record === 'accepted' || node.record === 'suggested');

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
  related: 'related',
  record: 'record',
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
  const showEmpty = params.get('empty') === '1';
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const modes = useMemo(() => modesFromParams(params), [params]);
  const viewParam = params.get('view');
  // Old `?view=treemap` links fall back to the list.
  const view: WikiView = viewParam === 'map' ? 'map' : 'list';
  // Grouped by team unless asked otherwise (a saved choice wins); `?group=none` is the flat table.
  const group: GroupBy = resolveGroup(params.get('group'));
  // The overview strip follows the list's grouping; a flat list shows it by type.
  const groupBy: Dimension = stripDimension(group);

  const [focusKey, setFocusKey] = useState(0);
  const [expandSignal, setExpandSignal] = useState<{ open: boolean; at: number }>();
  const [reveal, setReveal] = useState<{ value: string; at: number }>();
  const isNarrow = useIsNarrower(NARROW_WIDTH);
  const panel = usePanelWidth();
  // Drill-downs made by clicking a group, a tile or a cluster, so removing the filter can put the
  // grouping back; and the last value filtered to per dimension, which starts open in the list.
  const [drills, setDrills] = useState<Drill[]>([]);
  const [lastFiltered, setLastFiltered] = useState<Partial<Record<Dimension, string>>>({});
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
  // "Show relationships": one entry and what it connects to. While it is on, the other filters are
  // paused: the set is the entry and its neighbours, whatever those filters say, and the counts and
  // the stats follow that set. Removing the chip brings the filters back.
  const relationshipsOf = params.get('relationships') ?? undefined;
  const relationshipLevel = parseRelationshipLevel(params.get('relLevel'));
  // The same entries the flyout's Related section lists, plus the teams that own them.
  const relationshipLevelMap = useMemo(
    () =>
      relationshipsOf && graph.byId.has(relationshipsOf)
        ? relationshipLevels(graph, relationshipsOf, relationshipLevel, (id) =>
            (index.teamsOf.get(id) ?? []).map(teamNodeId)
          )
        : undefined,
    [graph, index, relationshipsOf, relationshipLevel]
  );
  const relationshipIds = useMemo(
    () => (relationshipLevelMap ? new Set(relationshipLevelMap.keys()) : undefined),
    [relationshipLevelMap]
  );
  const isPaused = relationshipIds !== undefined;
  // The filters that apply: none while the relationships view is on.
  const liveFilters = useMemo<FilterValues>(() => (isPaused ? {} : filters), [isPaused, filters]);
  const liveModes = useMemo<MatchModes>(() => (isPaused ? {} : modes), [isPaused, modes]);
  const facets = useMemo(
    () => createViewFacets(graph, index, filters, { showEmpty }, modes, relationshipIds),
    [graph, index, filters, showEmpty, modes, relationshipIds]
  );
  // Every entry in scope with no filter on, for "N of M entries match".
  const totalEntries = useMemo(
    () => createFacets(graph, index, {}, { showEmpty, only: relationshipIds }).matching.length,
    [graph, index, showEmpty, relationshipIds]
  );
  // Services that are only ownership records stay out of every count until the switch is on, so
  // say how many there are instead of leaving the numbers to look wrong.
  const hiddenServices = useMemo(
    () => (showEmpty || filters.related ? 0 : countEmptyServices(graph)),
    [graph, showEmpty, filters.related]
  );
  const results = facets.matching;
  const mapResults = results;
  const resultsGraph = useMemo(() => {
    const ids = new Set(mapResults.map((node) => node.id));
    return filterGraph(graph, (node) => ids.has(node.id));
  }, [graph, mapResults]);
  // The map's clusters are the list's groups.
  const mapClusters = useMemo(
    () =>
      group === 'none'
        ? undefined
        : buildMapClusters(mapResults, group, index, liveFilters[group as FilterKey] ?? []),
    [mapResults, group, index, liveFilters]
  );
  const layout = useMemo(
    () =>
      mapLayout(resultsGraph, {
        centerId: relationshipLevelMap ? relationshipsOf : undefined,
        levels: relationshipLevelMap,
        clusters: mapClusters,
      }),
    [resultsGraph, mapClusters, relationshipLevelMap, relationshipsOf]
  );
  const investigationIds = useMemo(
    () => [...new Set(graph.nodes.flatMap((node) => node.foundIn ?? []))],
    [graph]
  );
  const { infos: investigationInfos, labelOf: investigationTitle } =
    useInvestigationInfos(investigationIds);
  const vocabulary = useMemo(
    () =>
      buildVocabulary(
        graph,
        teams,
        (id) => resolveSource(id).name,
        investigationTitle,
        (id) => investigationInfos.get(id)?.createdAt ?? undefined
      ),
    [graph, teams, resolveSource, investigationTitle, investigationInfos]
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
    if (!current.includes(value) && DIMENSIONS.includes(key as Dimension)) {
      setLastFiltered((last) => ({ ...last, [key]: value }));
    }
    setFilter(
      key,
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    );
  };
  /**
   * A click on a group, a tile or a cluster. It toggles the value like ticking it in the panel; and
   * when the list is grouped by that same field it also moves the grouping one level down (team to
   * service, service to type), so the next groups are what is inside. Removing the filter puts the
   * grouping back unless it was changed by hand since.
   */
  const toggleGroupValue = (dimension: Dimension, value: string) => {
    const key = dimension as FilterKey;
    const current = filters[key] ?? [];
    const adding = !current.includes(value);
    const next = adding ? [...current, value] : current.filter((item) => item !== value);
    const changes: UrlChanges = filterChanges({ ...filters, [key]: next });
    const target = adding && dimension === group ? drillTarget(group) : undefined;
    if (target && (dimension === 'team' || dimension === 'service')) {
      changes.group = target;
      setDrills((all) => [...all, { field: dimension, value, from: group, to: target }]);
    } else if (adding && dimension === group) {
      setReveal({ value, at: Date.now() });
    }
    if (adding) {
      setLastFiltered((last) => ({ ...last, [dimension]: value }));
    }
    navigate(changes);
  };
  /** A type chip on a group row: that group and that type, with no change of grouping. */
  const filterGroupAndType = (dimension: Dimension, value: string, kind: string) => {
    const add = (values: string[] | undefined, item: string) =>
      (values ?? []).includes(item) ? (values ?? []) : [...(values ?? []), item];
    setLastFiltered((last) => ({ ...last, [dimension]: value }));
    navigate(
      filterChanges({
        ...filters,
        [dimension]: add(filters[dimension as FilterKey], value),
        type: add(filters.type, kind),
      })
    );
  };
  // Removing the filter a drill-down set undoes the drill-down, unless the grouping was changed by
  // hand in between (then it stays as chosen).
  useEffect(() => {
    if (drills.length === 0) {
      return;
    }
    const undone = undoDrills(drills, filters, group);
    if (undone.drills.length !== drills.length) {
      setDrills(undone.drills);
      if (undone.group !== group) {
        navigate({ group: undone.group });
      }
    }
  }, [drills, filters, group, navigate]);

  const filterActions = useMemo(
    () => ({
      isActive: (key: FilterKey, value: string) => (filters[key] ?? []).includes(value),
      toggle: (key: FilterKey, value: string) => toggleFilter(key, value),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filters, search]
  );

  /** The map around one entry; the flyout stays open on it. */
  const showRelationships = useCallback(
    (node: KnowledgeNode) => navigate({ view: 'map', relationships: node.id, relLevel: undefined }),
    [navigate]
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
    return (
      <EuiFlexGroup justifyContent="center" alignItems="center" css={{ minHeight: 320 }}>
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="xl" data-test-subj="nightshiftWikiLoading" />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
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

  const closeArticle = () => {
    setTrail([]);
    navigate({ ...CLEAR_ARTICLE, node: undefined });
  };
  /** From a record's flyout: a related team, service or entry opens in its place here. */
  const openRef = (ref: ObjectRef) => {
    const id =
      ref.kind === 'team'
        ? teamNodeId(ref.id)
        : ref.kind === 'service'
          ? serviceNodeId(ref.id)
          : ref.id;
    const target = graph.byId.get(id);
    if (target) {
      if (articleNode) {
        setTrail((current) => [...current, articleNode.id]);
      }
      openEntry(target);
    }
  };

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
    if (value === NO_VALUE && DIMENSIONS.includes(key as Dimension)) {
      return i18n.translate('xpack.nightshift.knowledge.group.noValue', {
        defaultMessage: 'No {field}',
        values: { field: getKeyLabel(key) },
      });
    }
    switch (key) {
      case 'related':
        return graph.byId.get(value)?.label ?? value;
      case 'record':
        return value === 'none'
          ? i18n.translate('xpack.nightshift.knowledge.record.none', {
              defaultMessage: 'Not in Teams or Services yet',
            })
          : value;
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
      case 'related': {
        const kind = graph.byId.get(value)?.kind;
        return { icon: kind ? KIND_ICONS[kind] : 'link', color: kind ? colors[kind] : undefined };
      }
      case 'record':
        return { icon: 'question' };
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
  const levels = (liveFilters.confidence ?? []) as ConfidenceLevel[];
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

  /**
   * Team and Service options are split like the filters on the other pages: confirmed first, then
   * suggested. A service nobody has recorded but the data shows counts as seen in data.
   */
  const ownershipGroup = (
    key: Dimension,
    value: string
  ): { state: 'confirmed' | 'seen_in_data' | 'suggested' } | undefined => {
    if (key !== 'team' && key !== 'service') {
      return undefined;
    }
    const node = graph.byId.get(key === 'team' ? teamNodeId(value) : serviceNodeId(value));
    if (!node) {
      return undefined;
    }
    return {
      state:
        node.record === 'accepted'
          ? 'confirmed'
          : node.record === 'suggested'
            ? 'suggested'
            : 'seen_in_data',
    };
  };
  const optionsFor = (key: Dimension, values: string[]): FilterOption[] => {
    const counts = facets.countsFor(key);
    return values.map((value) => {
      const icon = iconOf(key, value);
      const grouped = ownershipGroup(key, value);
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
        ...(grouped
          ? {
              group:
                grouped.state === 'suggested' ? ('suggested' as const) : ('confirmed' as const),
              badge: <OwnershipStateBadge state={grouped.state} />,
            }
          : {}),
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
    selected: liveFilters[id] ?? [],
    onToggle: (value: string) => toggleFilter(id, value),
    onClear: () => setFilter(id, []),
    ...(MULTI_VALUED_KEYS.includes(id)
      ? {
          match: {
            mode: liveModes[id] ?? 'any',
            onChange: (mode: MatchMode) =>
              navigate({ [`match.${id}`]: mode === 'all' ? 'all' : undefined }),
          },
        }
      : {}),
    splitSelected: id !== 'confidence' && id !== 'investigation',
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
  // Filtered to some values of the grouped field: only those make tiles, so the strip agrees with
  // the filter. Entries with no value (no team) get a tile of their own.
  const selectedOnStrip = liveFilters[groupBy as FilterKey] ?? [];
  const noValueEntries =
    groupBy === 'type' || groupBy === 'confidence'
      ? []
      : results.filter((node) => valuesOf(index, node, groupBy).length === 0);
  const noValueBreakdown = noValueEntries.reduce(
    (sum, node) => {
      const level = index.levelOf.get(node.id) ?? 'low';
      return { ...sum, count: sum.count + 1, [level]: sum[level] + 1 };
    },
    { count: 0, high: 0, medium: 0, low: 0 }
  );
  const stripList = (
    selectedOnStrip.length > 0
      ? stripValues[groupBy].filter((value) => selectedOnStrip.includes(value))
      : stripValues[groupBy]
  ).concat(
    noValueEntries.length > 0 &&
      (selectedOnStrip.length === 0 || selectedOnStrip.includes(NO_VALUE))
      ? [NO_VALUE]
      : []
  );
  const stripTiles: StripTile[] = stripList.map((value) => {
    const icon = iconOf(groupBy, value);
    const entries = results
      .filter((node) =>
        value === NO_VALUE
          ? valuesOf(index, node, groupBy).length === 0
          : valuesOf(index, node, groupBy).includes(value)
      )
      .slice(0, 3)
      .map((node) => node.label);
    return {
      value,
      label:
        groupBy === 'type' ? getKindLabel(value as KnowledgeNodeKind) : labelOf(groupBy, value),
      icon: icon.icon,
      color: groupBy === 'type' ? colors[value as KnowledgeNodeKind] : undefined,
      breakdown:
        value === NO_VALUE
          ? noValueBreakdown
          : (stripBreakdown.get(value) ?? { count: 0, high: 0, medium: 0, low: 0 }),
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
  // How many values each grouping would split the matching entries into, for the Group by menu.
  const valueCounts = Object.fromEntries(
    GROUP_DIMENSIONS.map((dimension) => [
      dimension,
      groupNodes(results, dimension, index, liveFilters[dimension as FilterKey] ?? []).length,
    ])
  ) as Partial<Record<GroupBy, number>>;
  const entryFilterActions = {
    isActive: (node: KnowledgeNode) => {
      const { key, value } = entryFilter(node);
      return (filters[key] ?? []).includes(value);
    },
    toggle: (node: KnowledgeNode) => {
      const { key, value } = entryFilter(node);
      toggleFilter(key, value);
    },
  };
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
            paused={isPaused}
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
      {relationshipsOf && graph.byId.get(relationshipsOf) ? (
        <>
          <EuiSpacer size="s" />
          {/* Not stretched: in this column layout a flex group would take the free height. */}
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            wrap
            data-test-subj="nightshiftKnowledgeRelationshipsBar"
            className={css`
              flex: none;
            `}
          >
            <EuiFlexItem grow={false}>
              <EuiBadge
                color="primary"
                iconType="cross"
                iconSide="right"
                iconOnClick={() => navigate({ relationships: undefined, relLevel: undefined })}
                iconOnClickAriaLabel={i18n.translate(
                  'xpack.nightshift.knowledge.relationships.remove',
                  {
                    defaultMessage: 'Show the whole map again',
                  }
                )}
                data-test-subj="nightshiftKnowledgeRelationshipsChip"
              >
                {i18n.translate('xpack.nightshift.knowledge.relationships.chip', {
                  defaultMessage: 'Relationships of: {title}',
                  values: { title: graph.byId.get(relationshipsOf)?.label },
                })}
              </EuiBadge>
            </EuiFlexItem>
            {relationshipLevel < MAX_RELATIONSHIP_LEVEL ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="plusCircle"
                  onClick={() => navigate({ relLevel: String(relationshipLevel + 1) })}
                  data-test-subj="nightshiftKnowledgeRelationshipsMore"
                >
                  {i18n.translate('xpack.nightshift.knowledge.relationships.more', {
                    defaultMessage: 'Show one more level',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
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
        {hiddenServices > 0 ? (
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="nightshiftKnowledgeHiddenServices"
            className={css`
              margin-block-start: 4px;
            `}
          >
            <FormattedMessage
              id="xpack.nightshift.knowledge.wiki.hiddenServices"
              defaultMessage="{count, plural, one {# service} other {# services}} with nothing written about {count, plural, one {it is} other {them are}} not counted. {show}"
              values={{
                count: hiddenServices,
                show: (
                  <EuiLink
                    data-test-subj="nightshiftKnowledgeHiddenServicesShow"
                    onClick={() => navigate({ empty: '1' })}
                  >
                    {i18n.translate('xpack.nightshift.knowledge.wiki.hiddenServicesShow', {
                      defaultMessage: 'Include them',
                    })}
                  </EuiLink>
                ),
              }}
            />
          </EuiText>
        ) : null}
        {data?.truncated ? (
          <>
            <EuiSpacer size="xs" />
            <EuiCallOut
              size="s"
              color="warning"
              iconType="warning"
              data-test-subj="nightshiftKnowledgeTruncated"
              title={i18n.translate('xpack.nightshift.knowledge.wiki.truncated', {
                defaultMessage: 'Showing the newest {count} entries. Older ones are not listed.',
                values: { count: WIKI_LIST_CEILING.toLocaleString() },
              })}
            />
          </>
        ) : null}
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
              inline-size: ${panel.width}px;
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
        {showSidebar ? (
          <ResizeHandle width={panel.width} onChange={panel.setWidth} onReset={panel.reset} />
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
                </>
              ) : null}
              {view === 'list' ? (
                <EuiFlexItem grow={false}>
                  <GroupByControl group={group} valueCounts={valueCounts} />
                </EuiFlexItem>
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
                  key={`${JSON.stringify(filters)}|${showEmpty}|${group}|${relationshipsOf ?? ''}|${relationshipLevel}`}
                  graph={resultsGraph}
                  layout={layout}
                  hidden={EMPTY}
                  selectedId={articleNode?.id ?? selected?.id}
                  focusKey={focusKey}
                  onSelect={(id) => (id ? openFromMap(id) : undefined)}
                  renderHoverCard={(node) => (
                    <NodeHoverCard
                      graph={graph}
                      node={node}
                      onShowRelationships={showRelationships}
                      entryFilter={entryFilterActions}
                    />
                  )}
                  // In the map, Group by floats on the canvas (the list keeps it in its toolbar).
                  topLeft={<GroupByControl group={group} valueCounts={valueCounts} />}
                  showClusters={group !== 'none'}
                  clusterInfo={
                    mapClusters && group !== 'none'
                      ? {
                          labels: new Map(
                            mapClusters.clusters.map(({ value, count }) => [
                              value,
                              {
                                label: describeGroup(value).label,
                                count,
                                kind:
                                  group === 'team'
                                    ? 'team'
                                    : group === 'type'
                                      ? (value as KnowledgeNodeKind)
                                      : 'service',
                              },
                            ])
                          ),
                          groupingLabel: {
                            type: 'types',
                            team: 'teams',
                            service: 'services',
                            confidence: 'confidence levels',
                            source: 'sources',
                            investigation: 'investigations',
                          }[group as Dimension],
                          onClusterClick: (value) => toggleGroupValue(group as Dimension, value),
                        }
                      : undefined
                  }
                  alsoIn={relationshipLevelMap ? undefined : mapClusters?.alsoIn}
                  activeTypes={liveFilters.type ?? []}
                  onToggleType={(kind) => toggleFilter('type', kind)}
                  centerId={relationshipsOf}
                  edgeLabels={
                    relationshipsOf
                      ? new Map(
                          graph.edges
                            .filter(
                              (edge) =>
                                relationshipIds?.has(edge.source) &&
                                relationshipIds?.has(edge.target)
                            )
                            .map((edge) => [edge.id, relationshipLabel(edge)])
                        )
                      : undefined
                  }
                  foundIn={
                    relationshipLevelMap && relationshipsOf
                      ? (graph.byId.get(relationshipsOf)?.foundIn ?? []).map(investigationTitle)
                      : undefined
                  }
                  height={Math.max(320, (scrollerHeight ?? MAP_HEIGHT) - 4)}
                />
              ) : null}
              {view === 'list' ? (
                <OverviewStrip
                  dimension={groupBy}
                  dimensionLabel={labelOfDimension(groupBy)}
                  tiles={stripTiles}
                  selected={liveFilters[groupBy] ?? []}
                  total={facets.matching.length}
                  onToggle={(value) => toggleGroupValue(groupBy, value)}
                />
              ) : null}
              {view === 'map' ? null : group !== 'none' ? (
                <GroupedList
                  graph={graph}
                  nodes={results}
                  onOpen={open}
                  onFilterInvestigation={(id) => toggleFilter('investigation', id)}
                  reveal={reveal}
                  initialOpen={lastFiltered[group as Dimension]}
                  selectedValues={liveFilters[group as FilterKey] ?? []}
                  dimensionLabel={labelOfDimension(group as Dimension)}
                  onFilterGroup={(value) => toggleGroupValue(group as Dimension, value)}
                  onOpenGroupEntry={(value) => {
                    const entry = graph.byId.get(
                      group === 'team' ? teamNodeId(value) : serviceNodeId(value)
                    );
                    if (entry) {
                      open(entry);
                    }
                  }}
                  onFilterGroupType={(value, kind) =>
                    filterGroupAndType(group as Dimension, value, kind)
                  }
                  onFilterEntry={entryFilterActions}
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
                  onFilterEntry={entryFilterActions}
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
      {articleNode && isRecordNode(articleNode) ? (
        // Teams and services open in their record's flyout, the same one as on Teams and Services.
        <ObjectFlyoutContext.Provider value={{ open: openRef }}>
          {articleNode.kind === 'team' ? (
            <TeamFlyout
              key={articleNode.id}
              id={articleNode.teamSlug ?? articleNode.label}
              level="main"
              onClose={closeArticle}
            />
          ) : (
            <ServiceFlyout
              key={articleNode.id}
              id={articleNode.service ?? articleNode.label}
              level="main"
              onClose={closeArticle}
            />
          )}
        </ObjectFlyoutContext.Provider>
      ) : articleNodeId !== undefined ? (
        <EntryFlyout
          graph={graph}
          node={articleNode}
          onClose={closeArticle}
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
          onShowRelationships={showRelationships}
          entryFilter={entryFilterActions}
        />
      ) : null}
    </div>
  );
}

const EMPTY = new Set<string>();

/** Below this width the filter list moves into a flyout so the content keeps its width. */
export const NARROW_WIDTH = 1280;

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
