/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { EuiButtonIcon, EuiFlexItem, EuiIcon, EuiToolTip } from '@elastic/eui';
import type { EuiFlyoutProps } from '@elastic/eui';
import { StardustWrapper } from '@kbn/content-management-favorites-public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { LanguageDocumentationFlyout } from '@kbn/language-documentation';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useEsqlEditorActions } from '../editor_actions/context';
import type { ESQLEditorDeps } from '../types';
import { useNlToEsqlCheck } from '../hooks/use_nl_to_esql_check';
import { searchPlaceholder } from '../editor_visor/visor_i18n';
import { KeyboardShortcuts } from '../editor_footer/keyboard_shortcuts';
import { QueryWrapComponent } from '../editor_footer/query_wrap_component';
import { MagnifySparklesIcon } from './magnify_sparkles_icon';
import { CreateViewModal } from '../save_as_view/create_view_modal';
import { createViewLabel } from '../save_as_view/create_view_i18n';
import { ViewCreatedSource } from '../telemetry/telemetry_service';
import { useApplySavedView } from '../save_as_view/use_apply_saved_view';
import { useCanCreateView } from '../save_as_view/use_can_create_view';
import type { OverflowItem } from './overflow_menu';
import { HELP_PANEL_ID } from './menu_constants';
import { MoreActionsButton } from './more_actions_button';
import {
  addStarredQueryLabel,
  helpLabel,
  hideHistoryLabel,
  removeStarredQueryLabel,
  searchTooltipLabel,
  searchWithNlTooltipLabel,
  showHistoryLabel,
} from './menu_i18n';

type DocsFlyoutState = 'unmounted' | 'closed' | 'open';

const LazyHelpPopover = React.lazy(async () => {
  const module = await import('./help_popover');
  return { default: module.HelpPopover };
});

const LazyOverflowMenu = React.lazy(async () => {
  const module = await import('./overflow_menu');
  return { default: module.OverflowMenu };
});

