// electron-builder strips node_modules from extraResources; copy the
// standalone server's runtime dependencies in after packing.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(ctx) {
  const resources =
    ctx.electronPlatformName === "darwin"
      ? path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(ctx.appOutDir, "resources");
  const from = path.join(ctx.packager.projectDir, "build", "server", "node_modules");
  const to = path.join(resources, "server", "node_modules");
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: false, dereference: true });
};
