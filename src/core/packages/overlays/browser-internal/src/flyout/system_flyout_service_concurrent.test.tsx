/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { fireEvent, within } from '@testing-library/react';
import type { EuiFlyoutProps } from '@elastic/eui';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { i18nServiceMock } from '@kbn/core-i18n-browser-mocks';
import { themeServiceMock } from '@kbn/core-theme-browser-mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-browser-mocks';
import type {
  OverlayFlyoutTemplateStart,
  OverlaySystemFlyoutStart,
} from '@kbn/core-overlays-browser';
import { useSystemFlyoutSize } from '@kbn/core-overlays-browser';
import { FlyoutTemplate } from '@kbn/flyout-template';
import type { SystemFlyoutRef } from './system_flyout_ref';
import { SystemFlyoutService } from './system_flyout_service';

const observedFlyoutProps: Array<Record<string, unknown>> = [];

jest.mock('react-dom/client', () => {
  const actual = jest.requireActual<typeof import('react-dom/client')>('react-dom/client');
  return {
    ...actual,
    createRoot: jest.fn(actual.createRoot),
  };
});

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual<typeof import('@elastic/eui')>('@elastic/eui');
  const OriginalEuiFlyout = actual.EuiFlyout;
  const SpyEuiFlyout = React.forwardRef<HTMLDivElement, EuiFlyoutProps>((props, ref) => {
    observedFlyoutProps.push(props as unknown as Record<string, unknown>);
    return <OriginalEuiFlyout {...props} ref={ref} />;
  });
  return {
    ...actual,
    EuiFlyout: SpyEuiFlyout,
  };
});

const SizeProbe = () => {
  const flyoutSize = useSystemFlyoutSize();
  return (
    <div>
      <span data-test-subj="flyout-size">{String(flyoutSize?.size)}</span>
      <button type="button" data-test-subj="reset-size" onClick={() => flyoutSize?.resetSize()} />
    </div>
  );
};

