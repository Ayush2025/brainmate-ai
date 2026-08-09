import "dotenv/config";
import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined;

  const originalResJson = res.json;

  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;

    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;

      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

let initialized = false;
let initializationPromise: Promise<void> | null = null;

async function initializeApp() {
  if (initialized) return;

  if (!initializationPromise) {
    initializationPromise = (async () => {
      const server = await registerRoutes(app);

      app.use(
        (
          err: any,
          _req: Request,
          res: Response,
          _next: NextFunction,
        ) => {
          const status = err.status || err.statusCode || 500;
          const message = err.message || "Internal Server Error";

          res.status(status).json({ message });
          console.error(err);
        },
      );

      // Local development only.
      if (process.env.NODE_ENV === "development") {
        await setupVite(app, server);
      }

      // Do NOT let Express try to serve the frontend on Vercel.
      // Vercel serves the files from /public itself.
      else if (!process.env.VERCEL) {
        serveStatic(app);
      }

      initialized = true;
    })();
  }

  await initializationPromise;
}

await initializeApp();

export default app;

// Start a real HTTP server everywhere except Vercel
// (Vercel handles the HTTP server itself via its serverless runtime).
if (!process.env.VERCEL) {
  const port = Number(process.env.PORT || 5000);

  app.listen(port, "0.0.0.0", () => {
    log(`serving on port ${port}`);
  });
}
