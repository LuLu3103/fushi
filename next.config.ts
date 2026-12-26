import type { NextConfig } from "next";

// GitHub Pages 项目页部署在 /<repo> 子路径下时，由构建环境传入 NEXT_PUBLIC_BASE_PATH（例如 /fushi）。
// 本地未设置时保持空字符串，站点仍可构建与浏览。
function normalizeBasePath(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}` : "";
}

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH),
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
