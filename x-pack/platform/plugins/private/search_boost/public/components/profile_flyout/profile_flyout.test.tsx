/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ProfileRestrictions } from '../../../common/profile_restrictions';
import {
  PROFILE_FIELD_PATHS,
  resolveProfileFieldAccess,
} from '../../../common/profile_restrictions';
import type { BoostLimits, MaxAgeUnit } from '../../../common/profile_validation';
import type {
  BoostLimitsByType,
  DataStreamsBoostProfile,
  IndicesBoostProfile,
} from '../../../common/types';
import { MOCK_INDICES_DEFAULTS, READ_ONLY_INDICES_DEFAULTS } from '../test_utils/mock_boost_data';
import type { ProfileFlyoutContentProps, ProfileFlyoutProps } from './profile_flyout';
import { ProfileFlyout, ProfileFlyoutContent } from './profile_flyout';

// JSDOM has no layout, so the tabbable check EUI runs would find nothing displayed in the prewarm
// card, and the card would take a click on the pinned checkbox inside it as its own. The pinned
// checkbox and its stand-in get a box, as in a browser.
const PINNED_SELECTOR = '[data-test-subj^="searchBoostProfileFlyoutPinned"]';

const PINNED_RECT: DOMRect = {
  x: 0,
  y: 0,
  width: 100,
  height: 20,
  top: 0,
  right: 100,
  bottom: 20,
  left: 0,
  toJSON: () => ({}),
};

const PINNED_RECTS: DOMRectList = {
  0: PINNED_RECT,
  length: 1,
  item: (index) => (index === 0 ? PINNED_RECT : null),
  [Symbol.iterator]: () => [PINNED_RECT][Symbol.iterator](),
};

const nativeGetClientRects = Element.prototype.getClientRects;

const GIB = 1024 ** 3;
const LIMITS: BoostLimits = { minBoost: 1, maxBoost: 19, integersOnly: true };

const bothTypes = (limits: BoostLimits): BoostLimitsByType => ({
  indices: limits,
  data_streams: limits,
});

const indicesProfile: IndicesBoostProfile = {
  name: 'storefront-search',
  is_builtin: false,
  type: 'indices',
  min_boost: 3,
  max_boost: 15,
  availability: 'one_extra_copy',
  prewarm: true,
  pinned: false,
};

const dataStreamsProfile: DataStreamsBoostProfile = {
  name: 'clickstream-recent',
  is_builtin: false,
  type: 'data_streams',
  recent: { min_boost: 2, max_boost: 19, max_age: '12h' },
  standard: { min_boost: 1, max_boost: 10, max_age: '3d' },
  background: { min_boost: 1, max_boost: 2 },
};

const onSaveFirst = jest.fn();
const onSaveSecond = jest.fn();

const withRestrictions = (restrictions: Partial<ProfileRestrictions>) =>
  resolveProfileFieldAccess({
    public: PROFILE_FIELD_PATHS,
    read_only: [],
    ...restrictions,
  });

const publicExcept = (...paths: string[]) =>
  PROFILE_FIELD_PATHS.filter((path) => !paths.includes(path));

const defaultProps: ProfileFlyoutProps = {
  title: 'Create boost profile',
  limits: bothTypes(LIMITS),
  fieldAccess: withRestrictions({}),
  indicesDefaults: MOCK_INDICES_DEFAULTS,
  saveButtons: [
    { id: 'save', label: 'Save', onSave: onSaveFirst },
    {
      id: 'saveAndCreateRule',
      label: 'Save and create rule',
      onSave: onSaveSecond,
    },
  ],
  onClose: jest.fn(),
};

const editProps = (profile: ProfileFlyoutProps['profile']): Partial<ProfileFlyoutProps> => ({
  title: `Edit boost profile "${profile?.name}"`,
  profile,
  saveButtons: [{ id: 'saveChanges', label: 'Save changes', onSave: onSaveFirst }],
});

const renderFlyout = (props: Partial<ProfileFlyoutProps> = {}) => {
  const allProps = { ...defaultProps, ...props };
  const { rerender } = render(<ProfileFlyout {...allProps} />);
  return {
    ...allProps,
    rerender: (changes: Partial<ProfileFlyoutProps>) =>
      rerender(<ProfileFlyout {...allProps} {...changes} />),
  };
};

const getField = (testSubj: string) => screen.getByTestId(testSubj);

const fill = async (testSubj: string, value: string) => {
  await userEvent.clear(getField(testSubj));
  if (value) {
    await userEvent.paste(value);
  }
};

const typeName = (name: string) => userEvent.type(getField('searchBoostProfileFlyoutName'), name);

const chooseType = (type: 'indices' | 'data_streams') =>
  userEvent.click(getField(`searchBoostProfileFlyoutTypeOption-${type}`));

const chooseUnit = async (period: 'recent' | 'standard', unit: MaxAgeUnit) => {
  await userEvent.click(getField(`searchBoostProfileFlyoutMaxAgeUnit-${period}`));
  await userEvent.click(
    await screen.findByTestId(`searchBoostProfileFlyoutMaxAgeUnitOption-${unit}`)
  );
};

const save = (id = 'save') => userEvent.click(getField(`searchBoostProfileFlyoutSave-${id}`));

