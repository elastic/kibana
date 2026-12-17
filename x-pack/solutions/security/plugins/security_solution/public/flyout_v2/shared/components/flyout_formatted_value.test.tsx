/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { FieldFormat } from '@kbn/field-formats-plugin/common';
import { UrlFormat } from '@kbn/field-formats-plugin/common';
import { TestProviders } from '../../../common/mock';
import { createTelemetryServiceMock } from '../../../common/lib/telemetry/telemetry_service.mock';
import {
  FLYOUT_TYPE,
  FlyoutV2EventTypes,
  type FlyoutTabId,
  type FlyoutType,
} from '../../../common/lib/telemetry';
import {
  FLYOUT_FORMATTED_IMAGE_TEST_ID,
  FLYOUT_FORMATTED_LINK_TEST_ID,
  FLYOUT_FORMATTED_VALUE_TEST_ID,
  FlyoutFormattedValue,
  MAX_IMAGE_BASE64_LENGTH,
} from './flyout_formatted_value';
import type { FlyoutFieldFormat } from '../utils/get_flyout_field_format';
const mockedTelemetry = createTelemetryServiceMock();
jest.mock('../../../common/lib/kibana', () => {
  const actual = jest.requireActual('../../../common/lib/kibana');
  return {
    ...actual,
    useKibana: () => ({
      ...actual.useKibana(),
      services: {
        ...actual.useKibana().services,
        telemetry: mockedTelemetry,
      },
    }),
  };
});

let hitCount = 0;
const createHit = () =>
  ({ id: `hit-${hitCount++}`, raw: {}, flattened: {} }) as unknown as DataTableRecord;
const FALLBACK_TEST_ID = 'fallback';
const fallback = <span data-test-subj={FALLBACK_TEST_ID}>{'raw value'}</span>;
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const renderValue = (
  format: FlyoutFieldFormat,
  value: unknown,
  fieldName = 'custom.field',
  hit = createHit(),
  tabId: FlyoutTabId = 'table',
  flyoutType: FlyoutType = FLYOUT_TYPE.DOCUMENT
) =>
  render(
    <TestProviders>
      <FlyoutFormattedValue
        fieldName={fieldName}
        format={format}
        value={value}
        hit={hit}
        tabId={tabId}
        fallback={fallback}
        flyoutType={flyoutType}
      />
    </TestProviders>
  );

const eventBase = { flyoutType: 'document', tabId: 'table', fieldName: 'custom' };

const createTextFormat = (convertToReact: FieldFormat['convertToReact']): FlyoutFieldFormat => ({
  kind: 'text',
  formatter: { type: { id: 'bytes' }, convertToReact } as unknown as FieldFormat,
});

