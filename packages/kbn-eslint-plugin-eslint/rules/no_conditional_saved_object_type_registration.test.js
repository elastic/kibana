/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { RuleTester } = require('eslint');
const dedent = require('dedent');
const rule = require('..').rules.no_conditional_saved_object_type_registration;

const errorMessage =
  'Saved object type registration must be unconditional. Move savedObjects.registerType() outside conditional control flow to avoid migration ON/OFF conflicts.';

const ruleTester = new RuleTester({
  parser: require.resolve('@typescript-eslint/parser'),
  parserOptions: {
    sourceType: 'module',
    ecmaVersion: 2020,
    ecmaFeatures: {
      jsx: true,
    },
  },
});

ruleTester.run('@kbn/eslint/no_conditional_saved_object_type_registration', rule, {
  valid: [
    {
      code: dedent`
        core.savedObjects.registerType(myType);
      `,
    },
    {
      code: dedent`
        savedObjects.registerType(myType);
      `,
    },
    {
      code: dedent`
        if (shouldRegister) {
          plugins.alerting.registerType(myType);
        }
      `,
    },
    {
      code: dedent`
        const initEncryptedSavedObjects = (encryptedSavedObjects) => {
          if (!encryptedSavedObjects) {
            return;
          }
          encryptedSavedObjects.registerType(myEncryptedType);
        };
      `,
    },
    {
      code: dedent`
        export function registerSavedObjects(savedObjects) {
          const savedObjectTypes = getSavedObjectTypes();
          Object.values(savedObjectTypes).forEach((type) => {
            savedObjects.registerType(type);
          });
        }
      `,
    },
    {
      code: dedent`
        function setup(core) {
          core.savedObjects.registerType(myType);
          if (!enabled) {
            return;
          }
          doOtherSetup();
        }
      `,
    },
    {
      code: dedent`
        function setup(core) {
          if (debug) {
            logger.debug('setting up');
          }
          core.savedObjects.registerType(myType);
        }
      `,
    },
    {
      code: dedent`
        function setup(core) {
          client.setHandler(async () => {
            return 'alias';
          });
          core.savedObjects.registerType(myType);
        }
      `,
    },
    {
      code: dedent`
        function setup(core) {
          try {
            if (!ok) {
              throw new Error('handled');
            }
          } catch {
            logger.warn('handled');
          }
          core.savedObjects.registerType(myType);
        }
      `,
    },
    {
      code: dedent`
        function registerTypes(savedObjects) {
          savedObjects.registerType(myType);
        }
        function setup(core) {
          registerTypes(core.savedObjects);
        }
      `,
    },
    {
      code: dedent`
        class MyPlugin {
          setup(core) {
            this.registerTypes(core);
          }
          private registerTypes(core) {
            core.savedObjects.registerType(myType);
          }
        }
      `,
    },
    {
      code: dedent`
        class MyPlugin {
          setup(core) {
            core.savedObjects.registerType(myType);
            if (enabled) {
              this.registerRoutes(core);
            }
          }
          private registerRoutes(core) {
            core.http.createRouter();
          }
        }
      `,
    },
    {
      code: dedent`
        function setup(core) {
          registerTypes();
          if (!enabled) {
            return;
          }
          doExtra();

          function registerTypes() {
            core.savedObjects.registerType(myType);
          }
        }
      `,
    },
    {
      code: dedent`
        class PluginA {
          setup(core) {
            core.savedObjects.registerType(myType);
          }
        }
        class PluginB {
          setup() {
            if (enabled) {
              this.helper();
            }
          }
          private helper() {
            return true;
          }
        }
      `,
    },
  ],
  invalid: [
    {
      code: dedent`
        if (config.enabled) {
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        config.enabled && core.savedObjects.registerType(myType);
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        config.enabled ?? core.savedObjects.registerType(myType);
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        config.enabled ?? (client = core.savedObjects.registerType(myType));
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        const register = config.enabled ? savedObjects.registerType(myType) : undefined;
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        switch (featureState) {
          case 'enabled':
            coreSetup.savedObjects.registerType(myType);
            break;
          default:
            break;
        }
      `,
      errors: [{ message: errorMessage }],
    },
    {
      code: dedent`
        if (!shouldRegister) {
          return;
        }
        savedObjects.registerType(myType);
      `,
      errors: [{ message: errorMessage, line: 4 }],
    },
    {
      code: dedent`
        class MitreAttackPlugin {
          setup(core) {
            if (!this.config.managedSourceEnabled) {
              return {};
            }
            core.savedObjects.registerType(myType);
          }
        }
      `,
      errors: [{ message: errorMessage, line: 6 }],
    },
    {
      code: dedent`
        const initSavedObjects = (savedObjects, features) => {
          types.forEach((type) => {
            savedObjects.registerType(type);
          });
          conditionalTypes.forEach(({ feature, soType }) => {
            if (!features[feature]) {
              return;
            }
            savedObjects.registerType(soType);
          });
        };
      `,
      errors: [{ message: errorMessage, line: 9 }],
    },
    {
      code: dedent`
        function setup(core) {
          if (!enabled) throw new Error('disabled');
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 3 }],
    },
    {
      code: dedent`
        function setup(core) {
          {
            if (!enabled) {
              return;
            }
          }
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
    {
      code: dedent`
        function setup(core) {
          try {
            if (!ok) {
              throw new Error('fail');
            }
            core.savedObjects.registerType(myType);
          } catch {}
        }
      `,
      errors: [{ message: errorMessage, line: 6 }],
    },
    {
      code: dedent`
        function setup(core) {
          if (!enabled) {
            return;
          }
          types.forEach((type) => {
            core.savedObjects.registerType(type);
          });
        }
      `,
      errors: [{ message: errorMessage, line: 6 }],
    },
    {
      code: dedent`
        function registerTypes(savedObjects) {
          savedObjects.registerType(myType);
        }
        function setup(core) {
          if (enabled) {
            registerTypes(core.savedObjects);
          }
        }
      `,
      errors: [{ message: errorMessage, line: 6 }],
    },
    {
      code: dedent`
        const registerTypes = (savedObjects) => {
          savedObjects.registerType(myType);
        };
        function setup(core) {
          if (!enabled) {
            return;
          }
          registerTypes(core.savedObjects);
        }
      `,
      errors: [{ message: errorMessage, line: 8 }],
    },
    {
      code: dedent`
        class EvalsPlugin {
          setup(coreSetup) {
            if (!this.config.enabled) {
              return {};
            }
            if (this.config.mode === 'full') {
              this.setupFullProduct(coreSetup);
            }
            return {};
          }
          private setupFullProduct(coreSetup) {
            coreSetup.savedObjects.registerType(myType);
          }
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
    {
      code: dedent`
        class ArrowFieldPlugin {
          private setupFullProduct = (coreSetup) => {
            coreSetup.savedObjects.registerType(myType);
          };
          setup(coreSetup) {
            if (this.config.mode === 'full') {
              this.setupFullProduct(coreSetup);
            }
          }
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
    {
      code: dedent`
        function setup(core) {
          if (enabled) {
            stepA(core);
          }
        }
        function stepA(core) {
          stepB(core);
        }
        function stepB(core) {
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 3 }],
    },
    {
      code: dedent`
        class TransitivePlugin {
          setup(core) {
            if (this.config.enabled) {
              this.stepA(core);
            }
          }
          private stepA(core) {
            this.stepB(core);
          }
          private stepB(core) {
            types.forEach((type) => core.savedObjects.registerType(type));
          }
        }
      `,
      errors: [{ message: errorMessage, line: 4 }],
    },
    {
      code: dedent`
        function stepA(core, flag) {
          if (flag) {
            stepB(core, false);
          }
        }
        function stepB(core, flag) {
          if (flag) {
            stepA(core, false);
          }
          stepC(core);
        }
        function stepC(core) {
          core.savedObjects.registerType(myType);
        }
        function setup(core) {
          if (enabled) {
            stepA(core, true);
          }
        }
      `,
      errors: [
        { message: errorMessage, line: 3 },
        { message: errorMessage, line: 8 },
        { message: errorMessage, line: 17 },
      ],
    },
    {
      code: dedent`
        function setup(core) {
          if (enabled) {
            doSomething();
          } else {
            return;
          }
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
    {
      code: dedent`
        function setup(core) {
          try {
            if (!ok) {
              return;
            }
          } catch {}
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
    {
      code: dedent`
        function setup(core) {
          try {
            if (!ok) {
              throw new Error('fail');
            }
          } finally {
            cleanup();
          }
          core.savedObjects.registerType(myType);
        }
      `,
      errors: [{ message: errorMessage, line: 9 }],
    },
    {
      code: dedent`
        class StaticHelperPlugin {
          setup(core) {
            if (enabled) {
              StaticHelperPlugin.registerTypes(core);
            }
          }
          private static registerTypes(core) {
            core.savedObjects.registerType(myType);
          }
        }
      `,
      errors: [{ message: errorMessage, line: 4 }],
    },
    {
      code: dedent`
        class ArrowThisPlugin {
          setup(core) {
            if (!enabled) {
              return;
            }
            ['a'].forEach(() => {
              this.registerTypes(core);
            });
          }
          private registerTypes(core) {
            core.savedObjects.registerType(myType);
          }
        }
      `,
      errors: [{ message: errorMessage, line: 7 }],
    },
  ],
});
