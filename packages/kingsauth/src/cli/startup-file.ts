// The file that makes your framework load the auth file when the server
// starts, so KingsAuth's checks run then and not on the first request.
// Express, Hono, NestJS and plain Node load the auth file when the server
// starts anyway; the frameworks below load files lazily and need a hook.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { addRegisterImport, addSideEffectImport, Unsafe } from "./codemod.ts";

export interface StartupFile {
  file: string;
  /** What the file says when it does not exist yet. */
  create: string;
  /** Adds the import to a file that exists. Returns undefined when it is already there. */
  edit: (text: string) => Promise<string | undefined>;
  /** What to tell the developer to add by hand when the existing file cannot be edited safely. */
  paste: string;
}

function importSpec(from: string, authFile: string, alias?: string): string {
  const noExt = authFile.replace(/\.[cm]?[jt]sx?$/, "");
  if (alias && noExt.startsWith("src/lib/")) return "$lib/" + noExt.slice("src/lib/".length);
  let r = relative(dirname(from), noExt).split(sep).join("/");
  if (!r.startsWith(".")) r = "./" + r;
  return r;
}

export function startupFileFor(cwd: string, framework: string, authFile: string): StartupFile | undefined {
  const ts = /\.[cm]?ts$/.test(authFile);
  const ext = ts ? ".ts" : ".js";
  const src = existsSync(join(cwd, "src")) ? "src/" : "";
  switch (framework) {
    case "next": {
      const file = `${src}instrumentation${ext}`;
      const spec = importSpec(file, authFile);
      return {
        file,
        create: `export async function register() {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("${spec}");\n  }\n}\n`,
        edit: (t) => addRegisterImport(t, file, spec),
        paste: `await import("${spec}");   // inside register(), when process.env.NEXT_RUNTIME === "nodejs"`,
      };
    }
    case "sveltekit": {
      const file = `src/hooks.server${ext}`;
      const spec = importSpec(file, authFile, "$lib");
      return { file, create: `import "${spec}";\n`, edit: (t) => addSideEffectImport(t, file, spec), paste: `import "${spec}";` };
    }
    case "nuxt": {
      const file = `server/plugins/kingsauth${ext}`;
      const spec = importSpec(file, authFile);
      return {
        file,
        // Nitro keeps an error from a plugin until the first request, so this one prints the message when the server starts.
        create: `export default defineNitroPlugin(async () => {\n  try {\n    await import("${spec}");\n  } catch (error) {\n    console.error(error instanceof Error ? error.message : error);\n    throw error;\n  }\n});\n`,
        edit: async (t) => (t.includes(spec) ? undefined : addSideEffectImport(t, file, spec)),
        paste: `import "${spec}";`,
      };
    }
    case "astro": {
      const file = `src/middleware${ext}`;
      const spec = importSpec(file, authFile);
      return {
        file,
        create: `import { defineMiddleware } from "astro:middleware";\nimport "${spec}";\n\nexport const onRequest = defineMiddleware((_context, next) => next());\n`,
        edit: (t) => addSideEffectImport(t, file, spec),
        paste: `import "${spec}";`,
      };
    }
    default:
      return undefined;
  }
}

export type StartupChange = { file: string; action: "created" | "updated"; text: string } | { file: string; action: "manual"; paste: string };

/** What has to change for the start-up file to exist and import the auth file. Undefined when nothing does. */
export async function planStartupFile(cwd: string, framework: string, authFile: string): Promise<StartupChange | undefined> {
  const sf = startupFileFor(cwd, framework, authFile);
  if (!sf) return undefined;
  const path = join(cwd, sf.file);
  if (!existsSync(path)) return { file: sf.file, action: "created", text: sf.create };
  try {
    const text = await sf.edit(readFileSync(path, "utf8"));
    return text === undefined ? undefined : { file: sf.file, action: "updated", text };
  } catch (err) {
    if (err instanceof Unsafe) return { file: sf.file, action: "manual", paste: sf.paste };
    throw err;
  }
}