describe('FlyoutFormattedValue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('text', () => {
    it('should render the formatter output with the raw value', () => {
      const convertToReact = jest.fn().mockReturnValue('1.2KB');
      renderValue(createTextFormat(convertToReact), 1234);

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('1.2KB');
      expect(convertToReact).toHaveBeenCalledWith(
        1234,
        expect.objectContaining({ field: { name: 'custom.field' } })
      );
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, formatId: 'bytes' }
      );
    });

    it('should report the flyout type it is rendered in', () => {
      renderValue(
        createTextFormat(jest.fn().mockReturnValue('1.2KB')),
        1234,
        'custom.field',
        createHit(),
        'table',
        FLYOUT_TYPE.USER
      );

      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, flyoutType: 'user', formatId: 'bytes' }
      );
    });

    it('should report a field once per document and tab', () => {
      const convertToReact = jest.fn().mockReturnValue('1.2KB');
      const format = createTextFormat(convertToReact);
      const hit = createHit();

      renderValue(format, 1234, 'custom.field', hit).unmount();
      renderValue(format, 5678, 'custom.field', hit).unmount();
      renderValue(format, 1234, 'custom.field', hit, 'overview');

      expect(mockedTelemetry.reportEvent).toHaveBeenCalledTimes(2);
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, tabId: 'overview', formatId: 'bytes' }
      );
    });

    it('should render the fallback when the formatter throws', () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      renderValue(
        createTextFormat(() => {
          throw new Error('boom');
        }),
        1234
      );

      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldFallback,
        { ...eventBase, formatId: 'bytes', reason: 'render_error' }
      );
      expect(mockedTelemetry.reportEvent).not.toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        expect.anything()
      );
    });

    it('should render a url formatter link with a template and report its clicks', () => {
      const formatter = new UrlFormat({ urlTemplate: 'https://example.com/?q={{value}}' });
      renderValue({ kind: 'text', formatter }, 'a b');

      const link = screen.getByRole('link');
      expect(link).toHaveAttribute('href', 'https://example.com/?q=a%20b');

      fireEvent.click(link);
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedLinkClicked,
        eventBase
      );
    });

    it('should not report a link click for a click outside a link', () => {
      renderValue(createTextFormat(jest.fn().mockReturnValue('1.2KB')), 1234);

      fireEvent.click(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID));

      expect(mockedTelemetry.reportEvent).not.toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedLinkClicked,
        expect.anything()
      );
    });

    it('should resolve a javascript value as a Kibana path with the url formatter', () => {
      const formatter = new UrlFormat({
        parsedUrl: { origin: 'http://localhost:5601', pathname: '/app/security', basePath: '' },
      });
      const scriptUrl = ['javascript', 'alert(1)'].join(':');
      renderValue({ kind: 'text', formatter }, scriptUrl);

      expect(screen.getByRole('link')).toHaveAttribute(
        'href',
        `http://localhost:5601/app/${scriptUrl}`
      );
    });

    it.each([
      ['a', 'url'],
      ['img', 'image'],
      ['audio', 'audio'],
    ])('should report a url formatter of %s type as %s', (type, formatId) => {
      renderValue({ kind: 'text', formatter: new UrlFormat({ type }) }, 'https://example.com');

      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, formatId }
      );
    });
  });

  describe('image', () => {
    const imageFormat: FlyoutFieldFormat = { kind: 'image', mimeType: 'image/png' };

    it('should render a data URI image and report it once loaded', () => {
      renderValue(imageFormat, PNG_BASE64);

      const image = screen.getByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID);
      expect(image).toHaveAttribute('src', `data:image/png;base64,${PNG_BASE64}`);
      expect(mockedTelemetry.reportEvent).not.toHaveBeenCalled();

      fireEvent.load(image);
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, formatId: 'image' }
      );
    });

    it('should open the full-size image on click', () => {
      renderValue(imageFormat, PNG_BASE64);

      fireEvent.click(screen.getByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID));

      expect(screen.getAllByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID)).toHaveLength(2);
    });

    it('should render the fallback when the image fails to load', () => {
      renderValue(imageFormat, 'SGVsbG8=');

      fireEvent.error(screen.getByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID));

      expect(screen.queryByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledTimes(1);
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldFallback,
        { ...eventBase, formatId: 'image', reason: 'image_decode_error' }
      );
    });

    it.each([
      ['not base64', 'not base64!', 'malformed_base64'],
      ['too large', 'A'.repeat(MAX_IMAGE_BASE64_LENGTH + 1), 'image_too_large'],
      ['not a string', 123, 'malformed_base64'],
    ])('should render the fallback when the value is %s', (_, value, reason) => {
      renderValue(imageFormat, value);

      expect(screen.queryByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldFallback,
        { ...eventBase, formatId: 'image', reason }
      );
    });
  });

  describe('link', () => {
    const trustedLinkFormat: FlyoutFieldFormat = { kind: 'trustedLink' };

    it('should render a safe external link for an https value', () => {
      renderValue(trustedLinkFormat, 'https://example.com/incident/1', 'event.url');

      const link = screen.getByTestId(FLYOUT_FORMATTED_LINK_TEST_ID);
      expect(link).toHaveAttribute('href', 'https://example.com/incident/1');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(link.getAttribute('rel')).toContain('noreferrer');
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldRendered,
        { ...eventBase, fieldName: 'event.url', formatId: 'url' }
      );

      fireEvent.click(link);
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedLinkClicked,
        { ...eventBase, fieldName: 'event.url' }
      );
    });

    const scriptUrl = ['javascript', 'alert(1)'].join(':');

    it.each([scriptUrl, 'data:text/html,hi', 'not a url', ''])(
      'should render the fallback and report an invalid url for %s',
      (value) => {
        renderValue(trustedLinkFormat, value, 'event.url');

        expect(screen.queryByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).not.toBeInTheDocument();
        expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
        expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
          FlyoutV2EventTypes.FormattedFieldFallback,
          { ...eventBase, fieldName: 'event.url', formatId: 'url', reason: 'invalid_url' }
        );
      }
    );
  });

  describe('blocked', () => {
    it('should render the fallback and report the blocked formatter', () => {
      renderValue({ kind: 'blocked', formatId: 'custom' }, 'open');

      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      expect(mockedTelemetry.reportEvent).toHaveBeenCalledWith(
        FlyoutV2EventTypes.FormattedFieldFallback,
        { ...eventBase, formatId: 'custom', reason: 'blocked_formatter' }
      );
    });
  });
});
