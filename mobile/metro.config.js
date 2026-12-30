// The trip planner, search and map data live one folder up and are shared with the website.
const path = require("path"), fs = require("fs");
const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname), root = path.resolve(__dirname, "..");
config.watchFolders = [path.join(root, "lib"), path.join(root, "public")];
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
const mine = path.join(__dirname, "index.ts");
config.resolver.resolveRequest = (ctx, name, platform) => {
  // One copy of React: shared files must use the app's, not the website's.
  if (/^react($|\/)/.test(name)) return ctx.resolveRequest({ ...ctx, originModulePath: mine }, name, platform);
  return ctx.resolveRequest(ctx, name.startsWith("@/") ? path.join(root, name.slice(2)) : name, platform);
};
// The walking maps, for testing on a phone before they are on the website. Only files with these exact names.
config.server.enhanceMiddleware = (next) => (req, res, done) => {
  const m = /^\/walk\/((?:side\/)?(?:index|-?\d+_-?\d+)\.json)$/.exec((req.url ?? "").split("?")[0]); if (!m) return next(req, res, done);
  fs.readFile(path.join(root, "public/walk", m[1]), (e, data) => { res.statusCode = e ? 404 : 200; res.setHeader("content-type", "application/json"); res.end(e ? "{}" : data); });
};
module.exports = config;
