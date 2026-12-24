import express, { Request, Response } from "express";
import path from "path";
import * as os from "node:os";
import { randomInt } from "node:crypto";

interface Client {
  id: number;
  user: string;
  res: Response;
}
interface ChatMessage {
  text: string;
  image?: string;
}
interface NameChange {
  user: string;
}

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(__dirname, "public")));
let clients: Client[] = [];
let nextClientId = 0;

function generateUniqueName() {
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let user: string;
  do {
    user = Array.from(
      { length: 8 },
      () => alphabet.charAt(randomInt(alphabet.length)),
    ).join("");
  } while (
    clients.some(
      (client) => client.user.toLowerCase() === user.toLowerCase(),
    )
  );
  return user;
}

function getClientId(req: Request) {
  const cookie = req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("chat-client="));
  return cookie?.slice("chat-client=".length);
}

app.get("/events", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const clientId = ++nextClientId;
  const user = generateUniqueName();
  res.setHeader(
    "Set-Cookie",
    `chat-client=${clientId}; Path=/; HttpOnly; SameSite=Strict`,
  );
  clients.push({ id: clientId, user, res });
  res.write(`event: identity\ndata: ${JSON.stringify({ user })}\n\n`);
  res.on("close", () => {
    clients = clients.filter((c) => c.id !== clientId);
  });
});

app.post("/name", (req: Request<{}, {}, NameChange>, res: Response) => {
  const clientId = getClientId(req);
  const client = clients.find((current) => String(current.id) === clientId);
  if (!client) {
    res.sendStatus(401);
    return;
  }
  if (!req.body || typeof req.body.user !== "string") {
    res.sendStatus(400);
    return;
  }

  const user = req.body.user.trim();
  if (!user || user.length > 16) {
    res.sendStatus(400);
    return;
  }
  if (
    clients.some(
      (current) =>
        current.id !== client.id &&
        current.user.toLowerCase() === user.toLowerCase(),
    )
  ) {
    res.sendStatus(409);
    return;
  }

  client.user = user;
  res.sendStatus(204);
});

app.post("/message", (req: Request<{}, {}, ChatMessage>, res: Response) => {
  const clientId = getClientId(req);
  const client = clients.find((current) => String(current.id) === clientId);
  if (!client) {
    res.sendStatus(401);
    return;
  }
  if (!req.body || typeof req.body !== "object") {
    res.sendStatus(400);
    return;
  }
  const { text, image } = req.body;
  const hasText = typeof text === "string" && Boolean(text.trim());
  const hasImage = image !== undefined;
  if (
    typeof text !== "string" ||
    (image !== undefined &&
      (typeof image !== "string" ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ||
        Buffer.from(image.slice("data:image/jpeg;base64,".length), "base64")
          .byteLength >
          10 * 1024 * 1024)) ||
    hasText === hasImage
  ) {
    res.sendStatus(400);
    return;
  }

  const payload = JSON.stringify({ user: client.user, text, image });
  clients.forEach((client) => {
    client.res.write(`data: ${payload}\n\n`);
  });
  res.sendStatus(200);
});

function getip() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const addresses = interfaces[name];
    if (!addresses) continue;
    for (const iface of addresses) {
      if (iface.family === "IPv4" && !iface.internal) {
        return iface.address;
      }
    }
  }
  return "unknown";
}

app.listen(3000, () => {
  let ip = getip();
  console.log("server running!!!");
  console.log("http://localhost:3000");
  console.log(`http://${ip}:3000`);
});
