/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type React from 'react';
import type { EuiThemeShape, EuiButtonIconProps, EuiButtonEmptyProps } from '@elastic/eui';
import type { VirtualItem } from '@tanstack/react-virtual';
import type { GroupNode, LeafNode } from '../../store_provider';
import type { CascadeTable, CascadeTableCellContext, CascadeTableRow } from '../../lib/core/table';
import type {
  CascadeVirtualizerProps,
  CascadeVirtualizerReturnValue,
} from '../../lib/core/virtualizer';
import type { ChildVirtualizerController } from '../../lib/core/virtualizer/types';
import type { DataCascadeImplRef, DataCascadeRestorableState } from '../../lib/core/api';
import type { SelectionDropdownProps } from './data_cascade_header/group_selection_combobox/selection_dropdown';
import type { StickyHeaderExtensionPointContextValue } from './data_cascade_row/components/cascade_row_header_extension_point';

/**
 * Sizing options for the cascade components, can be 's' (small), 'm' (medium), or 'l' (large). Default is 'm'.
 */
export type CascadeSizing = keyof Pick<EuiThemeShape['size'], 's' | 'm' | 'l'>;

export interface CascadeGroupNodeUIInteraction<G extends GroupNode> {
  /**
   * The row instance that was interacted with in the group by hierarchy.
   */
  row: G;
  /**
   * The path of the row that was interacted with in the group by hierarchy.
   *
   * @example
   * ```
   * ['@timestamp', 'geo.src.country_name']
   * ```
   */
  nodePath: string[];
  /**
   * KV record of the path values for the row node.
   *
   * @example
   * ```
   * {
   *   '@timestamp': '2026-01-13T00:00:00.000Z',
   *   'geo.src.country_name': 'United States'
   * }
   * ```
   */
  nodePathMap: Record<string, string>;
}

type OnCascadeLeafNodeExpandedArgs<G extends GroupNode> = CascadeGroupNodeUIInteraction<G>;

type OnCascadeLeafNodeCollapsedArgs<G extends GroupNode> = CascadeGroupNodeUIInteraction<G>;

export interface CascadeRowCellRendererProps<G extends GroupNode, L extends LeafNode> {
  data: L[] | null;
  cellId: string;
  /**
   * The group node the leaf cell belongs to, so the cell can reach what the group row displays
   * rather than only the path that identifies it.
   */
  row: G;
  nodePath: string[];
  nodePathMap: Record<string, string>;
  virtualizerController: ChildVirtualizerController;
  rowIndex: number;
  /**
   * Stable inline header host for content rendered with `createPortal`, including before the header pins.
   * This allows the child to maintain its React tree relationship with the portaled content,
   * ensuring state updates trigger proper re-renders.
   */
  stickyHeaderExtensionPoint: StickyHeaderExtensionPointContextValue;
}

export interface CascadeRowCellPrimitiveProps<G extends GroupNode, L extends LeafNode> extends Pick<
  CascadeTableCellContext<G, unknown>,
  'row'
> {
  /**
   * Size of the row cell
   */
  size: CascadeSizing;
  /**
   * Callback invoked when a leaf node gets expanded, which can be used to fetch data for leaf nodes.
   */
  onCascadeLeafNodeExpanded: (args: OnCascadeLeafNodeExpandedArgs<G>) => Promise<L[]>;
  /**
   * Callback invoked when a leaf node gets collapsed, possibly to clean up any data associated with the leaf node or cancel any pending requests if necessary.
   */
  onCascadeLeafNodeCollapsed?: (args: OnCascadeLeafNodeCollapsedArgs<G>) => void;
  getVirtualizer: () => CascadeVirtualizerReturnValue;
  /**
   * Render prop function that provides the leaf node data when available, which can be used to render the content we'd to display with the data received.
   */
  children: (args: CascadeRowCellRendererProps<G, L>) => React.ReactNode;
}

type OnCascadeGroupNodeExpandedArgs<G extends GroupNode> = CascadeGroupNodeUIInteraction<G>;

type OnCascadeGroupNodeCollapsedArgs<G extends GroupNode> = CascadeGroupNodeUIInteraction<G>;

export interface CascadeRowActionProps {
  isMobile: boolean;
  maxActionCount?: number;
  headerRowActions: Array<
    Pick<EuiButtonIconProps, 'iconType' | 'aria-label' | 'data-test-subj'> & {
      onClick: (e: React.MouseEvent<Element>) => void;
      tooltipContent?: React.ReactNode;
    } & (
        | {
            label?: React.ReactNode;
          }
        | {
            label: React.ReactNode;
            iconSide?: EuiButtonEmptyProps['iconSide'];
          }
      )
  >;
}

