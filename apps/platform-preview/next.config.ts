import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@brightweblabs/app-shell",
    "@brightweblabs/core-auth",
    "@brightweblabs/infra",
    "@brightweblabs/module-admin",
    "@brightweblabs/module-crm",
    "@brightweblabs/module-projects",
    "@brightweblabs/ui",
  ],
  experimental: {
    // Load only the components a page uses from these entry points.
    optimizePackageImports: [
      "@brightweblabs/app-shell",
      "@brightweblabs/core-auth/ui",
      "@brightweblabs/ui",
      "@brightweblabs/module-orgs/ui",
      "@brightweblabs/module-crm/ui",
      "@brightweblabs/module-marketing/ui",
      "@brightweblabs/module-projects/ui",
      "@brightweblabs/module-admin/ui",
    ],
  },
};

export default nextConfig;
