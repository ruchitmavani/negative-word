import type { NextConfig } from "next";

// The bedrock-agentcore live-view component does bare imports of `dcv` and
// `dcv-ui`, which are not real npm packages — they are the AWS DCV Web Client
// SDK files bundled inside bedrock-agentcore. Alias those specifiers to the
// bundled files so the bundler can resolve them.
const DCV_BASE =
  "./node_modules/bedrock-agentcore/dist/src/tools/browser/live-view/nice-dcv-web-client-sdk";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["http://localhost:3000", "http://192.168.29.44"],
  turbopack: {
    resolveAlias: {
      dcv: `${DCV_BASE}/dcvjs-esm/dcv.js`,
      "dcv-ui": `${DCV_BASE}/dcv-ui/dcv-ui.js`,
    },
  },
  // The DCV decoder workers run from a blob, so their relative importScripts()
  // resolve against the current page path (e.g. /live-view/) rather than the
  // site root, 404ing on the vendored worker files. Serve those files from the
  // root public copy regardless of the page-path prefix.
  async rewrites() {
    return [
      {
        source: "/:prefix*/nice-dcv-web-client-sdk/:path*",
        destination: "/nice-dcv-web-client-sdk/:path*",
      },
    ];
  },
};

export default nextConfig;
