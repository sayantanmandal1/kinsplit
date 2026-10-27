import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance } from "fastify";

export function functionHandler(initialize: () => Promise<FastifyInstance>) {
  let instance: Promise<FastifyInstance> | undefined;
  return async (request: IncomingMessage, response: ServerResponse) => {
    let app: FastifyInstance;
    try {
      instance ??= initialize().catch(error => { instance = undefined; throw error; });
      app = await instance;
    } catch {
      console.error(JSON.stringify({ event: "function_startup_failed" }));
      response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ message: "The service is temporarily unavailable." }));
      return;
    }
    await new Promise<void>(resolve => {
      const complete = () => { response.off("finish", complete); response.off("close", complete); resolve(); };
      response.once("finish", complete);
      response.once("close", complete);
      app.server.emit("request", request, response);
    });
  };
}
