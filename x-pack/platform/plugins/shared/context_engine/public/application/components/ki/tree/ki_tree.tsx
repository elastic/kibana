/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon, EuiLoadingSpinner, EuiScreenReaderOnly, useGeneratedHtmlId } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../common/telemetry';
import type { SelectedKi } from '../../../hooks/use_selected_ki';
import { getKiDisplayTitle } from '../list/list_ki_helpers';
import { KiStatusBadge } from '../shared/ki_status_badge';
import type { KiTypeGroupId } from '../shared/ki_type_groups';
import { KI_TREE_ROW_ATTRIBUTE, useKiTreeStyles } from './ki_tree_styles';
import type { KiTreeGroupNode, KiTreeTypeNode } from './use_ki_tree';

const TREE_ITEM_ID_ATTRIBUTE = 'data-ki-tree-id';

interface KiTreeProps {
  tree: KiTreeGroupNode[];
  selectedKi?: SelectedKi;
  onSelectKi: (ki: KiListItem) => void;
  onHoverKi?: (ki: KiListItem) => void;
  onToggleGroup: (groupId: KiTypeGroupId) => void;
  onToggleType: (type: string) => void;
  onShowMore: (type: string) => void;
  isRefetching?: boolean;
  discoverHref?: string;
}

/** One focusable item of the tree, in the order the tree shows them. */
interface KiTreeRow {
  id: string;
  /** The item one level up: arrow left moves there. */
  parentId?: string;
  /** Undefined for items without children. */
  isExpanded?: boolean;
  /** Enter, Space and a click. */
  activate: () => void;
  /** Arrow right and left open and close an item with children. */
  toggle?: () => void;
}

const groupRowId = (groupId: string) => `group:${groupId}`;
const typeRowId = (type: string) => `type:${type}`;
const docRowId = (type: string, ki: KiListItem) => `doc:${type}:${ki.index}:${ki.id}`;
const moreRowId = (type: string) => `more:${type}`;
const capRowId = (type: string) => `cap:${type}`;

const isKiSelected = (ki: KiListItem, selectedKi: SelectedKi | undefined): boolean =>
  selectedKi !== undefined &&
  ki.id === selectedKi.kiId &&
  (selectedKi.index.length === 0 || ki.index === selectedKi.index);

const hasMoreRow = ({ isError, nextPageCount }: KiTreeTypeNode): boolean =>
  isError || nextPageCount > 0;

const treeLabel = i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.label', {
  defaultMessage: 'Knowledge documents',
});

const getShowMoreLabel = (count: number) =>
  i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.showMore', {
    defaultMessage: 'Show {count} more',
    values: { count },
  });

const CapReachedMessage = () => (
  <FormattedMessage
    id="xpack.contextEngine.knowledgeDocuments.tree.capReached"
    defaultMessage="Showing the first {count} of this type."
    values={{ count: MAX_KI_PAGE_SIZE }}
  />
);

const getDocumentCountLabel = (count: number) =>
  i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.documentCount', {
    defaultMessage: '{count, plural, one {# document} other {# documents}}',
    values: { count },
  });

const loadingDocumentsLabel = i18n.translate(
  'xpack.contextEngine.knowledgeDocuments.tree.loadingDocuments',
  { defaultMessage: 'Loading documents' }
);

const retryLabel = i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.retry', {
  defaultMessage: 'Unable to load documents. Try again',
});

/**
 * Knowledge documents by group and type, as a WAI-ARIA tree: one tab stop, arrow keys move and
 * open, Enter and Space open a type or a document.
 */