describe('SystemFlyoutService with concurrentRoot: true', () => {
  const analyticsMock = analyticsServiceMock.createAnalyticsServiceStart();
  const i18nMock = i18nServiceMock.createStartContract();
  const themeMock = themeServiceMock.createStartContract();
  const userProfileMock = userProfileServiceMock.createStart();

  let service: SystemFlyoutService;
  let targetDomElement: HTMLDivElement;
  let systemFlyouts: {
    open: OverlaySystemFlyoutStart['open'];
    openTemplate: OverlayFlyoutTemplateStart['open'];
  };

  beforeEach(() => {
    observedFlyoutProps.length = 0;
    jest.mocked(createRoot).mockClear();

    service = new SystemFlyoutService();
    targetDomElement = document.createElement('div');
    document.body.appendChild(targetDomElement);
    systemFlyouts = service.start({
      analytics: analyticsMock,
      i18n: i18nMock,
      theme: themeMock,
      userProfile: userProfileMock,
      targetDomElement,
    });
  });

  afterEach(() => {
    act(() => {
      service.stop();
    });
    targetDomElement.remove();
    jest.restoreAllMocks();
  });

  describe('openSystemFlyout', () => {
    it('mounts with createRoot, renders content, and unmounts cleanly on close()', async () => {
      const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
      const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
      const onCleanup = jest.fn();

      const Content = () => {
        useEffect(() => onCleanup, []);
        return <div data-test-subj="concurrent-content">Hello concurrent flyout</div>;
      };

      let ref!: SystemFlyoutRef;
      act(() => {
        ref = systemFlyouts.open(<Content />, {
          session: 'never',
          concurrentRoot: true,
        }) as SystemFlyoutRef;
      });

      expect(createRoot).toHaveBeenCalledTimes(1);
      expect(legacyRenderSpy).not.toHaveBeenCalled();
      expect(observedFlyoutProps.at(-1)).not.toHaveProperty('concurrentRoot');
      expect(within(targetDomElement).getByTestId('concurrent-content')).toHaveTextContent(
        'Hello concurrent flyout'
      );

      await act(async () => {
        await ref.close();
      });

      expect(legacyUnmountSpy).not.toHaveBeenCalled();
      expect(onCleanup).toHaveBeenCalledTimes(1);
      expect(ref.isClosed).toBe(true);
      expect(targetDomElement.children.length).toBe(0);
    });

    it('updates the flyout title via setTitle and TitleBound useSyncExternalStore', async () => {
      let ref!: SystemFlyoutRef;
      act(() => {
        ref = systemFlyouts.open(<div>Body</div>, {
          session: 'never',
          title: 'Initial Title',
          concurrentRoot: true,
        }) as SystemFlyoutRef;
      });

      expect(
        (observedFlyoutProps.at(-1)?.flyoutMenuProps as { title?: string } | undefined)?.title
      ).toBe('Initial Title');

      act(() => {
        ref.setTitle('Updated Title');
      });

      expect(
        (observedFlyoutProps.at(-1)?.flyoutMenuProps as { title?: string } | undefined)?.title
      ).toBe('Updated Title');

      await act(async () => {
        await ref.close();
      });
    });

    it('resets size via SystemFlyoutController including flushSync after user resize', async () => {
      const onResize = jest.fn();

      let ref!: SystemFlyoutRef;
      act(() => {
        ref = systemFlyouts.open(<SizeProbe />, {
          session: 'never',
          size: 'm',
          resizable: true,
          onResize,
          concurrentRoot: true,
        }) as SystemFlyoutRef;
      });

      expect(within(targetDomElement).getByTestId('flyout-size')).toHaveTextContent('m');

      const flyoutOnResize = observedFlyoutProps.at(-1)?.onResize as
        | ((width: number) => void)
        | undefined;
      expect(typeof flyoutOnResize).toBe('function');

      act(() => {
        flyoutOnResize?.(820);
      });
      expect(onResize).toHaveBeenCalledWith(820);

      observedFlyoutProps.length = 0;

      act(() => {
        fireEvent.click(within(targetDomElement).getByTestId('reset-size'));
      });

      const renderedSizes = observedFlyoutProps.map((props) => props.size);
      expect(renderedSizes).toEqual([820, 'm']);
      expect(within(targetDomElement).getByTestId('flyout-size')).toHaveTextContent('m');

      await act(async () => {
        await ref.close();
      });
    });
  });

  describe('openFlyoutTemplate', () => {
    it('mounts with createRoot, forwards ref, and unmounts cleanly on close()', async () => {
      const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
      const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
      const onCleanup = jest.fn();
      const flyoutElementRef = React.createRef<HTMLElement>();

      const Content = ({ onClose }: { onClose: () => void }) => {
        useEffect(() => onCleanup, []);
        return (
          <FlyoutTemplate onClose={onClose}>
            <FlyoutTemplate.Header title="Concurrent Template" />
            <FlyoutTemplate.Body>Template body</FlyoutTemplate.Body>
          </FlyoutTemplate>
        );
      };

      let ref!: SystemFlyoutRef;
      act(() => {
        ref = systemFlyouts.openTemplate(
          {
            session: 'never',
            ref: flyoutElementRef,
            'data-test-subj': 'concurrentTemplateFlyout',
            concurrentRoot: true,
          },
          Content
        ) as SystemFlyoutRef;
      });

      expect(createRoot).toHaveBeenCalledTimes(1);
      expect(legacyRenderSpy).not.toHaveBeenCalled();
      expect(observedFlyoutProps.at(-1)).not.toHaveProperty('concurrentRoot');
      expect(
        within(targetDomElement).getByRole('heading', { level: 2, name: 'Concurrent Template' })
      ).toBeInTheDocument();
      expect(flyoutElementRef.current).toBe(
        within(targetDomElement).getByTestId('concurrentTemplateFlyout')
      );

      await act(async () => {
        await ref.close();
      });

      expect(legacyUnmountSpy).not.toHaveBeenCalled();
      expect(onCleanup).toHaveBeenCalledTimes(1);
      expect(flyoutElementRef.current).toBeNull();
      expect(ref.isClosed).toBe(true);
      expect(targetDomElement.children.length).toBe(0);
    });

    it('closes and unmounts cleanly when content throws inside FlyoutMountGuard', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      const onClose = jest.fn();

      const ThrowingContent = () => {
        throw new Error('concurrent template failure');
      };

      let ref!: SystemFlyoutRef;
      act(() => {
        ref = systemFlyouts.openTemplate(
          { session: 'never', onClose, concurrentRoot: true },
          ThrowingContent
        ) as SystemFlyoutRef;
      });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(ref.isClosed).toBe(true);
      expect(targetDomElement.children.length).toBe(0);
    });
  });
});
