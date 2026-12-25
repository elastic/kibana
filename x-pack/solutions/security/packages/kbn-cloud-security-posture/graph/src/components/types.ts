/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import type {
  EntityNodeDataModel,
  ConnectorGroupNodeDataModel,
  EventNodeDataModel,
  RelationshipNodeDataModel,
  EdgeDataModel,
  NodeKind,
  NodeColor,
  NodeDocumentDataModel,
} from '@kbn/cloud-security-posture-common/types/graph/latest';
import type { Node, NodeProps as xyNodeProps, Edge, EdgeProps as xyEdgeProps } from '@xyflow/react';

export interface Size {
  width: number;
  height: number;
}

interface BaseNodeDataViewModel {
  interactive?: boolean;
}

export type NodeClickCallback = (e: React.MouseEvent<HTMLElement>, node: NodeProps) => void;

export type ExpandButtonClickCallback = (
  e: React.MouseEvent<HTMLElement>,
  node: NodeProps,
  unToggleCallback: () => void
) => void;

export type IpClickCallback = (e: React.MouseEvent<HTMLElement>) => void;

export type CountryClickCallback = (e: React.MouseEvent<HTMLElement>) => void;

export type EventClickCallback = (e: React.MouseEvent<HTMLButtonElement>) => void;

/** Minimal toolbar action item — icon button with label and click handler. */
export interface NodeToolbarItem {
  iconType: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** data-test-subj for FTR targeting. Mirrors the popover item's testSubject. */
  testSubject?: string;
  /** Explanatory tooltip text shown instead of the label when the item is disabled. */
  toolTipText?: string;
  /** data-test-subj applied to the EuiToolTip panel — mirrors the popover item's toolTipProps['data-test-subj']. */
  toolTipTestSubj?: string;
}

export interface EntityNodeViewModel
  extends Record<string, unknown>, EntityNodeDataModel, BaseNodeDataViewModel {
  /** Set by the graph investigation on the entity the graph was opened from. */
  isOrigin?: boolean;
  expandButtonClick?: ExpandButtonClickCallback;
  /**
   * Returns the toolbar action items for this specific node. When provided, actions
   * are rendered as individual icon buttons in a floating NodeToolbar above the node
   * instead of behind the hover expand button.
   */
  toolbarItemsFn?: (node: NodeProps) => NodeToolbarItem[];
  nodeClick?: NodeClickCallback;
  ipClickHandler?: IpClickCallback;
  countryClickHandler?: CountryClickCallback;
}

export interface ConnectorGroupNodeViewModel
  extends Record<string, unknown>, ConnectorGroupNodeDataModel, BaseNodeDataViewModel {}

export type NodeDocumentDataViewModel = NodeDocumentDataModel;

export interface EventNodeViewModel
  extends Record<string, unknown>, EventNodeDataModel, BaseNodeDataViewModel {
  expandButtonClick?: ExpandButtonClickCallback;
  /**
   * Returns the toolbar action items for this specific event node. When provided, actions
   * are rendered as individual icon buttons in a floating NodeToolbar above the node
   * instead of behind the hover expand button.
   */
  toolbarItemsFn?: (node: NodeProps) => NodeToolbarItem[];
  nodeClick?: NodeClickCallback;
  ipClickHandler?: IpClickCallback;
  countryClickHandler?: CountryClickCallback;
  eventClickHandler?: EventClickCallback;
}

export interface RelationshipNodeViewModel
  extends Record<string, unknown>, RelationshipNodeDataModel, BaseNodeDataViewModel {}

export type NodeViewModel =
  | EntityNodeViewModel
  | ConnectorGroupNodeViewModel
  | EventNodeViewModel
  | RelationshipNodeViewModel;

export type NodeProps = xyNodeProps<Node<NodeViewModel>>;

export interface EdgeViewModel extends Record<string, unknown>, EdgeDataModel {}

export type EdgeProps = xyEdgeProps<
  Edge<
    EdgeViewModel & {
      sourceKind: NodeKind;
      sourceColor: NodeColor;
      targetKind: NodeKind;
      targetColor: NodeColor;
    }
  >
>;
