/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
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
import { WikiPageView } from './page_view';
import { ServiceView } from './service_view';
import { TeamView } from './team_view';
import { useWikiPages } from './use_wiki';
import {
  buildKnowledgeGraph,
  matchesQuery,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { layoutKnowledgeGraph } from './graph_layout';
import { KnowledgeMap } from './knowledge_map';
import { NodeDetails, OverviewPanel } from './details_panel';
import { ConfirmStrip } from './confirm_strip';
import { RecentFeed } from './recent_feed';
import { useAskNightshift } from './use_ask_nightshift';

type CertaintyFilter = 'all' | 'confirmed' | 'unconfirmed';

const MAP_HEIGHT = 620;

const CERTAINTY_OPTIONS: Array<{ id: CertaintyFilter; label: string }> = [
  {
    id: 'all',
    label: i18n.translate('xpack.nightshift.knowledge.certainty.all', { defaultMessage: 'All' }),
  },
  {
    id: 'confirmed',
    label: i18n.translate('xpack.nightshift.knowledge.certainty.confirmed', {
      defaultMessage: 'Confirmed',
    }),
  },
  {
    id: 'unconfirmed',
    label: i18n.translate('xpack.nightshift.knowledge.certainty.unconfirmed', {
      defaultMessage: 'Not confirmed',
    }),
  },
];

export function WikiTab() {
  const { euiTheme } = useEuiTheme();
  const { nightshift } = useKibana().services.application.capabilities;
  const { canManage } = getNightshiftCapabilities(nightshift);
  const history = useHistory();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const serviceParam = params.get('service') ?? undefined;
  const teamParam = params.get('team') ?? undefined;
  const pageParam = params.get('page') ?? undefined;
  const selectedId = params.get('node') ?? undefined;

  const [query, setQuery] = useState('');
  const [certainty, setCertainty] = useState<CertaintyFilter>('all');
  const [hiddenKinds, setHiddenKinds] = useState<Set<KnowledgeNodeKind>>(new Set());
  const [focusKey, setFocusKey] = useState(0);

  const { data, isLoading, isError } = useWikiPages();
  const { data: ownership } = useTeams();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const ask = useAskNightshift();

  const teams = useMemo(() => ownership?.teams ?? [], [ownership]);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const graph = useMemo(
    () => buildKnowledgeGraph({ pages, teams, serviceCounts }),
    [pages, teams, serviceCounts]
  );
  const layout = useMemo(() => layoutKnowledgeGraph(graph), [graph]);

  const hidden = useMemo(
    () =>
      new Set(
        graph.nodes
          .filter(
            (node) =>
              hiddenKinds.has(node.kind) || (certainty !== 'all' && node.certainty !== certainty)
          )
          .map((node) => node.id)
      ),
    [graph, hiddenKinds, certainty]
  );
  const results = useMemo(
    () =>
      query.trim()
        ? graph.nodes
            .filter((node) => !hidden.has(node.id) && matchesQuery(node, query))
            .sort(
              (a, b) =>
                Number(b.kind === 'team') - Number(a.kind === 'team') ||
                b.investigations - a.investigations ||
                a.label.localeCompare(b.label)
            )
        : undefined,
    [graph, hidden, query]
  );
  const matches = useMemo(
    () => (results ? new Set(results.map((node) => node.id)) : undefined),
    [results]
  );

  const setSearch = useCallback(
    (next: Record<string, string | undefined>, push = false) => {
      const nextParams = new URLSearchParams();
      for (const [key, value] of Object.entries(next)) {
        if (value) {
          nextParams.set(key, value);
        }
      }
      const location = { search: nextParams.toString() };
      if (push) {
        history.push(location);
      } else {
        history.replace(location);
      }
    },
    [history]
  );

  const select = useCallback(
    (id: string | undefined, follow = false) => {
      setSearch({ node: id });
      if (follow) {
        setFocusKey((key) => key + 1);
      }
    },
    [setSearch]
  );
  const selectAndFollow = useCallback((id: string) => select(id, true), [select]);

  const open = useCallback(
    (node: KnowledgeNode) => {
      if (node.kind === 'team' && node.teamSlug) {
        setSearch({ team: node.teamSlug }, true);
      } else if (node.kind === 'service') {
        setSearch({ service: node.service ?? node.label }, true);
      } else if (node.pageId) {
        setSearch({ page: node.pageId }, true);
      }
    },
    [setSearch]
  );

  const articleNodeId = serviceParam
    ? serviceNodeId(serviceParam)
    : teamParam
      ? teamNodeId(teamParam)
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
  const backToMap = () => setSearch({ node: articleNode?.id }, true);

  const searchBar = (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem>
        <EuiFieldSearch
          fullWidth
          value={query}
          incremental
          placeholder={i18n.translate('xpack.nightshift.knowledge.searchPlaceholder', {
            defaultMessage: 'Search teams, services, alerts, runbooks…',
          })}
          onChange={(event) => {
            setQuery(event.target.value);
            if (isArticle) {
              setSearch({});
            }
          }}
          onSearch={(value) => {
            setQuery(value);
            const first = graph.nodes.find(
              (node) => !hidden.has(node.id) && value.trim() && matchesQuery(node, value)
            );
            if (first) {
              select(first.id, true);
            }
          }}
          data-test-subj="nightshiftKnowledgeSearch"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend={i18n.translate('xpack.nightshift.knowledge.certainty.legend', {
            defaultMessage: 'Certainty',
          })}
          options={CERTAINTY_OPTIONS}
          idSelected={certainty}
          onChange={(id) => setCertainty(id as CertaintyFilter)}
          buttonSize="m"
          data-test-subj="nightshiftKnowledgeCertainty"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  if (isArticle) {
    return (
      <div data-test-subj="nightshiftWikiTab">
        {searchBar}
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              iconType="arrowLeft"
              size="s"
              onClick={backToMap}
              data-test-subj="nightshiftKnowledgeBack"
            >
              {i18n.translate('xpack.nightshift.knowledge.back', {
                defaultMessage: 'Knowledge map',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem />
          {ask && articleNode ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                iconType="sparkles"
                onClick={() => ask(articleNode)}
                data-test-subj="nightshiftKnowledgeArticleAsk"
              >
                {i18n.translate('xpack.nightshift.knowledge.articleAsk', {
                  defaultMessage: 'Ask Nightshift to update',
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiPanel hasBorder hasShadow={false} paddingSize="l">
          {serviceParam ? (
            <ServiceView
              key={serviceParam}
              service={serviceParam}
              pages={pages}
              canManage={canManage}
              onSelectPage={(id) => setSearch({ page: id || undefined }, true)}
            />
          ) : teamParam ? (
            <TeamView
              key={teamParam}
              slug={teamParam}
              pages={pages}
              canManage={canManage}
              onSelectPage={(id) => setSearch({ page: id || undefined }, true)}
            />
          ) : pageParam ? (
            <WikiPageView
              key={pageParam}
              pageId={pageParam}
              canManage={canManage}
              onArchived={() => setSearch({}, true)}
            />
          ) : null}
        </EuiPanel>
      </div>
    );
  }

  return (
    <div data-test-subj="nightshiftWikiTab">
      {searchBar}
      <EuiSpacer size="m" />
      <ConfirmStrip
        graph={graph}
        teams={teams}
        canManage={canManage}
        onSelect={selectAndFollow}
        onShowAll={() => setCertainty('unconfirmed')}
        onAsk={ask}
      />
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="m" alignItems="stretch" responsive>
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiPanel hasBorder hasShadow={false} paddingSize="none">
            <KnowledgeMap
              graph={graph}
              layout={layout}
              hidden={hidden}
              matches={matches}
              selectedId={selected?.id}
              focusKey={focusKey}
              onSelect={(id) => select(id, id !== undefined)}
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
            {selected ? (
              <NodeDetails
                key={selected.id}
                graph={graph}
                node={selected}
                teams={teams}
                canManage={canManage}
                onSelect={selectAndFollow}
                onOpen={open}
                onClose={() => select(undefined)}
                onAsk={ask}
              />
            ) : (
              <OverviewPanel
                graph={graph}
                hiddenKinds={hiddenKinds}
                onToggleKind={(kind) =>
                  setHiddenKinds((current) => {
                    const next = new Set(current);
                    if (next.has(kind)) {
                      next.delete(kind);
                    } else {
                      next.add(kind);
                    }
                    return next;
                  })
                }
                results={results}
                query={query}
                onSelect={selectAndFollow}
              />
            )}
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
        <RecentFeed graph={graph} teams={teams} onSelect={selectAndFollow} />
      </EuiPanel>
    </div>
  );
}
