/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFlyoutManagerStore } from '@elastic/eui';
import type { EuiFlyoutMenuAction } from '@elastic/eui';
import { coreMock } from '@kbn/core/public/mocks';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { ConversationsService } from '../services/conversations/conversations_service';
import { ConversationTemplatesService } from '../services/conversation_templates';
import { openConversationDetailsFlyout } from './open_conversation_details_flyout';
import {
  CONVERSATION_DETAILS_FLYOUT_DEFAULT_WIDTH,
  CONVERSATION_DETAILS_FLYOUT_MAX_WIDTH,
  CONVERSATION_DETAILS_FLYOUT_MIN_WIDTH,
} from './conversation_details_flyout_width';

describe('openConversationDetailsFlyout', () => {
  const setup = () => {
    localStorage.clear();
    const core = coreMock.createStart();
    const conversationTemplatesService = new ConversationTemplatesService();
    const close = jest.fn();
    let resolveClosed: () => void = () => {};
    const onClosed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    core.overlays.openFlyoutTemplate.mockReturnValue({ close, onClose: onClosed });

    const open = ({
      onClose,
      trailingActions,
      type,
    }: {
      onClose?: () => void;
      trailingActions?: EuiFlyoutMenuAction[];
      type?: 'push' | 'overlay';
    } = {}) =>
      openConversationDetailsFlyout({
        core,
        conversationsService: { get: jest.fn() } as unknown as ConversationsService,
        conversationTemplatesService,
        conversationId: 'conversation',
        onClose,
        trailingActions,
        type,
      });

    return {
      core,
      close,
      open,
      conversationTemplatesService,
      closeFlyout: () => resolveClosed(),
    };
  };

  it('opens a managed flyout in the conversation details history group', async () => {
    const { core, open } = setup();

    await open();

    expect(core.overlays.openFlyoutTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        session: 'start',
        historyKey: CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
        flyoutMenuProps: expect.objectContaining({ title: 'Summary' }),
        type: 'push',
        ownFocus: true,
      }),
      expect.any(Function)
    );
  });

  it('opens as an overlay without focus trap or mask when asked', async () => {
    const { core, open } = setup();

    await open({ type: 'overlay' });

    expect(core.overlays.openFlyoutTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'overlay', ownFocus: false }),
      expect.any(Function)
    );
  });

  it('renders the caller menu actions in the flyout menu bar', async () => {
    const { core, open } = setup();
    const copyLink: EuiFlyoutMenuAction = {
      iconType: 'link',
      'aria-label': 'Copy link',
      onClick: jest.fn(),
    };

    await open({ trailingActions: [copyLink] });

    expect(core.overlays.openFlyoutTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        flyoutMenuProps: { title: 'Summary', trailingActions: [copyLink] },
      }),
      expect.any(Function)
    );
  });

  it('opens resizable at the default width, within the shared min/max bounds', async () => {
    const { core, open } = setup();

    await open();

    const [[options]] = core.overlays.openFlyoutTemplate.mock.calls;
    expect(options).toEqual(
      expect.objectContaining({
        size: CONVERSATION_DETAILS_FLYOUT_DEFAULT_WIDTH,
        minWidth: CONVERSATION_DETAILS_FLYOUT_MIN_WIDTH,
        maxWidth: CONVERSATION_DETAILS_FLYOUT_MAX_WIDTH,
        resizable: true,
      })
    );
  });

  it('reopens at the width the user resized it to', async () => {
    const { core, open } = setup();

    await open();
    const [[firstOptions]] = core.overlays.openFlyoutTemplate.mock.calls;
    firstOptions?.onResize?.(620);

    await open();

    const [, [options]] = core.overlays.openFlyoutTemplate.mock.calls;
    expect(options?.size).toBe(620);
  });

  it('clamps a remembered width to the allowed range', async () => {
    const { core, open } = setup();

    await open();
    const [[firstOptions]] = core.overlays.openFlyoutTemplate.mock.calls;
    firstOptions?.onResize?.(2000);

    await open();

    const [, [options]] = core.overlays.openFlyoutTemplate.mock.calls;
    expect(options?.size).toBe(CONVERSATION_DETAILS_FLYOUT_MAX_WIDTH);
  });

  it('renders no menu actions by default', async () => {
    const { core, open } = setup();

    await open();

    const [[options]] = core.overlays.openFlyoutTemplate.mock.calls;
    expect(options?.flyoutMenuProps?.trailingActions).toBeUndefined();
  });

  it('notifies the caller once the flyout closes', async () => {
    const { open, closeFlyout } = setup();
    const onClose = jest.fn();

    await open({ onClose });
    await Promise.resolve();

    expect(onClose).not.toHaveBeenCalled();

    closeFlyout();
    await Promise.resolve();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('returns a handle that closes the flyout', async () => {
    const { close, open } = setup();

    const dismiss = await open();
    dismiss();

    expect(close).toHaveBeenCalledTimes(1);
  });

  describe('with flyouts stacked on it', () => {
    const store = getFlyoutManagerStore();
    const getSessionMainIds = () =>
      store.getState().sessions.map(({ mainFlyoutId }) => mainFlyoutId);

    afterEach(() => {
      while (store.getState().sessions.length > 0) {
        store.closeAllFlyouts();
      }
    });

    it('closes them along with it through the handle', async () => {
      const { core, close, open } = setup();

      const dismiss = await open();
      const [[options]] = core.overlays.openFlyoutTemplate.mock.calls;
      const flyoutId = options?.id;
      if (!flyoutId) {
        throw new Error('The flyout was opened without an id');
      }
      store.addFlyout(flyoutId, 'Summary', 'main', 'm', CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY);
      store.addFlyout('entityFlyout', 'Host', 'main', 'm', CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY);

      dismiss();

      // The conversation flyout is the current session again, so closing it closes the group.
      expect(getSessionMainIds()).toEqual([flyoutId]);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('leaves flyouts in other history groups alone', async () => {
      const { core, open } = setup();

      const dismiss = await open();
      const [[options]] = core.overlays.openFlyoutTemplate.mock.calls;
      const flyoutId = options?.id;
      if (!flyoutId) {
        throw new Error('The flyout was opened without an id');
      }
      store.addFlyout('pageFlyout', 'Page', 'main', 'm', Symbol('page'));
      store.addFlyout(flyoutId, 'Summary', 'main', 'm', CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY);

      dismiss();

      expect(getSessionMainIds()).toEqual(['pageFlyout', flyoutId]);
    });
  });
});
