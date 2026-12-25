/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LIGHT_THEME } from '@elastic/charts';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSplitPanel,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { CoreStart } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { sloFeatureId } from '@kbn/observability-plugin/common';
import type { GetPreviewDataResponse } from '@kbn/slo-schema';
import type { StoryFn } from '@storybook/react';
import React, { useMemo, useState } from 'react';
import { of } from 'rxjs';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import { PluginContext } from '../context/plugin_context';
import { usePluginContext } from '../hooks/use_plugin_context';
import type { SLORepositoryClient } from '../types';
import { KibanaReactStorybookDecorator } from '../utils/kibana_react.storybook_decorator';
import { buildSloDefinitionAttachment, buildSloDefinitionSaver, sloDefinition } from './mocks';
import { createSloDefinitionAttachmentDefinition } from './slo_definition_attachment_definition';
import SloDefinitionCanvasContent from './slo_definition_canvas_content';
import SloDefinitionInlineContent from './slo_definition_inline_content';

type PreviewState = 'data' | 'empty' | 'error';

interface StoryArgs {
  attachment: SloDefinitionAttachment;
  preview: PreviewState;
  view: 'inline' | 'canvas';
  canWrite: boolean;
  hasPlatinumLicense: boolean;
}

const HOUR = 60 * 60 * 1000;
const PREVIEW_START = Date.parse('2026-12-22T10:00:00.000Z');

const previewPoints = (base: number): GetPreviewDataResponse['results'] =>
  Array.from({ length: 24 }, (_, hour) => ({
    date: new Date(PREVIEW_START + hour * HOUR).toISOString(),
    sliValue: base - (hour % 6 === 5 ? 0.012 : (hour % 4) * 0.001),
  }));

const PREVIEW_DATA: GetPreviewDataResponse = { results: previewPoints(0.998) };

const GROUPED_PREVIEW_DATA: GetPreviewDataResponse = {
  results: [],
  groups: {
    'checkout-api': previewPoints(0.999),
    'checkout-worker': previewPoints(0.991),
  },
};

const createStorySloClient = (preview: PreviewState, isGrouped: boolean) =>
  ({
    fetch: async (endpoint: string) => {
      if (endpoint.startsWith('POST /internal/observability/slos/_preview')) {
        if (preview === 'error') {
          throw new Error('index_not_found_exception');
        }
        if (preview === 'empty') {
          return { results: [] };
        }
        return isGrouped ? GROUPED_PREVIEW_DATA : PREVIEW_DATA;
      }
      if (endpoint.startsWith('GET /api/observability/slos/{id}')) {
        return { ...sloDefinition, id: 'existing-slo', updatedAt: '2026-12-01T00:00:00.000Z' };
      }
      return { id: 'created-slo' };
    },
    stream: () => of(),
  }) as unknown as SLORepositoryClient;

const createStoryServices = ({
  canWrite,
  hasPlatinumLicense,
}: Pick<StoryArgs, 'canWrite' | 'hasPlatinumLicense'>) => ({
  core: {
    application: { capabilities: { [sloFeatureId]: { read: true, write: canWrite } } },
    http: { basePath: { prepend: (path: string) => path } },
    notifications: { toasts: { addSuccess: () => {}, addWarning: () => {}, addDanger: () => {} } },
    overlays: { openConfirm: async () => true },
  } as unknown as CoreStart,
  licensing: {
    license$: of({
      isAvailable: true,
      isActive: true,
      hasAtLeast: () => hasPlatinumLicense,
    }),
  } as unknown as LicensingPluginStart,
});

const cardStyles = css({ maxWidth: 720 });

