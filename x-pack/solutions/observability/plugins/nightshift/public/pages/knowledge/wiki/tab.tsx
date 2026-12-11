/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCallOut,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFilterGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { useHistory, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { SEEN_IN_ELASTICSEARCH } from '@kbn/nightshift-investigations-plugin/common';
import { useTeams } from '../../../data/ownership/use_ownership';
import { useOwnershipServices } from '../../../data/ownership/use_ownership_api';
import { useFetchInvestigationServices } from '../../../data/investigations/use_fetch_investigation_services';
import { useDecisionTrees } from '../decision_trees/use_decision_trees';
import { useWikiPages } from './use_wiki';
import { useAllMemoryPages } from './use_all_knowledge';
import {
  UNOWNED_CLUSTER,
  buildKnowledgeGraph,
  filterGraph,
  memoryNodeId,
  nameKey,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
  treeNodeId,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { SourceLogo } from './explore/explore_chrome';
import { ExploreView, type SourceInfo } from './explore/explore_view';
import type { BubbleGrouping } from './explore/explore_model';
import { useAgentActivity } from './use_agent_activity';
import { useAskNightshiftMessage } from './use_ask_nightshift';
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
import { entryFilter } from './entry_filter';
import { buildMapClusters } from './map_grouping';
import {
  MAX_RELATIONSHIP_LEVEL,
  parseRelationshipLevel,
  relationshipLevels,
} from './relationships';
import { StateMark } from '../../ownership/state_badge';
import type { KnownState } from '../../ownership/ownership_model';
import { entryStateLabel, isEntryState } from './entry_state';
import { FilterDropdown } from '../../ownership/filter_dropdown';
import { useCreateAction, useFilterEmptyStates } from '../../ownership/filter_empty_states';
import { buildOwnershipServiceFilterOptions } from '../../ownership/service_filter_options';
import { EntryFlyout } from './entry_flyout';
import { ObjectFlyoutContext } from '../../ownership/object_flyout';
import type { ObjectNavigation } from '../../ownership/object_navigation';
import {
  ObjectFlyoutStack,
  objectEntry,
  useObjectFlyoutStack,
  type StackEntry,
  type StackEntryContext,
} from '../../ownership/flyout_stack';
import { ServiceFlyout } from '../../ownership/service_flyout';
import { TeamFlyout } from '../../ownership/team_flyout';
import { KIND_ICONS, useKindColors } from './kind_style';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import {
  CONFIDENCE_LEVELS,
  confidenceOf,
  getConfidenceLabel,
  type ConfidenceLevel,
} from './confidence';
import {
  DIMENSIONS,
  FILTER_KEYS,
  GROUP_DIMENSIONS,
  NO_VALUE,
  buildFacetIndex,
  createViewFacets,
  MULTI_VALUED_KEYS,
  valuesOf,
  type Dimension,
  type FilterKey,
  type FilterValues,
  type MatchModes,
} from './facets';
import { StatsRow, type WikiStats } from './stats_row';
import { PopoverSelect } from '../popover_select';
import { useConfidenceColors } from './confidence_indicator';
import { WIKI_LIST_CEILING } from './types';
import { OverviewStrip, type StripTile } from './overview_strip';
import { SearchPills } from './search_bar';
import { WikiOnlyServiceFlyout } from './wiki_only_service';
import { WikiOnlyTeamFlyout } from './wiki_only_team';
import { buildVocabulary, getKeyLabel } from './suggestions';
import { useSourceResolver } from './sources';
import { useScans } from '../../../data/source_scan/use_scans';
import { useSourceRescan, WIKI_SCAN_REFETCH_MS } from './use_source_rescan';
import {
  connectorMatchValues,
  expandConnectorFilters,
  expandSourceFilters,
} from './connected_sources';
import { RescanButton } from './rescan_button';
import { useInvestigationInfos } from './use_investigation_infos';
import {
  ADDED_IN_NIGHTSHIFT,
  KIND_LABELS,
  LEARNED_IN_KIND_PARAM,
  LEARNED_IN_PARAM,
  LEARN_METHOD_PARAM,
  LEGACY_INVESTIGATION_PARAM,
  isLearnedInKind,
  learnMethodLabel,
  learnMethodsOf,
  labelsFrom,
  scanRunsOf,
  splitRunIds,
} from './learned_in';
import { LearnedInFilter } from '../../ownership/learned_in_filter';
import { RunViewProvider, type RunViewProviderProps } from './run_view';
import { resolveFoundRuns } from './run_view_model';
import { useSourceColors } from './source_colors';

interface FilterOption {
  value: string;
  label: string;
  icon?: IconType;
  iconColor?: string;
  count: number;
  hint?: string;
  group?: 'confirmed' | 'known' | 'suggested';
  badge?: React.ReactNode;
}

/**
 * Services and teams open in the ownership flyout rather than as a wiki entry. One the wiki only
 * wrote about gets a suggested record on opening.
 */
const isRecordNode = (node: KnowledgeNode) => node.kind === 'service' || node.kind === 'team';

type WikiView = 'list' | 'explore';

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
  connector: 'connector',
  learned_in: LEARNED_IN_PARAM,
  learned_in_kind: LEARNED_IN_KIND_PARAM,
  learn_method: LEARN_METHOD_PARAM,
  related: 'related',
  record: 'record',
  state: 'state',
  confidence: 'confidence',
  status: 'status',
  tag: 'tag',
  title: 'title',
  text: 'q',
};

type UrlChanges = Record<string, string | string[] | undefined>;

const VIEW_OPTIONS = [
  {
    id: 'explore',
    label: i18n.translate('xpack.nightshift.knowledge.view.explore', {
      defaultMessage: 'Explore',
    }),
    iconType: 'graphApp',
    toolTipContent: i18n.translate('xpack.nightshift.knowledge.view.exploreTooltip', {
      defaultMessage: 'Explore: teams as bubbles, names as you zoom in',
    }),
    'data-test-subj': 'nightshiftKnowledgeViewExplore',
  },
  {
    id: 'list',
    label: i18n.translate('xpack.nightshift.knowledge.view.list', { defaultMessage: 'View list' }),
    iconType: 'list',
    toolTipContent: i18n.translate('xpack.nightshift.knowledge.view.listTooltip', {
      defaultMessage: 'View list',
    }),
    'data-test-subj': 'nightshiftKnowledgeViewList',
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
    if (key === 'learned_in') {
      // `learned_in=a,b` is two runs, and the older `investigation=` param means the same thing.
      const runs = splitRunIds([...values, ...params.getAll(LEGACY_INVESTIGATION_PARAM)]);
      if (runs.length > 0) {
        filters[key] = runs;
      }
    } else if (key === 'learned_in_kind') {
      const kinds = splitRunIds(values).filter(isLearnedInKind);
      if (kinds.length > 0) {
        filters[key] = kinds;
      }
    } else if (values.length > 0) {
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

const filterChanges = (filters: FilterValues): UrlChanges => ({
  ...Object.fromEntries(FILTER_KEYS.map((key) => [FILTER_URL_KEYS[key], filters[key] ?? []])),
  // The older param is folded into `learned_in`, so it is cleared whenever the filters are written.
  [LEGACY_INVESTIGATION_PARAM]: [],
});

export function WikiTab() {
  const history = useHistory();
  const filterEmpty = useFilterEmptyStates();
  const createTeamAction = useCreateAction('team');
  const createServiceAction = useCreateAction('service');
  const { search } = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const serviceParam = params.get('service') ?? undefined;
  const teamParam = params.get('team') ?? undefined;
  const pageParam = params.get('page') ?? undefined;
  const memoryParam = params.get('memory') ?? undefined;
  const treeParam = params.get('tree') ?? undefined;
  const selectedId = params.get('node') ?? undefined;
  // Services with nothing written about them are always listed: their records are already loaded.
  const showEmpty = true;
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const modes = useMemo(() => modesFromParams(params), [params]);
  const viewParam = params.get('view');
  // The graph is the default; `?view=list` (and the old `?view=treemap`) opens the list.
  // The old map view became Explore: `view=map` links open Explore, with their grouping.
  const view: WikiView = viewParam === 'list' || viewParam === 'treemap' ? 'list' : 'explore';
  const fullScreen = view === 'explore' && params.get('fullscreen') === '1';

  const [expandSignal, setExpandSignal] = useState<{ open: boolean; at: number }>();
  const [reveal, setReveal] = useState<{ value: string; at: number }>();
  // Drill-downs made by clicking a group, a tile or a cluster, so removing the filter can put the
  // grouping back; and the last value filtered to per dimension, which starts open in the list.
  const [drills, setDrills] = useState<Drill[]>([]);
  const [lastFiltered, setLastFiltered] = useState<Partial<Record<Dimension, string>>>({});
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const fillHeight = useFillHeight(root);
  const scrollerHeight = useElementHeight(scroller);
  const colors = useKindColors();
  const { euiTheme } = useEuiTheme();
  const resolveSource = useSourceResolver();

  const sourceRescan = useSourceRescan();
  // While a scan of a connector the wiki is filtered to runs, the list is read again every few
  // seconds so its entries appear as they are found. Match by connector filter, not Source brand.
  const isFilteredScanRunning = sourceRescan.sources.some(
    (row) =>
      (filters.connector ?? []).some((value) => connectorMatchValues(row).includes(value)) &&
      sourceRescan.isScanning(row)
  );
  // The same while the agent gathers context in a chat: what it finds shows up as it writes it.
  const isAgentActive = useAgentActivity({ refresh: false });
  const { data, isLoading, isError, refetch } = useWikiPages({
    refetchInterval: isFilteredScanRunning || isAgentActive ? WIKI_SCAN_REFETCH_MS : false,
  });
  // One more read when the scan ends, for what it wrote last.
  const wasScanRunning = useRef(false);
  useEffect(() => {
    if (wasScanRunning.current && !isFilteredScanRunning) void refetch();
    wasScanRunning.current = isFilteredScanRunning;
  }, [isFilteredScanRunning, refetch]);
  const { data: ownership, isLoading: teamsLoading } = useTeams();
  // The same read the Services list makes (shared cache): "seen in data" lives on these records.
  const { data: serviceRecords, isLoading: servicesLoading } = useOwnershipServices();
  const { services: serviceCounts, isLoading: countsLoading } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const askMessage = useAskNightshiftMessage();

  const teams = useMemo(() => ownership?.teams ?? [], [ownership]);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const trees = useMemo(() => treeData?.trees ?? [], [treeData]);
  const services = useMemo(() => serviceRecords?.services ?? [], [serviceRecords]);
  // Same ownership list as Home / Investigations — not inventing services from wiki-only nodes.
  const ownershipServiceOptions = useMemo(
    () => buildOwnershipServiceFilterOptions(services),
    [services]
  );
  const graph = useMemo(
    () => buildKnowledgeGraph({ pages, teams, serviceCounts, memories, trees, services }),
    [pages, teams, serviceCounts, memories, trees, services]
  );
  const index = useMemo(() => buildFacetIndex(graph, teams), [graph, teams]);
  // Looking at what one scan found: its banner, New and Updated marks, and a grouping by type.
  const foundRuns = useMemo(() => resolveFoundRuns(filters, graph.nodes), [filters, graph]);
  // Grouped by team unless asked otherwise (a saved choice wins); filtered to types alone it is
  // service; looking at what a scan found it is type. `?group=none` is the flat table.
  const group: GroupBy = resolveGroup(params.get('group'), filters, foundRuns.length > 0);
  // The overview strip follows the list's grouping; a flat list shows it by type.
  const groupBy: Dimension = stripDimension(group);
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
  // Source → brands; Connector → id ↔ name so legacy page stamps still match.
  const filtersForFacets = useMemo(() => {
    const next = { ...filters };
    if (filters.source?.length) {
      next.source = expandSourceFilters(filters.source, sourceRescan.sources);
    }
    if (filters.connector?.length) {
      next.connector = expandConnectorFilters(filters.connector, sourceRescan.sources);
    }
    return next;
  }, [filters, sourceRescan.sources]);
  const facets = useMemo(
    () => createViewFacets(graph, index, filtersForFacets, { showEmpty }, modes, relationshipIds),
    [graph, index, filtersForFacets, showEmpty, modes, relationshipIds]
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
    (changes: UrlChanges, { replace = false }: { replace?: boolean } = {}) => {
      const next = new URLSearchParams(search);
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key);
        for (const item of Array.isArray(value) ? value : value ? [value] : []) {
          next.append(key, item);
        }
      }
      if (replace) {
        history.replace({ search: next.toString() });
      } else {
        history.push({ search: next.toString() });
      }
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
    (node: KnowledgeNode) =>
      navigate({ view: 'explore', relationships: node.id, relLevel: undefined }),
    [navigate]
  );

  const openEntry = useCallback(
    (node: KnowledgeNode) =>
      navigate({
        ...CLEAR_ARTICLE,
        node: view === 'explore' ? node.id : undefined,
        ...articleChanges(node),
      }),
    [navigate, view]
  );
  /** From the list or map: a fresh start. */
  const open = openEntry;
  const openFromMap = useCallback(
    (id: string) => {
      const node = graph.byId.get(id);
      if (node) {
        open(node);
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

  // The open entries, as EUI's flyout system stacks them: the one the URL names is the main
  // flyout, and an entry opened from inside it is a child flyout (EUI's own Back returns).
  const stack = useObjectFlyoutStack({
    urlEntries: articleNodeId ? [objectEntry({ kind: 'entry', id: articleNodeId })] : undefined,
    writeUrl: (top, mode) => {
      const target = top ? graph.byId.get(top.ref.id) : undefined;
      navigate(
        target
          ? {
              ...CLEAR_ARTICLE,
              node: view === 'explore' ? target.id : undefined,
              ...articleChanges(target),
            }
          : { ...CLEAR_ARTICLE, node: undefined },
        { replace: mode === 'replace' }
      );
    },
  });

  // Hooks all run before the loading and error returns below, in the same order every render.
  const RunWrap: React.ComponentType<RunViewProviderProps> =
    foundRuns.length > 0 ? RunViewProvider : PassThrough;
  const [colorBy, setColorBy] = useState<'type' | 'confidence'>('type');
  const confidenceColors = useConfidenceColors();
  const sourceIds = useMemo(
    () => [...new Set(graph.nodes.flatMap((node) => node.sources ?? []))],
    [graph]
  );
  const sourceColors = useSourceColors(sourceIds);
  // Explore: bubbles are teams unless the list is grouped by something else.
  const describeGroupRef = useRef<(value: string) => { label: string }>();
  const exploreGrouping = useMemo<BubbleGrouping | undefined>(
    () =>
      group === 'none' || group === 'team' || !mapClusters
        ? undefined
        : {
            assign: (node) => mapClusters.grouping.assign.get(node.id),
            labelOf: (value) =>
              value === NO_VALUE && group === 'service'
                ? i18n.translate('xpack.nightshift.knowledge.explore.notTiedToService', {
                    defaultMessage: 'Not tied to a service',
                  })
                : (describeGroupRef.current?.(value).label ?? value),
          },
    [group, mapClusters]
  );
  const exploreColorOf = useCallback(
    (node: KnowledgeNode) =>
      colorBy === 'confidence' ? confidenceColors[confidenceOf(node).level] : colors[node.kind],
    [colorBy, confidenceColors, colors]
  );
  const exploreSourceInfo = useCallback(
    (source: string): SourceInfo => {
      const resolved = resolveSource(source);
      return {
        label: resolved.name,
        icon: resolved.icon,
        badge: {
          letter: resolved.name.slice(0, 1).toUpperCase(),
          color: sourceColors.get(source) ?? euiTheme.colors.mediumShade,
        },
      };
    },
    [resolveSource, sourceColors, euiTheme]
  );
  const exploreStateColor = useCallback(
    (node: KnowledgeNode) =>
      node.state === 'confirmed'
        ? euiTheme.colors.success
        : node.state === 'known'
          ? euiTheme.colors.primary
          : node.state === 'suggested'
            ? euiTheme.colors.warning
            : undefined,
    [euiTheme]
  );
  // Which run each id is, so a chip and a group can say "GitHub scan · 9 Dec" and not an id.
  const { connectors: scanConnectors } = useScans();
  const scanRuns = useMemo(() => scanRunsOf(scanConnectors), [scanConnectors]);
  const learnedInLabels = useMemo(() => {
    const labels = labelsFrom(graph.nodes);
    for (const [id, { label }] of scanRuns) {
      if (label && !labels.has(id)) labels.set(id, label);
    }
    return labels;
  }, [graph, scanRuns]);
  const learnedInKinds = useMemo(() => {
    const kinds = new Map<string, string>();
    for (const id of scanRuns.keys()) kinds.set(id, 'scan');
    for (const node of graph.nodes) {
      for (const run of [
        ...(node.learnedInChanges ?? []),
        ...(node.learnedIn ? [node.learnedIn] : []),
      ]) {
        kinds.set(run.id, run.kind);
      }
    }
    return kinds;
  }, [graph, scanRuns]);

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

  /** From a record's flyout: a related team, service or entry opens as a child flyout. */
  const flyoutNavigation: ObjectNavigation = {
    open: (ref) => {
      const id =
        ref.kind === 'team'
          ? teamNodeId(ref.id)
          : ref.kind === 'service'
            ? serviceNodeId(ref.id)
            : ref.id;
      if (graph.byId.has(id)) {
        stack.push(objectEntry({ kind: 'entry', id }));
      }
    },
    back: stack.back,
  };
  const nodeOfEntry = (id: string): KnowledgeNode | undefined =>
    graph.byId.get(id) ?? (articleNode?.id === id ? articleNode : undefined);
  const renderFlyout = (entry: StackEntry, { onClose }: StackEntryContext) => {
    const node = entry.type === 'object' ? nodeOfEntry(entry.ref.id) : undefined;
    if (node && isRecordNode(node)) {
      // Teams and services open in their record's flyout, the same one as on Teams and Services.
      return node.kind === 'team' ? (
        node.record === 'accepted' || node.record === 'suggested' ? (
          <TeamFlyout id={node.teamSlug ?? node.label} onClose={onClose} />
        ) : (
          <WikiOnlyTeamFlyout
            id={node.teamSlug ?? nameKey(node.label)}
            name={node.label}
            onClose={onClose}
          />
        )
      ) : node.record === 'accepted' || node.record === 'suggested' ? (
        <ServiceFlyout id={node.service ?? node.label} onClose={onClose} />
      ) : (
        <WikiOnlyServiceFlyout id={node.service ?? node.label} onClose={onClose} />
      );
    }
    return (
      <EntryFlyout
        graph={graph}
        node={node}
        onClose={onClose}
        onOpen={(next) => stack.push(objectEntry({ kind: 'entry', id: next.id }))}
        onAskMessage={askMessage}
        filters={filterActions}
        onShowRelationships={showRelationships}
        entryFilter={entryFilterActions}
      />
    );
  };
  const flyoutTitle = (entry: StackEntry) => nodeOfEntry(entry.ref.id)?.label ?? entry.ref.id;

  // Counts for the dropdowns and the strip, each within the other filters.
  const kindOptions = [...new Set(graph.nodes.map((node) => node.kind))];
  const serviceOptions = ownershipServiceOptions.map(({ value }) => value);
  const sourceOptions = [...new Set(graph.nodes.flatMap((node) => node.sources ?? []))];
  const connectorOptions = [...new Set(graph.nodes.flatMap((node) => node.connectors ?? []))];
  const tagOptions = [...new Set(graph.nodes.flatMap((node) => node.tags ?? []))].sort();
  // Newest first, so the investigations people are working on are on top.
  const investigationOptions = [...investigationIds].sort((a, b) =>
    (investigationInfos.get(b)?.createdAt ?? '').localeCompare(
      investigationInfos.get(a)?.createdAt ?? ''
    )
  );
  // Every run that wrote something, newest first: the groups and the strip's tiles by Learned in.
  const learnedInRecency = new Map<string, string>();
  for (const node of graph.nodes) {
    for (const run of [
      ...(node.learnedInChanges ?? []),
      ...(node.learnedIn ? [node.learnedIn] : []),
    ]) {
      learnedInRecency.set(run.id, run.at);
    }
  }
  const learnedInOptions = [...new Set([...learnedInRecency.keys(), ...investigationOptions])].sort(
    (a, b) =>
      (learnedInRecency.get(b) ?? investigationInfos.get(b)?.createdAt ?? '').localeCompare(
        learnedInRecency.get(a) ?? investigationInfos.get(a)?.createdAt ?? ''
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
    if (value === NO_VALUE && (key === 'learned_in' || key === 'learn_method')) {
      return ADDED_IN_NIGHTSHIFT;
    }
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
      case 'state':
        return isEntryState(value) ? entryStateLabel(value) : value;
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
      case 'connector': {
        const row = sourceRescan.sources.find(
          (candidate) =>
            candidate.key === value ||
            candidate.filterValue === value ||
            candidate.connectorId === value ||
            candidate.name === value
        );
        return row?.name ?? resolveSource(value).name;
      }
      case 'learned_in':
        return learnedInLabels.get(value) ?? investigationTitle(value);
      case 'learned_in_kind':
        return isLearnedInKind(value) ? KIND_LABELS[value].all : value;
      case 'learn_method':
        return learnMethodLabel(value);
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
      case 'state':
        return {
          icon:
            value === 'confirmed'
              ? 'checkCircleFill'
              : value === 'known'
                ? 'checkCircle'
                : 'dashedCircle',
          color: value === 'confirmed' ? 'success' : value === 'known' ? 'primary' : undefined,
        };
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
      case 'connector':
        return { icon: resolveSource(value).icon };
      case 'learned_in':
        return learnedInKinds.get(value) === 'scan'
          ? { icon: 'radar' }
          : learnedInKinds.get(value) === 'chat'
            ? { icon: 'comment' }
            : { icon: 'dot', color: severityColor(investigationInfos.get(value)?.severity) };
      case 'learned_in_kind':
        return { icon: value === 'scan' ? 'radar' : value === 'chat' ? 'comment' : 'search' };
      case 'learn_method':
        return { icon: value === 'scan' ? 'radar' : value === 'chat' ? 'comment' : 'search' };
      case 'tag':
        return { icon: 'tag' };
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
  describeGroupRef.current = describeGroup;

  /**
   * Team and Service options are split like the filters on the other pages: confirmed first, then
   * suggested. A service nobody has recorded but the data shows counts as seen in data.
   */
  const ownershipGroup = (
    key: Dimension,
    value: string
  ): { state: 'confirmed' | 'known' | 'suggested' } | undefined => {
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
            : 'known',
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
          key === 'learned_in'
            ? (investigationInfos.get(value)?.createdAt ?? learnedInRecency.get(value) ?? undefined)
            : undefined,
        ...(grouped
          ? {
              group: grouped.state,
              badge: <StateMark state={grouped.state} />,
            }
          : {}),
      };
    });
  };
  // The map is coloured by type or by confidence; the chips in its toolbar are the key to it.
  const confidenceChips = CONFIDENCE_LEVELS.map((level) => ({
    value: level,
    label: getConfidenceLabel(level),
    count: levelTotals[level],
    icon: 'dot',
    color: confidenceColors[level],
  }));
  const typeChips = optionsFor('type', kindOptions)
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map(({ value, label, count, icon, iconColor }) => ({
      value,
      label,
      count,
      icon,
      color: iconColor,
    }));
  const stripBreakdown = facets.breakdownFor(groupBy);
  const stripValues: Record<Dimension, string[]> = {
    type: kindOptions,
    team: teams.map((team) => team.slug),
    service: serviceOptions,
    confidence: [...CONFIDENCE_LEVELS],
    source: sourceOptions,
    connector: connectorOptions,
    tag: tagOptions,
    learned_in: learnedInOptions,
    learn_method: [...new Set(graph.nodes.flatMap((node) => learnMethodsOf(node, node.foundIn)))],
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
      connector: i18n.translate('xpack.nightshift.knowledge.overview.dim.connector', {
        defaultMessage: 'Connector',
      }),
      tag: i18n.translate('xpack.nightshift.knowledge.overview.dim.tag', {
        defaultMessage: 'Tag',
      }),
      learned_in: i18n.translate('xpack.nightshift.knowledge.overview.dim.learnedIn', {
        defaultMessage: 'Learned in',
      }),
      learn_method: i18n.translate('xpack.nightshift.knowledge.overview.dim.learnMethod', {
        defaultMessage: 'Learn method',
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
    // Clicking a state icon shows only that state; clicking it again clears it.
    state: {
      isActive: (state: KnownState) => (filters.state ?? []).includes(state),
      toggle: (state: KnownState) =>
        setFilter('state', (filters.state ?? []).includes(state) ? [] : [state]),
    },
  };
  const groupByControls = (
    <EuiFlexGroup gutterSize="xs" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        <GroupByControl group={group} valueCounts={valueCounts} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <PopoverSelect<'type' | 'confidence'>
          label={i18n.translate('xpack.nightshift.knowledge.map.colourBy', {
            defaultMessage: 'Colour by',
          })}
          options={[
            {
              value: 'type',
              label: i18n.translate('xpack.nightshift.knowledge.map.colourByType', {
                defaultMessage: 'Type',
              }),
            },
            {
              value: 'confidence',
              label: i18n.translate('xpack.nightshift.knowledge.map.colourByConfidence', {
                defaultMessage: 'Confidence',
              }),
            },
          ]}
          value={colorBy}
          onChange={setColorBy}
          testSubject="nightshiftKnowledgeMapColourBy"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
  const dropdownOptions = (key: 'team' | 'service', values: string[]) =>
    optionsFor(key, values).map(({ value, label, count, group: optionGroup }) => ({
      value,
      label,
      count,
      group: optionGroup,
    }));
  // Source = system brands on nodes. Connector = sandbox instances (with Rescan).
  const countForConnectors = (matchValues: readonly string[]) => {
    const wanted = new Set(matchValues);
    return facets.matching.filter((node) =>
      (node.connectors ?? []).some((connector) => wanted.has(connector))
    ).length;
  };
  const coveredConnectors = new Set(
    sourceRescan.sources.flatMap((row) => connectorMatchValues(row))
  );
  const connectedRows = sourceRescan.sources.map((row) => {
    const matchValues = connectorMatchValues(row);
    const count = countForConnectors(matchValues);
    const label = row.name ?? row.filterValue;
    return {
      value: row.key,
      filterValue: row.filterValue,
      matchValues,
      label,
      count,
      sortCount: count,
      icon: resolveSource(row.scanSource ?? row.key).icon,
      action:
        row.scanSource && row.connectorId ? (
          <RescanButton
            name={label}
            isScanning={sourceRescan.isScanning(row)}
            onRescan={() => {
              sourceRescan.rescan(row, label);
              // Show what this connector's scan finds.
              setFilters({ ...filters, connector: [row.filterValue] });
            }}
          />
        ) : undefined,
    };
  });
  const entryOnlyConnectorOptions = optionsFor(
    'connector',
    connectorOptions.filter((value) => !coveredConnectors.has(value))
  );
  const entryOnlyConnectorRows = entryOnlyConnectorOptions.map(({ value, label, count, icon }) => ({
    value,
    filterValue: value,
    matchValues: [value],
    label,
    count,
    sortCount: count,
    icon,
    action: undefined,
  }));
  const connectorRows = [...connectedRows, ...entryOnlyConnectorRows].sort(
    (a, b) =>
      Number(b.value === SEEN_IN_ELASTICSEARCH) - Number(a.value === SEEN_IN_ELASTICSEARCH) ||
      b.sortCount - a.sortCount ||
      a.label.localeCompare(b.label)
  );
  const connectorDropdownOptions = connectorRows.map(({ value, label, count, icon, action }) => ({
    value,
    label,
    count,
    icon: icon ? <SourceLogo icon={icon} /> : undefined,
    action,
  }));
  const pickedConnectorKeys = connectorRows
    .filter(({ matchValues }) =>
      matchValues.some((value) => (liveFilters.connector ?? []).includes(value))
    )
    .map(({ value }) => value);
  const changeConnectorRows = (next: string[]) => {
    setFilter(
      'connector',
      next.map((key) => connectorRows.find(({ value }) => value === key)?.filterValue ?? key)
    );
  };
  const sourceDropdownOptions = optionsFor('source', sourceOptions)
    .slice()
    .sort(
      (a, b) =>
        Number(b.value === SEEN_IN_ELASTICSEARCH) - Number(a.value === SEEN_IN_ELASTICSEARCH) ||
        b.count - a.count ||
        a.label.localeCompare(b.label)
    )
    .map(({ value, label, count, icon }) => ({
      value,
      label,
      count,
      icon: icon ? <SourceLogo icon={icon} /> : undefined,
    }));
  // Team, Service, Source and Connector share one filter group, then Learned in. Entries per kind
  // of run come from the list itself, so the counts follow the other filters.
  const learnedInKindCounts = {
    investigation: facets.countWith('learned_in_kind', 'investigation'),
    scan: facets.countWith('learned_in_kind', 'scan'),
    chat: facets.countWith('learned_in_kind', 'chat'),
  };
  // Type and Confidence are filtered from the overview strip, so nothing is left in a side panel.
  const filterDropdowns = (
    <EuiFlexItem grow={false}>
      <EuiFilterGroup data-test-subj="nightshiftWikiFilters">
        <FilterDropdown
          bare
          multiple
          grouped
          label={i18n.translate('xpack.nightshift.knowledge.filters.team', {
            defaultMessage: 'Team',
          })}
          emptyState={filterEmpty.team}
          createAction={createTeamAction}
          isLoading={teamsLoading}
          optionActions="team"
          options={dropdownOptions(
            'team',
            teams.map((team) => team.slug)
          )}
          values={liveFilters.team ?? []}
          onChangeMany={(values) => setFilter('team', values)}
          onClear={() => setFilter('team', [])}
          testSubject="nightshiftWikiFilter-team"
        />
        <FilterDropdown
          bare
          multiple
          grouped
          label={i18n.translate('xpack.nightshift.knowledge.filters.service', {
            defaultMessage: 'Service',
          })}
          emptyState={filterEmpty.service}
          createAction={createServiceAction}
          isLoading={servicesLoading || countsLoading}
          optionActions="service"
          options={ownershipServiceOptions.map((option) => ({
            ...option,
            count: facets.countsFor('service').get(option.value) ?? 0,
          }))}
          values={liveFilters.service ?? []}
          onChangeMany={(values) => setFilter('service', values)}
          onClear={() => setFilter('service', [])}
          testSubject="nightshiftWikiFilter-service"
        />
        <FilterDropdown
          bare
          multiple
          label={i18n.translate('xpack.nightshift.knowledge.filters.source', {
            defaultMessage: 'Source',
          })}
          emptyState={filterEmpty.source}
          isLoading={sourceRescan.isLoading}
          options={sourceDropdownOptions}
          values={liveFilters.source ?? []}
          onChangeMany={(values) => setFilter('source', values)}
          onClear={() => setFilter('source', [])}
          testSubject="nightshiftWikiFilter-source"
        />
        <FilterDropdown
          bare
          multiple
          label={i18n.translate('xpack.nightshift.knowledge.filters.connector', {
            defaultMessage: 'Connector',
          })}
          emptyState={filterEmpty.connector}
          isLoading={sourceRescan.isLoading}
          options={connectorDropdownOptions}
          values={pickedConnectorKeys}
          onChangeMany={changeConnectorRows}
          onClear={() => setFilter('connector', [])}
          testSubject="nightshiftWikiFilter-connector"
        />
        <LearnedInFilter
          runIds={liveFilters.learned_in ?? []}
          kinds={(liveFilters.learned_in_kind ?? []).filter(isLearnedInKind)}
          onChange={(runIds, kinds) =>
            setFilters({ ...filters, learned_in: runIds, learned_in_kind: kinds })
          }
          kindCounts={learnedInKindCounts}
          labelOfRun={(id) => learnedInLabels.get(id) ?? investigationTitle(id)}
          testSubject="nightshiftWikiFilter-learnedIn"
        />
      </EuiFilterGroup>
    </EuiFlexItem>
  );
  const statsRow = (
    <StatsRow
      stats={stats}
      types={colorBy === 'type' ? typeChips : confidenceChips}
      selectedTypes={colorBy === 'type' ? (liveFilters.type ?? []) : (liveFilters.confidence ?? [])}
      onToggleType={(value) => {
        toggleFilter(colorBy === 'type' ? 'type' : 'confidence', value);
      }}
      selectedLevels={levels}
      onToggleLevel={(level) => toggleFilter('confidence', level)}
    />
  );
  // Full screen shows the same toolbar as the page, built from the same pieces and URL state:
  // search, Team and Service, Group by and Colour by on one row, then the overview strip.
  const mapToolbar = (
    <div data-test-subj="nightshiftKnowledgeMapToolbarContent">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem css={{ minInlineSize: 240 }}>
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
        {filterDropdowns}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {statsRow}
    </div>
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
      {/* Wraps: in a narrow page (a flyout is open) the search keeps a usable width and the
          filters drop to the next line, instead of the search shrinking to an empty box. */}
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        wrap
        className={css`
          flex: none;
        `}
      >
        <EuiFlexItem
          className={css`
            min-inline-size: 240px;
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
        {filterDropdowns}
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            isIconOnly
            buttonSize="m"
            legend={i18n.translate('xpack.nightshift.knowledge.view.legend', {
              defaultMessage: 'Wiki view',
            })}
            idSelected={view}
            options={VIEW_OPTIONS}
            onChange={(id) => navigate({ view: id === 'explore' ? undefined : id })}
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
        {statsRow}
        {data?.truncated ? (
          <>
            <EuiSpacer size="xs" />
            <EuiCallOut
              announceOnMount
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
      <RunWrap
        runs={foundRuns}
        nodes={results}
        teams={teams}
        onClear={() => setFilters({ ...filters, learned_in: [], learned_in_kind: [] })}
      >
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
                {view === 'explore' ? (
                  <ExploreView
                    mode="explore"
                    graph={resultsGraph}
                    height={Math.max(320, (scrollerHeight ?? MAP_HEIGHT) - 4)}
                    grouping={exploreGrouping}
                    colorOf={exploreColorOf}
                    stateColor={exploreStateColor}
                    sourceInfo={exploreSourceInfo}
                    controls={groupByControls}
                    selectedId={articleNode?.id ?? selected?.id ?? relationshipsOf}
                    onOpen={openFromMap}
                    onFilterBubble={(bubble) => {
                      if (bubble.kind === 'team') {
                        const slug = graph.byId.get(bubble.id)?.teamSlug;
                        if (slug) {
                          toggleFilter('team', slug);
                        }
                      } else if (bubble.id.startsWith('group:') && group !== 'none') {
                        toggleFilter(group as FilterKey, bubble.id.slice('group:'.length));
                      }
                    }}
                    // Full screen lives in the URL, so filters, Group by and Colour by keep it.
                    fullScreen={fullScreen}
                    onFullScreenChange={(on) =>
                      navigate({ fullscreen: on ? '1' : undefined }, { replace: true })
                    }
                    toolbar={mapToolbar}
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
                {view !== 'list' ? null : group !== 'none' ? (
                  <GroupedList
                    graph={graph}
                    nodes={results}
                    onOpen={open}
                    onFilterInvestigation={(id) => toggleFilter('learned_in', id)}
                    otherLabel={group === 'learn_method' ? ADDED_IN_NIGHTSHIFT : undefined}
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
                    onFilterInvestigation={(id) => toggleFilter('learned_in', id)}
                    onFilterEntry={entryFilterActions}
                  />
                )}
              </div>
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>
      </RunWrap>
      <ObjectFlyoutContext.Provider value={flyoutNavigation}>
        <ObjectFlyoutStack stack={stack} titleOf={flyoutTitle} renderEntry={renderFlyout} />
      </ObjectFlyoutContext.Provider>
    </div>
  );
}

/** Renders its children as they are: the wiki when no scan is being looked at. */
const PassThrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;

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
