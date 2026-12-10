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
import {
  FLYOUT_FORMATTED_IMAGE_TEST_ID,
  FLYOUT_FORMATTED_LINK_TEST_ID,
  FLYOUT_FORMATTED_VALUE_TEST_ID,
  FlyoutFormattedValue,
  MAX_IMAGE_BASE64_LENGTH,
} from './flyout_formatted_value';
import { FlyoutFieldLink } from './flyout_field_link';
import type { FlyoutFieldFormat } from '../utils/get_flyout_field_format';

const hit = { id: '1', raw: {}, flattened: {} } as unknown as DataTableRecord;
const FALLBACK_TEST_ID = 'fallback';
const fallback = <span data-test-subj={FALLBACK_TEST_ID}>{'raw value'}</span>;
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const renderValue = (format: FlyoutFieldFormat, value: unknown, fieldName = 'custom.field') =>
  render(
    <TestProviders>
      <FlyoutFormattedValue
        fieldName={fieldName}
        format={format}
        value={value}
        hit={hit}
        fallback={fallback}
      />
    </TestProviders>
  );

const createTextFormat = (convertToReact: FieldFormat['convertToReact']): FlyoutFieldFormat => ({
  kind: 'text',
  formatter: { type: { id: 'bytes' }, convertToReact } as unknown as FieldFormat,
});

describe('FlyoutFormattedValue', () => {
  describe('text', () => {
    it('should render the formatter output with the raw value', () => {
      const convertToReact = jest.fn().mockReturnValue('1.2KB');
      renderValue(createTextFormat(convertToReact), 1234);

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('1.2KB');
      expect(convertToReact).toHaveBeenCalledWith(
        1234,
        expect.objectContaining({ field: { name: 'custom.field' } })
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
    });

    it('should render a url formatter link with a template', () => {
      const formatter = new UrlFormat({ urlTemplate: 'https://example.com/?q={{value}}' });
      renderValue({ kind: 'text', formatter }, 'a b');

      expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com/?q=a%20b');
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
  });

  describe('image', () => {
    const imageFormat: FlyoutFieldFormat = { kind: 'image', mimeType: 'image/png' };

    it('should render a data URI image for a valid base64 value', () => {
      renderValue(imageFormat, PNG_BASE64);

      expect(screen.getByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID)).toHaveAttribute(
        'src',
        `data:image/png;base64,${PNG_BASE64}`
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
    });

    it.each([
      ['not base64', 'not base64!'],
      ['too large', 'A'.repeat(MAX_IMAGE_BASE64_LENGTH + 1)],
      ['not a string', 123],
    ])('should render the fallback when the value is %s', (_, value) => {
      renderValue(imageFormat, value);

      expect(screen.queryByTestId(FLYOUT_FORMATTED_IMAGE_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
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
    });

    const scriptUrl = ['javascript', 'alert(1)'].join(':');

    it.each([scriptUrl, 'data:text/html,hi', 'not a url', ''])(
      'should render the fallback for %s',
      (value) => {
        renderValue(trustedLinkFormat, value, 'event.url');

        expect(screen.queryByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).not.toBeInTheDocument();
        expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      }
    );
  });

  describe('blocked', () => {
    it('should render the fallback for a blocked formatter', () => {
      renderValue({ kind: 'blocked', formatId: 'custom' }, 'open');

      expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
    });
  });

  describe('inside a flyout field link', () => {
    const renderInLink = (format: FlyoutFieldFormat, value: unknown) =>
      render(
        <TestProviders>
          <FlyoutFieldLink onClick={jest.fn()}>
            <FlyoutFormattedValue
              fieldName="user.name"
              format={format}
              value={value}
              hit={hit}
              fallback={fallback}
            />
          </FlyoutFieldLink>
        </TestProviders>
      );

    it.each([
      ['url text', { kind: 'text', formatter: new UrlFormat({}) }, 'https://example.com'],
      ['trusted link', { kind: 'trustedLink' }, 'https://example.com'],
      ['image', { kind: 'image', mimeType: 'image/png' }, PNG_BASE64],
    ] as Array<[string, FlyoutFieldFormat, string]>)(
      'should render the fallback for a %s format',
      (_, format, value) => {
        renderInLink(format, value);

        expect(screen.queryByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).not.toBeInTheDocument();
        expect(screen.getByTestId(FALLBACK_TEST_ID)).toBeInTheDocument();
      }
    );

    it('should apply a text formatter', () => {
      renderInLink(createTextFormat(jest.fn().mockReturnValue('alice')), 'Alice');

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('alice');
    });
  });
});
