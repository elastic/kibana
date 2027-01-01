/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ActionButtonType } from '@kbn/agent-builder-browser/attachments';
import { coreMock } from '@kbn/core/public/mocks';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { BehaviorSubject, NEVER } from 'rxjs';
import type { SLORepositoryClient } from '../types';
import { buildSloDefinitionAttachment, sloDefinition } from './mocks';
import { createSloDefinitionAttachmentDefinition } from './slo_definition_attachment_definition';
import { useRedrawHeaderOnceSaved } from './use_redraw_header_once_saved';

describe('createSloDefinitionAttachmentDefinition', () => {
  const fetch = jest.fn();
  const sloClient: SLORepositoryClient = { fetch, stream: jest.fn() };
  const updateOrigin = jest.fn();

  const createDefinition = ({
    canWrite = true,
    licenseType = 'platinum',
    isLicenseFetched = true,
  }: {
    canWrite?: boolean;
    licenseType?: 'basic' | 'platinum';
    isLicenseFetched?: boolean;
  } = {}) => {
    const core = coreMock.createStart({ basePath: '/base' });
    core.application.capabilities = {
      ...core.application.capabilities,
      slo: { read: true, write: canWrite },
    };
    const licensing = licensingMock.createStart();
    licensing.license$ = isLicenseFetched
      ? new BehaviorSubject(
          licensingMock.createLicense({ license: { type: licenseType, status: 'active' } })
        )
      : NEVER;

    return createSloDefinitionAttachmentDefinition({
      core,
      licensing,
      sloClient,
      InlineContent: (props) => {
        useRedrawHeaderOnceSaved(props);
        return <div data-test-subj="inlineContent" />;
      },
      CanvasContent: () => <div data-test-subj="canvasContent" />,
    });
  };

  const getButtons = (
    definition: ReturnType<typeof createDefinition>,
    attachment = buildSloDefinitionAttachment(),
    openCanvas?: () => void
  ) =>
    definition.getActionButtons?.({
      attachment,
      isSidebar: false,
      isCanvas: openCanvas === undefined,
      updateOrigin,
      openCanvas,
    }) ?? [];

  beforeEach(() => {
    jest.clearAllMocks();
    updateOrigin.mockResolvedValue(undefined);
  });

  it('labels the attachment with the SLO name', () => {
    expect(createDefinition().getLabel(buildSloDefinitionAttachment())).toBe(sloDefinition.name);
  });

  it('flags a proposal that is not saved', () => {
    const header = createDefinition().getHeader?.({ attachment: buildSloDefinitionAttachment() });

    expect(header?.badges).toEqual([expect.objectContaining({ label: 'Not saved' })]);
  });

  it('flags a change to an existing SLO that is not saved', () => {
    const header = createDefinition().getHeader?.({
      attachment: buildSloDefinitionAttachment({
        data: { sloId: 'existing-slo', definition: sloDefinition },
      }),
    });

    expect(header?.badges).toEqual([expect.objectContaining({ label: 'Not saved' })]);
  });

  it('does not flag an attachment linked to an SLO', () => {
    const header = createDefinition().getHeader?.({
      attachment: buildSloDefinitionAttachment({ origin: 'saved-slo' }),
    });

    expect(header?.badges).toBeUndefined();
  });

  it('renders the inline and canvas content', () => {
    const definition = createDefinition();
    const props = { attachment: buildSloDefinitionAttachment(), isSidebar: false };

    render(
      <>
        {definition.renderInlineContent?.(props)}
        {definition.renderCanvasContent?.(props, {
          registerActionButtons: jest.fn(),
          updateOrigin,
          closeCanvas: jest.fn(),
        })}
      </>
    );

    expect(screen.getByTestId('inlineContent')).toBeInTheDocument();
    expect(screen.getByTestId('canvasContent')).toBeInTheDocument();
  });

  it('redraws the header once a revision of a saved attachment is saved', async () => {
    const definition = createDefinition();
    const attachment = buildSloDefinitionAttachment({
      origin: 'saved-slo',
      versionData: {
        version: 2,
        versionCount: 2,
        createdAt: '2026-12-23T12:00:00.000Z',
        originSyncedAt: '2026-12-23T11:00:00.000Z',
      },
    });
    const registerActionButtons = jest.fn();
    fetch
      .mockResolvedValueOnce({ updatedAt: '2026-12-23T11:00:00.000Z' })
      .mockResolvedValueOnce({});

    render(
      <>
        {definition.renderInlineContent?.(
          { attachment, isSidebar: false },
          { registerActionButtons }
        )}
      </>
    );

    expect(definition.getHeader?.({ attachment })?.badges).toHaveLength(1);
    expect(registerActionButtons).not.toHaveBeenCalled();

    await act(async () => {
      await getButtons(definition, attachment)[0].handler();
    });

    expect(registerActionButtons).toHaveBeenCalledWith([]);
    expect(definition.getHeader?.({ attachment })?.badges).toBeUndefined();
  });

  describe('getActionButtons', () => {
    it('offers to create a proposal that has no SLO yet', async () => {
      fetch.mockResolvedValueOnce({ id: 'new-slo' });
      const buttons = getButtons(createDefinition());

      expect(buttons).toEqual([
        expect.objectContaining({
          label: 'Create SLO',
          type: ActionButtonType.PRIMARY,
          disabled: false,
        }),
      ]);

      await buttons[0].handler();

      expect(fetch).toHaveBeenCalledWith('POST /api/observability/slos 2023-10-31', {
        params: { body: sloDefinition },
      });
      expect(updateOrigin).toHaveBeenCalledWith('new-slo');
    });

    it('offers to update and view the SLO a proposal targets', () => {
      const buttons = getButtons(
        createDefinition(),
        buildSloDefinitionAttachment({ data: { sloId: 'existing-slo', definition: sloDefinition } })
      );

      expect(buttons).toEqual([
        expect.objectContaining({ label: 'Update SLO', type: ActionButtonType.PRIMARY }),
        expect.objectContaining({
          label: 'View SLO',
          type: ActionButtonType.SECONDARY,
          href: expect.stringContaining('/base/app/slos/existing-slo'),
        }),
      ]);
    });

    it('offers to update the SLO an attachment was saved to', () => {
      const buttons = getButtons(
        createDefinition(),
        buildSloDefinitionAttachment({ origin: 'saved-slo' })
      );

      expect(buttons.map(({ label }) => label)).toEqual(['Update SLO', 'View SLO']);
    });

    it('offers to open the full definition when it is not shown yet', () => {
      const openCanvas = jest.fn();
      const buttons = getButtons(
        createDefinition(),
        buildSloDefinitionAttachment({ origin: 'saved-slo' }),
        openCanvas
      );

      expect(buttons.map(({ label }) => label)).toEqual([
        'Update SLO',
        'View definition',
        'View SLO',
      ]);

      buttons[1].handler();

      expect(openCanvas).toHaveBeenCalledTimes(1);
    });

    it('disables saving without the SLO write privilege', () => {
      const [saveButton] = getButtons(createDefinition({ canWrite: false }));

      expect(saveButton).toEqual(
        expect.objectContaining({
          disabled: true,
          disabledReason: 'You need the SLO write privilege to save this SLO.',
        })
      );
    });

    it('does not disable saving before the license is fetched', () => {
      const [saveButton] = getButtons(createDefinition({ isLicenseFetched: false }));

      expect(saveButton).toEqual(
        expect.objectContaining({ disabled: false, disabledReason: undefined })
      );
    });

    it('disables saving without a Platinum license', () => {
      const [saveButton] = getButtons(createDefinition({ licenseType: 'basic' }));

      expect(saveButton).toEqual(
        expect.objectContaining({
          disabled: true,
          disabledReason: 'You need a Platinum license to save this SLO.',
        })
      );
    });
  });
});