export function ESQLMenu({
  hideHistory,
  hideVisor,
  hideRecommendedQueries,
  collapseActions = false,
  onESQLDocsFlyoutVisibilityChanged,
  onPrettifyQuery,
  docsFlyoutSize,
  enableCreateView = false,
}: {
  hideHistory?: boolean;
  /** Moves the starred, history, help and search actions under a "More actions" menu. */
  collapseActions?: boolean;
  /** Shows the action to create an ES|QL view. Hidden unless a host opts in. */
  enableCreateView?: boolean;
  /**
   * Hides the visor (KQL / natural-language search) button. Use when embedding the menu
   * without the full editor, which owns the visor surface the button would toggle.
   */
  hideVisor?: boolean;
  /**
   * Hides the recommended-queries section. Use when no `submitEsqlQuery` action is wired,
   * so picks can't be applied (e.g. the split fragment editors).
   */
  hideRecommendedQueries?: boolean;
  onESQLDocsFlyoutVisibilityChanged?: (isOpen: boolean) => void;
  onPrettifyQuery?: () => void;
  /** Size for the docs flyout. Pass a named size when embedding the menu in another flyout. */
  docsFlyoutSize?: EuiFlyoutProps['size'];
} = {}) {
  const { docLinks } = useKibana<ESQLEditorDeps>().services.core;
  const editorActions = useEsqlEditorActions();
  const isNlToEsqlEnabled = useNlToEsqlCheck();
  const visorTooltip = isNlToEsqlEnabled ? searchWithNlTooltipLabel : searchTooltipLabel;
  const isInline = editorActions?.editorIsInline;
  const onToggleVisor = editorActions?.toggleVisor;
  const onToggleHistory = editorActions?.toggleHistory;
  const onToggleStarredQuery = editorActions?.toggleStarredQuery;
  const historyLabel = editorActions?.isHistoryOpen ? hideHistoryLabel : showHistoryLabel;
  const isStarred = Boolean(editorActions?.isCurrentQueryStarred);
  const starredQueryLabel = isStarred ? removeStarredQueryLabel : addStarredQueryLabel;

  const showVisor = isInline && !hideVisor;

  const [docsFlyoutState, setDocsFlyoutState] = useState<DocsFlyoutState>('unmounted');
  const isDocsFlyoutOpen = docsFlyoutState === 'open';
  useEffect(() => {
    onESQLDocsFlyoutVisibilityChanged?.(isDocsFlyoutOpen);
  }, [isDocsFlyoutOpen, onESQLDocsFlyoutVisibilityChanged]);
  const onDocsFlyoutVisibilityChange = useCallback((isOpen: boolean) => {
    setDocsFlyoutState(isOpen ? 'open' : 'closed');
  }, []);
  const openDocs = useCallback(() => {
    if (editorActions?.editorIsInline) {
      editorActions.toggleLanguageComponent();
      return;
    }
    setDocsFlyoutState((state) => (state === 'open' ? 'closed' : 'open'));
  }, [editorActions]);

  const [showStardust, setShowStardust] = useState(false);
  const [queryToSave, setQueryToSave] = useState<string>();
  const [hasSeenCreateView, setHasSeenCreateView] = useLocalStorage<boolean>(
    'esqlEditor.hasSeenCreateView',
    false
  );
  const applySavedView = useApplySavedView();
  const canCreateView = useCanCreateView(enableCreateView);
  const currentQuery = editorActions?.currentQuery ?? '';
  const wasStarredRef = useRef(isStarred);
  if (isStarred && !wasStarredRef.current) {
    setShowStardust(true);
  } else if (!isStarred && wasStarredRef.current) {
    setShowStardust(false);
  }
  wasStarredRef.current = isStarred;

  const overflowItems: OverflowItem[] = [
    ...(hideHistory
      ? []
      : [
          {
            name: starredQueryLabel,
            icon: isStarred ? 'starFill' : 'star',
            disabled: !editorActions?.canToggleStarredQuery,
            onClick: onToggleStarredQuery,
            'data-test-subj': 'ESQLEditor-toggle-starred-query-menu-item',
          },
          {
            name: historyLabel,
            icon: 'clockCounter',
            disabled: !onToggleHistory,
            onClick: onToggleHistory,
            'data-test-subj': 'ESQLEditor-toggle-query-history-menu-item',
          },
        ]),
    {
      name: helpLabel,
      icon: 'question',
      panel: HELP_PANEL_ID,
      'data-test-subj': 'esql-help-menu-item',
    },
    ...(showVisor
      ? [
          {
            name: visorTooltip,
            icon: isNlToEsqlEnabled ? (
              <EuiIcon type={MagnifySparklesIcon} aria-hidden />
            ) : (
              'magnify'
            ),
            disabled: !onToggleVisor,
            onClick: onToggleVisor,
            'data-test-subj': 'esql-search-menu-item',
          },
        ]
      : []),
  ];

  const isCollapsed = collapseActions && overflowItems.length > 1;

  return (
    <>
      {onPrettifyQuery && <QueryWrapComponent onPrettifyQuery={onPrettifyQuery} />}
      <KeyboardShortcuts hasStepPreview={editorActions?.hasStepPreview} />
      {canCreateView && (
        <EuiFlexItem grow={false}>
          <span css={{ position: 'relative', display: 'inline-flex' }}>
            <EuiToolTip position="top" content={createViewLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="tablePlus"
                size="xs"
                aria-label={createViewLabel}
                onClick={() => {
                  setHasSeenCreateView(true);
                  setQueryToSave(currentQuery);
                }}
                isDisabled={currentQuery.trim().length === 0}
                data-test-subj="ESQLEditor-create-view-icon"
                color="text"
              />
            </EuiToolTip>
            {!hasSeenCreateView && (
              <EuiIcon
                type="dot"
                color="primary"
                data-test-subj="ESQLEditor-create-view-dot"
                aria-hidden={true}
                css={{
                  position: 'absolute',
                  insetBlockStart: '-1px',
                  insetInlineEnd: '-1px',
                  pointerEvents: 'none',
                }}
              />
            )}
          </span>
        </EuiFlexItem>
      )}
      {!hideHistory && !isCollapsed && (
        <EuiFlexItem grow={false}>
          <EuiToolTip position="top" content={starredQueryLabel} disableScreenReaderOutput>
            <StardustWrapper active={showStardust}>
              <EuiButtonIcon
                iconType={isStarred ? 'starFill' : 'star'}
                size="xs"
                aria-label={starredQueryLabel}
                className={!isStarred ? 'cm-favorite-button--empty' : ''}
                onClick={onToggleStarredQuery}
                isDisabled={!editorActions?.canToggleStarredQuery}
                data-test-subj="ESQLEditor-toggle-starred-query-icon"
                color="text"
              />
            </StardustWrapper>
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {!hideHistory && !isCollapsed && (
        <EuiFlexItem grow={false}>
          <EuiToolTip position="top" content={historyLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="clockCounter"
              size="xs"
              aria-label={historyLabel}
              onClick={(e: React.MouseEvent) => {
                onToggleHistory?.();
                (e.currentTarget as HTMLElement).blur();
              }}
              isDisabled={!onToggleHistory}
              data-test-subj="ESQLEditor-toggle-query-history-icon"
              color="text"
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {isCollapsed ? (
        <EuiFlexItem grow={false}>
          <Suspense fallback={<MoreActionsButton isDisabled />}>
            <LazyOverflowMenu
              items={overflowItems}
              hideRecommendedQueries={hideRecommendedQueries}
              onOpenDocs={openDocs}
            />
          </Suspense>
        </EuiFlexItem>
      ) : (
        <EuiFlexItem grow={false}>
          <Suspense
            fallback={
              <EuiToolTip position="top" content={helpLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="question"
                  size="xs"
                  aria-label={helpLabel}
                  data-test-subj="esql-help-popover-button"
                  color="text"
                  isDisabled
                />
              </EuiToolTip>
            }
          >
            <LazyHelpPopover
              hideRecommendedQueries={hideRecommendedQueries}
              onOpenDocs={openDocs}
            />
          </Suspense>
        </EuiFlexItem>
      )}
      {showVisor && !isCollapsed && (
        <EuiFlexItem grow={false}>
          <EuiToolTip position="top" content={visorTooltip} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType={isNlToEsqlEnabled ? MagnifySparklesIcon : 'search'}
              size="xs"
              aria-label={searchPlaceholder}
              onClick={onToggleVisor}
              isDisabled={!onToggleVisor}
              data-test-subj="esql-menu-button"
              color="text"
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {docsFlyoutState !== 'unmounted' && (
        <LanguageDocumentationFlyout
          searchInDescription
          linkToDocumentation={docLinks?.links?.query?.queryESQL ?? ''}
          isHelpMenuOpen={isDocsFlyoutOpen}
          onHelpMenuVisibilityChange={onDocsFlyoutVisibilityChange}
          size={docsFlyoutSize}
        />
      )}
      {queryToSave !== undefined && (
        <CreateViewModal
          query={queryToSave}
          onClose={() => setQueryToSave(undefined)}
          onSaved={applySavedView}
          source={ViewCreatedSource.EDITOR_MENU}
        />
      )}
    </>
  );
}
