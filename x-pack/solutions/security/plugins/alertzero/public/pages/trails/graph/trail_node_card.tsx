/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { NodeProps } from '@xyflow/react';
import type { TrailNode } from '@kbn/alertzero-common';
import { TrailAlertGroupCardContent } from './trail_alert_group_card';
import { TrailNodeFrame } from './trail_node_frame';
import { getNodeContent } from './trail_node_content';
import { isNoteNode } from './trail_node_layout';
import type { TrailCanvasData } from './trail_view_model';
import { useTrailLinks } from './use_trail_links';

/**
 * The card of a trail node: entity-card header, details grid and notes. Group nodes list their alerts;
 * the evidence note is a compact card with one headline line.
 */
export const TrailNodeCardContent: React.FC<{ node: TrailNode }> = ({ node }) => {
  const { getNodeHref } = useTrailLinks();
  if (node.type === 'classification' || node.type === 'triage_decision') {
    return <TrailAlertGroupCardContent node={node} />;
  }
  const { title, subtitle, subtitleTitle, details, notes } = getNodeContent(node);

  return (
    <TrailNodeFrame
      node={node}
      title={title}
      subtitle={subtitle}
      subtitleTitle={subtitleTitle}
      href={getNodeHref(node)}
      details={details}
      notes={notes}
      compact={isNoteNode(node)}
    />
  );
};

/** Node component registered with the canvas; the canvas passes the trail node as `data`. */
export const TrailNodeCard: React.FC<NodeProps> = ({ data }) => (
  <TrailNodeCardContent node={data as TrailCanvasData} />
);
