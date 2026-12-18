// Explicit dummy-only experiment. No Player, normal settings or saved endpoints.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bounded, ensure } from "../observe/common.mjs";
import { confirmExit, observeSocket } from "../observe/partner.mjs";
import { allowedHttp } from "./check.mjs";
import { guardDocument, workspace } from "./run.mjs";

async function compare() {
  ensure(process.argv.length === 3 && process.argv[2] === "--fixture" && !process.env.DEBUG &&
    !process.env.PWDEBUG && !process.env.NODE_DEBUG && !process.env.NODE_USE_ENV_PROXY, "Invalid invocation");
  const { env, record } = workspace();
  const require = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url));
  let redirect = false, followed = false;
  const server = createServer((request, response) => {
    if (request.url === "/unexpected") followed = true;
    if (request.url !== "/stage?token=fixture") return response.writeHead(404).end();
    if (redirect) return response.writeHead(302, { Location: "/unexpected" }).end();
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end('<!doctype html><script>new WebSocket("ws://"+location.host+"/ws?token=fixture&v=2")</script>');
  });
  const clients = new Set();
  server.on("connection", socket => {
    clients.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => clients.delete(socket));
  });
  server.on("upgrade", (request, socket) => {
    if (request.url !== "/ws?token=fixture&v=2") return socket.destroy();
    const accept = createHash("sha1").update(request.headers["sec-websocket-key"] +
      "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: " +
      accept + "\r\n\r\n");
  });
  try {
    await bounded(() => new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok)));
    const stage = new URL("http://127.0.0.1:" + server.address().port + "/stage?token=fixture");
    for (const resolver of [true, false]) {
      const browser = await require("@playwright/test").chromium.launch({
        channel: "chromium", headless: true, timeout: 20000, env,
        args: ["--no-proxy-server", "--disable-gpu", "--disable-background-networking",
          ...(resolver ? ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] : [])]
      });
      const seen = new Set();
      try {
        const cdp = await browser.newBrowserCDPSession();
        for (const synthetic of [true, false]) {
          const context = await browser.newContext({ serviceWorkers: "block" });
          const flags = { resolver, synthetic, localAccess: false, dns: false, refused: false };
          context.on("console", message => {
            flags.localAccess ||= /local network|address space|permission/i.test(message.text());
            flags.dns ||= /NAME_NOT_RESOLVED/.test(message.text());
            flags.refused ||= /CONNECTION_REFUSED/.test(message.text());
          });
          await context.addInitScript(observeSocket);
          await context.route("**/*", async route => {
            const request = route.request();
            if (!allowedHttp(request.url(), request.method(), stage)) return route.abort();
            if (!synthetic) return route.continue();
            const response = await route.fetch({ maxRedirects: 0, timeout: 5000,
              headers: { ...await request.allHeaders(), connection: "close" } });
            await route.fulfill({ response });
          });
          const page = await context.newPage();
          let blocked = false;
          const accepted = synthetic ? null : await guardDocument(context, page, stage, () => { blocked = true; });
          await page.goto(stage.href, { timeout: 5000 });
          await page.waitForFunction(() => window.receiverStats?.opens || window.receiverStats?.errors,
            undefined, { timeout: 5000 });
          const { opens, errors } = await page.evaluate(() => window.receiverStats);
          if (!synthetic) {
            ensure(accepted() && !blocked && opens === 1 && !errors, "Missing native response");
            redirect = true;
            const failed = await page.goto(stage.href, { timeout: 5000 }).then(() => false, () => true);
            redirect = false;
            ensure(failed && blocked && !followed, "Redirect not rejected");
            flags.redirectBlocked = true;
          }
          record("diagnostics", { ...flags, opens, errors });
          const info = await cdp.send("SystemInfo.getProcessInfo");
          for (const { id } of info.processInfo) {
            ensure(Number.isSafeInteger(id) && id > 0 && id !== process.pid, "Unexpected process");
            seen.add(id);
          }
          await context.close();
        }
      } finally {
        await bounded(() => browser.close(), 40000);
        await confirmExit(seen);
      }
    }
  } finally {
    for (const socket of clients) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await compare(); }
  catch { console.error("Loopback comparison failed"); process.exitCode = 1; }
}
