/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { EuiButtonIcon, EuiPopover, EuiToolTip } from '@elastic/eui';
import { LayersPanel } from '@kbn/cloud-security-posture-graph/src/components/controls/layers_panel';
import {
  useGraphDisplayOptions,
  type GraphDisplayOptions,
} from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import { RelationshipNode } from '@kbn/cloud-security-posture-graph/src/components/node/relationship_node/relationship_node';
import { EventNodeDetails } from '@kbn/cloud-security-posture-graph/src/components/node/event_node/event_node_details';
import { GRAPH_CONTROLS_LAYERS_ID } from '@kbn/cloud-security-posture-graph/src/components/test_ids';

const LAYERS = 'Layers';

/** The Graph's Layers button and panel, as a control of the bar at the bottom of the canvas. */
export const LayersButton: React.FC<{
  displayOptions: GraphDisplayOptions;
  onChange: (options: GraphDisplayOptions) => void;
}> = ({ displayOptions, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiPopover
      aria-label={LAYERS}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="upCenter"
      panelPaddingSize="none"
      button={
        <EuiToolTip content={LAYERS} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="layers"
            aria-label={LAYERS}
            size="s"
            color="text"
            display={isOpen ? 'base' : 'empty'}
            data-test-subj={GRAPH_CONTROLS_LAYERS_ID}
            onClick={() => setIsOpen((prev) => !prev)}
          />
        </EuiToolTip>
      }
    >
      <LayersPanel displayOptions={displayOptions} onChange={onChange} />
    </EuiPopover>
  );
};

/**
 * The Graph's relationship connector with the Event metadata layers of its event connectors:
 * where the activity came from, under the label. Hangs below the label, so the edges stay put.
 */
export const RelationshipNodeV1 = memo((props: NodeProps) => {
  const { event } = useGraphDisplayOptions();
  const { ips, countryCodes } = props.data as { ips?: string[]; countryCodes?: string[] };
  return (
    <div css={{ position: 'relative' }}>
      <RelationshipNode {...(props as never)} />
      <div css={{ position: 'absolute', top: '100%', left: 0 }} className="nodrag nopan">
        <EventNodeDetails
          ips={event.sourceIpAddress ? ips : undefined}
          countryCodes={event.sourceGeolocation ? countryCodes : undefined}
        />
      </div>
    </div>
  );
});
RelationshipNodeV1.displayName = 'RelationshipNodeV1';
