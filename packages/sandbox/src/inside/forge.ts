// This file runs INSIDE the box. See tagger.ts for the rules: each function is turned into text and stands on its own.

export interface Asking {
  /** Sends one question out through the door. */
  request(as: 'user' | 'app', path: unknown, options: unknown): Promise<unknown>;
  /** Writes down what the box does not do, and throws. */
  refuse(reason: 'other-site' | 'storage' | 'missing-part', what: string): never;
  /** Writes it down and goes on. */
  note(reason: 'storage' | 'missing-part', what: string): void;
  /** A value that says what it is as soon as somebody uses it. */
  missing(what: string): unknown;
}

/** Our own stand-ins for the Forge packages, with the documented behaviour of `@forge/api` 8, `@forge/bridge` 7, `@forge/resolver` 2 and `@forge/kvs` 2. */
export function makeStandIns({ request, refuse, note, missing }: Asking): Record<string, Record<string, unknown>> {
  // --- @forge/api -------------------------------------------------------------------------------------------------
  class ReadonlyRoute {
    #value: string;
    constructor(value: string) {
      this.#value = value;
    }
    get value(): string {
      return this.#value;
    }
    set value(_: string) {
      throw new Error('modification of a Route is not allowed');
    }
  }
  const isRoute = (x: unknown): x is ReadonlyRoute => x instanceof ReadonlyRoute;
  const holds = (needles: string[], text: string): boolean => needles.some((needle) => text.includes(needle));
  const inPath = (value: unknown): string => {
    if (isRoute(value)) return value.value;
    const text = String(value);
    if (holds(['..', '.%2e', '%2e.', '%2e%2e', '.%2E', '%2E.', '%2E%2e', '?', '#', '/', '\\'], text)) {
      throw new Error('Disallowing path manipulation attempt. For more information see: https://go.atlassian.com/product-fetch-api-route');
    }
    return text;
  };
  const inQuery = (value: unknown): string => {
    if (isRoute(value)) return encodeURIComponent(value.value);
    return value instanceof URLSearchParams ? value.toString() : encodeURIComponent(value as string);
  };
  const route = (template: readonly string[], ...values: unknown[]): ReadonlyRoute => {
    let query = false;
    let path = '';
    for (let i = 0; i < template.length; i++) {
      const text = template[i] as string;
      if (holds(['?', '#'], text)) query = true;
      path += text;
      if (i < values.length) path += query ? inQuery(values[i]) : inPath(values[i]);
      else break;
    }
    return new ReadonlyRoute(path);
  };
  const assumeTrustedRoute = (path: string): ReadonlyRoute => new ReadonlyRoute(path);
  const routeFromAbsolute = (address: string): ReadonlyRoute => {
    const { pathname, search } = new URL(address);
    return new ReadonlyRoute(`${pathname}${search}`);
  };
  const safe = (path: unknown): string => {
    if (isRoute(path)) return path.value;
    throw new Error("You must create your route using the 'route' export from '@forge/api'.\nSee https://go.atlassian.com/forge-fetch-route for more information.");
  };

  const otherProduct = (name: string) => (path: unknown): never => refuse('other-site', `${name} ${safe(path)}`);
  const askAs = (as: 'user' | 'app', other?: unknown) => ({
    requestJira: (path: unknown, options: unknown) => {
      const address = safe(path);
      // We can ask only as the person who is signed in.
      return other === undefined ? request(as, address, options) : refuse('missing-part', 'asUser with an account id');
    },
    requestConfluence: otherProduct('requestConfluence'),
    requestBitbucket: otherProduct('requestBitbucket'),
    requestGraph: missing('requestGraph'),
    requestConnectedData: missing('requestConnectedData'),
    requestAtlassian: missing('requestAtlassian'),
    withContext: missing('withContext'),
    ...(as === 'user' ? { requestTeamworkGraph: missing('requestTeamworkGraph'), withProvider: missing('withProvider') } : {}),
  });
  const asUser = (accountId?: unknown) => askAs('user', accountId);
  const asApp = () => askAs('app');
  const fetch = (address: unknown): never =>
    refuse('other-site', `fetch ${isRoute(address) ? address.value : typeof address === 'object' && address !== null && 'url' in address ? String(address.url) : String(address)}`);
  // Without asUser() Forge does not ask as the signed-in person, so we count it as the app.
  const { requestJira, requestConfluence, requestBitbucket } = askAs('app');

  // Code asks `instanceof` about these, so they are real classes.
  const names = {
    egress: 'REQUEST_EGRESS_ALLOWLIST_ERR', fetch: 'FUNCTION_FETCH_ERR', auth: 'NEEDS_AUTHENTICATION_ERR', proxy: 'PROXY_ERR',
    email: 'SEND_EMAIL_ERR', api: 'API_NOT_READY_ERR', fn: 'FUNCTION_ERR',
  };
  class HttpError extends Error {
    status: number | undefined;
  }
  class FetchError extends Error {
    override name = names.fetch;
  }
  class NotAllowedError extends HttpError {
    override name = names.egress;
    override status = 403;
  }
  class NeedsAuthenticationError extends HttpError {
    override name = names.auth;
    override status = 401;
  }
  class ProxyRequestError extends HttpError {
    override name = names.proxy;
  }
  const named = (error: unknown): unknown => (typeof error === 'string' ? error : (error as Error).name);
  const { egress, fetch: fetchName, auth, proxy, email, api: apiName, fn } = names;
  const platform = [egress, fetchName, auth, proxy, email, apiName] as unknown[];
  const hosted = [fn, egress, fetchName, auth, email] as unknown[];

  const savedSettings = makeStorage();
  const api = {
    asUser,
    asApp,
    fetch,
    requestJira,
    requestConfluence,
    requestBitbucket,
    route,
    routeFromAbsolute,
    assumeTrustedRoute,
    FUNCTION_ERR: fn,
    HttpError,
    FetchError,
    NotAllowedError,
    ExternalEndpointNotAllowedError: class extends NotAllowedError {},
    ProductEndpointNotAllowedError: class extends NotAllowedError {},
    RequestProductNotAllowedError: class extends NotAllowedError {},
    InvalidWorkspaceRequestedError: class extends NotAllowedError {},
    NeedsAuthenticationError,
    ProxyRequestError,
    isForgePlatformError: (error: Error) => platform.includes(error.name),
    isHostedCodeError: (error: unknown) => hosted.includes(named(error)),
    isExpectedError: (error: Error & { options?: { isExpectedError?: unknown } }) => error.name === auth && !!error.options?.isExpectedError,
    // Older versions of the package gave the saved settings out from here.
    storage: savedSettings.kvs,
    startsWith: (value: unknown) => ({ condition: 'STARTS_WITH', value }),
    WhereConditions: savedSettings.WhereConditions,
    FilterConditions: savedSettings.FilterConditions,
    SortOrder: savedSettings.Sort,
  };
  const leftOut: Record<string, string[]> = {
    '@forge/api': ['privacy', '__fetchProduct', '__requestAtlassianAsApp', '__requestAtlassianAsUser', 'authorize', 'invokeRemote', 'invokeService',
      'webTrigger', 'createRequestStargateAsApp', '__getRuntime', 'bindInvocationContext', 'getAppContext', 'i18n', 'permissions', 'properties'],
    '@forge/bridge': ['NavigationTarget', 'i18n', 'invoke', 'makeInvoke', 'invokeRemote', 'invokeService', 'view', 'router', 'Modal', 'panel',
      'requestConfluence', 'requestBitbucket', 'requestRemote', 'fetchUserRecommendations', 'requestTeamworkGraph', 'showFlag', 'events', 'realtime',
      'Jira', 'Confluence', 'Bitbucket', 'rovo', 'getCookieConsentPreferences', 'permissions', 'createPermissionUtils', 'checkPermissions',
      'objectStore', 'createUploadPromises', 'FeatureFlags', 'frontendCustomMetrics'],
    '@forge/kvs': [],
    '@forge/resolver': [],
  };

  // --- @forge/bridge ----------------------------------------------------------------------------------------------
  const bridge = {
    requestJira: (target: unknown, options: unknown) => {
      if (typeof target !== 'string') return refuse('missing-part', 'requestJira from @forge/bridge with something other than a path');
      return request('user', target, options);
    },
  };

  // --- @forge/resolver --------------------------------------------------------------------------------------------
  type Handler = (request: { payload: unknown; context: Record<string, unknown> }) => unknown;
  type Call = { call: { functionKey: string; payload?: unknown; jobId?: unknown }; context?: object };
  type Backend = { installContext?: unknown; principal?: { accountId?: unknown }; license?: unknown; installation?: unknown };
  class Resolver {
    functions: Record<string, Handler> = {};
    define(key: string, handler: Handler): this {
      if (typeof handler !== 'function') throw new Error(`Resolver definition '${key}' callback must be a 'function'. Received '${typeof handler}'.`);
      if (key in this.functions) throw new Error(`Resolver definition '${key}' already exists.`);
      this.functions[key] = handler;
      return this;
    }
    getFunction(key: string): Handler {
      if (key in this.functions) return this.functions[key] as Handler;
      throw new Error(`Resolver has no definition for '${key}'.`);
    }
    getDefinitions() {
      return async ({ call: { functionKey, payload, jobId }, context }: Call, backend?: Backend): Promise<unknown> => {
        const result = await this.getFunction(functionKey)({
          payload: payload || {},
          context: {
            ...context,
            installContext: backend?.installContext,
            accountId: backend?.principal?.accountId,
            license: backend?.license,
            jobId,
            installation: backend?.installation,
          },
        });
        return typeof result === 'object' ? (JSON.parse(JSON.stringify(result)) as unknown) : result;
      };
    }
  }
  const makeResolver = (handlers: Record<string, Handler>) => {
    const resolver = new Resolver();
    for (const key of Object.keys(handlers)) resolver.define(key, handlers[key] as Handler);
    return resolver.getDefinitions();
  };

  // --- @forge/kvs -------------------------------------------------------------------------------------------------
  // We can never read another app's saved settings. Every use is written down. Reads come back empty, unless the code
  // itself saved something in this run.
  function makeStorage() {
    const saved = new Map<string, unknown>();
    const used = (what: string): void => note('storage', what);
    const store = (place: string) => {
      const at = (key: unknown): string => `${place}${String(key)}`;
      const says = (verb: string, key?: unknown): void => used(key === undefined ? `${verb} ${place}`.trim() : `${verb} ${at(key)}`);
      const chain = (verb: string, ends: Record<string, () => Promise<unknown>>): unknown => {
        says(verb);
        const self: unknown = new Proxy({}, {
          get: (_, name) => (typeof name === 'symbol' || name === 'then' ? undefined : Object.hasOwn(ends, name) ? ends[name] : () => self),
        });
        return self;
      };
      const many = async () => ({ successfulKeys: [], failedKeys: [] });
      return {
        async get(key: unknown) {
          says('get', key);
          return saved.get(at(key));
        },
        async set(key: unknown, value: unknown) {
          says('set', key);
          saved.set(at(key), value);
        },
        async delete(key: unknown) {
          says('delete', key);
          saved.delete(at(key));
        },
        async getSecret(key: unknown) {
          says('getSecret', key);
          return saved.get(`secret ${at(key)}`);
        },
        async setSecret(key: unknown, value: unknown) {
          says('setSecret', key);
          saved.set(`secret ${at(key)}`, value);
        },
        async deleteSecret(key: unknown) {
          says('deleteSecret', key);
          saved.delete(`secret ${at(key)}`);
        },
        batchGet: () => (says('batchGet'), many()),
        batchSet: () => (says('batchSet'), many()),
        batchDelete: () => (says('batchDelete'), many()),
        query: () => chain('query', { getMany: async () => ({ results: [] }), getOne: async () => undefined }),
        transact: () => chain('transact', { execute: async () => undefined }),
      };
    };
    const condition = (name: string) => (...values: unknown[]) => ({ condition: name, values });
    const where = Object.fromEntries(
      ['beginsWith', 'between', 'equalTo', 'equalsTo', 'greaterThan', 'isGreaterThan', 'greaterThanEqualTo', 'isGreaterThanEqualTo', 'lessThan',
        'isLessThan', 'lessThanEqualTo', 'isLessThanEqualTo'].map((name) => [name, condition(name)]));
    const filter = Object.fromEntries(
      ['exists', 'notExists', 'doesNotExist', 'contains', 'notContains', 'doesNotContain', 'notEqualTo', 'isNotEqualTo'].map((name) => [name, condition(name)]));
    const root = store('');
    return {
      kvs: { ...root, entity: (name: unknown) => store(`${String(name)}/`) },
      WhereConditions: where,
      FilterConditions: { ...where, ...filter },
      Sort: { ASC: 'ASC', DESC: 'DESC' },
    };
  }
  class ForgeKvsError extends Error {}
  class Filter {
    and(): this {
      return this;
    }
    or(): this {
      return this;
    }
  }
  const kvs = {
    ...savedSettings,
    storage: savedSettings.kvs,
    Filter,
    MetadataField: { CREATED_AT: 'CREATED_AT', UPDATED_AT: 'UPDATED_AT', EXPIRE_TIME: 'EXPIRE_TIME' },
    ForgeKvsError,
    ForgeKvsAPIError: class extends ForgeKvsError {},
    isOverrideAndReturnOptions: (options: unknown) => typeof options === 'object' && options !== null && 'returnValue' in options,
  };

  const standIns: Record<string, Record<string, unknown>> = {
    '@forge/api': {
      ...api,
      default: { fetch, requestJira, requestConfluence, requestBitbucket, asUser, asApp, invokeRemote: missing('invokeRemote'), invokeService: missing('invokeService') },
    },
    '@forge/bridge': bridge,
    '@forge/resolver': { default: Resolver, makeResolver },
    '@forge/kvs': { ...kvs, default: savedSettings.kvs },
  };
  for (const [name, parts] of Object.entries(leftOut)) {
    for (const part of parts) (standIns[name] as Record<string, unknown>)[part] = missing(`${part} from ${name}`);
  }
  return standIns;
}