describe('ProfileFlyout', () => {
  beforeAll(() => {
    jest
      .spyOn(Element.prototype, 'getClientRects')
      .mockImplementation(function getClientRects(this: Element) {
        return this.closest(PINNED_SELECTOR) ? PINNED_RECTS : nativeGetClientRects.call(this);
      });
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => jest.clearAllMocks());

  describe('create mode', () => {
    it('starts with the name, the type choice, and the indices fields', () => {
      renderFlyout();

      expect(screen.getByText('Create boost profile')).toBeInTheDocument();
      expect(
        screen.getByText(
          'A boost profile defines how search resources are allocated to indices or data streams. It takes effect when a boost rule assigns it.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostProfileFlyoutType')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutName')).toHaveValue('');
      expect(screen.getByRole('radio', { name: /^Indices/ })).toBeChecked();
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(1);
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveAttribute('step', '1');
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(19);
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveAttribute('step', '1');
      expect(
        screen.getByText(/The default minimum is 1\. Enter whole numbers from 1 to 19\.$/)
      ).toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutOneExtraCopy')).not.toBeChecked();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeChecked();
      expect(screen.queryByTestId('searchBoostProfileFlyoutLearnMore')).not.toBeInTheDocument();
    });

    it('links the boost docs when given', () => {
      renderFlyout({ docsUrl: 'https://www.elastic.co/docs/boost' });

      expect(getField('searchBoostProfileFlyoutLearnMore')).toHaveAttribute(
        'href',
        'https://www.elastic.co/docs/boost'
      );
    });

    it('shows the errors on save, and does not save', async () => {
      renderFlyout();

      await fill('searchBoostProfileFlyoutMinBoost-indices', '');
      await fill('searchBoostProfileFlyoutMaxBoost-indices', '');
      await save();

      expect(await screen.findByText('Enter a name.')).toBeInTheDocument();
      expect(screen.getByText('Enter a minimum boost.')).toBeInTheDocument();
      expect(screen.getByText('Enter a maximum boost.')).toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('updates the errors as the user types after the first save', async () => {
      renderFlyout();

      await save();
      expect(await screen.findByText('Enter a name.')).toBeInTheDocument();

      await typeName('Storefront');
      expect(
        screen.getByText(
          'Use lowercase letters, numbers, hyphens, and underscores, starting with a letter or number.'
        )
      ).toBeInTheDocument();

      await fill('searchBoostProfileFlyoutName', 'a'.repeat(256));
      expect(screen.getByText('Use 255 characters or fewer.')).toBeInTheDocument();

      await fill('searchBoostProfileFlyoutName', 'storefront');
      await waitFor(() =>
        expect(screen.queryByText('Use 255 characters or fewer.')).not.toBeInTheDocument()
      );
    });

    it('saves an indices profile with the button the user clicks', async () => {
      renderFlyout();

      await typeName('storefront-search');
      await fill('searchBoostProfileFlyoutMinBoost-indices', '2');
      await fill('searchBoostProfileFlyoutMaxBoost-indices', '10');
      await userEvent.click(getField('searchBoostProfileFlyoutOneExtraCopy'));
      await save('saveAndCreateRule');

      await waitFor(() =>
        expect(onSaveSecond).toHaveBeenCalledWith({
          name: 'storefront-search',
          type: 'indices',
          min_boost: 2,
          max_boost: 10,
          availability: 'one_extra_copy',
          prewarm: true,
          pinned: true,
        })
      );
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it.each([
      ['min', '0.5', 'Enter a value from 1 to 19.'],
      ['max', '20', 'Enter a value from 1 to 19.'],
      ['max', '0.5', 'Enter a value from 1 to 19.'],
    ])('rejects a %s boost of %p outside the limits', async (field, value, error) => {
      renderFlyout();

      await fill(`searchBoostProfileFlyout${field === 'min' ? 'Min' : 'Max'}Boost-indices`, value);
      await save();

      expect(await screen.findByText(error)).toBeInTheDocument();
    });

    it.each([
      ['min', '1.5'],
      ['max', '18.5'],
    ])('rejects a %s boost of %p, which is not a whole number', async (field, value) => {
      renderFlyout();

      await typeName('storefront-search');
      await fill(`searchBoostProfileFlyout${field === 'min' ? 'Min' : 'Max'}Boost-indices`, value);
      await save();

      expect(await screen.findByText('Enter a whole number.')).toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('checks the max boost again when the min boost changes', async () => {
      renderFlyout();

      await fill('searchBoostProfileFlyoutMinBoost-indices', '5');
      await fill('searchBoostProfileFlyoutMaxBoost-indices', '3');
      await save();

      expect(
        await screen.findByText('Maximum boost must be at least the minimum boost.')
      ).toBeInTheDocument();

      await fill('searchBoostProfileFlyoutMinBoost-indices', '2');

      await waitFor(() =>
        expect(
          screen.queryByText('Maximum boost must be at least the minimum boost.')
        ).not.toBeInTheDocument()
      );
    });

    it('keeps the max boost within the ratio limit', async () => {
      renderFlyout({ limits: bothTypes({ ...LIMITS, maxRatio: 4 }) });

      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(4);

      await fill('searchBoostProfileFlyoutMaxBoost-indices', '5');
      await save();

      expect(
        await screen.findByText('Maximum boost must be at most 4 times the minimum boost.')
      ).toBeInTheDocument();
    });

    it('steps the max boost up to the ratio limit of the min boost', async () => {
      renderFlyout({ limits: bothTypes({ ...LIMITS, maxRatio: 4 }) });
      const maxBoost = getField('searchBoostProfileFlyoutMaxBoost-indices');

      expect(maxBoost).toHaveAttribute('max', '4');

      await fill('searchBoostProfileFlyoutMinBoost-indices', '2');
      expect(maxBoost).toHaveAttribute('max', '8');

      await fill('searchBoostProfileFlyoutMinBoost-indices', '3');
      expect(maxBoost).toHaveAttribute('max', '12');

      await fill('searchBoostProfileFlyoutMinBoost-indices', '6');
      expect(maxBoost).toHaveAttribute('max', '19');

      await fill('searchBoostProfileFlyoutMinBoost-indices', '');
      expect(maxBoost).toHaveAttribute('max', '19');
    });

    it('describes whole numbers between the stepper bounds when the limits are fractional', () => {
      renderFlyout({
        limits: bothTypes({
          minBoost: 1.5,
          maxBoost: 19.8,
          integersOnly: true,
        }),
      });

      expect(
        screen.getByText(/The default minimum is 2\. Enter whole numbers from 2 to 19\.$/)
      ).toBeInTheDocument();
    });

    it('keeps a whole-number max boost on the step grid when the minimum limit is fractional', () => {
      renderFlyout({
        limits: bothTypes({ minBoost: 1.5, maxBoost: 19, integersOnly: true }),
      });

      const minBoost = getField('searchBoostProfileFlyoutMinBoost-indices') as HTMLInputElement;
      expect(minBoost).toHaveValue(1.5);
      expect(minBoost).toHaveAttribute('min', '2');
      expect(minBoost).toHaveAttribute('step', '1');

      const maxBoost = getField('searchBoostProfileFlyoutMaxBoost-indices') as HTMLInputElement;
      expect(maxBoost).toHaveValue(19);
      expect(maxBoost).toHaveAttribute('min', '2');
      expect(maxBoost).toHaveAttribute('max', '19');
      expect(maxBoost).toHaveAttribute('step', '1');
      expect(maxBoost.validity.stepMismatch).toBe(false);
    });

    it('rejects the fractional default min boost when whole numbers are required', async () => {
      renderFlyout({
        limits: bothTypes({ minBoost: 1.5, maxBoost: 19, integersOnly: true }),
      });

      await typeName('storefront-search');
      await save();

      expect(await screen.findByText('Enter a whole number.')).toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('follows the limits on the number fields', () => {
      renderFlyout({ limits: bothTypes({ minBoost: 0, maxBoost: 5000 }) });

      const minBoost = getField('searchBoostProfileFlyoutMinBoost-indices');
      expect(minBoost).toHaveAttribute('min', '0');
      expect(minBoost).toHaveAttribute('max', '5000');
      expect(minBoost).toHaveAttribute('step', 'any');
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveAttribute('step', 'any');
      expect(screen.getByText(/Enter values from 0 to 5,000\.$/)).toBeInTheDocument();
    });

    it('accepts a fractional boost when the limits do not require a whole number', async () => {
      renderFlyout({ limits: bothTypes({ minBoost: 0, maxBoost: 19 }) });

      await typeName('storefront-search');
      await fill('searchBoostProfileFlyoutMinBoost-indices', '1.5');
      await fill('searchBoostProfileFlyoutMaxBoost-indices', '8.5');
      await save();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith(
          expect.objectContaining({ min_boost: 1.5, max_boost: 8.5 })
        )
      );
    });

    it('says the min boost a new profile starts with, within the limits', () => {
      renderFlyout({ limits: bothTypes({ ...LIMITS, minBoost: 2 }) });

      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(2);
      expect(
        screen.getByText(/The default minimum is 2\. Enter whole numbers from 2 to 19\.$/)
      ).toBeInTheDocument();
    });

    it('follows the limits of the selected type', async () => {
      renderFlyout({
        limits: {
          indices: { minBoost: 1, maxBoost: 20, integersOnly: true },
          data_streams: { minBoost: 1, maxBoost: 1, integersOnly: true },
        },
      });

      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(20);
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).not.toHaveAttribute('readonly');
      expect(screen.getByText(/Enter whole numbers from 1 to 20\.$/)).toBeInTheDocument();

      await chooseType('data_streams');

      expect(getField('searchBoostProfileFlyoutMaxBoost-recent')).toHaveAttribute('readonly');

      expect(getField('searchBoostProfileFlyoutMaxBoost-recent')).toHaveValue(1);
      expect(screen.getByText(/Boost is fixed at 1 in this project\.$/)).toBeInTheDocument();
      expect(screen.queryByText(/Enter whole numbers/)).not.toBeInTheDocument();
    });

    it('makes the boost fields read-only when the limits allow a single value', async () => {
      renderFlyout({
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      expect(screen.getByText(/Boost is fixed at 1 in this project\./)).toBeInTheDocument();
      expect(screen.queryByText(/default minimum/)).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).not.toBeDisabled();

      await chooseType('data_streams');

      for (const period of ['recent', 'standard', 'background']) {
        expect(getField(`searchBoostProfileFlyoutMinBoost-${period}`)).toHaveAttribute('readonly');
        expect(getField(`searchBoostProfileFlyoutMaxBoost-${period}`)).toHaveAttribute('readonly');
      }
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).not.toHaveAttribute('readonly');
    });

    it('explains on hover that the read-only boost fields will be editable later', async () => {
      renderFlyout({
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      await userEvent.hover(getField('searchBoostProfileFlyoutMinBoost-indices'));

      expect(
        await screen.findByText('Min and max boost will be editable in the future.')
      ).toBeInTheDocument();
    });

    it('keeps the boost fields editable when the limits allow more than one value', () => {
      renderFlyout();

      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).not.toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).not.toHaveAttribute('readonly');
    });

    it('still sends the fixed boost on save', async () => {
      renderFlyout({
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      await fill('searchBoostProfileFlyoutName', 'fixed-profile');
      await save('save');

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith(
          expect.objectContaining({ min_boost: 1, max_boost: 1 })
        )
      );
    });

    it('switches to the data streams fields and saves a data streams profile', async () => {
      renderFlyout();

      await typeName('clickstream-recent');
      await chooseType('data_streams');

      expect(
        screen.queryByTestId('searchBoostProfileFlyoutOptionsSection')
      ).not.toBeInTheDocument();
      expect(screen.getByText('Recent')).toBeInTheDocument();
      expect(screen.getByText('Standard')).toBeInTheDocument();
      expect(screen.getByText('Background')).toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toHaveValue(1);
      expect(getField('searchBoostProfileFlyoutMaxAge-standard')).toHaveValue(7);
      expect(
        screen.queryByTestId('searchBoostProfileFlyoutMaxAge-background')
      ).not.toBeInTheDocument();

      await fill('searchBoostProfileFlyoutMinBoost-recent', '2');
      await fill('searchBoostProfileFlyoutMaxAge-recent', '12');
      await chooseUnit('recent', 'h');
      await fill('searchBoostProfileFlyoutMaxBoost-background', '2');
      await save();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          name: 'clickstream-recent',
          type: 'data_streams',
          recent: { min_boost: 2, max_boost: 19, max_age: '12h' },
          standard: { min_boost: 1, max_boost: 19, max_age: '7d' },
          background: { min_boost: 1, max_boost: 2 },
        })
      );
    });

    it('saves a data streams profile whose boost fields are all read-only', async () => {
      renderFlyout({
        type: 'data_streams',
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      await typeName('clickstream-fixed');
      await save();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          name: 'clickstream-fixed',
          type: 'data_streams',
          recent: { min_boost: 1, max_boost: 1, max_age: '1d' },
          standard: { min_boost: 1, max_boost: 1, max_age: '7d' },
          background: { min_boost: 1, max_boost: 1 },
        })
      );
    });

    it('labels the age unit menu with the unit', async () => {
      renderFlyout({ type: 'data_streams' });

      await chooseUnit('recent', 'h');

      expect(getField('searchBoostProfileFlyoutMaxAgeUnit-recent')).toHaveAccessibleName(
        'Age unit: hours'
      );
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toHaveAttribute('max', '87600');
    });

    it('keeps the values of each type when switching back and forth', async () => {
      renderFlyout();

      await fill('searchBoostProfileFlyoutMinBoost-indices', '3');
      await chooseType('data_streams');
      await chooseType('indices');

      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(3);
    });

    it.each([
      ['recent', '', 'Enter an age.'],
      ['recent', '1.5', 'Enter a whole number from 0 up to 3,650 days.'],
      ['standard', '3651', 'Enter a whole number from 0 up to 3,650 days.'],
    ] as const)('rejects a %s max age of %p', async (period, value, error) => {
      renderFlyout({ type: 'data_streams' });

      await fill(`searchBoostProfileFlyoutMaxAge-${period}`, value);
      await save();

      expect(await screen.findByText(error)).toBeInTheDocument();
    });

    it('gives the max age limit in the unit of the age', async () => {
      renderFlyout({ type: 'data_streams' });

      await chooseUnit('recent', 'h');
      await fill('searchBoostProfileFlyoutMaxAge-recent', '87601');
      await save();

      expect(
        await screen.findByText('Enter a whole number from 0 up to 87,600 hours.')
      ).toBeInTheDocument();

      await chooseUnit('recent', 'd');

      expect(
        await screen.findByText('Enter a whole number from 0 up to 3,650 days.')
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Enter a whole number from 0 up to 87,600 hours.')
      ).not.toBeInTheDocument();
    });

    it('accepts a max age of 0, which skips the period', async () => {
      renderFlyout({ type: 'data_streams' });

      await typeName('everything-background');
      await fill('searchBoostProfileFlyoutMaxAge-recent', '0');
      await fill('searchBoostProfileFlyoutMaxAge-standard', '0');
      await save();

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      expect(onSaveFirst.mock.calls[0][0]).toMatchObject({
        recent: { max_age: '0d' },
        standard: { max_age: '0d' },
      });
    });

    it('keeps the standard max age at least the recent one, across units', async () => {
      renderFlyout({ type: 'data_streams' });

      await fill('searchBoostProfileFlyoutMaxAge-recent', '3');
      await fill('searchBoostProfileFlyoutMaxAge-standard', '2');
      await save();

      expect(
        await screen.findByText("Must be at least the recent phase's age.")
      ).toBeInTheDocument();

      await chooseUnit('recent', 'h');

      await waitFor(() =>
        expect(
          screen.queryByText("Must be at least the recent phase's age.")
        ).not.toBeInTheDocument()
      );
    });

    it('turns pinned on only with prewarm, and clears it when prewarm turns off', async () => {
      renderFlyout();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeEnabled();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeChecked();

      await userEvent.click(getField('searchBoostProfileFlyoutPrewarm'));
      expect(getField('searchBoostProfileFlyoutPinned')).not.toBeChecked();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeDisabled();

      await userEvent.click(getField('searchBoostProfileFlyoutPrewarm'));
      expect(getField('searchBoostProfileFlyoutPinned')).toBeEnabled();

      await userEvent.click(getField('searchBoostProfileFlyoutPinned'));
      expect(getField('searchBoostProfileFlyoutPinned')).toBeChecked();
    });

    it('says why pinned is off while prewarm is off, to keyboard users too', async () => {
      renderFlyout();
      await userEvent.click(getField('searchBoostProfileFlyoutPrewarm'));
      const trigger = getField('searchBoostProfileFlyoutPinnedTrigger');
      expect(screen.getByRole('checkbox', { name: 'Pinned' })).toBe(trigger);
      expect(trigger).toHaveAttribute('aria-disabled', 'true');
      expect(trigger).not.toBeChecked();
      // Described before the tooltip shows, so screen readers announce the reason with the focus.
      expect(trigger).toHaveAccessibleDescription(
        'Protect cached data in proportion to min boost. Turn on prewarm to protect cached data.'
      );

      act(() => trigger.focus());

      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Turn on prewarm to protect cached data.'
      );
    });

    it('keeps a fixed type, showing it under the title', () => {
      renderFlyout({ type: 'data_streams', isTypeFixed: true });

      expect(getField('searchBoostProfileFlyoutType')).toHaveTextContent('Data streams');
      expect(screen.queryByTestId('searchBoostProfileFlyoutTypeSection')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutName')).toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toBeInTheDocument();
    });

    it('leaves out the fixed type under a title that already names it', () => {
      renderFlyout({
        title: 'Create boost profile for the data streams default',
        type: 'data_streams',
        isTypeFixed: true,
        isTypeInTitle: true,
      });

      expect(screen.queryByTestId('searchBoostProfileFlyoutType')).not.toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostProfileFlyoutTypeSection')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toBeInTheDocument();
    });

    it('starts with a preset type that can still be changed', () => {
      renderFlyout({ type: 'data_streams' });

      expect(screen.queryByTestId('searchBoostProfileFlyoutType')).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /^Data streams/ })).toBeChecked();
    });

    it('shows and focuses the name error reported on save once saving ends', async () => {
      const { rerender } = renderFlyout();

      await typeName('storefront-search');
      await save();
      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      rerender({ isSaving: true, isNameTaken: true });

      expect(
        screen.queryByText('A boost profile with this name already exists.')
      ).not.toBeInTheDocument();

      rerender({ isNameTaken: true });

      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();
      await waitFor(() => expect(getField('searchBoostProfileFlyoutName')).toHaveFocus());

      await userEvent.type(getField('searchBoostProfileFlyoutName'), '-2');

      await waitFor(() =>
        expect(
          screen.queryByText('A boost profile with this name already exists.')
        ).not.toBeInTheDocument()
      );
    });

    it('keeps the name error when the user leaves the name field without changing it', async () => {
      const { rerender } = renderFlyout();

      await typeName('storefront-search');
      await save();
      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      rerender({ isNameTaken: true });
      await waitFor(() => expect(getField('searchBoostProfileFlyoutName')).toHaveFocus());

      await userEvent.tab();

      expect(
        screen.getByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();
    });

    it('shows a repeated name error again after the next save', async () => {
      const { rerender } = renderFlyout();

      await typeName('storefront-search');
      await save();
      await waitFor(() => expect(onSaveFirst).toHaveBeenCalledTimes(1));
      rerender({ isNameTaken: true });
      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();

      await save();
      await waitFor(() => expect(onSaveFirst).toHaveBeenCalledTimes(2));
      rerender({ isSaving: true, isNameTaken: true });
      expect(
        screen.queryByText('A boost profile with this name already exists.')
      ).not.toBeInTheDocument();

      rerender({ isNameTaken: true });

      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();
    });

    it('disables the fields while saving, with a spinner on the clicked button', async () => {
      const { rerender } = renderFlyout();

      await typeName('storefront-search');
      await save('saveAndCreateRule');
      await waitFor(() => expect(onSaveSecond).toHaveBeenCalled());
      rerender({ isSaving: true });

      expect(getField('searchBoostProfileFlyoutName')).toBeDisabled();
      expect(screen.getByRole('radio', { name: /^Indices/ })).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutSave-save')).toBeDisabled();
      expect(
        within(getField('searchBoostProfileFlyoutSave-saveAndCreateRule')).getByRole('progressbar')
      ).toBeInTheDocument();
      expect(
        within(getField('searchBoostProfileFlyoutSave-save')).queryByRole('progressbar')
      ).not.toBeInTheDocument();
    });

    it('closes without saving', async () => {
      const { onClose } = renderFlyout();

      await userEvent.click(getField('searchBoostProfileFlyoutCancel'));

      expect(onClose).toHaveBeenCalled();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });
  });

  describe('field restrictions', () => {
    const fillAndSave = async () => {
      await typeName('storefront-search');
      await save();
    };

    const saved = {
      name: 'storefront-search',
      type: 'indices',
      min_boost: 1,
      max_boost: 19,
    };

    it('leaves out private fields, as Vector DB keeps one extra copy', async () => {
      renderFlyout({
        fieldAccess: withRestrictions({
          public: publicExcept('indices.availability'),
        }),
      });

      expect(screen.queryByTestId('searchBoostProfileFlyoutOneExtraCopy')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeChecked();

      await fillAndSave();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          ...saved,
          prewarm: true,
          pinned: true,
        })
      );
      expect(onSaveFirst.mock.calls[0][0]).not.toHaveProperty('availability');
    });

    it('shows a read-only option of a new profile disabled, with the default Elasticsearch applies', async () => {
      renderFlyout({
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutPinned')).toBeEnabled();

      await userEvent.click(getField('searchBoostProfileFlyoutPinned'));
      await fillAndSave();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          ...saved,
          availability: 'base',
          pinned: false,
        })
      );
    });

    it("hides a read-only boost of a new profile, as the form can't know the default", () => {
      renderFlyout({
        fieldAccess: withRestrictions({ read_only: ['indices.min_boost'] }),
      });

      expect(
        screen.queryByTestId('searchBoostProfileFlyoutMinBoost-indices')
      ).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toBeEnabled();
    });

    it('shows the stored value of a read-only field when editing', () => {
      renderFlyout({
        ...editProps({ ...indicesProfile, prewarm: false, pinned: false }),
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutPrewarm')).not.toBeChecked();
    });

    it('shows the default of a read-only option when duplicating, as the copy gets it', async () => {
      renderFlyout({
        duplicateOf: { ...indicesProfile, prewarm: false, pinned: false },
        initialName: 'storefront-search-copy',
        indicesDefaults: { prewarm: true },
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutOneExtraCopy')).toBeChecked();

      await save();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          name: 'storefront-search-copy',
          type: 'indices',
          min_boost: 3,
          max_boost: 15,
          availability: 'one_extra_copy',
          pinned: false,
        })
      );
    });

    it('hides pinned along with a private prewarm', async () => {
      renderFlyout({
        fieldAccess: withRestrictions({
          public: publicExcept('indices.prewarm'),
        }),
      });

      expect(screen.queryByTestId('searchBoostProfileFlyoutPrewarm')).not.toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostProfileFlyoutPinned')).not.toBeInTheDocument();

      await userEvent.click(getField('searchBoostProfileFlyoutOneExtraCopy'));
      await fillAndSave();

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          ...saved,
          availability: 'one_extra_copy',
        })
      );
    });

    it('leaves out the options section when every option is private', async () => {
      renderFlyout({
        fieldAccess: withRestrictions({
          public: publicExcept('indices.availability', 'indices.prewarm', 'indices.pinned'),
        }),
      });

      expect(
        screen.queryByTestId('searchBoostProfileFlyoutOptionsSection')
      ).not.toBeInTheDocument();

      await fillAndSave();

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalledWith(saved));
    });

    it('shows a read-only boost disabled when editing and leaves it out on save', async () => {
      renderFlyout({
        ...editProps(indicesProfile),
        fieldAccess: withRestrictions({ read_only: ['indices.min_boost'] }),
      });

      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(3);
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toBeEnabled();

      await save('saveChanges');

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      expect(onSaveFirst.mock.calls[0][0]).not.toHaveProperty('min_boost');
    });

    it('checks the min boost against a read-only max boost', async () => {
      renderFlyout({
        ...editProps(indicesProfile),
        fieldAccess: withRestrictions({ read_only: ['indices.max_boost'] }),
      });

      await fill('searchBoostProfileFlyoutMinBoost-indices', '16');
      await save('saveChanges');

      expect(
        await screen.findByText('Minimum boost must be at most the maximum boost.')
      ).toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('checks the recent max age against a read-only standard one', async () => {
      renderFlyout({
        ...editProps(dataStreamsProfile),
        fieldAccess: withRestrictions({
          read_only: ['data_streams.standard.max_age'],
        }),
      });

      await fill('searchBoostProfileFlyoutMaxAge-recent', '96');
      await save('saveChanges');

      expect(
        await screen.findByText("Must be at most the standard phase's age.")
      ).toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('hides the private fields of each period and leaves them out on save', async () => {
      renderFlyout({
        fieldAccess: withRestrictions({
          public: publicExcept(
            'data_streams.recent.max_age',
            'data_streams.background.min_boost',
            'data_streams.background.max_boost'
          ),
        }),
      });
      await typeName('clickstream-recent');
      await chooseType('data_streams');

      expect(screen.queryByTestId('searchBoostProfileFlyoutMaxAge-recent')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxAge-standard')).toBeInTheDocument();
      expect(
        screen.queryByTestId('searchBoostProfileFlyoutPeriod-background')
      ).not.toBeInTheDocument();

      await save();

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      const input = onSaveFirst.mock.calls[0][0];
      expect(input.recent).not.toHaveProperty('max_age');
      expect(input).not.toHaveProperty('background');
    });

    it("doesn't check the max boost against a hidden min boost", async () => {
      renderFlyout({
        ...editProps({ ...indicesProfile, min_boost: 15 }),
        fieldAccess: withRestrictions({
          public: publicExcept('indices.min_boost'),
        }),
      });

      await fill('searchBoostProfileFlyoutMaxBoost-indices', '3');
      await save('saveChanges');

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      expect(onSaveFirst.mock.calls[0][0]).toMatchObject({ max_boost: 3 });
      expect(onSaveFirst.mock.calls[0][0]).not.toHaveProperty('min_boost');
    });

    it('leaves out the timeline when a period field is private', () => {
      renderFlyout({
        ...editProps(dataStreamsProfile),
        matches: [{ name: 'clicks-web' }],
        storageSizeInBytes: GIB,
        fieldAccess: withRestrictions({
          public: publicExcept('data_streams.background.min_boost'),
        }),
      });

      expect(getField('searchBoostAppliesToCount')).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostTimeline')).not.toBeInTheDocument();
    });

    it('leaves out the boost section when every boost field is private', () => {
      renderFlyout({
        fieldAccess: withRestrictions({
          public: publicExcept('indices.min_boost', 'indices.max_boost'),
        }),
      });

      expect(screen.queryByTestId('searchBoostProfileFlyoutBoostSection')).not.toBeInTheDocument();
    });
  });

  describe('edit mode', () => {
    it('prefills the profile, without the name or the type choice', () => {
      renderFlyout(editProps(indicesProfile));

      expect(screen.getByText('Edit boost profile "storefront-search"')).toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutType')).toHaveTextContent('Indices');
      expect(screen.queryByTestId('searchBoostProfileFlyoutName')).not.toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostProfileFlyoutTypeSection')).not.toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(3);
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(15);
      expect(getField('searchBoostProfileFlyoutOneExtraCopy')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutPrewarm')).toBeChecked();
      expect(getField('searchBoostProfileFlyoutPinned')).not.toBeChecked();
      expect(getField('searchBoostProfileFlyoutSave-saveChanges')).toHaveTextContent(
        'Save changes'
      );
    });

    it('saves the changes under the same name', async () => {
      renderFlyout(editProps(indicesProfile));

      await userEvent.click(getField('searchBoostProfileFlyoutOneExtraCopy'));
      await save('saveChanges');

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith({
          name: 'storefront-search',
          type: 'indices',
          min_boost: 3,
          max_boost: 15,
          availability: 'base',
          prewarm: true,
          pinned: false,
        })
      );
    });

    it('asks before saving when a read-only option would reset to the default', async () => {
      renderFlyout({
        ...editProps({ ...indicesProfile, prewarm: false }),
        indicesDefaults: READ_ONLY_INDICES_DEFAULTS,
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      await save('saveChanges');

      const confirm = await screen.findByTestId('searchBoostProfileFlyoutResetConfirm');
      expect(
        within(confirm)
          .getAllByTestId('searchBoostProfileFlyoutResetTableRow')
          .map((row) => row.textContent)
      ).toStrictEqual(['PrewarmOffOn']);
      expect(onSaveFirst).not.toHaveBeenCalled();

      await userEvent.click(within(confirm).getByTestId('searchBoostModalConfirm'));

      expect(onSaveFirst).toHaveBeenCalledWith(
        expect.not.objectContaining({ prewarm: expect.anything() })
      );
    });

    it('resets a read-only option to the default the builtin profile holds', async () => {
      renderFlyout({
        ...editProps({ ...indicesProfile, prewarm: true }),
        indicesDefaults: { ...READ_ONLY_INDICES_DEFAULTS, prewarm: false },
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      await save('saveChanges');

      const confirm = await screen.findByTestId('searchBoostProfileFlyoutResetConfirm');
      expect(
        within(confirm)
          .getAllByTestId('searchBoostProfileFlyoutResetTableRow')
          .map((row) => row.textContent)
      ).toStrictEqual(['PrewarmOnOff']);
    });

    it("still asks when the default of a read-only option isn't known", async () => {
      renderFlyout({
        ...editProps(indicesProfile),
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      await save('saveChanges');

      const confirm = await screen.findByTestId('searchBoostProfileFlyoutResetConfirm');
      expect(
        within(confirm)
          .getAllByTestId('searchBoostProfileFlyoutResetTableRow')
          .map((row) => row.textContent)
      ).toStrictEqual(['PrewarmOnUnknown']);
    });

    it("doesn't save when the reset is cancelled", async () => {
      renderFlyout({
        ...editProps(indicesProfile),
        indicesDefaults: READ_ONLY_INDICES_DEFAULTS,
        fieldAccess: withRestrictions({
          read_only: ['indices.availability', 'indices.pinned'],
        }),
      });

      await save('saveChanges');
      const confirm = await screen.findByTestId('searchBoostProfileFlyoutResetConfirm');
      expect(
        within(confirm)
          .getAllByTestId('searchBoostProfileFlyoutResetTableRow')
          .map((row) => row.textContent)
      ).toStrictEqual(['One extra copyOnOff', 'PinnedOffOn']);
      await userEvent.click(within(confirm).getByTestId('searchBoostModalCancel'));

      expect(screen.queryByTestId('searchBoostProfileFlyoutResetConfirm')).not.toBeInTheDocument();
      expect(onSaveFirst).not.toHaveBeenCalled();
    });

    it('saves without asking when read-only options hold the default', async () => {
      renderFlyout({
        ...editProps(indicesProfile),
        indicesDefaults: READ_ONLY_INDICES_DEFAULTS,
        fieldAccess: withRestrictions({ read_only: ['indices.prewarm'] }),
      });

      await save('saveChanges');

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
      expect(screen.queryByTestId('searchBoostProfileFlyoutResetConfirm')).not.toBeInTheDocument();
    });

    it('shows a saved boost that is not a whole number, and saves once both boosts are', async () => {
      renderFlyout(editProps({ ...indicesProfile, min_boost: 1.5, max_boost: 8.5 }));

      expect(getField('searchBoostProfileFlyoutMinBoost-indices')).toHaveValue(1.5);
      expect(getField('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(8.5);

      await save('saveChanges');

      expect(await screen.findAllByText('Enter a whole number.')).toHaveLength(2);
      expect(onSaveFirst).not.toHaveBeenCalled();

      await fill('searchBoostProfileFlyoutMinBoost-indices', '2');
      await fill('searchBoostProfileFlyoutMaxBoost-indices', '8');
      await save('saveChanges');

      await waitFor(() =>
        expect(onSaveFirst).toHaveBeenCalledWith(
          expect.objectContaining({ min_boost: 2, max_boost: 8 })
        )
      );
    });

    it('keeps a saved boost outside a fixed limit editable, so the error can be fixed', async () => {
      renderFlyout({
        ...editProps(dataStreamsProfile),
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      expect(screen.getByText(/Boost is fixed at 1 in this project\./)).toBeInTheDocument();
      expect(getField('searchBoostProfileFlyoutMaxBoost-recent')).not.toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMinBoost-recent')).not.toHaveAttribute('readonly');
      // The background period already holds the fixed value, except its max boost of 2.
      expect(getField('searchBoostProfileFlyoutMinBoost-background')).not.toHaveAttribute(
        'readonly'
      );

      await save('saveChanges');

      expect(await screen.findAllByText('Boost must be 1.')).not.toHaveLength(0);
      expect(onSaveFirst).not.toHaveBeenCalled();

      for (const period of ['recent', 'standard', 'background']) {
        await fill(`searchBoostProfileFlyoutMinBoost-${period}`, '1');
        await fill(`searchBoostProfileFlyoutMaxBoost-${period}`, '1');
      }
      await save('saveChanges');

      await waitFor(() => expect(onSaveFirst).toHaveBeenCalled());
    });

    it('keeps only the period outside a fixed limit editable', () => {
      renderFlyout({
        ...editProps({
          ...dataStreamsProfile,
          recent: { min_boost: 1, max_boost: 2, max_age: '12h' },
          standard: { min_boost: 1, max_boost: 1, max_age: '3d' },
          background: { min_boost: 1, max_boost: 1 },
        }),
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      expect(getField('searchBoostProfileFlyoutMaxBoost-recent')).not.toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMaxBoost-standard')).toHaveAttribute('readonly');
      expect(getField('searchBoostProfileFlyoutMinBoost-background')).toHaveAttribute('readonly');
    });

    it('makes the fields read-only for a saved boost that equals the fixed limit', () => {
      renderFlyout({
        ...editProps({
          ...dataStreamsProfile,
          recent: { min_boost: 1, max_boost: 1, max_age: '12h' },
          standard: { min_boost: 1, max_boost: 1, max_age: '3d' },
          background: { min_boost: 1, max_boost: 1 },
        }),
        limits: bothTypes({ minBoost: 1, maxBoost: 1, integersOnly: true }),
      });

      expect(getField('searchBoostProfileFlyoutMaxBoost-recent')).toHaveAttribute('readonly');
    });

    it('prefills the periods of a data streams profile', () => {
      renderFlyout(editProps(dataStreamsProfile));

      expect(getField('searchBoostProfileFlyoutType')).toHaveTextContent('Data streams');
      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toHaveValue(12);
      expect(getField('searchBoostProfileFlyoutMaxAgeUnit-recent')).toHaveAccessibleName(
        'Age unit: hours'
      );
      expect(getField('searchBoostProfileFlyoutMaxAge-standard')).toHaveValue(3);
      expect(getField('searchBoostProfileFlyoutMaxAgeUnit-standard')).toHaveTextContent('days');
      expect(getField('searchBoostProfileFlyoutMaxBoost-background')).toHaveValue(2);
    });

    it('hides the applies to footer without its data', () => {
      renderFlyout(editProps(indicesProfile));

      expect(screen.queryByTestId('searchBoostAppliesToFooter')).not.toBeInTheDocument();
    });

    it('shows what the profile applies to', () => {
      renderFlyout({
        ...editProps(indicesProfile),
        matches: [{ name: 'products' }, { name: 'users' }, { name: 'orders' }],
        storageSizeInBytes: 20 * GIB,
      });

      expect(getField('searchBoostAppliesToCount')).toHaveTextContent('3 indices');
      expect(getField('searchBoostAppliesToSize')).toHaveTextContent('20 GB');
      expect(screen.queryByTestId('searchBoostTimeline')).not.toBeInTheDocument();
    });

    it('updates the timeline as the max ages change', async () => {
      renderFlyout({
        ...editProps(dataStreamsProfile),
        matches: [{ name: 'clicks-web' }],
        storageSizeInBytes: GIB,
      });

      expect(getField('searchBoostTimeline-period-recent')).toBeInTheDocument();

      await fill('searchBoostProfileFlyoutMaxAge-recent', '0');

      expect(screen.queryByTestId('searchBoostTimeline-period-recent')).not.toBeInTheDocument();
      expect(getField('searchBoostTimeline-period-standard')).toBeInTheDocument();

      await fill('searchBoostProfileFlyoutMaxAge-recent', '');

      expect(getField('searchBoostTimeline-period-recent')).toBeInTheDocument();
    });

    it('disables the fields while saving', () => {
      renderFlyout({ ...editProps(dataStreamsProfile), isSaving: true });

      expect(getField('searchBoostProfileFlyoutMaxAge-recent')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutMaxAgeUnit-recent')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutMinBoost-background')).toBeDisabled();
      expect(
        within(getField('searchBoostProfileFlyoutSave-saveChanges')).getByRole('progressbar')
      ).toBeInTheDocument();
    });
  });

  describe('in another flyout', () => {
    it('goes back from the back button', async () => {
      const onBack = jest.fn();
      const props: ProfileFlyoutContentProps = {
        ...defaultProps,
        title: 'Create boost profile for new rule',
        titleId: 'ruleFlyoutTitle',
        onBack,
      };
      render(<ProfileFlyoutContent {...props} />);

      expect(
        screen.getByRole('heading', {
          name: 'Create boost profile for new rule',
        })
      ).toHaveAttribute('id', 'ruleFlyoutTitle');

      await userEvent.click(getField('searchBoostProfileFlyoutBack'));

      expect(onBack).toHaveBeenCalled();
    });

    it('keeps the user from going back or cancelling while saving', () => {
      const props: ProfileFlyoutContentProps = {
        ...defaultProps,
        titleId: 'ruleFlyoutTitle',
        isSaving: true,
        onBack: jest.fn(),
      };
      render(<ProfileFlyoutContent {...props} />);

      expect(getField('searchBoostProfileFlyoutBack')).toBeDisabled();
      expect(getField('searchBoostProfileFlyoutCancel')).toBeDisabled();
    });
  });
});
