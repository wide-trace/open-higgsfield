// Allow the Node test runner to load the studio's extensionless TypeScript imports.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".") || !/\/src\/(?:generation|mcp|rest)\//.test(context.parentURL ?? "")
        || !["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(error.code)) throw error;
      const suffix = error.code === "ERR_UNSUPPORTED_DIR_IMPORT" ? "/index.ts" : ".ts";
      return nextResolve(specifier + suffix, context);
    }
  },
});
