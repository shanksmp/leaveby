// The trip planner, search and map data live one folder up and are shared with the website.
const path = require("path");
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
module.exports = config;
