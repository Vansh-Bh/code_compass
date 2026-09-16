import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The MCP SDK spawns a subprocess and uses other Node-only APIs; keep it as
  // a native runtime dependency instead of bundling it into server code.
  serverExternalPackages: [
    // MCP SDK spawns a subprocess over stdio.
    "@modelcontextprotocol/sdk",
    // Tree-sitter WASM runtime + prebuilt grammar binaries; we load both via
    // fs.readFile, so they must not be bundled by Turbopack.
    "web-tree-sitter",
    "tree-sitter-wasms",
  ],
};

export default nextConfig;
