/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  answerTypeOf,
  applyAnswerType,
  createEmptyQuestion,
  definitionToForm,
  formToDefinition,
  isFormEditable,
  nameFromLabel,
  showsRadioChoices,
  withRadioChoices,
} from './form_definition_model';
import type { FormAnswerType, SchemaPropertyField } from './types';

const roundTrip = (schema: unknown, ui?: Record<string, unknown>) => {
  const fields = definitionToForm(schema, ui);
  if (fields === 'unsupported') throw new Error('unsupported');
  return formToDefinition(fields, ui);
};

const question = (overrides: Partial<SchemaPropertyField>): SchemaPropertyField =>
  createEmptyQuestion({ name: 'q', ...overrides });

describe('form definition model', () => {
  describe('answer types read back from the definition', () => {
    const cases: Array<
      [string, Record<string, unknown>, Record<string, unknown> | undefined, FormAnswerType]
    > = [
      ['a string', { type: 'string' }, undefined, 'short_text'],
      [
        'a string shown as a text area',
        { type: 'string' },
        { 'ui:widget': 'textarea' },
        'long_text',
      ],
      ['a number', { type: 'number' }, undefined, 'number'],
      ['a boolean without ui', { type: 'boolean' }, undefined, 'yes_no'],
      ['a boolean as a toggle', { type: 'boolean' }, { 'ui:widget': 'toggle' }, 'yes_no'],
      ['a string with an enum', { type: 'string', enum: ['a', 'b'] }, undefined, 'single_choice'],
      [
        'a string with an enum as radio',
        { type: 'string', enum: ['a', 'b'] },
        { 'ui:widget': 'radio' },
        'single_choice',
      ],
      [
        'an array of enum strings',
        { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
        undefined,
        'multiple_choice',
      ],
      ['a date', { type: 'string', format: 'date' }, undefined, 'date'],
      ['an object', { type: 'object', properties: { a: { type: 'string' } } }, undefined, 'group'],
      [
        'an array of objects',
        { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } },
        undefined,
        'list',
      ],
    ];

    it.each(cases)('%s reads as the matching answer type', (_label, node, ui, expected) => {
      const fields = definitionToForm(
        { type: 'object', properties: { q: node } },
        ui ? { q: ui } : undefined
      );
      expect(fields).not.toBe('unsupported');
      expect(answerTypeOf((fields as SchemaPropertyField[])[0])).toBe(expected);
    });
  });

  describe('round trip', () => {
    it.each(roundTripCases())('writes back %s as it was read', (_label, schema, ui) => {
      expect(roundTrip(schema, ui)).toEqual({ schema, ui });
    });

    it('keeps the ui keys it does not own', () => {
      const schema = {
        type: 'object',
        properties: { note: { type: 'string', title: 'Note' } },
      };
      const ui = {
        note: { 'ui:widget': 'textarea', 'ui:help': 'Be brief', 'ui:placeholder': 'Why?' },
        'ui:submitButtonOptions': { submitText: 'Send' },
      };
      expect(roundTrip(schema, ui)).toEqual({ schema, ui });
    });

    it('keeps a widget it does not offer on a field the user does not retype', () => {
      const schema = { type: 'object', properties: { mail: { type: 'string' } } };
      const ui = { mail: { 'ui:widget': 'email' } };
      expect(roundTrip(schema, ui)).toEqual({ schema, ui });
    });

    it('leaves a boolean with no ui without one', () => {
      const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
      expect(roundTrip(schema)).toEqual({ schema, ui: undefined });
    });

    it('leaves no empty ui:order behind when the last question is gone', () => {
      expect(formToDefinition([], { 'ui:order': ['a'] })).toEqual({
        schema: undefined,
        ui: undefined,
      });
    });

    it('reorders ui:order along with the questions, and only when it was there', () => {
      const schema = {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' } },
      };
      const fields = definitionToForm(schema, { 'ui:order': ['a', 'b'] }) as SchemaPropertyField[];
      const swapped = [fields[1], fields[0]];
      expect(formToDefinition(swapped, { 'ui:order': ['a', 'b'] }).ui).toEqual({
        'ui:order': ['b', 'a'],
      });
      expect(formToDefinition(swapped, undefined).ui).toBeUndefined();
    });

    describe('ui:order on load', () => {
      const schema = {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' }, c: { type: 'string' } },
      };
      const namesOf = (ui: Record<string, unknown>) => {
        const fields = definitionToForm(schema, ui);
        if (fields === 'unsupported') throw new Error('unsupported');
        return fields.map(({ name }) => name);
      };

      it('lists the questions in the order the form shows them, and writes that order back', () => {
        const ui = { 'ui:order': ['c', 'a', 'b'] };
        expect(namesOf(ui)).toEqual(['c', 'a', 'b']);
        expect(roundTrip(schema, ui).ui).toEqual(ui);
      });

      it('puts the questions the order does not name where its wildcard is, or last', () => {
        expect(namesOf({ 'ui:order': ['b', '*'] })).toEqual(['b', 'a', 'c']);
        expect(namesOf({ 'ui:order': ['*', 'b'] })).toEqual(['a', 'c', 'b']);
        expect(namesOf({ 'ui:order': ['c'] })).toEqual(['c', 'a', 'b']);
      });

      it('ignores names that are not questions and names that come twice', () => {
        expect(namesOf({ 'ui:order': ['b', 'gone', 'b', 'a'] })).toEqual(['b', 'a', 'c']);
      });
    });

    it('drops the ui entry of a question that is gone', () => {
      const fields = [question({ name: 'a' })];
      expect(
        formToDefinition(fields, { a: { 'ui:help': 'x' }, b: { 'ui:help': 'y' } }).ui
      ).toBeUndefined();
    });

    it('has no definition for no questions and no ui', () => {
      expect(formToDefinition([], undefined)).toEqual({ schema: undefined, ui: undefined });
    });
  });

  describe('unsupported definitions', () => {
    it.each([
      ['a keyword the builder does not write', { type: 'string', minLength: 2 }],
      ['an integer', { type: 'integer' }],
      [
        'a group inside a group',
        {
          type: 'object',
          properties: { inner: { type: 'object', properties: { a: { type: 'string' } } } },
        },
      ],
      [
        'a list inside a list',
        {
          type: 'array',
          items: {
            type: 'object',
            properties: { rows: { type: 'array', items: { type: 'string' } } },
          },
        },
      ],
      ['a list of lists', { type: 'array', items: { type: 'array', items: { type: 'string' } } }],
      ['suggested values', { type: 'string', examples: ['a'] }],
    ])('rejects %s', (_label, node) => {
      expect(definitionToForm({ type: 'object', properties: { q: node } }, undefined)).toBe(
        'unsupported'
      );
    });

    it('rejects a root keyword the builder would drop', () => {
      expect(definitionToForm({ type: 'object', title: 'Form', properties: {} }, undefined)).toBe(
        'unsupported'
      );
    });

    it.each([
      ['additionalProperties', { type: 'object', additionalProperties: false }],
      ['a keyword and no questions', { type: 'object', required: ['a'], title: 'Form' }],
      ['a value that is not an object', 'inputs'],
    ])('rejects a root with no questions but %s', (_label, inputs) => {
      expect(isFormEditable(inputs, undefined)).toBe(false);
      expect(definitionToForm(inputs, undefined)).toBe('unsupported');
    });

    it.each([
      ['nothing', undefined],
      ['an empty object', {}],
      ['an empty object schema', { type: 'object' }],
    ])('has no questions for %s', (_label, inputs) => {
      expect(definitionToForm(inputs, undefined)).toEqual([]);
    });

    it('rejects a question named like the ui:order wildcard', () => {
      const schema = { type: 'object', properties: { '*': { type: 'string' } } };

      expect(isFormEditable(schema, { 'ui:order': ['*'] })).toBe(false);
      expect(definitionToForm(schema, undefined)).toBe('unsupported');
    });

    it('rejects a ui that is not an object', () => {
      expect(isFormEditable({ type: 'object', properties: {} }, 'wide')).toBe(false);
    });
  });

  describe('switching between the choice answers', () => {
    const severity = (): SchemaPropertyField => ({
      ...applyAnswerType(question({ name: 'severity', title: 'Severity' }), 'single_choice'),
      allowedValues: ['low', 'medium', 'high'],
      required: true,
    });

    it.each<[FormAnswerType, FormAnswerType]>([
      ['single_choice', 'multiple_choice'],
      ['multiple_choice', 'single_choice'],
    ])('keeps the choices and required going from %s to %s', (from, to) => {
      const start = from === 'single_choice' ? severity() : applyAnswerType(severity(), from);

      expect(applyAnswerType(start, to)).toMatchObject({
        required: true,
        allowedValues: ['low', 'medium', 'high'],
      });
    });

    it('still drops a default, which a single and a multiple choice write differently', () => {
      const withDefault = { ...severity(), hasDefault: true, defaultValue: 'low' };

      expect(applyAnswerType(withDefault, 'multiple_choice')).toMatchObject({
        hasDefault: false,
        defaultValue: '',
      });
    });

    it('seeds placeholder choices when the previous answer was not a choice', () => {
      expect(applyAnswerType(question({ required: true }), 'single_choice')).toMatchObject({
        required: true,
        allowedValues: ['Option 1', 'Option 2'],
      });
    });
  });

  describe('required across the answer types', () => {
    it.each<FormAnswerType>(['number', 'yes_no', 'date', 'long_text', 'group', 'list'])(
      'is kept when a required question becomes %s',
      (answer) => {
        expect(applyAnswerType(question({ required: true }), answer).required).toBe(true);
      }
    );

    it('stays off when the question was optional', () => {
      expect(applyAnswerType(question({ required: false }), 'number').required).toBe(false);
    });
  });

  describe('changing the answer type', () => {
    it('writes a text area for long text and drops it for short text, keeping other hints', () => {
      const long = applyAnswerType(question({ ui: { 'ui:help': 'Be brief' } }), 'long_text');
      expect(long.ui).toEqual({ 'ui:help': 'Be brief', 'ui:widget': 'textarea' });
      const short = applyAnswerType(long, 'short_text');
      expect(short.ui).toEqual({ 'ui:help': 'Be brief' });
      expect(
        applyAnswerType(applyAnswerType(question({}), 'long_text'), 'short_text').ui
      ).toBeUndefined();
    });

    it('keeps required and the description when the shape stays a string', () => {
      const field = question({ required: true, description: 'Why' });
      expect(applyAnswerType(field, 'long_text')).toMatchObject({
        required: true,
        description: 'Why',
      });
    });

    it('writes a toggle for yes/no', () => {
      const field = applyAnswerType(question({}), 'yes_no');
      expect(field).toMatchObject({ type: 'boolean', ui: { 'ui:widget': 'toggle' } });
    });

    it('seeds the choices of a choice question and clears them when it stops being one', () => {
      const choice = applyAnswerType(question({}), 'single_choice');
      expect(choice.allowedValues).toEqual(['Option 1', 'Option 2']);
      expect(applyAnswerType(choice, 'short_text').allowedValues).toEqual([]);
    });

    it('turns a single choice into a multiple choice as an array of enum strings', () => {
      const multiple = applyAnswerType(
        applyAnswerType(question({}), 'single_choice'),
        'multiple_choice'
      );
      expect(formToDefinition([multiple], undefined).schema?.properties?.q).toEqual({
        type: 'array',
        items: { type: 'string', enum: ['Option 1', 'Option 2'] },
      });
    });

    it('turns a question into a list of records with no columns yet', () => {
      const list = applyAnswerType(question({}), 'list');
      expect(formToDefinition([list], undefined).schema?.properties?.q).toEqual({
        type: 'array',
        items: { type: 'object', properties: {} },
      });
    });

    it('shows a single choice as radio buttons or as a dropdown', () => {
      const choice = applyAnswerType(question({}), 'single_choice');
      expect(showsRadioChoices(choice)).toBe(false);
      const radio = withRadioChoices(choice, true);
      expect(radio.ui).toEqual({ 'ui:widget': 'radio' });
      expect(showsRadioChoices(radio)).toBe(true);
      expect(withRadioChoices(radio, false).ui).toBeUndefined();
    });

    it('keeps a choice question with no choices yet as one', () => {
      const choice = { ...applyAnswerType(question({}), 'single_choice'), allowedValues: [] };
      expect(answerTypeOf(choice)).toBe('single_choice');
    });
  });

  describe('labels and names', () => {
    it('writes the label as the title', () => {
      const schema = formToDefinition([question({ title: ' Which host? ' })], undefined).schema;
      expect(schema?.properties?.q).toEqual({ type: 'string', title: 'Which host?' });
    });

    it('turns a label into a snake_case name', () => {
      expect(nameFromLabel('Which host?')).toBe('which_host');
      expect(nameFromLabel('  Ünïcode  & 2nd try ')).toBe('n_code_2nd_try');
      expect(nameFromLabel('2 hosts')).toBe('_2_hosts');
      expect(nameFromLabel('???')).toBe('');
    });
  });
});

function roundTripCases(): Array<[string, unknown, Record<string, unknown> | undefined]> {
  return [
    [
      'every answer type',
      {
        type: 'object',
        properties: {
          host: { type: 'string', title: 'Host', description: 'Where' },
          why: { type: 'string', title: 'Why' },
          count: { type: 'number' },
          ok: { type: 'boolean' },
          level: { type: 'string', enum: ['low', 'high'], default: 'low' },
          tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
          day: { type: 'string', format: 'date' },
          who: {
            type: 'object',
            title: 'Who',
            properties: { name: { type: 'string', title: 'Name' } },
            required: ['name'],
          },
          rows: {
            type: 'array',
            items: {
              type: 'object',
              properties: { sku: { type: 'string' }, qty: { type: 'number' } },
              required: ['sku'],
            },
          },
        },
        required: ['host', 'level'],
      },
      {
        why: { 'ui:widget': 'textarea' },
        ok: { 'ui:widget': 'toggle' },
        level: { 'ui:widget': 'radio' },
      },
    ],
  ];
}
