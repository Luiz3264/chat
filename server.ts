import express, { Request, Response } from "express";
import { randomInt, randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import path from "node:path";

type Message = { text: string; image?: string; user: string };

const app = express();
const history: Message[] = [];
const users = new Map<string, string>();
const clients: Response[] = [];

app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(__dirname, "public")));

function name() {
  const letters =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let value: string;
  do {
    value = Array.from(
      { length: 8 },
      () => letters[randomInt(letters.length)],
    ).join("");
  } while (
    [...users.values()].some((n) => n.toLowerCase() === value.toLowerCase())
  );
  return value;
}

function session(req: Request) {
  return req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("chat-client="))
    ?.slice(12);
}

app.get("/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const old = session(req);
  const id = old && users.has(old) ? old : randomUUID();
  const user = users.get(id) ?? name();
  users.set(id, user);

  res.setHeader(
    "Set-Cookie",
    `chat-client=${id}; Path=/; HttpOnly; SameSite=Strict`,
  );
  clients.push(res);
  res.write(`event: identity\ndata: ${JSON.stringify({ user })}\n\n`);
  res.write(`event: history\ndata: ${JSON.stringify(history)}\n\n`);
  res.on("close", () => {
    const i = clients.indexOf(res);
    if (i >= 0) clients.splice(i, 1);
  });
});

app.post("/name", (req: Request, res: Response) => {
  const id = session(req);
  if (!id || !users.has(id)) return res.sendStatus(401);
  if (!req.body || typeof req.body.user !== "string") {
    return res.sendStatus(400);
  }

  const user = req.body.user.trim();
  if (!user || user.length > 16) return res.sendStatus(400);

  users.set(id, user);
  res.sendStatus(204);
});

app.post("/message", async (req: Request, res: Response) => {
  const id = session(req);
  const user = id ? users.get(id) : undefined;
  if (!id || !user) return res.sendStatus(401);
  if (!req.body || typeof req.body !== "object") return res.sendStatus(400);

  const { text, image } = req.body as { text: string; image?: string };
  const textValid = typeof text === "string" && Boolean(text.trim());
  const imageValid = typeof image === "string";
  if (
    typeof text !== "string" ||
    textValid === imageValid ||
    (image !== undefined &&
      (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ||
        Buffer.from(image.slice(23), "base64").byteLength > 10 * 1024 * 1024))
  ) {
    return res.sendStatus(400);
  }

  const message: Message = { user, text };
  if (image !== undefined) message.image = image;

  history.push(message);
  if (history.length > 32) history.shift();

  const payload = JSON.stringify(message);
  clients.forEach((client) => client.write(`data: ${payload}\n\n`));
  res.sendStatus(200);
});

app.listen(3000, () => {
  let ip = "unknown";
  for (const addresses of Object.values(networkInterfaces())) {
    const address = addresses?.find(
      (item) => item.family === "IPv4" && !item.internal,
    );
    if (address) {
      ip = address.address;
      break;
    }
  }
  console.log(`http://localhost:3000\nhttp://${ip}:3000`);
});
