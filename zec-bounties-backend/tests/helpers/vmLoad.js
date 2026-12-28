const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Any module a test does not care about resolves to this inert stand-in, so a
// route file can be loaded without every one of its dependencies being listed.
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

// Stand-in for express.Router() that records every registered handler chain
// under "<method> <url>", e.g. routes["patch /:teamId"].
function captureRouter() {
  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        if (typeof url === "string") routes[`${method} ${url}`] = handlers;
        return router;
      },
    },
  );
  return { router, routes };
}

// Runs a repo file in a fresh vm context. `deps` maps require() names to
// stand-ins; with { strict: true } an unlisted dependency throws instead of
// resolving to `anything`.
function loadModule(relativePath, deps = {}, options = {}) {
  const { env = {}, strict = false, globals = {} } = options;
  const filename = path.join(__dirname, "../..", relativePath);
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require(name) {
        if (Object.hasOwn(deps, name)) return deps[name];
        if (strict) throw new Error(`Unexpected dependency: ${name}`);
        return anything;
      },
      console: { log() {}, error() {}, warn() {} },
      process: { env: { NODE_ENV: "production", ...env } },
      Buffer,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      ...globals,
    },
    { filename },
  );
  return module.exports;
}

// A minimal Express-style response that records what the handler did.
function fakeRes() {
  const res = {
    statusCode: 200,
    body: undefined,
    cookies: {},
    location: undefined,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res.body = JSON.parse(JSON.stringify(body));
      return res;
    },
    cookie(name, value) {
      res.cookies[name] = value;
      return res;
    },
    clearCookie(name) {
      res.cookies[name] = null;
      return res;
    },
    redirect(url) {
      res.location = url;
      return res;
    },
  };
  return res;
}

module.exports = { anything, captureRouter, loadModule, fakeRes };
