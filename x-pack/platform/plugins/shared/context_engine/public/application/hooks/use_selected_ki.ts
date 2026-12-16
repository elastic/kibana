/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation, useRouteMatch } from 'react-router-dom';
import { reactRouterNavigate } from '@kbn/kibana-react-plugin/public';
import type { KiListItem } from '../../../common/http_api/knowledge_indicators';
import {
  CONTEXT_ENGINE_PATHS,
  KI_DOC_QUERY_PARAM,
  getAiIndexKnowledgeDocumentsPath,
  getKnowledgeDocumentGraphLocation,
  getKnowledgeDocumentLocation,
} from '../paths';

export interface SelectedKi {
  kiId: string;
  index: string;
}

export interface SelectKiOptions {
  /** Replace the current history entry instead of adding a new one. */
  replace?: boolean;
}

type KiLinkProps = ReturnType<typeof reactRouterNavigate>;

interface RouterLocation {
  pathname: string;
  search: string;
}

const toRouterLocation = ({
  path,
  params,
}: {
  path: string;
  params: Record<string, string>;
}): RouterLocation => ({ pathname: path, search: `?${new URLSearchParams(params)}` });

interface UseSelectedKiResult {
  selectedKi: SelectedKi | undefined;
  selectKi: (ki: Pick<KiListItem, 'id' | 'index'>, options?: SelectKiOptions) => void;
  /** `href` and `onClick` for a link that selects the KI, like `selectKi`. */
  getKiLinkProps: (ki: Pick<KiListItem, 'id' | 'index'>) => KiLinkProps;
  /** `href` and `onClick` for a link that opens the KI selected in the Graph view. */
  getKiGraphLinkProps: (ki: Pick<KiListItem, 'id' | 'index'>) => KiLinkProps;
  /** Closes the open document (replaces the history entry). */
  clearSelectedKi: () => void;
}

/**
 * Reads and writes the Knowledge document selected on the tab:
 * `/ai_index/<id>/knowledge_documents/<index>?doc=<id>`.
 */
export const useSelectedKi = (): UseSelectedKiResult => {
  const history = useHistory();
  const { search } = useLocation();
  const match = useRouteMatch<{ id: string; index?: string }>({
    path: [
      CONTEXT_ENGINE_PATHS.detailKnowledgeDocument,
      CONTEXT_ENGINE_PATHS.detailKnowledgeDocuments,
    ],
    exact: true,
  });
  const aiIndexId = match?.params.id ?? '';
  const indexParam = match?.params.index ?? '';

  const selectedKi = useMemo((): SelectedKi | undefined => {
    const kiId = new URLSearchParams(search).get(KI_DOC_QUERY_PARAM);
    if (kiId === null || kiId.length === 0) {
      return undefined;
    }
    return { kiId, index: indexParam };
  }, [indexParam, search]);

  // A fresh query: the document is the only page state in the URL.
  const kiLocation = useCallback(
    ({ id, index }: Pick<KiListItem, 'id' | 'index'>): RouterLocation =>
      toRouterLocation(getKnowledgeDocumentLocation(aiIndexId, { id, index })),
    [aiIndexId]
  );

  const selectKi = useCallback(
    (ki: Pick<KiListItem, 'id' | 'index'>, { replace = false }: SelectKiOptions = {}) => {
      const location = kiLocation(ki);
      if (replace) {
        history.replace(location);
        return;
      }
      history.push(location);
    },
    [history, kiLocation]
  );

  const getKiLinkProps = useCallback(
    (ki: Pick<KiListItem, 'id' | 'index'>) => reactRouterNavigate(history, kiLocation(ki)),
    [history, kiLocation]
  );

  const getKiGraphLinkProps = useCallback(
    ({ id, index }: Pick<KiListItem, 'id' | 'index'>) =>
      reactRouterNavigate(
        history,
        toRouterLocation(getKnowledgeDocumentGraphLocation(aiIndexId, { id, index }))
      ),
    [aiIndexId, history]
  );

  const clearSelectedKi = useCallback(() => {
    history.replace({ pathname: getAiIndexKnowledgeDocumentsPath(aiIndexId), search: '' });
  }, [aiIndexId, history]);

  return { selectedKi, selectKi, getKiLinkProps, getKiGraphLinkProps, clearSelectedKi };
};
