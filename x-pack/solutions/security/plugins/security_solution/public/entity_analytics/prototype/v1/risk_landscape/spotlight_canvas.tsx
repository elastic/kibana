/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { useEuiTheme } from '@elastic/eui';
import type { GraphDisplayOptions } from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import { Actions } from '@kbn/cloud-security-posture-graph/src/components/controls/actions';
import { GRAPH_ENTITY_NODE_LAYERS_PANEL_ID } from '@kbn/cloud-security-posture-graph/src/components/test_ids';
import {
  SPOTLIGHT_NODE_TYPES,
  SpotlightCanvas,
  type SpotlightCanvasProps,
} from '../../../pages/risk_landscape/spotlight_canvas';
import { AlertItemNode, AlertsNodeV1, AttacksNode, HeroNodeV1, InvestigationsNode } from './nodes';
import { SpotlightMinimapV1 } from './minimap';
import { useLayoutV1 } from './use_layout';
import { LayersButton, RelationshipNodeV1 } from './layers';
import { GraphSearchBar } from './search';
import { EntitySetSelect } from './entity_sets';
import { InvestigateInTimelineButton, KeyboardShortcutsButton } from './bar_controls';

/** The grid of attributes (Sub type, Source…) on the entity cards and on the main entity card. */
const ENTITY_ATTRIBUTES = `[data-test-subj='${GRAPH_ENTITY_NODE_LAYERS_PANEL_ID}']:not(:empty), [data-test-subj='eaSpotlightHeroMetadata']`;

/** The containers of the zoom buttons and of the bar at the bottom of the canvas. */
const ZOOM_CONTROLS = '.react-flow__panel.bottom.left > .euiFlexGroup';
const BOTTOM_BAR = ".react-flow__panel.bottom.center > [role='toolbar']";

const NODE_TYPES = {
  ...SPOTLIGHT_NODE_TYPES,
  relationship: RelationshipNodeV1,
  hero: HeroNodeV1,
  alerts: AlertsNodeV1,
  attacks: AttacksNode,
  investigations: InvestigationsNode,
  alertItem: AlertItemNode,
};

/** The spotlight opens as compact as it was before it had layers: every layer is off. */
const DEFAULT_DISPLAY_OPTIONS: GraphDisplayOptions = {
  highlightOrigin: false,
  entity: {
    subType: false,
    assetCriticality: false,
    dataSource: false,
    ipAddress: false,
    geolocation: false,
    watchlists: false,
  },
  event: { sourceIpAddress: false, sourceGeolocation: false },
};

/**
 * v.1 spotlight: v.0's canvas with v.1's layout, cards and minimap, on a subdued background, with
 * the Graph's search bar above it and one bar at its bottom: the set of entities to step through,
 * the entities selector and, a divider before each, the keyboard shortcuts, the Graph's Layers and
 * Investigate in timeline.
 */
export const SpotlightCanvasV1: React.FC<SpotlightCanvasProps> = (props) => {
  const { euiTheme } = useEuiTheme();
  const [displayOptions, setDisplayOptions] = useState(DEFAULT_DISPLAY_OPTIONS);
  const [isSearchToggled, setIsSearchToggled] = useState(false);
  const [filterCount, setFilterCount] = useState(0);

  return (
    <div css={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div css={{ flex: '0 0 auto' }}>
        <GraphSearchBar isToggled={isSearchToggled} onFilterCountChange={setFilterCount} />
      </div>
      <div
        css={{
          flex: '1 1 0',
          minHeight: 0,
          position: 'relative',
          borderTop: `1px solid ${euiTheme.colors.borderBasePlain}`,
          // 8px between the rows of attributes on every entity card, 12px around them as before.
          [ENTITY_ATTRIBUTES]: {
            paddingBlock: euiTheme.size.s,
            '& > div': { paddingBlock: euiTheme.size.xs },
          },
          // The containers of the canvas controls have the corners of a panel, and the buttons in
          // them those of a control. The zoom buttons fill their container, so it gets the inset
          // of the bottom bar for their corners to sit inside its own.
          [`${ZOOM_CONTROLS}, ${BOTTOM_BAR}`]: { borderRadius: euiTheme.border.radius.panel },
          [ZOOM_CONTROLS]: { padding: euiTheme.size.xs },
          [`${ZOOM_CONTROLS} button`]: { borderRadius: euiTheme.border.radius.control },
        }}
      >
        <SpotlightCanvas
          {...props}
          useLayout={useLayoutV1}
          nodeTypes={NODE_TYPES}
          Minimap={SpotlightMinimapV1}
          backgroundColor={euiTheme.colors.backgroundBaseSubdued}
          displayOptions={displayOptions}
          measureEntityNodes
          topRight={
            <Actions
              showToggleSearch
              showInvestigateInTimeline={false}
              searchToggled={isSearchToggled}
              onSearchToggle={setIsSearchToggled}
              searchFilterCounter={filterCount}
            />
          }
          stepperTrailing={[
            <KeyboardShortcutsButton />,
            <LayersButton displayOptions={displayOptions} onChange={setDisplayOptions} />,
            <InvestigateInTimelineButton />,
          ]}
          stepperLeading={
            props.sets &&
            props.onSelectSet && (
              <EntitySetSelect
                sets={props.sets}
                activeSetId={props.activeSetId}
                onSelect={props.onSelectSet}
              />
            )
          }
        />
      </div>
    </div>
  );
};
