import { createServer, request } from "node:http";

export const host = "127.0.0.1";
export const origin = "http://127.0.0.1:3000";

function clean(headers) {
  const result = { ...headers };
  for (const name of Object.keys(result)) {
    if (/^(x-careerlift-|x-forwarded|forwarded|x-real-ip|proxy-|connection$|upgrade$|keep-alive$|transfer-encoding$|trailer$|te$)/i.test(name)) {
      delete result[name];
    }
  }
  return result;
}

export function developmentProxy(port, key) {
  const server = createServer();
  const sockets = new Set();
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  });
  server.stop = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };

  function forward(req, res, head) {
    const browser = req.socket;
    const ip = browser.remoteAddress;
    if (!ip || req.headers.host !== host + ":3000" || !/^\/(?!\/)/.test(req.url)) {
      if (head) return browser.destroy();
      return res.writeHead(400).end();
    }
    const headers = clean(req.headers);
    if (head) {
      if (req.headers.upgrade?.toLowerCase() !== "websocket") return browser.destroy();
      headers.connection = "Upgrade";
      headers.upgrade = "websocket";
    } else if (req.url.startsWith("/api/auth/") ||
        (req.method === "POST" && /^\/dashboard\/?(?:\?|$)/.test(req.url))) {
      headers["x-careerlift-client-ip"] = ip;
      headers["x-careerlift-proxy-key"] = key;
    }

    const upstream = request({ host, port, method: req.method, path: req.url, headers, agent: false });
    function fail() {
      if (head) return browser.destroy();
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { "Cache-Control": "no-store" }).end();
    }
    upstream.on("error", fail);
    upstream.on("response", reply => {
      if (head) {
        reply.destroy();
        return browser.destroy();
      }
      reply.on("error", () => res.destroy());
      res.writeHead(reply.statusCode, clean(reply.headers));
      reply.pipe(res);
    });

    if (!head) {
      res.on("close", () => upstream.destroy());
      req.on("error", () => upstream.destroy());
      return req.pipe(upstream);
    }

    browser.once("close", () => upstream.destroy());
    upstream.on("upgrade", (reply, socket, buffered) => {
      socket.on("error", () => browser.destroy());
      socket.on("close", () => browser.destroy());
      browser.once("close", () => socket.destroy());
      const lines = ["HTTP/1.1 101 Switching Protocols"];
      for (const [name, value] of Object.entries(reply.headers)) lines.push(name + ": " + value);
      browser.write(lines.join("\r\n") + "\r\n\r\n");
      browser.write(buffered);
      socket.write(head);
      socket.pipe(browser).pipe(socket);
    });
    upstream.end();
  }

  server.on("request", (req, res) => forward(req, res));
  server.on("upgrade", (req, socket, head) => forward(req, null, head));
  return server;
}
