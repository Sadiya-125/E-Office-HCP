import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  // Native / WASM packages that must be loaded with Node's require, not bundled.
  serverExternalPackages: ["tesseract.js", "pdfjs-dist", "@napi-rs/canvas", "sharp"],
  // Files loaded at runtime by path (OCR engine WASM, PDF fonts) that file tracing cannot see;
  // needed when the API routes are bundled as serverless functions (e.g. Vercel).
  outputFileTracingIncludes: {
    "/api/**": [
      "./node_modules/tesseract.js/src/**/*",
      "./node_modules/tesseract.js-core/{index,*lstm*}.{js,wasm}",
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/cmaps/**/*",
      // pdf.js loads its canvas at runtime; includes the platform binary (linux-x64 on Vercel)
      "./node_modules/@napi-rs/**/*",
      // Tesseract language data seeded into the OCR cache (no CDN download on cold starts)
      "./tessdata/**/*",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
