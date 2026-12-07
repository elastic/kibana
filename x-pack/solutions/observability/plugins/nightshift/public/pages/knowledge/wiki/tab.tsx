/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButtonGroup,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { useHistory, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
import { useTeams } from '../../../data/ownership/use_ownership';
import { useFetchInvestigationServices } from '../../../data/investigations/use_fetch_investigation_services';
import { MemoryPageView } from '../memory/page_view';
import { TreeView } from '../decision_trees/tree_view';
import { useDecisionTrees } from '../decision_trees/use_decision_trees';
import { WikiPageView } from './page_view';
import { ServiceView } from './service_view';
import { TeamView } from './team_view';
import { useWikiPages } from './use_wiki';
import { useAllMemoryPages } from './use_all_knowledge';
import {
  buildKnowledgeGraph,
  filterGraph,
  matchesQuery,
  memoryNodeId,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
  treeNodeId,
  type Certainty,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { layoutKnowledgeGraph } from './graph_layout';
import { KnowledgeMap } from './knowledge_map';
import { OverviewPanel } from './details_panel';
import { ConfirmStrip } from './confirm_strip';
import { RecentFeed } from './recent_feed';
import { useAskNightshift } from './use_ask_nightshift';
import { CERTAINTIES, KnowledgeFilters } from './knowledge_filters';
import { KnowledgeList, buildRows, sortByUpdated } from './knowledge_list';
import { ArticleFlyout } from './article_reader';
import { KIND_ICONS } from './kind_style';

type WikiView = 'map' | 'list';

const MAP_HEIGHT = 620;

/** The URL keys that open one entry; only one is set at a time. */
const ARTICLE_KEYS = ['service', 'team', 'page', 'memory', 'tree'] as const;
const CLEAR_ARTICLE = Object.fromEntries(ARTICLE_KEYS.map((key) => [key, undefined])) as Record<
  (typeof ARTICLE_KEYS)[number],
  undefined
>;

type UrlChanges = Record<string, string | string[] | undefined>;

const VIEW_OPTIONS = [
  {
    id: 'map',
    label: i18n.translate('xpack.nightshift.knowledge.view.map', { defaultMessage: 'View map' }),
    iconType: 'graphApp',
    toolTipContent: i18n.translate('xpack.nightshift.knowledge.view.mapTooltip', {
      defaultMessage: 'View map',
    }),
    'data-test-subj': 'nightshiftKnowledgeViewMap',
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

export function WikiTab() {
  const { euiTheme } = useEuiTheme();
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
  const kinds = useMemo(
    () => params.getAll('type').filter((kind): kind is KnowledgeNodeKind => kind in KIND_ICONS),
    [params]
  );
  const statuses = useMemo(
    () =>
      params
        .getAll('status')
        .filter((status): status is Certainty => CERTAINTIES.includes(status as Certainty)),
    [params]
  );
  // A first visit gets the map; picking a type means you are looking for entries, so the list.
  const viewParam = params.get('view');
  const view: WikiView =
    viewParam === 'map' || viewParam === 'list' ? viewParam : kinds.length > 0 ? 'list' : 'map';

  const [query, setQuery] = useState('');
  const [focusKey, setFocusKey] = useState(0);

  const { data, isLoading, isError } = useWikiPages();
  const { data: ownership } = useTeams();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const ask = useAskNightshift();

  const teams = useMemo(() => ownership?.teams ?? [], [ownership]);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const trees = useMemo(() => treeData?.trees ?? [], [treeData]);
  const graph = useMemo(
    () => buildKnowledgeGraph({ pages, teams, serviceCounts, memories, trees }),
    [pages, teams, serviceCounts, memories, trees]
  );
  // The facets count within the status filter so every type stays visible to pick.
  const statusGraph = useMemo(
    () =>
      statuses.length ? filterGraph(graph, (node) => statuses.includes(node.certainty)) : graph,
    [graph, statuses]
  );
  const filtered = useMemo(
    () =>
      kinds.length ? filterGraph(statusGraph, (node) => kinds.includes(node.kind)) : statusGraph,
    [statusGraph, kinds]
  );
  const layout = useMemo(() => layoutKnowledgeGraph(filtered), [filtered]);

  const results = useMemo(
    () =>
      query.trim()
        ? filtered.nodes
            .filter((node) => matchesQuery(node, query))
            .sort(
              (a, b) =>
                Number(b.kind === 'team') - Number(a.kind === 'team') ||
                b.investigations - a.investigations ||
                a.label.localeCompare(b.label)
            )
        : undefined,
    [filtered, query]
  );
  const matches = useMemo(
    () => (results ? new Set(results.map((node) => node.id)) : undefined),
    [results]
  );
  const listNodes = results ?? filtered.nodes;
  // Prev/next in the reader walks the list in the order the list shows it by default.
  const listOrder = useMemo(
    () => sortByUpdated(buildRows(graph, listNodes)).map((row) => row.node),
    [graph, listNodes]
  );

  /** Changes some URL keys and keeps the rest, so filters and view survive opening an entry. */
  const navigate = useCallback(
    (changes: UrlChanges, push = false) => {
      const next = new URLSearchParams(search);
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key);
        for (const item of Array.isArray(value) ? value : value ? [value] : []) {
          next.append(key, item);
        }
      }
      const location = { search: next.toString() };
      if (push) {
        history.push(location);
      } else {
        history.replace(location);
      }
    },
    [history, search]
  );

  const open = useCallback(
    (node: KnowledgeNode) => {
      const article: UrlChanges =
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
      navigate({ ...CLEAR_ARTICLE, node: undefined, ...article }, true);
    },
    [navigate]
  );
  /** Opens the entry and, on the map, also selects and centres it under the flyout. */
  const openFromAnywhere = useCallback(
    (id: string) => {
      const node = graph.byId.get(id);
      if (!node) {
        return;
      }
      const article: UrlChanges =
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
      navigate({ ...CLEAR_ARTICLE, node: view === 'map' ? id : undefined, ...article }, true);
      setFocusKey((key) => key + 1);
    },
    [graph, navigate, view]
  );

  const setKinds = (next: KnowledgeNodeKind[]) => navigate({ type: next }, true);
  // Toggled from the map's side panel, so stay on the map rather than switching to the list.
  const toggleKind = (kind: KnowledgeNodeKind) =>
    navigate(
      {
        type: kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind],
        view: 'map',
      },
      true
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
  const isArticle = articleNodeId !== undefined;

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
  // Service and team pages are reached through their own node; other pages by their page id.
  const articleNode = articleNodeId
    ? (graph.byId.get(articleNodeId) ??
      graph.nodes.find((node) => node.pageId !== undefined && node.pageId === pageParam))
    : undefined;
  const articleIndex = articleNode ? listOrder.findIndex((node) => node.id === articleNode.id) : -1;

  const filterBar = (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem
        className={css`
          min-width: 240px;
        `}
      >
        <EuiFieldSearch
          fullWidth
          value={query}
          placeholder={i18n.translate('xpack.nightshift.knowledge.searchPlaceholder', {
            defaultMessage: 'Search teams, services, alerts, runbooks…',
          })}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          // Only Enter jumps to the best match; EuiFieldSearch's onSearch also fires on blur, which
          // would override a result the user clicked.
          onKeyDown={(event) => {
            if (event.key !== 'Enter') {
              return;
            }
            const first = results?.[0];
            if (first) {
              openFromAnywhere(first.id);
            }
          }}
          data-test-subj="nightshiftKnowledgeSearch"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <KnowledgeFilters
          nodes={graph.nodes}
          kinds={kinds}
          statuses={statuses}
          onKindsChange={setKinds}
          onStatusesChange={(next) => navigate({ status: next }, true)}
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
          onChange={(id) => navigate({ view: id, ...CLEAR_ARTICLE }, true)}
          data-test-subj="nightshiftKnowledgeView"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const flyout = isArticle ? (
    <ArticleFlyout
      graph={graph}
      node={articleNode}
      previous={articleIndex > 0 ? listOrder[articleIndex - 1] : undefined}
      next={
        articleIndex >= 0 && articleIndex < listOrder.length - 1
          ? listOrder[articleIndex + 1]
          : undefined
      }
      onClose={() => navigate({ ...CLEAR_ARTICLE, node: undefined }, true)}
      onOpenKind={(kind) => navigate({ ...CLEAR_ARTICLE, type: [kind], view: 'list' }, true)}
      onOpen={open}
      onAsk={ask}
    >
      {serviceParam ? (
        <ServiceView
          key={serviceParam}
          service={serviceParam}
          pages={pages}
          canManage={canManage}
          hideMeta
          onSelectPage={(id) => navigate({ ...CLEAR_ARTICLE, page: id || undefined }, true)}
        />
      ) : teamParam ? (
        <TeamView
          key={teamParam}
          slug={teamParam}
          pages={pages}
          canManage={canManage}
          hideMeta
          onSelectPage={(id) => navigate({ ...CLEAR_ARTICLE, page: id || undefined }, true)}
        />
      ) : memoryParam ? (
        <MemoryPageView
          key={memoryParam}
          pageId={memoryParam}
          onSelectPage={(id) => navigate({ ...CLEAR_ARTICLE, memory: id }, true)}
          onSelectKeyword={(keyword) => {
            setQuery(keyword);
            navigate({ ...CLEAR_ARTICLE }, true);
          }}
          onDeleted={() => navigate({ ...CLEAR_ARTICLE }, true)}
        />
      ) : treeParam ? (
        <TreeView key={treeParam} symptom={treeParam} />
      ) : pageParam ? (
        <WikiPageView
          key={pageParam}
          pageId={pageParam}
          canManage={canManage}
          hideMeta
          onArchived={() => navigate({ ...CLEAR_ARTICLE }, true)}
        />
      ) : null}
    </ArticleFlyout>
  ) : null;

  return (
    <div data-test-subj="nightshiftWikiTab">
      {filterBar}
      <EuiSpacer size="m" />
      <ConfirmStrip
        graph={filtered}
        teams={teams}
        canManage={canManage}
        onSelect={openFromAnywhere}
        onShowAll={() => navigate({ status: ['unconfirmed'] }, true)}
        onAsk={ask}
      />
      <EuiSpacer size="s" />
      {view === 'list' ? (
        <EuiPanel hasBorder hasShadow={false} paddingSize="m">
          <KnowledgeList graph={graph} nodes={listNodes} onOpen={open} />
        </EuiPanel>
      ) : (
        <>
          <EuiFlexGroup gutterSize="m" alignItems="stretch" responsive>
            <EuiFlexItem
              className={css`
                min-width: 0;
              `}
            >
              <EuiPanel hasBorder hasShadow={false} paddingSize="none">
                <KnowledgeMap
                  // A new set of filters is a new picture: fit it again from scratch.
                  key={`${kinds.join(',')}|${statuses.join(',')}`}
                  graph={filtered}
                  layout={layout}
                  hidden={EMPTY}
                  matches={matches}
                  selectedId={articleNode?.id ?? selected?.id}
                  focusKey={focusKey}
                  onSelect={(id) => (id ? openFromAnywhere(id) : undefined)}
                  height={MAP_HEIGHT}
                />
              </EuiPanel>
            </EuiFlexItem>
            <EuiFlexItem
              grow={false}
              className={css`
                inline-size: 360px;
                max-inline-size: 100%;
              `}
            >
              <EuiPanel
                hasBorder
                hasShadow={false}
                paddingSize="m"
                className={css`
                  block-size: ${MAP_HEIGHT}px;
                  overflow-y: auto;
                `}
              >
                <OverviewPanel
                  graph={statusGraph}
                  selectedKinds={kinds}
                  onToggleKind={toggleKind}
                  results={results}
                  query={query}
                  onSelect={openFromAnywhere}
                />
              </EuiPanel>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          <EuiPanel
            hasBorder
            hasShadow={false}
            paddingSize="m"
            className={css`
              background: ${euiTheme.colors.backgroundBasePlain};
            `}
          >
            <RecentFeed graph={filtered} teams={teams} onSelect={openFromAnywhere} />
          </EuiPanel>
        </>
      )}
      {flyout}
    </div>
  );
}

const EMPTY = new Set<string>();
