/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { ComponentType, ReactNode, MutableRefObject } from 'react';
import type { CommonProps } from '@elastic/eui';

import type { Immutable, MaybeImmutable } from '@kbn/security-solution-endpoint-common';
import type { ParsedArgData, ParsedCommandInterface, PossibleArgDataTypes } from './service/types';
import type { CommandExecutionResultComponent } from './components/command_execution_result';
import type { CommandExecutionState, ArgSelectorState } from './components/console_state/types';

export type { ArgSelectorState } from './components/console_state/types';

/**
 * Definition interface for a Command argument
 */
export interface CommandArgDefinition {
  /**
   * If the argument is required to be entered by the user. NOTE that this will only validate that
   * the user has entered the argument name - it does not validate that the argument must have a
   * value. Arguments that have no value entered by the user have (by default) a value of
   * `true` boolean.
   *
   * NOTE: an argument should not be both `required` and `conditionallyRequired`.
   */
  required: boolean;

  /**
   * Indicates that this argument is required only when one of the other arguments in the
   * list defined is used by the user
   *
   * NOTE: an argument should not be both `required` and `conditionallyRequired`.
   */
  conditionallyRequired?: string[];

  /** If argument can be used multiple times */
  allowMultiples: boolean;

  /**
   * Information about this argument. Value will be displayed in the help output when user enters the
   * command name with `--help`
   */
  about: ReactNode;

  /**
   * If argument (when used) should have a value defined by the user. Default is `false`
   * This parameter supports the following values:
   *
   * - `false`: argument does not accept a value from the user. Internally, the value for the
   *            argument will be a boolean `true`.
   * - `true`: the argument is expected to have a value that is non-boolean
   * - `'non-empty-string'`: user's value must be a string whose length is greater than zero. Note that
   *    the value entered will first be `trim()`'d.
   * - `'number'`: user's value will be converted to a Number and ensured to be a `safe integer`
   * - `'number-greater-than-zero'`: user's value must be a number greater than zero
   * - `'truthy'`: The argument must have a value and the values must be "truthy" (evaluate to `Boolean` true)
   */
  mustHaveValue?: boolean | 'non-empty-string' | 'number' | 'number-greater-than-zero' | 'truthy';

  /**
   * Indicates that the argument definition is part of a group of arguments (all sharing the same id) and
   * that only one of them can be used at a time. Defining this property will make the argument group
   * required for command input as long as it is not also defined as a conditionally required argument.
   */
  exclusiveOrGroupId?: string;

  /**
   * Validate the individual values given to this argument.
   * Should return `true` if valid or a string with the error message
   */
  validate?: (argData: ParsedArgData) => true | string;

  /**
   * If defined, the provided Component will be rendered in place of this argument's value and
   * it will be up to the Selector to provide the desired interface to the user for selecting
   * the argument's value.
   */
  SelectorComponent?: CommandArgumentValueSelectorComponent;
}

/** List of arguments for a Command */
export interface CommandArgs {
  [longName: string]: CommandArgDefinition;
}

export interface CommandDefinition<TMeta = any> {
  /** Name of the command. This will be the value that the user will enter on the console to access this command */
  name: string;

  /** Some information about the command. This information is output when displaying `--help` info. for the command */
  about: ReactNode;

  /**
   * The Component that will be used to render the Command
   */
  RenderComponent: CommandExecutionComponent;

  /** Will be used to sort the commands when building the output for the `help` command */
  helpCommandPosition?: number;

  /** A grouping label for the command */
  helpGroupLabel?: string;

  /** Used only when command help "grouping" is detected. Used to sort the groups of commands */
  helpGroupPosition?: number;
  /**
   * If defined, this command's use of `--help` will be displayed using this component instead of
   * the console's built in output.
   */
  HelpComponent?: CommandExecutionComponent;

  /**
   * If defined, the button to add to the text bar will be disabled and the user will not be able to use this command if entered into the console.
   */
  helpDisabled?: boolean;

  /**
   * If defined, the command will be hidden from in the Help menu and help text. It will warn the
   * user and not execute the command if manually typed in.
   * Usually set as a result of checking if user has Authz to the given response action
   */
  helpHidden?: boolean;

  /**
   * Displayed in the output of this command's `--help`.
   * This value will override the command usage generated by the console from the Command Definition
   */
  helpUsage?: ReactNode;

  /**
   * Displayed in the output of this command's `--help`.
   * This value will override the command usage generated by the console
   * from the Command Definition.
   */
  helpExample?: string;

