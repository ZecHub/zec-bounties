/** @type {import('next').NextConfig} */
const backendOrigin =
  process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/+$/, "") ||
  // Same fallback as lib/configENV.ts. If they differ, local sign-ins go to one
  // backend and the bounty list to another, which rejects the token.
  (process.env.NODE_ENV === "production"
    ? "https://zechub.zone"
    : "http://localhost:9000");

const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/bounties/:path*",
        destination: `${backendOrigin}/api/bounties/:path*`,
      },
      {
        source: "/_backend/:path*",
        destination: `${backendOrigin}/:path*`,
      },
    ];
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  allowedDevOrigins: ["127.0.0.1"],
  // Keep the package out of the server bundle so next build does not parse
  // the wasm-pack .wasm import. The KPI page is a client component, so the
  // client bundle still includes it.
  serverExternalPackages: ["@elemental-zcash/zaddr_wasm_parser"],
  webpack(config, { isServer, dev }) {
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
    };
    // Server prod builds look for wasm under .next/server; emit it where
    // the tracer expects it. Client and dev use the normal static path.
    config.output.webassemblyModuleFilename =
      isServer && !dev
        ? "../static/wasm/[modulehash].wasm"
        : "static/wasm/[modulehash].wasm";
    return config;
  },
};

export default nextConfig;
