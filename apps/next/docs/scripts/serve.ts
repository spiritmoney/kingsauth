// Serves out/ the way a static host does: /setup/ is setup/index.html, and a
// missing path answers with 404.html. For tests and for looking at the build.
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml",
};

export function serve(port = 3210, dir = resolve(process.cwd(), process.env.DOCS_OUT ?? "out")) {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0])).replace(/^([/\\])+/, "");
    const candidates = path.split(sep).includes("..") ? [] : [join(dir, path), join(dir, path, "index.html")];
    for (const file of candidates) {
      try {
        if (!(await stat(file)).isFile()) continue;
        res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
        return res.end(await readFile(file));
      } catch { /* next */ }
    }
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(await readFile(join(dir, "404.html")).catch(() => "Not found"));
  });
  return new Promise<typeof server>((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const port = Number(process.env.PORT ?? 3210);
  await serve(port);
  console.log(`docs on http://127.0.0.1:${port}`);
}