/** Stands in for the card shell that Agent Builder draws around an attachment. */
function AttachmentCard({
  attachment: initialAttachment,
  preview,
  view: initialView,
  canWrite,
  hasPlatinumLicense,
}: StoryArgs) {
  const pluginContext = usePluginContext();
  const [attachment, setAttachment] = useState(initialAttachment);
  const [view, setView] = useState(initialView);
  const isGrouped = attachment.data.definition.groupBy !== undefined;

  const sloClient = useMemo(() => createStorySloClient(preview, isGrouped), [preview, isGrouped]);
  const definition = useMemo(
    () =>
      createSloDefinitionAttachmentDefinition({
        ...createStoryServices({ canWrite, hasPlatinumLicense }),
        sloClient,
        InlineContent: SloDefinitionInlineContent,
        CanvasContent: SloDefinitionCanvasContent,
      }),
    [sloClient, canWrite, hasPlatinumLicense]
  );

  const updateOrigin = async (origin: string) => {
    setAttachment((current) => ({ ...current, origin }));
    return undefined;
  };

  const header = definition.getHeader?.({ attachment });
  const actionButtons =
    definition.getActionButtons?.({
      attachment,
      isSidebar: false,
      isCanvas: view === 'canvas',
      updateOrigin,
      openCanvas: view === 'canvas' ? undefined : () => setView('canvas'),
    }) ?? [];

  return (
    <KibanaContextProvider
      services={{ charts: { theme: { useChartsBaseTheme: () => LIGHT_THEME } } }}
    >
      <PluginContext.Provider value={{ ...pluginContext, sloClient }}>
        <EuiSplitPanel.Outer hasBorder hasShadow={false} css={cardStyles}>
          <EuiSplitPanel.Inner color="subdued" paddingSize="s">
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type={definition.getIcon?.() ?? 'empty'} aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiTitle size="xxs">
                  <h3>{definition.getLabel(attachment)}</h3>
                </EuiTitle>
              </EuiFlexItem>
              {header?.badges?.map(({ label, color, iconType }) => (
                <EuiFlexItem grow={false} key={label}>
                  <EuiBadge color={color} iconType={iconType}>
                    {label}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
              <EuiFlexItem />
              {actionButtons.map(({ label, icon, href, disabled, disabledReason, handler }) => (
                <EuiFlexItem grow={false} key={label}>
                  <EuiToolTip content={disabled ? disabledReason : undefined}>
                    <EuiButton
                      data-test-subj="sloAttachmentCardButton"
                      size="s"
                      color="text"
                      iconType={icon}
                      isDisabled={disabled}
                      {...(href === undefined ? { onClick: handler } : { href })}
                    >
                      {label}
                    </EuiButton>
                  </EuiToolTip>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </EuiSplitPanel.Inner>
          <EuiSplitPanel.Inner paddingSize="none">
            {view === 'canvas' ? (
              <SloDefinitionCanvasContent
                attachment={attachment}
                isSidebar={false}
                saver={buildSloDefinitionSaver()}
              />
            ) : (
              <SloDefinitionInlineContent
                attachment={attachment}
                isSidebar={false}
                saver={buildSloDefinitionSaver()}
              />
            )}
          </EuiSplitPanel.Inner>
        </EuiSplitPanel.Outer>
      </PluginContext.Provider>
    </KibanaContextProvider>
  );
}

export default {
  component: AttachmentCard,
  title: 'app/SLO/AgentBuilder/SloDefinitionAttachment',
  decorators: [KibanaReactStorybookDecorator],
  argTypes: {
    preview: { control: 'radio', options: ['data', 'empty', 'error'] },
    view: { control: 'radio', options: ['inline', 'canvas'] },
  },
};

// The key remounts the card when a control changes, so its attachment state follows the args.
const Template: StoryFn<typeof AttachmentCard> = (args: StoryArgs) => (
  <AttachmentCard key={JSON.stringify(args)} {...args} />
);

const defaultArgs: StoryArgs = {
  attachment: buildSloDefinitionAttachment(),
  preview: 'data',
  view: 'inline',
  canWrite: true,
  hasPlatinumLicense: true,
};

export const ProposedSlo = {
  render: Template,
  args: defaultArgs,
};

export const ProposedChangeToExistingSlo = {
  render: Template,
  args: {
    ...defaultArgs,
    attachment: buildSloDefinitionAttachment({
      data: {
        sloId: 'existing-slo',
        definition: { ...sloDefinition, objective: { target: 0.999 } },
      },
    }),
  },
};

export const SavedSlo = {
  render: Template,
  args: { ...defaultArgs, attachment: buildSloDefinitionAttachment({ origin: 'created-slo' }) },
};

export const GroupedSlo = {
  render: Template,
  args: {
    ...defaultArgs,
    attachment: buildSloDefinitionAttachment({
      data: { definition: { ...sloDefinition, groupBy: ['service.name'] } },
    }),
  },
};

export const TimeslicesCalendarAlignedSlo = {
  render: Template,
  args: {
    ...defaultArgs,
    attachment: buildSloDefinitionAttachment({
      data: {
        definition: {
          ...sloDefinition,
          description: '',
          tags: [],
          budgetingMethod: 'timeslices',
          timeWindow: { duration: '1M', type: 'calendarAligned' },
          objective: { target: 0.99, timesliceTarget: 0.95, timesliceWindow: '5m' },
        },
      },
    }),
  },
};

export const NoPreviewData = {
  render: Template,
  args: { ...defaultArgs, preview: 'empty' },
};

export const PreviewError = {
  render: Template,
  args: { ...defaultArgs, preview: 'error' },
};

export const WithoutWritePrivilege = {
  render: Template,
  args: { ...defaultArgs, canWrite: false },
};

export const WithoutPlatinumLicense = {
  render: Template,
  args: { ...defaultArgs, hasPlatinumLicense: false },
};

export const Canvas = {
  render: Template,
  args: { ...defaultArgs, view: 'canvas' },
};
