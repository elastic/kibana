/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import {
  EuiPopover,
  EuiButtonIcon,
  type EuiContextMenuPanelDescriptor,
  EuiContextMenuItem,
  EuiContextMenu,
  EuiToolTip,
  useEuiScrollBar,
  useEuiTheme,
} from '@elastic/eui';
import { isEqual } from 'lodash';
import { css } from '@emotion/react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import useObservable from 'react-use/lib/useObservable';
import { i18n } from '@kbn/i18n';
import { getEditorExtensions, getSourceCommandQueryFromESQLQuery } from '@kbn/esql-utils';
import { EsqlSource } from '@kbn/data-source';
import {
  type RecommendedQuery,
  type ESQLRegistrySolutionId,
  QuerySource,
  ESQL_CLASSIC_SOLUTION_ID,
} from '@kbn/esql-types';
import {
  getRecommendedQueriesTemplates,
  getExplicitApproximation,
  getPatternQueryMode,
  type PatternQueryMode,
} from '@kbn/esql-language/src/commands/registry/options/recommended_queries';
import { getCategorizationField } from '@kbn/aiops-utils';
import { prettifyQueryTemplate } from '@kbn/esql-language/src/commands/registry/options/recommended_queries/utils';
import {
  getEffectiveProjectRouting,
  usePickerProjectRouting,
} from '../hooks/use_effective_project_routing';
import { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import { reportEsqlError } from '../report_error';
import type { ESQLEditorDeps } from '../types';
import { useEsqlEditorActions } from '../editor_actions/context';
import { HELP_PANEL_ID, RECOMMENDED_QUERIES_PANEL_ID } from './menu_constants';
import { documentationLabel, helpLabel } from './menu_i18n';

export const useMenuPopoverStyles = () => {
  const { euiTheme } = useEuiTheme();
  return css`
    width: 240px;
    padding: ${euiTheme.size.s};
    max-height: 350px;
    overflow-y: auto;
    ${useEuiScrollBar()};
  `;
};

export const useHelpMenuPanels = ({
  isOpen,
  hideRecommendedQueries,
  onOpenDocs,
  closeMenu,
}: {
  isOpen: boolean;
  hideRecommendedQueries?: boolean;
  onOpenDocs: () => void;
  closeMenu: () => void;
}): EuiContextMenuPanelDescriptor[] => {
  const {
    core: { http, chrome, analytics, pricing },
    esql,
  } = useKibana<ESQLEditorDeps>().services;
  const actions = useEsqlEditorActions();
  const currentQueryRef = useRef<string>('');
  currentQueryRef.current = actions?.currentQuery ?? '';
  const pickerProjectRouting = usePickerProjectRouting();

  const activeSolutionNavId = useObservable(chrome.getActiveSolutionNavId$());
  const activeSolutionId = activeSolutionNavId ?? ESQL_CLASSIC_SOLUTION_ID;

  const [dataviewDerived, setDataviewDerived] = useState<{
    queryForRecommendedQueries: string;
    timeFieldName: string | undefined;
    categorizationField: string | undefined;
    dataviewName: string | undefined;
    patternMode: PatternQueryMode;
  }>();

  const [solutionsRecommendedQueries, setSolutionsRecommendedQueries] = useState<
    RecommendedQuery[]
  >([]);

  const telemetryServiceRef = useRef(new ESQLEditorTelemetryService(analytics));

  useEffect(() => {
    let isMounted = true;
    if (!isOpen || hideRecommendedQueries) {
      return () => {
        isMounted = false;
      };
    }

    const getDataViewForQuery = async () => {
      const sourceQuery = getSourceCommandQueryFromESQLQuery(currentQueryRef.current);
      if (!sourceQuery) {
        setDataviewDerived(undefined);
        return;
      }
      try {
        const [source, license] = await Promise.all([
          EsqlSource.create({
            query: sourceQuery,
            http,
            projectRouting: getEffectiveProjectRouting(
              currentQueryRef.current,
              pickerProjectRouting
            ),
          }),
          esql?.getLicense().catch(() => undefined),
        ]);
        if (!isMounted) return;
        const columns = source.getColumns();
        const textFields = columns.filter(
          ({ esType }) => esType === 'text' || esType === 'match_only_text'
        );
        setDataviewDerived({
          queryForRecommendedQueries: `FROM ${source.title}`,
          timeFieldName: source.timeFieldName ?? columns.find(({ type }) => type === 'date')?.name,
          categorizationField: getCategorizationField(textFields.map(({ name }) => name)),
          patternMode: getPatternQueryMode(license, pricing?.getActiveProduct()),
          dataviewName: source.title,
        });
      } catch (error) {
        if (isMounted) {
          setDataviewDerived(undefined);
        }
      }
    };
    getDataViewForQuery();

    return () => {
      isMounted = false;
    };
  }, [http, esql, pricing, pickerProjectRouting, isOpen, hideRecommendedQueries]);

  const {
    queryForRecommendedQueries = '',
    timeFieldName,
    categorizationField,
    dataviewName,
    patternMode,
  } = dataviewDerived ?? {};

  const lastFetchedQueries = useRef<RecommendedQuery[]>([]);

  useEffect(() => {
    let cancelled = false;
    const getESQLExtensions = async () => {
      if (!activeSolutionId || !queryForRecommendedQueries) {
        return;
      }

      try {
        const query = currentQueryRef.current || queryForRecommendedQueries;
        const extensions = await getEditorExtensions(
          http,
          query,
          activeSolutionId as ESQLRegistrySolutionId
        );

        if (cancelled) return;
        // Only update state if the new data is actually different from the *last successfully set* data
        if (!isEqual(extensions.recommendedQueries, lastFetchedQueries.current)) {
          setSolutionsRecommendedQueries(extensions.recommendedQueries);
          lastFetchedQueries.current = extensions.recommendedQueries;
        }
      } catch (error) {
        reportEsqlError(error, { errorType: 'HelpExtensionsFetch' });
      }
    };

    getESQLExtensions();

    return () => {
      cancelled = true;
    };
  }, [activeSolutionId, http, queryForRecommendedQueries]);

  const esqlContextMenuPanels = useMemo(() => {
    const recommendedQueries = [];
    if (solutionsRecommendedQueries.length) {
      recommendedQueries.push(
        ...solutionsRecommendedQueries.map((recommendedQuery) => {
          // If the query is standalone, return the query string directly
          if (recommendedQuery.isStandalone) {
            return {
              label: recommendedQuery.name,
              queryString: recommendedQuery.query,
            };
          }

          const template = prettifyQueryTemplate(recommendedQuery.query);
          // Check if query starts with FROM or TS
          const startsWithTs = recommendedQuery.query.startsWith('TS');
          const queryString = startsWithTs
            ? `TS ${dataviewName ?? ''} ${template}`
            : `${queryForRecommendedQueries} ${template}`;

          return {
            label: recommendedQuery.name,
            queryString,
          };
        })
      );
    }
    // Handle the static recommended queries, no solutions specific
    if (queryForRecommendedQueries) {
      const recommendedQueriesFromStaticTemplates = getRecommendedQueriesTemplates({
        fromCommand: queryForRecommendedQueries,
        timeField: timeFieldName,
        categorizationField,
        patternMode,
        patternsOnly: !timeFieldName,
        explicitApproximation: getExplicitApproximation(currentQueryRef.current),
      });

      recommendedQueries.push(...recommendedQueriesFromStaticTemplates);
    }
    const panels = [
      {
        id: HELP_PANEL_ID,
        items: [
          {
            name: documentationLabel,
            icon: 'documentation',
            renderItem: () => (
              <EuiContextMenuItem
                key="quickReference"
                data-test-subj="esql-quick-reference"
                onClick={() => {
                  closeMenu();
                  onOpenDocs();
                }}
              >
                {documentationLabel}
              </EuiContextMenuItem>
            ),
          },
          ...(!hideRecommendedQueries && Boolean(recommendedQueries.length)
            ? [
                {
                  name: i18n.translate('esqlEditor.menu.exampleQueries', {
                    defaultMessage: 'Recommended queries',
                  }),
                  panel: RECOMMENDED_QUERIES_PANEL_ID,
                  'data-test-subj': 'esql-recommended-queries',
                },
              ]
            : []),
        ],
      },
      {
        id: RECOMMENDED_QUERIES_PANEL_ID,
        title: i18n.translate('esqlEditor.menu.exampleQueries', {
          defaultMessage: 'Recommended queries',
        }),
        items: recommendedQueries.map((query) => {
          return {
            name: query.label,
            onClick: () => {
              telemetryServiceRef.current.trackRecommendedQueryClicked(
                QuerySource.HELP,
                query.label
              );
              actions?.submitEsqlQuery?.(query.queryString);
              telemetryServiceRef.current.trackQuerySubmitted({
                source: QuerySource.HELP,
                query: query.queryString,
              });
              closeMenu();
            },
          };
        }),
      },
    ];
    return panels as EuiContextMenuPanelDescriptor[];
  }, [
    actions,
    categorizationField,
    patternMode,
    dataviewName,
    hideRecommendedQueries,
    queryForRecommendedQueries,
    solutionsRecommendedQueries,
    timeFieldName,
    onOpenDocs,
    closeMenu,
  ]);

  return esqlContextMenuPanels;
};

export const HelpPopover: React.FC<{
  onOpenDocs: () => void;
  /**
   * Hides the recommended-queries section (and skips deriving it). Use when the embedder
   * can't apply a picked query — i.e. no `submitEsqlQuery` action is wired.
   */
  hideRecommendedQueries?: boolean;
}> = ({ onOpenDocs, hideRecommendedQueries }) => {
  const [isOpen, setIsOpen] = useState(false);
  const closeMenu = useCallback(() => setIsOpen(false), []);
  const panels = useHelpMenuPanels({ isOpen, hideRecommendedQueries, onOpenDocs, closeMenu });
  const popoverStyles = useMenuPopoverStyles();

  return (
    <EuiPopover
      aria-label={helpLabel}
      button={
        <EuiToolTip position="top" content={helpLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            color="text"
            onClick={() => setIsOpen(!isOpen)}
            data-test-subj="esql-help-popover-button"
            size="xs"
            iconType="question"
            aria-label={helpLabel}
          />
        </EuiToolTip>
      }
      panelProps={{
        ['data-test-subj']: 'esql-menu-popover',
      }}
      isOpen={isOpen}
      closePopover={closeMenu}
      panelPaddingSize="none"
      display="block"
    >
      <div css={popoverStyles}>
        <EuiContextMenu initialPanelId={HELP_PANEL_ID} panels={panels} />
      </div>
    </EuiPopover>
  );
};
