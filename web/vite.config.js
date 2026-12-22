// In local development, serve web/api/*.js the way Vercel does in production (POST handlers).
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  // FEE_SECRET comes from web/.env.local (never committed) in development, from Vercel's settings in production.
  Object.assign(process.env, loadEnv(mode, process.cwd(), ""));
  return {
    plugins: [{
      name: "local-api",
      configureServer(server) {
        server.middlewares.use("/api", async (req, res, next) => {
          const name = req.url.split("?")[0].slice(1);
          if (!/^[a-z]+$/.test(name) || req.method !== "POST") return next();
          try {
            const mod = await server.ssrLoadModule(`/api/${name}.js`);
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const response = await mod.POST(new Request(`http://localhost${req.originalUrl}`, {
              method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(chunks),
            }));
            res.statusCode = response.status;
            res.setHeader("content-type", response.headers.get("content-type") || "application/json");
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (e) {
            next(e);
          }
        });
      },
    }],
  };
});
