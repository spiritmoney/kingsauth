import { createServer } from "node:net";

/** A port nobody is listening on right now. Tests that start a server must use this, never a fixed number: a fixed port is taken the moment another run, or a process left behind by an earlier one, holds it. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}
