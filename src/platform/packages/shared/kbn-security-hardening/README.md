# @kbn/security-hardening

A package counterpart of `src/setup_node_env/harden` - containing overrides, utilities, and tools to reduce potential vulnerability.

## console

When running in production mode (`process.env.NODE_ENV === 'production'`), global console methods `debug`, `error`, `info`, `log`, `trace`, and `warn` are overridden to implement input sanitization. The export `unsafeConsole` provides access to the unmodified global console methods.

## prototype

Kibana seals the prototypes of most built-in classes to prevent code from adding properties to them.

The Node.js flag `--disable-proto=delete` removes `Object.prototype.__proto__`. Use `Object.getPrototypeOf(value)` to read a prototype. The flag does not remove data fields named `__proto__` from JSON or change browser behavior.

The packaged server (`bin/kibana` or `bin/kibana.bat`) does not set this flag by default. To opt in, set `KBN_DISABLE_PROTO=true` and restart Kibana. To undo the change, unset `KBN_DISABLE_PROTO` or set it to `false` and restart Kibana.

Local development, FTR, Scout, and Buildkite enable the flag by default. Buildkite also sets the flag for Jest integration tests because some tests run Kibana inside Jest. To reproduce that environment locally, run `NODE_OPTIONS=--disable-proto=delete node scripts/jest_integration <test-path>`. If you start Kibana directly from source without `--dev`, use `node --disable-proto=delete scripts/kibana`.

## Code generation from strings

The packaged Kibana server (`bin/kibana` / `bin/kibana.bat`) runs with the V8 flag `--disallow-code-generation-from-strings` **by default**, which causes `eval()` and `new Function(string)` to throw. To opt out, set the environment variable `KBN_DISALLOW_CODE_GEN_FROM_STRINGS=false` before launching Kibana.

## Testing

Scout API tests live in `test/scout_hardening/api/` and verify that server-side hardening measures are active at runtime (e.g. `--disallow-code-generation-from-strings` blocking `eval()` and `new Function()`). These tests require the `hardening` server config set which loads the test plugin from `src/platform/test_plugins/plugin_functional/plugins/hardening/`.