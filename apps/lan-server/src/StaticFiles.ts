import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, relative, resolve, sep } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8"
};

export class StaticFiles {
  private constructor(readonly root: string) {}

  static async open(root: string): Promise<StaticFiles | undefined> {
    try {
      const actual = await realpath(resolve(root));
      if (!(await stat(actual)).isDirectory()) return undefined;
      return new StaticFiles(actual);
    } catch {
      return undefined;
    }
  }

  private insideRoot(path: string): boolean {
    const rel = relative(this.root, path);
    return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep));
  }

  private async existingFile(path: string): Promise<{ path: string; size: number; mtime: Date } | undefined> {
    try {
      const actual = await realpath(path);
      if (!this.insideRoot(actual)) return undefined;
      const info = await stat(actual);
      return info.isFile() ? { path: actual, size: info.size, mtime: info.mtime } : undefined;
    } catch {
      return undefined;
    }
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    if (request.method !== "GET" && request.method !== "HEAD") return false;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname);
    } catch {
      response.writeHead(400).end("Bad request");
      return true;
    }
    if (pathname.includes("\0") || pathname.includes("\\") || pathname.split("/").some((part) => part.startsWith("."))) {
      response.writeHead(403).end("Forbidden");
      return true;
    }

    const requested = resolve(this.root, `.${pathname}`);
    if (!this.insideRoot(requested)) {
      response.writeHead(403).end("Forbidden");
      return true;
    }

    let file = await this.existingFile(requested);
    if (!file && !extname(pathname) && (pathname === "/" || request.headers.accept?.includes("text/html"))) {
      file = await this.existingFile(resolve(this.root, "index.html"));
    }
    if (!file) return false;

    const extension = extname(file.path).toLowerCase();
    const immutable = /(?:^|\/)assets\//.test(pathname) || /[.-][a-f0-9]{8,}\./i.test(pathname);
    response.writeHead(200, {
      "Content-Type": MIME[extension] || "application/octet-stream",
      "Content-Length": file.size,
      "Last-Modified": file.mtime.toUTCString(),
      "Cache-Control": extension === ".html" ? "no-cache" : immutable ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    if (request.method === "HEAD") {
      response.end();
      return true;
    }
    const stream = createReadStream(file.path);
    stream.on("error", () => response.destroy());
    stream.pipe(response);
    return true;
  }
}
