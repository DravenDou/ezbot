import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen Docker mínima: server.js + solo los archivos que usa.
  output: "standalone",
  // Monorepo: rastrear dependencias desde la raíz (incluye packages/core).
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // El núcleo se publica como TypeScript fuente.
  transpilePackages: ["@eveproy/core"],
  poweredByHeader: false,
};

export default nextConfig;
