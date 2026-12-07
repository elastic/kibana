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
import { useDecisionTrees } from '../decision_trees/use_decision_trees';
import { useWikiPages } from './use_wiki';
import { useAllMemoryPages } from './use_all_knowledge';
import {
  UNOWNED_CLUSTER,
  buildKnowledgeGraph,
  filterGraph,
  relatedScope,
  teamScope,
  matchesQuery,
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
import { ConfirmStrip } from './confirm_strip';
import { RecentFeed } from './recent_feed';
import { useAskNightshift, useAskNightshiftMessage } from './use_ask_nightshift';
import { KnowledgeFilters, TypeChips } from './knowledge_filters';
import { KnowledgeList, buildRows, sortByUpdated } from './knowledge_list';
import { EntryFlyout } from './entry_flyout';
import { SourceFilter, TeamFilter } from './sources';
import { KIND_ICONS } from './kind_style';
import { CONFIDENCE_LEVELS, confidenceOf, type ConfidenceLevel } from './confidence';

type WikiView = 'map' | 'list';

const MAP_HEIGHT = 640;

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
  // `team` opens a team's entry, so the Team filter has its own key.
  const teamFilter = useMemo(() => params.getAll('teamFilter'), [params]);
  const sourceFilter = useMemo(() => params.getAll('source'), [params]);
  const relatedTo = params.get('related') ?? undefined;
  const kinds = useMemo(
    () => params.getAll('type').filter((kind): kind is KnowledgeNodeKind => kind in KIND_ICONS),
    [params]
  );
  const levels = useMemo(
    () =>
      params
        .getAll('confidence')
        .filter((level): level is ConfidenceLevel =>
          CONFIDENCE_LEVELS.includes(level as ConfidenceLevel)
        ),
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
  const askMessage = useAskNightshiftMessage();

  const teams = useMemo(() => ownership?.teams ?? [], [ownership]);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const trees = useMemo(() => treeData?.trees ?? [], [treeData]);
  const graph = useMemo(
    () => buildKnowledgeGraph({ pages, teams, serviceCounts, memories, trees }),
    [pages, teams, serviceCounts, memories, trees]
  );
  // Counts for the Type filter and chips stay within the confidence filter and the search.
  // Team, Related to and Source narrow what the wiki is about; the other filters count within it.
  const teamCounts = useMemo(
    () => Object.fromEntries(teams.map((team) => [team.slug, teamScope(graph, team.slug).size])),
    [graph, teams]
  );
  const scopeGraph = useMemo(() => {
    let scope: Set<string> | undefined;
    if (teamFilter.length > 0) {
      scope = new Set(teamFilter.flatMap((slug) => [...teamScope(graph, slug)]));
    }
    if (relatedTo && graph.byId.has(relatedTo)) {
      const related = relatedScope(graph, relatedTo);
      scope = scope ? new Set([...scope].filter((id) => related.has(id))) : related;
    }
    const inSource = (node: KnowledgeNode) =>
      sourceFilter.length === 0 || (node.sources ?? []).some((id) => sourceFilter.includes(id));
    return scope || sourceFilter.length
      ? filterGraph(graph, (node) => (!scope || scope.has(node.id)) && inSource(node))
      : graph;
  }, [graph, teamFilter, relatedTo, sourceFilter]);
  const levelGraph = useMemo(
    () =>
      levels.length
        ? filterGraph(scopeGraph, (node) => levels.includes(confidenceOf(node).level))
        : scopeGraph,
    [scopeGraph, levels]
  );
  const filtered = useMemo(
    () =>
      kinds.length ? filterGraph(levelGraph, (node) => kinds.includes(node.kind)) : levelGraph,
    [levelGraph, kinds]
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
  const chipNodes = useMemo(
    () =>
      query.trim()
        ? levelGraph.nodes.filter((node) => matchesQuery(node, query))
        : levelGraph.nodes,
    [levelGraph, query]
  );
  const listNodes = results ?? filtered.nodes;
  const resultsGraph = useMemo(
    () => (matches ? filterGraph(filtered, (node) => matches.has(node.id)) : filtered),
    [filtered, matches]
  );
  // Prev/next in the flyout walks the list in the order the list shows it by default.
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
    (node: KnowledgeNode) =>
      navigate({ ...CLEAR_ARTICLE, node: undefined, ...articleChanges(node) }, true),
    [navigate]
  );
  /** Opens the entry and, on the map, also selects and centres it beside the flyout. */
  const openFromAnywhere = useCallback(
    (id: string) => {
      const node = graph.byId.get(id);
      if (!node) {
        return;
      }
      navigate(
        { ...CLEAR_ARTICLE, node: view === 'map' ? id : undefined, ...articleChanges(node) },
        true
      );
      setFocusKey((key) => key + 1);
    },
    [graph, navigate, view]
  );

  const setKinds = (next: KnowledgeNodeKind[]) => navigate({ type: next }, true);
  const toggleKind = (kind: KnowledgeNodeKind) =>
    navigate(
      {
        type: kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind],
        // The chips sit over the current view; keep it rather than switching to the list.
        view,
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
  const relatedNode = relatedTo ? graph.byId.get(relatedTo) : undefined;
  // A link to a service or team the wiki has never written about still opens an entry for it.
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
  const articleIndex = articleNode ? listOrder.findIndex((node) => node.id === articleNode.id) : -1;

  return (
    <div data-test-subj="nightshiftWikiTab">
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
            onChange={(event) => setQuery(event.target.value)}
            // Only Enter jumps to the best match; EuiFieldSearch's onSearch also fires on blur,
            // which would override a result the user clicked.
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
            nodes={scopeGraph.nodes}
            kinds={kinds}
            levels={levels}
            onKindsChange={setKinds}
            onLevelsChange={(next) => navigate({ confidence: next }, true)}
          >
            <TeamFilter
              teams={teams}
              counts={teamCounts}
              selected={teamFilter}
              onChange={(next) => navigate({ teamFilter: next }, true)}
            />
            <SourceFilter
              nodes={graph.nodes}
              selected={sourceFilter}
              onChange={(next) => navigate({ source: next }, true)}
            />
          </KnowledgeFilters>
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
            onChange={(id) => navigate({ view: id }, true)}
            data-test-subj="nightshiftKnowledgeView"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {relatedNode ? (
        <>
          <EuiBadge
            color="primary"
            iconType="cross"
            iconSide="right"
            iconOnClick={() => navigate({ related: undefined }, true)}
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
          <EuiSpacer size="s" />
        </>
      ) : null}
      <TypeChips nodes={chipNodes} kinds={kinds} onToggle={toggleKind} />
      <EuiSpacer size="m" />
      <ConfirmStrip
        graph={resultsGraph}
        teams={teams}
        canManage={canManage}
        onSelect={openFromAnywhere}
        onShowAll={() => navigate({ confidence: ['low', 'medium'] }, true)}
        onAsk={ask}
        onAskMessage={askMessage}
      />
      <EuiSpacer size="s" />
      {view === 'list' ? (
        <EuiPanel hasBorder hasShadow={false} paddingSize="m">
          <KnowledgeList graph={graph} nodes={listNodes} onOpen={open} />
        </EuiPanel>
      ) : (
        <>
          <EuiPanel hasBorder hasShadow={false} paddingSize="none">
            <KnowledgeMap
              // A new set of filters is a new picture: fit it again from scratch.
              key={`${kinds.join(',')}|${levels.join(',')}|${teamFilter.join(',')}|${sourceFilter.join(',')}|${relatedTo ?? ''}`}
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
      {isArticle ? (
        <EntryFlyout
          graph={graph}
          node={articleNode}
          previous={articleIndex > 0 ? listOrder[articleIndex - 1] : undefined}
          next={
            articleIndex >= 0 && articleIndex < listOrder.length - 1
              ? listOrder[articleIndex + 1]
              : undefined
          }
          onClose={() => navigate({ ...CLEAR_ARTICLE, node: undefined }, true)}
          onOpenKind={(kind) =>
            navigate({ ...CLEAR_ARTICLE, node: undefined, type: [kind], view: 'list' }, true)
          }
          onOpen={open}
          onAsk={ask}
          onShowRelated={(node) =>
            navigate({ related: node.id, view: view === 'map' ? 'map' : 'list' }, true)
          }
        />
      ) : null}
    </div>
  );
}

const EMPTY = new Set<string>();
