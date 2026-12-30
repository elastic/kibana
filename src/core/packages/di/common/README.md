# Kibana's Dependency Injection Subsystem

A standard plugin can export an [InversifyJS container module](https://inversify.io/docs/api/container-module/) alongside its classic `plugin` initializer. Bind services once and let Core supply the dependencies available at each lifecycle stage. You can migrate one service at a time without changing how other plugins consume your setup and start contracts.

Use Inversify's binding API directly. Declaring dependencies in constructors keeps intermediate services from having to forward them and lets tests replace individual bindings. Use `KibanaContainerModule` when you need [lifecycle-aware registration](#registries-and-extensions) or [inline injection](#inline-injection).

## Implementation

[CoreInjectionService](src/service.ts) creates a root container and [a child for each plugin](src/modules/plugin.ts). The children inherit Core bindings, not each other's private bindings. The default scope is singleton. A request or application mount needs a shorter lifetime: Core forks a context so each operation can supply its own request or mount parameters.

```mermaid
graph TD

subgraph Core Scope
Root[Root Context]
end

subgraph Plugin Scope
A[Plugin A]
B[Plugin B]
end

subgraph Request Scope
ForkA[Forked Plugin A]
ForkB[Forked Plugin B]
ForkContext[Forked Context]
end

Root --> A
Root --> B

A --> ForkA
B --> ForkB
Root --> ForkContext
```

A plain [container hierarchy](https://inversify.io/docs/fundamentals/di-hierarchy/) doesn't let a sibling plugin see your bindings or let a service in another plugin resolve the current request. Core uses the internal `Global` token to resolve exposed services through the **current** context. In plugin code, publish durable APIs through [contracts](#exposing-contracts) and use [Scope](#interim-services) for values that must disappear when an operation ends.

## Usage

### Get Started

Export a named `module` from the plugin entry. Bind dependencies in that container before resolving the service that needs them. Importing a class from another plugin doesn't automatically register it here.

```ts
import { ContainerModule, inject, injectable } from 'inversify';

@injectable()
export class Greeting {
  greet(name: string): string {
    return `Hello, ${name}!`;
  }
}

@injectable()
export class HelloWorld {
  constructor(@inject(Greeting) private readonly greeting: Greeting) {}

  run() {
    return this.greeting.greet('World');
  }
}

export const module = new ContainerModule(({ bind }) => {
  bind(Greeting).toSelf();
  bind(HelloWorld).toSelf();
});
```

### Exposing Contracts

To make the service available to consumers that don't use DI, return it through `Setup` or `Start` from `@kbn/core-di`. For example, add this binding to the module above:

```ts
bind(Start).toResolvedValue((helloWorld) => ({ helloWorld }), [HelloWorld]);
```

For standard plugins, both the [server](/src/core/packages/plugins/server-internal/src/plugin.ts) and [browser](/src/core/packages/plugins/browser-internal/src/plugin.ts) wrappers evaluate the classic lifecycle method and the module binding when both exist. They select the first truthy result, classic first, without merging the contracts. On the server, a returned promise wins even if it later resolves to `undefined`. Choose one owner for each contract and avoid registering an extension twice.

### Lifecycle Hooks

Bind one or more `OnSetup` or `OnStart` callbacks for work that runs when Core resolves the corresponding contract. [Activation](src/modules/plugin.ts) invokes these callbacks once per container and phase. It does not await their return values.

For teardown, use Inversify's [deactivation](https://inversify.io/docs/fundamentals/lifecycle/deactivation/) hooks. Core unbinds the plugin container on stop. Short-lived bindings are unbound when their scope is disposed.

For example, add these bindings to the greeting module, importing `OnSetup`, `OnStart` and `Logger` from `@kbn/core-di`:

```ts
bind(OnSetup).toResolvedValue((logger) => () => logger.debug('Setting up'), [Logger]);
bind(OnStart).toResolvedValue(
  (logger, helloWorld) => () => logger.debug(helloWorld.run()),
  [Logger, HelloWorld]
);
```

### Existing Plugins

Use `PluginSetup('somePlugin')` or `PluginStart('somePlugin')` for another plugin's classic contract. The [lifecycle module](src/modules/lifecycle.ts) binds the dependencies passed to your plugin for that phase. Declare the dependency in the manifest, and allow for an absent optional plugin.

```ts
import { inject, injectable } from 'inversify';
import { PluginSetup } from '@kbn/core-di';
import type { EmbeddableSetup } from '@kbn/embeddable-plugin/server';

@injectable()
class SomeService {
  constructor(@inject(PluginSetup('embeddable')) private readonly embeddable: EmbeddableSetup) {}
}
```

### Core Services

Import `CoreSetup` and `CoreStart` from `@kbn/core-di-browser` or `@kbn/core-di-server` to match the runtime. For example, a browser client can send a greeting request once Core has started:

```ts
import { inject, injectable } from 'inversify';
import { CoreStart } from '@kbn/core-di-browser';
import type { HttpStart } from '@kbn/core-http-browser';

@injectable()
export class GreetingClient {
  constructor(@inject(CoreStart('http')) private readonly http: HttpStart) {}

  public greet(name: string): Promise<string> {
    return this.http.post<string>('/api/greeting', {
      body: JSON.stringify(name),
    });
  }
}
```

### HTTP Routing

The [server adapter](/src/core/packages/di/server/README.md) registers each `Route` class during setup. Bind the class as a constant definition, not a singleton handler. Use [request scope](https://inversify.io/docs/fundamentals/binding/#scope) for explicit bindings that capture `Request` or `Response`. Core resolves the handler in a fresh container and starts asynchronous cleanup after `handle()` settles.

```ts
import { ContainerModule } from 'inversify';
import { Route } from '@kbn/core-di-server';
import { Echo } from './echo';
import { EchoRoute } from './route';

export const module = new ContainerModule(({ bind }) => {
  bind(Echo).toSelf().inRequestScope();
  bind(Route).toConstantValue(EchoRoute);
});
```

The [route definition](/examples/dependency_injection/server/route.ts) supplies the method, path, validation and route options as static fields. Its constructor injects `Response` to build the reply. The [Echo service](/examples/dependency_injection/server/echo.ts) injects `Request` to read the body. Neither object survives into the next request.

### Browser-Side Applications

Bind the application class as a constant `Application` definition and its instances in request scope, as in the [browser module](/examples/dependency_injection/public/index.ts). The [mount adapter](/src/core/packages/di/browser/README.md) supplies `ApplicationParameters` for one mount. The app's `mount()` returns a function that unmounts its UI before Core disposes the scope.

### React

Provide the container that owns the services your components need. For plugin-wide services, use the plugin container as in the [example mount](/examples/dependency_injection/public/main.tsx). For an independent React root, also [supply Kibana rendering context](/src/core/packages/rendering/browser/README.md).

```tsx
import { Context } from '@kbn/core-di-browser';

const app = (
  <Context.Provider value={coreStart.injection.getContainer()}>
    <HelloWorldApp />
  </Context.Provider>
);
root.render(coreStart.rendering.addContext(app));
```

`useContainer()` returns the nearest container. Prefer `useService` when you know the token, as in the [example component](/examples/dependency_injection/public/app.tsx):

```tsx
import { useService } from '@kbn/core-di-browser';
import { HelloWorld } from './hello-world';

export function HelloWorldApp() {
  const helloWorld = useService(HelloWorld);
  return <p>{helloWorld.run()}</p>;
}
```

### Lazy Loading

Import the implementation inside the binding factory. Keep the token separate from the implementation so consumers can import it without loading the code. An asynchronous binding also makes its consumers asynchronous, so resolve them with `getAsync` in the operation that needs them. Resolving the consumer during setup would load the module at boot.

```ts
import { ContainerModule, inject, injectable } from 'inversify';
import { createToken, Start } from '@kbn/core-di';
import type { IHeavyService } from './heavy-service';

export const HeavyServiceToken = createToken<IHeavyService>('myPlugin.HeavyService');

@injectable()
class SomeService {
  constructor(@inject(HeavyServiceToken) private readonly heavyService: IHeavyService) {}

  run() {
    return this.heavyService.run();
  }
}

export const module = new ContainerModule(({ bind }) => {
  bind(HeavyServiceToken)
    .toResolvedValue(async () => {
      const { HeavyService } = await import('./heavy-service');
      return new HeavyService();
    })
    .inSingletonScope();

  bind(SomeService).toSelf();
  bind(Start).toDynamicValue(({ getAsync }) => ({
    run: async () => (await getAsync(SomeService)).run(),
  }));
});
```

### Circular Dependencies

Separate an import cycle from a cycle between instances. If implementations import each other just for their types, move the interface and [typed token](src/token.ts) to a shared package. `createToken` uses `Symbol.for`, so give it a unique, namespaced ID. The implementation binds that token to its class; consumers import only the shared token. Sharing a symbol doesn't make a private binding visible across plugin containers.

```ts
import { createToken } from '@kbn/core-di';

export interface ISomeService {
  run(): void;
}

export const SomeServiceToken = createToken<ISomeService>('myPlugin.SomeService');
// In the implementation's module: bind(SomeServiceToken).to(SomeService);
```

Use `ServiceTypeOf` to infer the type from the shared token without importing the interface separately:

```ts
import { inject, injectable } from 'inversify';
import { SomeServiceToken } from '@kbn/some-shared-tokens';
import type { ServiceTypeOf } from '@kbn/core-di';

@injectable()
class MyService {
  constructor(
    @inject(SomeServiceToken) private someService: ServiceTypeOf<typeof SomeServiceToken>
  ) {}
}
```

If two constructors require each other, sharing tokens won't fix the resolution cycle. Extract their shared behavior first. As a last resort, use `onActivation` to attach a deferred lookup to one side. Return the activated instance and don't invoke the lookup while that instance is still being constructed.

```ts
bind(User).toSelf().onActivation(({ get }, user) => {
  user.setGreetingProvider(() => get(Greeting));
  return user;
});
```

### Registries and Extensions

A registry often needs all contributions during setup, before it will invoke any of them. With a plain `ContainerModule`, bind `OnSetup` to a callback that reads `container.getAll(Task)` and registers each task. With [KibanaContainerModule](src/module.ts), bind the handler once and let `onSetup` visit the contributions. The [HTTP adapter](/src/core/packages/di/server/src/modules/http.ts) does this for routes and the [application adapter](/src/core/packages/di/browser/src/modules/application.ts) for mounts.

Unlike [`onActivation`](https://inversify.io/docs/api/container-module/#onactivation), `onSetup` and `onStart` run once per matching local binding in their respective phases. The module resolves the listed dependencies synchronously:

```ts
onSetup(Task, TaskManager, Logger, (_, task, taskManager, logger) => {
  logger.debug(`Registering task handler for ${task.name}.`);
  taskManager.register(task);
});
```

Don't list `CoreStart('injection')` as an `onSetup` dependency. It isn't bound yet. If the registered callback needs start services, defer their resolution until invocation.

### Inline Injection

`KibanaContainerModule` supplies an `inject` function that wraps a callback. The wrapper waits for the owning plugin's start hook, then resolves the listed dependencies asynchronously. Register the wrapper during setup, but don't wait for it to run before returning from setup.

```ts
import { KibanaContainerModule } from '@kbn/core-di';

export const module = new KibanaContainerModule(({ bind, inject }) => {
  bind(Token).toDynamicValue(inject(Config, HttpClient, async (config, http) => {
    const response = await http.get(config.url);

    return response.data;
  }));
});
```

Resolve the example binding with `getAsync`. In an `onSetup`, `onStart` or `onActivation` callback, the resolution context supplies a version of `inject` already bound to that context:

```ts
onSetup(Task, TaskManager, Logger, ({ inject }, task, taskManager, logger) => {
  taskManager.register(task.name, inject(CoreStart('http'), (http, ...args) => {
    logger.debug(`Handling task ${task.name}.`);
    return task.run(http, ...args);
  }));
});
```

The same bound `inject` is available in `toDynamicValue` and `toFactory`:

```ts
bind(Token).toDynamicValue(({ inject }) => inject(Config, HttpClient, async (config, http) => {
  const response = await http.get(config.url);
  return response.data;
})());
```

### Interim Services

Use [Scope](src/modules/scope.ts) to hold a request or session only for the duration of an operation. `scope.bind` keeps a value local. `scope.expose` makes it available to collaborating services in the same fork, including services from other plugins. Neither should be saved on a long-lived singleton.

For a custom dispatcher, use the `inject` from the `onSetup` callback's resolution context, as in the [HTTP wrapper](/src/core/packages/di/server/src/modules/http.ts). **Await the handler inside `try`** so `finally` does not dispose the scope while asynchronous work still needs it:

```ts
const handle = inject(Scope, async (scope, request, response) => {
  scope.expose(Request).toConstantValue(request);
  scope.expose(Response).toConstantValue(response);
  try {
    const handler = await scope.getAsync(route, { autobind: true });
    return await handler.handle();
  } finally {
    scope.dispose();
  }
});
```

The standard route and application adapters already own this cleanup.

### Tips

- Prefer `toResolvedValue` for known dependencies. It resolves them in a single resolution chain, instead of starting separate lookups with `get` in `toDynamicValue`.

  ```ts
  bind(Token).toResolvedValue(async (config, http) => {
    const response = await http.get(config.url);
    return response.data;
  }, [Config, HttpClient]);
  ```

- Check indirect dependencies as well as direct ones. If `Setup` resolves `AuthService` and its constructor injects `CoreStart('http')`, setup fails before a caller can use the service. A middleware callback that looks up `PluginStart('somePlugin')` has the same problem if invoked too early. Use [inline injection](#inline-injection) for work that can wait.
- Keep binding declarations short. Extract factories so you can test contract construction without a container:

  ```ts
  bind(Setup).toResolvedValue(setupFactory, [AuthService, ConfigService]);
  ```

- Separate request-dependent computations from plugin-wide configuration. For example, a feature check may combine static configuration with experiments for the current user. Resolve configuration once, but keep the user, experiments and their consumers in request scope. Don't retain a user's result on the plugin's start contract.

  ```ts
  bind(ConfigToken).toResolvedValue((configService) => configService.get(), [ConfigService]);
  bind(UserToken)
    .toResolvedValue((auth, request) => auth.getUser(request), [AuthService, Request])
    .inRequestScope();
  bind(ExperimentsToken)
    .toResolvedValue((http, user) => http.get('/api/features', { user }), [HttpService, UserToken])
    .inRequestScope();
  bind(Features).toSelf().inRequestScope();
  ```

### Testing

Bind a test double in a fresh [test container](src/service.mock.ts) instead of mocking `useService`. This exercises the real token lookup and isolates the test from other components using the hook.

```tsx
import type { Container } from 'inversify';
import type { ServiceTypeOf } from '@kbn/core-di';
import { Context } from '@kbn/core-di-browser';
import { injectionServiceMock } from '@kbn/core-di/mocks';

describe('MyComponent', () => {
  let container: Container;
  let someServiceMock: jest.Mocked<ServiceTypeOf<typeof SomeServiceToken>>;

  beforeEach(() => {
    someServiceMock = {
      run: jest.fn(),
    };

    container = injectionServiceMock.createStartContract().getContainer();
    container.bind(SomeServiceToken).toConstantValue(someServiceMock);
  });

  it('runs the injected service on mount', () => {
    render(
      <Context.Provider value={container}>
        <MyComponent />
      </Context.Provider>
    );

    expect(someServiceMock.run).toHaveBeenCalled();
  });
});
```

## Examples

Follow the [example plugin](/examples/dependency_injection) from its [browser service](/examples/dependency_injection/public/service.tsx) through the [server route](/examples/dependency_injection/server/route.ts) to the [request-scoped echo service](/examples/dependency_injection/server/echo.ts).

## Entry points

- `@kbn/core-di`: shared tokens, contracts and `KibanaContainerModule`.
- `@kbn/core-di/internal`: Core-private implementation. The `alerting_v2` plugin has an existing exception for `Global`; don't use this import in new plugins.
- `@kbn/core-di/mocks`: `injectionServiceMock` and [helpers](src/utils.mock.ts) to trigger setup and start hooks in tests.