export interface CascadeRowHeaderPrimitiveProps<G extends GroupNode, L extends LeafNode> {
  /**
   * Denotes if the device viewport matches the mobile screen media query.
   */
  isMobile: boolean;
  /**
   * Whether to enable row selection. Default is false.
   */
  enableRowSelection?: boolean;
  /**
   * Whether to enable secondary expansion for nodes. Default is false.
   */
  enableSecondaryExpansionAction?: boolean;
  /**
   * Denotes if the row is a group node or a leaf node.
   */
  isGroupNode: boolean;
  /**
   * Callback function that is called when a cascade node is expanded.
   */
  onCascadeGroupNodeExpanded: (args: OnCascadeGroupNodeExpandedArgs<G>) => Promise<G[]>;
  /**
   * Callback function that is called when a cascade node is collapsed.
   */
  onCascadeGroupNodeCollapsed?: (args: OnCascadeGroupNodeCollapsedArgs<G>) => void;
  /**
   * The row instance for the cascade row.
   */
  rowInstance: CascadeTableRow<G>;
  /**
   * The row header title slot for the cascade row.
   */
  rowHeaderTitleSlot: React.FC<{ rowData: G; nodePath: string[] }>;
  /**
   * The row header meta slots for the cascade row.
   */
  rowHeaderMetaSlots?: (props: {
    rowDepth: number;
    rowData: G;
    nodePath: string[];
    /** The same viewport value the cascade uses for its own row actions. */
    isMobile: boolean;
  }) => React.ReactNode[];
  /**
   * The row header actions slot for the cascade row.
   */
  rowHeaderActions?: (params: {
    rowData: G;
    nodePath: string[];
    /** The same viewport value the cascade uses for its own row actions. */
    isMobile: boolean;
  }) => CascadeRowActionProps['headerRowActions'];
  /**
   * The size of the row component, can be 's' (small), 'm' (medium), or 'l' (large).
   */
  size: CascadeRowCellPrimitiveProps<G, L>['size'];
}

/**
 * @internal
 * @description Internal cascade row primitive component props.
 */
export interface CascadeRowPrimitiveProps<G extends GroupNode, L extends LeafNode> extends Omit<
  CascadeRowHeaderPrimitiveProps<G, L>,
  'isGroupNode'
> {
  /**
   * Ref that provides a reference to the DOM element that will be used to portal the active sticky group node header.
   */
  activeStickyRenderSlotRef: React.RefObject<HTMLDivElement | null>;
  /**
   * Denotes if the device viewport matches the mobile screen media query.
   */
  isMobile: boolean;
  /**
   * Denotes if the row is the sticky candidate, i.e. the nearest expanded ancestor of the first visible row.
   */
  isActiveSticky: boolean;
  /**
   * Whether the inline header sticks while scrolling.
   * Default is true.
   */
  enableStickyGroupHeader?: boolean;
  /**
   * Ref that provides a reference to the DOM element that renders the cascade row.
   */
  innerRef: React.Ref<HTMLDivElement>;
  /**
   * The virtual row for the cascade row.
   */
  virtualRow: VirtualItem;
  /**
   * Style for the virtual row of the cascade row.
   */
  virtualRowStyle: React.CSSProperties;
  /**
   * Accessor for the parent cascade virtualizer instance.
   */
  getVirtualizer: () => CascadeVirtualizerReturnValue;
}

export type DataCascadeRowCellProps<G extends GroupNode, L extends LeafNode> = Pick<
  CascadeRowCellPrimitiveProps<G, L>,
  'onCascadeLeafNodeExpanded' | 'onCascadeLeafNodeCollapsed' | 'children'
>;

export type DataCascadeRowProps<G extends GroupNode, L extends LeafNode> = Pick<
  CascadeRowPrimitiveProps<G, L>,
  | 'onCascadeGroupNodeExpanded'
  | 'onCascadeGroupNodeCollapsed'
  | 'rowHeaderMetaSlots'
  | 'rowHeaderTitleSlot'
  | 'rowHeaderActions'
  | 'enableSecondaryExpansionAction'
> & {
  /**
   * Child element for the cascade row.
   */
  children: React.ReactElement<DataCascadeRowCellProps<G, L>>;
};

export interface CascadeHeaderPrimitiveProps<G extends GroupNode> {
  id: string;
  tableInstance: CascadeTable<G>;
  onCascadeGroupingChange?: SelectionDropdownProps['onSelectionChange'];
  customTableHeader?: (props: {
    availableColumns: string[];
    currentSelectedColumns: string[];
    onGroupSelection: (groupByColumn: string[]) => void;
    selectedRows: string[];
  }) => React.ReactNode;
  /**
   * Slot for the table title.
   */
  tableTitleSlot: React.FC;
}

/**
 * @internal
 */
interface DataCascadeImplBaseProps<G extends GroupNode, L extends LeafNode>
  extends
    Pick<CascadeVirtualizerProps<G>, 'overscan'>,
    Pick<CascadeRowPrimitiveProps<G, L>, 'enableRowSelection'> {
  /**
   * Callback function that is called when the group by selection changes. Only required if component is not used in a controlled manner
   */
  onCascadeGroupingChange?: SelectionDropdownProps['onSelectionChange'];
  /**
   * The spacing size of the component, can be 's' (small), 'm' (medium), or 'l' (large). Default is 'm'.
   */
  size?: CascadeRowPrimitiveProps<G, L>['size'];
  /**
   * Enabling this options causes the group header to stick to the top of the table when toggled and scrolling. Default is true.
   */
  enableStickyGroupHeader?: boolean;
  /**
   * Whether to allow multiple group rows to be expanded at the same time, default is false.
   */
  allowMultipleRowToggle?: boolean;
  /**
   * Persisted restorable state to restore the component to a previous state on mount.
   */
  initialState?: DataCascadeRestorableState;
  children: React.ReactElement<DataCascadeRowProps<G, L>>;
  cascadeRef: React.ForwardedRef<DataCascadeImplRef<G, L>>;
}

export type DataCascadeImplProps<
  G extends GroupNode,
  L extends LeafNode,
> = DataCascadeImplBaseProps<G, L> &
  (
    | {
        customTableHeader: NonNullable<CascadeHeaderPrimitiveProps<G>['customTableHeader']>;
        tableTitleSlot?: never;
      }
    | {
        customTableHeader?: never;
        /**
         * Slot for the table title.
         */
        tableTitleSlot: CascadeHeaderPrimitiveProps<G>['tableTitleSlot'];
      }
  );