  /**
   * A store for any data needed when the command is executed.
   * The entire `CommandDefinition` is passed along to the component
   * that will handle it, so this data will be available there
   */
  meta?: TMeta;

  /** If all args are optional, but at least one must be defined, set to true */
  mustHaveArgs?: boolean;

  /**
   * Displayed in the input hint area when the user types the command. The Command usage will be
   * appended to this value (see 'exampleUsage' property below)
   */
  exampleInstruction?: string;

  /**
   * Displayed in the input hint area when the user types the command. This value will override
   * the command usage generated by the console from the Command Definition.
   * This value is also used as the default `helpExample` (output of `<command> --help`) value
   * if `helpExample` is not defined.
   */
  exampleUsage?:
    | string
    | ((
        /**
         * The command that the user has entered (so far) into the input area. Will be `undefined`
         * for instances where `exampleUsage` is called outside the user's entering it in the
         * input area (example: to display it on the help panel or `--help` output)
         */
        enteredCommand?: Command
      ) => string);

  /**
   * Validate the command entered by the user. This is called only after the Console has ran
   * through all of its builtin validations (based on `CommandDefinition`).
   * Example: used it when there are multiple optional arguments but at least one of those
   * must be defined.
   *
   * NOTE:  this callback will also be invoked when a user enters the console's built in `--help`
   *        argument. Ensure the validation code exists early when that is the case.
   */
  validate?: (command: Command) => true | string;

  /** The list of arguments supported by this command */
  args?: CommandArgs;
}

/**
 * The map of supported arguments by the command.
 * Used mainly with `CommandExecutionComponentProps`.
 */
export interface SupportedArguments {
  [argName: string]: PossibleArgDataTypes;
}

/**
 * A command to be executed (as entered by the user)
 */
export interface Command<
  TDefinition extends CommandDefinition = CommandDefinition,
  TArgs extends SupportedArguments = any,
  /**
   * The `state` that is stored for Argument Selectors. It's a record where the key is
   * the argument name (from the command definition) and the value is the state that the
   * argument selector stores. This will then provide proper typings to `command.argState`
   *
   * @example
   * const enteredCommand = Command<
   *    CommandDef,
   *    { script: string },
   *    {
   *      script: {
   *        isPopupOpen: boolean;
   *        selection: ResponseActionScript
   *      }
   *    }
   * >;
   * const script = enteredCommand.argSate.script[0].store.selection; // type === `ResponseActionScript`
   */
  TSelectorArgsState extends object = any,
> {
  /** The raw input entered by the user */
  input: string;
  /**
   * The input value for display on the UI. This could differ from
   * `input` when Argument Value Selectors were used.
   */
  inputDisplay: string;
  /** An object with the arguments entered by the user and their value */
  args: ParsedCommandInterface<TArgs>;

  /** Object containing state for any argument that is using a Value Selector component */
  argState?: Record<
    keyof TSelectorArgsState,
    ArgSelectorState<TSelectorArgsState[keyof TSelectorArgsState]>[]
  >;

  /** The command definition associated with this user command */
  commandDefinition: TDefinition;
}

export interface CommandExecutionComponentProps<
  /** The arguments that could have been entered by the user */
  TArgs extends SupportedArguments = any,
  /** Internal store for the Command execution */
  TStore extends object = Record<string, unknown>,
  /** The metadata defined on the Command Definition */
  TMeta = any,
> {
  command: Command<CommandDefinition<TMeta>, TArgs>;

  /**
   * A data store for the command execution to store data in, if needed.
   * Because the Console could be closed/opened several times, which will cause this component
   * to be `mounted`/`unmounted` several times, this data store will be beneficial for
   * persisting data (ex. API response with IDs) that the command can use to determine
   * if the command has already been executed or if it's a new instance.
   */
  store: Immutable<Partial<TStore>>;

  /**
   * Sets the `store` data above. Function will be called the latest (prevState) store data
   */
  setStore: (
    updateStoreFn: (prevState: Immutable<Partial<TStore>>) => MaybeImmutable<TStore>
  ) => void;

  /**
   * The status of the command execution.
   * Note that the console's UI will show the command as "busy" while the status here is
   * `pending`. Ensure that once the action processing completes, that this is set to
   * either `success` or `error`.
   */
  status: CommandExecutionState['status'];

  /** Set the status of the command execution  */
  setStatus: (status: CommandExecutionState['status']) => void;

  /**
   * A component that can be used to format the returned result from the command execution.
   */
  ResultComponent: CommandExecutionResultComponent;
}

/**
 * The component that will handle the Command execution and display the result.
 */
