#!/usr/bin/env node
/**
 * 静态导出预览服务（零依赖）。
 *
 * `next.config.ts` 已启用 `output: "export"`，`next start` 不再适用。先执行
 * `npm run build` 生成 `out/`，再执行 `npm start`（即本脚本）在本机预览。
 *
 * - 只读取项目内的 `out/` 目录，不会读取 `.env.local` 或任何密钥；
 * - `/login` 与 `/login/` 都能取到 `login/index.html`（Next 的 trailingSlash 产物）；
 * - 目录只返回 index.html，不列目录；未知路径返回 `out/404.html` 与 404 状态；
 * - 任何 `..`、反斜杠、空字节或越出 `out/` 的路径一律按 404 处理，防止目录穿越；
 * - 支持 `PORT`（默认 3000）与 `HOST`（默认监听所有网卡，和 `next start` 一致）环境变量。
 *
 * 可用环境变量：PORT=3000 HOST=127.0.0.1 npm start
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(projectRoot, "out");
const notFoundFile = path.join(outDir, "404.html");

const rawPort = process.env.PORT ?? "3000";
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[static] 无效的 PORT：${rawPort}（应为 1-65535 的整数）`);
  process.exit(1);
}
const host = process.env.HOST?.trim() || undefined;

if (!fs.existsSync(outDir) || !fs.statSync(outDir).isDirectory()) {
  console.error(`[static] 找不到静态导出目录：${outDir}`);
  console.error("[static] 请先执行 `npm run build`，再运行 `npm start`。");
  process.exit(1);
}

/** 常见静态资源的 MIME 类型；Next 的 RSC 负载（.txt）用 text/plain。 */
const MIME_TYPES = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".pdf": "application/pdf",
    ".wasm": "application/wasm",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
  }),
);

function contentTypeFor(filePath) {
  return MIME_TYPES.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream";
}

/** 供 sendFile 使用的安全头：禁止 MIME 嗅探，静态资源不缓存 HTML 以便更新后立即生效。 */
function baseHeaders(filePath) {
  return {
    "Content-Type": contentTypeFor(filePath),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": filePath.includes(`${path.sep}_next${path.sep}static${path.sep}`)
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  };
}

function sendFile(req, res, filePath, statusCode) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendPlain(req, res, 404, "Not Found");
    return;
  }
  if (!stat.isFile()) {
    sendPlain(req, res, 404, "Not Found");
    return;
  }
  res.writeHead(statusCode, { ...baseHeaders(filePath), "Content-Length": stat.size });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) sendPlain(req, res, 500, "Internal Server Error");
    else res.destroy();
  });
  stream.pipe(res);
}

function sendPlain(req, res, statusCode, message) {
  const body = `${message}\n`;
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

function sendNotFound(req, res) {
  if (!req.method || (req.method !== "GET" && req.method !== "HEAD")) {
    sendPlain(req, res, 405, "Method Not Allowed");
    return;
  }
  if (fs.existsSync(notFoundFile) && fs.statSync(notFoundFile).isFile()) {
    sendFile(req, res, notFoundFile, 404);
    return;
  }
  sendPlain(req, res, 404, "Not Found");
}

/** 把 URL pathname 解析为 out/ 内的绝对路径；非法路径返回 null。 */
function resolveRequestPath(pathname) {
  // 统一斜杠、拒绝空字节；解码后的反斜杠在 Windows 上是路径分隔符，也一并拒绝。
  if (pathname.includes("\0") || pathname.includes("\\")) return null;
  const segments = pathname.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.some((segment) => segment === ".." || /^[A-Za-z]:$/.test(segment))) return null;

  const target = path.resolve(outDir, ...segments);
  const rootWithSep = outDir.endsWith(path.sep) ? outDir : outDir + path.sep;
  if (target !== outDir && !target.startsWith(rootWithSep)) return null;
  return target;
}

/** 返回应发送的文件路径；不存在则返回 null。目录 ⇒ index.html，绝不列目录。 */
function locateFile(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    stat = null;
  }
  if (stat?.isDirectory()) {
    const indexFile = path.join(target, "index.html");
    try {
      return fs.statSync(indexFile).isFile() ? indexFile : null;
    } catch {
      return null;
    }
  }
  if (stat?.isFile()) return target;
  // 兼容 `/404.html` 这样的显式文件请求；未找到时不猜测其它扩展名，直接 404。
  return null;
}

const server = http.createServer((req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendPlain(req, res, 405, "Method Not Allowed");
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    } catch {
      sendPlain(req, res, 400, "Bad Request");
      return;
    }

    const target = resolveRequestPath(pathname);
    if (!target) {
      sendNotFound(req, res);
      return;
    }
    // 目录与目录内的 index.html 都直接 200（包括不带尾斜杠的 `/login`），
    // 这样与 trailingSlash 的静态产物、以及外部对 `/login` 的直链都兼容。
    const file = locateFile(target);
    if (file) {
      sendFile(req, res, file, 200);
      return;
    }
    // `/404`、`/dashboard` 之类带尾斜杠的目录已由 locateFile 处理；其余未知路径走 404 页面。
    sendNotFound(req, res);
  } catch (error) {
    console.error("[static] 请求处理出错：", error instanceof Error ? error.message : error);
    if (!res.headersSent) sendPlain(req, res, 500, "Internal Server Error");
    else res.destroy();
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`[static] 端口 ${port} 已被占用；请先停止占用该端口的进程，或设置其它 PORT。`);
  } else {
    console.error("[static] 服务启动失败：", error instanceof Error ? error.message : error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  console.log(`[static] 静态预览服务已启动：http://localhost:${actualPort}/`);
  console.log(`[static] 服务目录：${outDir}`);
  console.log("[static] 按 Ctrl+C 停止。");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    // 防止长连接拖住退出。
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
