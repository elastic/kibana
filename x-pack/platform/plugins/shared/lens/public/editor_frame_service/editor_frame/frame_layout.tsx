/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiScreenReaderOnly,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPage,
  EuiPageBody,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import classNames from 'classnames';
import { useLensSelector, selectIsFullscreenDatasource } from '../../state_management';

// Stack the three columns when the Lens frame is narrower than their combined min-widths.
// Use a container query (not a viewport breakpoint) so Kibana chrome is included.
const DATA_PANEL_MIN_WIDTH_PX = 304;
const WORKSPACE_MIN_WIDTH_PX = 432;
const CONFIG_PANEL_MIN_WIDTH_PX = 358;
const LENS_FRAME_STACK_BELOW_PX =
  DATA_PANEL_MIN_WIDTH_PX + WORKSPACE_MIN_WIDTH_PX + CONFIG_PANEL_MIN_WIDTH_PX;
const LENS_FRAME_LAYOUT_CONTAINER = 'lnsFrameLayout';

const whenFrameIsNarrow = (rules: ReturnType<typeof css>) => css`
  @container ${LENS_FRAME_LAYOUT_CONTAINER} (max-width: ${LENS_FRAME_STACK_BELOW_PX}px) {
    ${rules}
  }
`;

export interface FrameLayoutProps {
  dataPanel: React.ReactNode;
  configPanel?: React.ReactNode;
  suggestionsPanel?: React.ReactNode;
  workspacePanel?: React.ReactNode;
  bannerMessages?: React.ReactNode;
}

export function FrameLayout(props: FrameLayoutProps) {
  const isFullscreen = useLensSelector(selectIsFullscreenDatasource);
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup direction="column" responsive={false} gutterSize="none" alignItems="stretch">
      {props.bannerMessages ? (
        <EuiFlexItem grow={false}>
          <aside aria-labelledby="bannerMessagesId">
            <EuiScreenReaderOnly>
              <h2 id="bannerMessagesId">
                {i18n.translate('xpack.lens.section.bannerMessagesLabel', {
                  defaultMessage: 'Deprecation messages',
                })}
              </h2>
            </EuiScreenReaderOnly>
            {props.bannerMessages}
          </aside>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        grow={true}
        css={css`
          position: relative;
          container-type: inline-size;
          container-name: ${LENS_FRAME_LAYOUT_CONTAINER};
        `}
      >
        <EuiPage
          paddingSize="none"
          css={css`
            padding: 0;
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            /* Use 'clip' for y-axis to constrain layout, 'visible' for x-axis to allow
               drag-drop extra targets in the config panel to overflow horizontally. */
            overflow-y: clip;
            overflow-x: visible;
            flex-direction: column;
            ${
              !isFullscreen &&
              whenFrameIsNarrow(css`
                position: static;
              `)
            }
          `}
        >
          <EuiPageBody
            restrictWidth={false}
            className="lnsFrameLayout__pageContent"
            aria-labelledby="lns_ChartTitle"
            css={css`
              /* Use 'clip' for y-axis to constrain layout, 'visible' for x-axis to allow
                 drag-drop extra targets in the config panel to overflow horizontally. */
              overflow-y: clip;
              overflow-x: visible;
              flex-grow: 1;
              flex-direction: row;
              ${
                !isFullscreen &&
                whenFrameIsNarrow(css`
                  flex-wrap: wrap;
                  overflow: auto;
                  > * {
                    flex-basis: 100%;
                  }
                `)
              }
            `}
          >
            <section
              className="hide-for-sharing"
              aria-labelledby="dataPanelId"
              css={[
                sidebarStyles(isFullscreen),
                isFullscreen &&
                  css`
                    // Hide the datapanel in fullscreen mode. Using display: none does trigger
                    // a rerender when the container becomes visible again, maybe pushing offscreen is better
                    display: none;
                  `,
              ]}
            >
              <EuiScreenReaderOnly>
                <h2 id="dataPanelId">
                  {i18n.translate('xpack.lens.section.dataPanelLabel', {
                    defaultMessage: 'Data panel',
                  })}
                </h2>
              </EuiScreenReaderOnly>
              {props.dataPanel}
            </section>
            <section
              className={classNames('eui-scrollBar', 'lnsVisualizationWorkspace_container')}
              css={css`
                min-width: ${WORKSPACE_MIN_WIDTH_PX}px;
                overflow: hidden auto;
                display: flex;
                flex-direction: column;
                flex: 1 1 100%;
                // Leave out bottom padding so the suggestions scrollbar stays flush to window edge
                // Leave out left padding so the left sidebar's focus states are visible outside of content bounds
                // This also means needing to add same amount of margin to page content and suggestion items
                padding: ${euiTheme.size.base} ${euiTheme.size.base} 0;
                position: relative;
                z-index: 1;
                border-left: ${euiTheme.border.thin};
                border-right: ${euiTheme.border.thin};
                &:first-child {
                  padding-left: ${euiTheme.size.base};
                }
                ${
                  isFullscreen &&
                  `
                  flex: 1;
                  padding: 0;`
                }
              `}
              aria-labelledby="workspaceId"
            >
              <EuiScreenReaderOnly>
                <h2 id="workspaceId">
                  {i18n.translate('xpack.lens.section.workspaceLabel', {
                    defaultMessage: 'Visualization workspace',
                  })}
                </h2>
              </EuiScreenReaderOnly>
              {props.workspacePanel}
              <div className="hide-for-sharing">{props.suggestionsPanel}</div>
            </section>
            <section
              css={[
                sidebarStyles(isFullscreen),
                css`
                  flex-basis: 25%;
                  min-width: ${CONFIG_PANEL_MIN_WIDTH_PX}px;
                  max-width: 440px;
                  max-height: 100%;
                  /* Use 'clip' for y-axis to constrain flex children for scrolling,
                     and 'visible' for x-axis to allow drag-drop extra targets to overflow.
                     Unlike 'hidden'/'auto', 'clip' can be combined with 'visible' on the other axis. */
                  overflow-y: clip;
                  overflow-x: visible;
                  ${
                    !isFullscreen &&
                    whenFrameIsNarrow(css`
                      max-width: 100%;
                    `)
                  }
                  ${isFullscreen && `flex: 1; max-width: none;`}
                `,
              ]}
              className="hide-for-sharing"
              aria-labelledby="configPanel"
            >
              <EuiScreenReaderOnly>
                <h2 id="configPanel">
                  {i18n.translate('xpack.lens.section.configPanelLabel', {
                    defaultMessage: 'Config panel',
                  })}
                </h2>
              </EuiScreenReaderOnly>
              {props.configPanel}
            </section>
          </EuiPageBody>
        </EuiPage>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

const sidebarStyles = (isFullscreen: boolean) => css`
  margin: 0;
  flex: 1 0 18%;
  min-width: ${DATA_PANEL_MIN_WIDTH_PX}px;
  display: flex;
  flex-direction: column;
  position: relative;
  ${
    !isFullscreen &&
    whenFrameIsNarrow(css`
      min-height: 360px;
    `)
  }
`;