export type CommandExecutionComponent<
  /** The arguments that could have been entered by the user */
  TArgs extends SupportedArguments = any,
  /** Internal store for the Command execution */
  TStore extends object = any,
  /** The metadata defined on the Command Definition */
  TMeta = any,
> = ComponentType<CommandExecutionComponentProps<TArgs, TStore, TMeta>>;

/**
 * The component props for an argument `SelectorComponent`
 */
export interface CommandArgumentValueSelectorProps<
  TSelection = any,
  TState = any,
  /** The metadata defined on the Command Definition */
  TMeta = any,
  /** List of arguments that the command supports and that the console parses by default */
  TArgs extends SupportedArguments = any,
  /** The `state` that is stored for Argument Selectors. See the full definition under the ` Command ` type */
  TSelectorArgsState extends object = any,
> {
  /**
   * The current value that was selected. This will not be displayed in the UI, but will
   * be passed on to the command execution as part of the argument's value.
   *
   * NOTE:  that this value might be defined during the initial component render as a result of the
   *        user selecting the command from the input history or pasting the command into the
   *        console's input area. Components should be coded to handle this possibility
   */
  value: TSelection | undefined;

  /**
   * A string value for display purposes only that describes the selected value. This
   * will be used when the command is entered and displayed in the console as well as in
   * the command input history popover
   *
   * NOTE:  that this value might be defined during the initial component render as a result of the
   *        user selecting the command from the input history or pasting the command into the
   *        console's input area. Components should be coded to handle this possibility
   */
  valueText: string;

  /**
   * The name of the Argument
   */
  argName: string;

  /**
   * The index (zero based) of the argument in the current command. This is a zero-based number indicating
   * which instance of the argument is being rendered.
   */
  argIndex: number;

  /**
   * A store for the Argument Selector. Should be used for any component state that needs to be
   * persisted across re-renders by the console.
   */
  store: TState;

  /**
   * callback for the Value Selector to call and provide the selection value.
   * This selection value will then be passed along with the argument to the command execution
   * component.
   * @param newData
   */
  onChange: (newData: ArgSelectorState<TState>) => void;

  /**
   * The full Command object containing command definition, input, and parsed arguments.
   * This provides context that selector components can use to access command metadata.
   */
  command: Command<CommandDefinition<TMeta>, TArgs, TSelectorArgsState>;

  /** API to the interacting with the console */
  consoleApi: ConsoleApi;

  /**
   * Callback to request focus back to the console input after selector operations.
   * Should be called when the selector component closes or completes its interaction.
   * @deprecated use `consoleApi` instead
   */
  requestFocus?: () => void;
}

/**
 * Component for rendering an argument's value selector.
 *
 * Note that the component could be initialized with a `value` and `valueText` in cases where the
 * user might have either selected the command entry from the input history or from pasting the
 * command into the input.
 */
export type CommandArgumentValueSelectorComponent =
  ComponentType<CommandArgumentValueSelectorProps>;

/**
 * Interface that allows interacting with the console once it has already been rendered.
 */
export interface ConsoleApi {
  /** Populate the console input with the provided command  */
  setInput(command: string): void;

  /** Set focus on the console input area */
  setFocusOnInput(): void;
}

export interface ConsoleProps extends CommonProps {
  /**
   * The list of Commands that will be available in the console for the user to execute
   */
  commands: CommandDefinition[];

  /**
   * If defined, then the `help` builtin command will display this output instead of the default one
   * which is generated out of the Command list.
   */
  HelpComponent?: CommandExecutionComponent;

  /**
   * A component to be used in the Console's header title area (left side)
   */
  TitleComponent?: ComponentType;

  /** The string to display to the left of the input area */
  prompt?: string;

  /**
   * If provided, it will add the console's API to the `current` property. The API returned
   * allows for interacting with the console from outside the component.
   */
  apiRef?: MutableRefObject<ConsoleApi | undefined>;

  /**
   * If provided, it will be called with the console's API as soon as that API becomes usable
   * (once the console has mounted). Prefer this over `apiRef` when the API needs to be used right
   * after showing the console, because `apiRef` is only populated after the console has rendered.
   */
  onApiAvailable?: (api: ConsoleApi) => void;

  /**
   * If defined, certain console data (ex. command input history) will be persisted to localstorage
   * using this prefix as part of the storage key. That data will then be retrieved and reused
   * across all console windows
   */
  storagePrefix?: string;

  /**
   * For internal use only!
   * Provided by the ConsoleManager to indicate that the console is being managed by it
   * @internal
   */
  managedKey?: symbol;
}
