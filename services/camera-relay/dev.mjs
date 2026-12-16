// Loopback-only development pair. Both processes share an ephemeral key, never printed or persisted.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cameraServer } from "./server.mjs";
const secret = randomBytes(32).toString("hex");
const origin = "http://127.0.0.1:5190";
const server = cameraServer({ secret, origins: [origin, "http://127.0.0.1:5191"] });
server.listen(5190, "127.0.0.1", () => {
  const app = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "dev",
      "--host",
      "127.0.0.1",
      "--port",
      "5191",
      "--strictPort",
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      stdio: "inherit",
      env: { ...process.env, CAMERA_RELAY_SECRET: secret, VITE_CAMERA_RELAY_URL: origin },
    },
  );
  app.on("exit", (code) => {
    server.shutdown();
    process.exitCode = code ?? 0;
  });
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => app.kill(signal));
});