export const KiTree = ({
  tree,
  selectedKi,
  onSelectKi,
  onHoverKi,
  onToggleGroup,
  onToggleType,
  onShowMore,
  isRefetching = false,
  discoverHref,
}: KiTreeProps) => {
  const styles = useKiTreeStyles();
  const idPrefix = useGeneratedHtmlId({ prefix: 'contextKiTree' });
  const instructionsId = `${idPrefix}-instructions`;
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const [focusedId, setFocusedId] = useState<string>();

  const rows = useMemo((): KiTreeRow[] => {
    const result: KiTreeRow[] = [];
    tree.forEach((group) => {
      const groupId = groupRowId(group.id);
      const toggleGroup = () => onToggleGroup(group.id);
      result.push({
        id: groupId,
        isExpanded: group.isExpanded,
        activate: toggleGroup,
        toggle: toggleGroup,
      });
      if (!group.isExpanded) {
        return;
      }
      group.types.forEach((typeNode) => {
        const { type } = typeNode;
        const typeId = typeRowId(type);
        const toggleType = () => onToggleType(type);
        result.push({
          id: typeId,
          parentId: groupId,
          isExpanded: typeNode.isExpanded,
          activate: toggleType,
          toggle: toggleType,
        });
        if (!typeNode.isExpanded) {
          return;
        }
        (typeNode.docs ?? []).forEach((ki) => {
          result.push({ id: docRowId(type, ki), parentId: typeId, activate: () => onSelectKi(ki) });
        });
        if (hasMoreRow(typeNode)) {
          result.push({ id: moreRowId(type), parentId: typeId, activate: () => onShowMore(type) });
        } else if (typeNode.isCapReached && discoverHref) {
          result.push({
            id: capRowId(type),
            parentId: typeId,
            activate: () => window.open(discoverHref, '_blank', 'noopener,noreferrer'),
          });
        }
      });
    });
    return result;
  }, [discoverHref, onSelectKi, onShowMore, onToggleGroup, onToggleType, tree]);

  const selectedRowId = useMemo(() => {
    for (const group of tree) {
      for (const typeNode of group.types) {
        const ki = typeNode.docs?.find((candidate) => isKiSelected(candidate, selectedKi));
        if (ki) {
          return docRowId(typeNode.type, ki);
        }
      }
    }
    return undefined;
  }, [selectedKi, tree]);

  const rowIndexById = useMemo(() => new Map(rows.map(({ id }, index) => [id, index])), [rows]);
  const isShown = (id: string | undefined): id is string =>
    id !== undefined && rowIndexById.has(id);
  // The one item in the tab order: the last focused, else the open document, else the first.
  const tabStopId = isShown(focusedId)
    ? focusedId
    : isShown(selectedRowId)
      ? selectedRowId
      : rows[0]?.id;

  // A deep link or a search can open a document below the visible part of the tree.
  const shownSelectedRowId = isShown(selectedRowId) ? selectedRowId : undefined;
  useEffect(() => {
    const item = shownSelectedRowId ? itemRefs.current.get(shownSelectedRowId) : undefined;
    const row = item?.querySelector<HTMLElement>(`[${KI_TREE_ROW_ATTRIBUTE}]`);
    // Only moves the page when the row is out of view, so a click in the tree never jumps.
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [shownSelectedRowId]);

  const focusRow = useCallback((id: string | undefined) => {
    if (id === undefined) {
      return;
    }
    setFocusedId(id);
    itemRefs.current.get(id)?.focus();
  }, []);

  const getItemId = (target: EventTarget): string | undefined =>
    (target as HTMLElement)
      .closest?.(`[${TREE_ITEM_ID_ATTRIBUTE}]`)
      ?.getAttribute(TREE_ITEM_ID_ATTRIBUTE) ?? undefined;

  const onKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    const id = getItemId(event.target);
    const index = id !== undefined ? rowIndexById.get(id) : undefined;
    if (index === undefined) {
      return;
    }
    const row = rows[index];
    switch (event.key) {
      case 'ArrowDown':
        focusRow(rows[index + 1]?.id);
        break;
      case 'ArrowUp':
        focusRow(rows[index - 1]?.id);
        break;
      case 'Home':
        focusRow(rows[0]?.id);
        break;
      case 'End':
        focusRow(rows[rows.length - 1]?.id);
        break;
      case 'ArrowRight':
        if (row.isExpanded === false) {
          row.toggle?.();
        } else if (row.isExpanded === true && rows[index + 1]?.parentId === row.id) {
          focusRow(rows[index + 1].id);
        }
        break;
      case 'ArrowLeft':
        if (row.isExpanded === true) {
          row.toggle?.();
        } else {
          focusRow(row.parentId);
        }
        break;
      case 'Enter':
      case ' ':
        row.activate();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // Clicks focus the item, so the arrow keys carry on from there.
  const onFocus = (event: React.FocusEvent<HTMLUListElement>) => {
    const id = getItemId(event.target);
    if (id !== undefined && event.target.getAttribute(TREE_ITEM_ID_ATTRIBUTE) === id) {
      setFocusedId(id);
    }
  };

  const itemProps = (id: string) => ({
    [TREE_ITEM_ID_ATTRIBUTE]: id,
    ref: (element: HTMLLIElement | null) => {
      if (element) {
        itemRefs.current.set(id, element);
      } else {
        itemRefs.current.delete(id);
      }
    },
    css: styles.item,
    // A click inside a nested item belongs to that item only.
    onClick: (event: React.MouseEvent<HTMLLIElement>) => {
      if (getItemId(event.target) !== id) {
        return;
      }
      const index = rowIndexById.get(id);
      if (index !== undefined) {
        rows[index].activate();
      }
    },
  });

  const tabIndexOf = (id: string) => (id === tabStopId ? 0 : -1);
  const labelId = (id: string) => `${idPrefix}-${rowIndexById.get(id) ?? 'hidden'}`;
  const rowAttribute = { [KI_TREE_ROW_ATTRIBUTE]: '' };

  const renderChevron = (isExpanded: boolean) => (
    <span css={styles.chevron}>
      <EuiIcon
        type={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
        size="s"
        aria-hidden
      />
    </span>
  );

  const renderDocs = (typeNode: KiTreeTypeNode) => {
    const { type, docs, isLoadingMore, isError, nextPageCount, isCapReached } = typeNode;
    // Until the first page arrives the type shows only its spinner, so nothing jumps when the
    // documents replace it.
    if (docs === undefined && !isError) {
      return null;
    }
    const moreId = moreRowId(type);
    const capId = capRowId(type);
    return (
      <ul role="group" aria-busy={isLoadingMore} css={styles.docGroup}>
        {(docs ?? []).map((ki) => {
          const id = docRowId(type, ki);
          const isSelected = isKiSelected(ki, selectedKi);
          return (
            <li
              key={id}
              {...itemProps(id)}
              role="treeitem"
              tabIndex={tabIndexOf(id)}
              aria-level={3}
              aria-selected={isSelected}
              aria-labelledby={labelId(id)}
              onMouseEnter={onHoverKi ? () => onHoverKi(ki) : undefined}
              onFocus={onHoverKi ? () => onHoverKi(ki) : undefined}
              data-test-subj="contextKiTreeDoc"
              {...getEbtProps({
                element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
                action: CONTEXT_ENGINE_UI_EBT.action.listKi.OPEN_ROW,
              })}
            >
              <div
                {...rowAttribute}
                css={[
                  styles.row,
                  styles.docRow,
                  isSelected && styles.selectedRow,
                  isSelected && styles.selectedDocRow,
                ]}
              >
                <span
                  id={labelId(id)}
                  css={[styles.label, ki.status === 'deleted' && styles.deletedLabel]}
                  data-test-subj="contextKiTreeDocTitle"
                >
                  {getKiDisplayTitle(ki.title)}
                </span>
                {ki.status !== 'active' ? (
                  <span css={styles.trailing}>
                    <KiStatusBadge status={ki.status} />
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
        {hasMoreRow(typeNode) ? (
          <li
            {...itemProps(moreId)}
            role="treeitem"
            tabIndex={tabIndexOf(moreId)}
            aria-level={3}
            aria-labelledby={labelId(moreId)}
            data-test-subj={isError ? 'contextKiTreeRetry' : 'contextKiTreeShowMore'}
            {...getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
              action: CONTEXT_ENGINE_UI_EBT.action.listKi.LOAD_MORE,
            })}
          >
            <div
              {...rowAttribute}
              css={[styles.row, styles.docRow, isError ? styles.errorRow : styles.actionRow]}
            >
              <span id={labelId(moreId)} css={styles.label}>
                {isError ? retryLabel : getShowMoreLabel(nextPageCount)}
              </span>
              {isLoadingMore ? (
                <span css={styles.floatingSpinner}>
                  <EuiLoadingSpinner size="s" aria-label={loadingDocumentsLabel} />
                </span>
              ) : null}
            </div>
          </li>
        ) : null}
        {!hasMoreRow(typeNode) && isCapReached && discoverHref ? (
          // Opens Discover in a new tab: the item is the link, so the tree keeps one tab stop.
          <li
            {...itemProps(capId)}
            role="treeitem"
            tabIndex={tabIndexOf(capId)}
            aria-level={3}
            aria-labelledby={labelId(capId)}
            data-test-subj="contextKiTreeCapReached"
            {...getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
              action: CONTEXT_ENGINE_UI_EBT.action.listKi.DISCOVER_CAP_REACHED,
            })}
          >
            <div {...rowAttribute} css={[styles.row, styles.docRow, styles.noteRow]}>
              <span id={labelId(capId)}>
                <CapReachedMessage />{' '}
                <span css={styles.linkText} data-test-subj="contextKiTreeCapReachedDiscoverLink">
                  <FormattedMessage
                    id="xpack.contextEngine.aiIndexDetail.listKi.capReachedDiscoverLink"
                    defaultMessage="Open in Discover"
                  />
                </span>
              </span>
            </div>
          </li>
        ) : null}
        {!hasMoreRow(typeNode) && isCapReached && !discoverHref ? (
          <li role="none" data-test-subj="contextKiTreeCapReached">
            <div css={[styles.row, styles.docRow, styles.noteRow]}>
              <CapReachedMessage />
            </div>
          </li>
        ) : null}
      </ul>
    );
  };

  return (
    <>
      <EuiScreenReaderOnly>
        <p id={instructionsId}>
          <FormattedMessage
            id="xpack.contextEngine.knowledgeDocuments.tree.instructions"
            defaultMessage="Use the arrow keys to move through the tree. Arrow right opens a type, Enter opens a document."
          />
        </p>
      </EuiScreenReaderOnly>
      <ul
        role="tree"
        aria-label={treeLabel}
        aria-describedby={instructionsId}
        aria-busy={isRefetching}
        css={styles.tree}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        data-test-subj="contextKiTree"
      >
        {tree.map((group) => {
          const groupId = groupRowId(group.id);
          return (
            <li
              key={groupId}
              {...itemProps(groupId)}
              role="treeitem"
              tabIndex={tabIndexOf(groupId)}
              aria-level={1}
              aria-expanded={group.isExpanded}
              aria-labelledby={`${labelId(groupId)} ${labelId(groupId)}-count`}
              aria-describedby={`${labelId(groupId)}-description`}
              data-test-subj={`contextKiTreeGroup-${group.id}`}
            >
              <div
                {...rowAttribute}
                css={[styles.row, styles.groupRow]}
                data-test-subj="contextKiTreeGroupRow"
              >
                {renderChevron(group.isExpanded)}
                <span css={styles.groupText}>
                  <span id={labelId(groupId)} css={styles.groupLabel}>
                    {group.label}
                  </span>
                  <span
                    id={`${labelId(groupId)}-description`}
                    css={styles.groupDescription}
                    data-test-subj="contextKiTreeGroupDescription"
                  >
                    {group.description}
                  </span>
                </span>
                <span
                  id={`${labelId(groupId)}-count`}
                  css={styles.groupCount}
                  aria-label={getDocumentCountLabel(group.count)}
                  data-test-subj="contextKiTreeGroupCount"
                >
                  {group.count}
                </span>
              </div>
              {group.isExpanded ? (
                <ul role="group" css={styles.group}>
                  {group.types.map((typeNode) => {
                    const typeId = typeRowId(typeNode.type);
                    return (
                      <li
                        key={typeId}
                        {...itemProps(typeId)}
                        role="treeitem"
                        tabIndex={tabIndexOf(typeId)}
                        aria-level={2}
                        aria-expanded={typeNode.isExpanded}
                        aria-labelledby={labelId(typeId)}
                        data-test-subj={`contextKiTreeType-${typeNode.type}`}
                        {...getEbtProps({
                          element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
                          action: CONTEXT_ENGINE_UI_EBT.action.listKi.TOGGLE_TYPE,
                        })}
                      >
                        <div
                          {...rowAttribute}
                          css={[styles.row, styles.typeRow]}
                          data-test-subj="contextKiTreeTypeRow"
                        >
                          {renderChevron(typeNode.isExpanded)}
                          <span
                            id={labelId(typeId)}
                            css={[styles.label, typeNode.isExpanded && styles.expandedTypeLabel]}
                          >
                            {typeNode.label}
                          </span>
                          {typeNode.isLoadingMore || typeNode.isLoading ? (
                            <span
                              css={styles.floatingSpinner}
                              data-test-subj="contextKiTreeTypeLoading"
                            >
                              <EuiLoadingSpinner size="s" aria-label={loadingDocumentsLabel} />
                            </span>
                          ) : null}
                        </div>
                        {typeNode.isExpanded ? renderDocs(typeNode) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
};
