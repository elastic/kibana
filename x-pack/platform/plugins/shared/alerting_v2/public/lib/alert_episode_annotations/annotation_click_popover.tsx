/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import ReactDOM from 'react-dom';
import { EuiPopover } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import type { EpisodeClick } from './annotation_click_action';
import { EpisodeSummary, type EpisodeLookups, type EpisodeSummaryActions } from './episode_summary';

interface Position {
  x: number;
  y: number;
}

let lastPointer: Position = { x: 0, y: 0 };
let isTracking = false;

/** The annotation click event carries no coordinates, so the popover anchors to the last press. */
export const trackPointer = (): void => {
  if (isTracking) {
    return;
  }
  isTracking = true;
  window.addEventListener(
    'pointerdown',
    ({ clientX, clientY }) => {
      lastPointer = { x: clientX, y: clientY };
    },
    true
  );
};

type PopoverHandlers = Omit<EpisodeSummaryActions, 'http'> & EpisodeLookups;

let container: HTMLElement | undefined;

const close = (): void => {
  if (container) {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    container = undefined;
  }
};

/**
 * Opens every field and link of the clicked episodes under the last pointer press; opening another
 * one replaces it.
 */
export const openAnnotationClickPopover = (
  coreStart: CoreStart,
  click: EpisodeClick,
  { getRuleNames, getInvestigations, onViewDetails, onOpenRule, onOpenList }: PopoverHandlers
): void => {
  close();
  container = document.createElement('div');
  // EuiPopover anchors to its wrapper, so the wrapper's container sits at the click.
  container.style.cssText = `position:fixed;left:${lastPointer.x}px;top:${lastPointer.y}px;width:1px;height:1px;`;
  document.body.appendChild(container);
  ReactDOM.render(
    coreStart.rendering.addContext(
      <EuiPopover
        isOpen
        closePopover={close}
        anchorPosition="downCenter"
        panelPaddingSize="none"
        button={<div style={{ width: 1, height: 1 }} />}
      >
        <EpisodeSummary
          click={click}
          popover={{
            lookups: { getRuleNames, getInvestigations },
            actions: {
              http: coreStart.http,
              onViewDetails: (episodeId) => {
                close();
                onViewDetails(episodeId);
              },
              onOpenRule: (ruleId) => {
                close();
                onOpenRule(ruleId);
              },
              onOpenList: () => {
                close();
                onOpenList();
              },
            },
          }}
        />
      </EuiPopover>
    ),
    container
  );
};
