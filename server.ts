import express, { Request, Response } from "express";
import path from "path";
import * as os from "node:os";
import { randomInt, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";

interface Client {
  id: number;
  sessionId: string;
  res: Response;
}
interface ChatMessage {
  text: string;
  image?: string;
}
interface StoredMessage extends ChatMessage {
  user: string;
}
interface NameChange {
  user: string;
}

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(__dirname, "public")));
const messageHistoryLimit = 32;
const messageHistoryFile = path.join(__dirname, "data", "messages.json");
const messageHistory: StoredMessage[] = [];
let messageWriteQueue: Promise<void> = Promise.resolve();
let clients: Client[] = [];
const sessionUsers = new Map<string, string>();
let nextClientId = 0;

function isStoredMessage(value: unknown): value is StoredMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "user" in value &&
    typeof value.user === "string" &&
    "text" in value &&
    typeof value.text === "string" &&
    (!("image" in value) || typeof value.image === "string")
  );
}

async function loadMessageHistory() {
  await mkdir(path.dirname(messageHistoryFile), { recursive: true });
  try {
    const stored: unknown = JSON.parse(
      await readFile(messageHistoryFile, "utf8"),
    );
    if (!Array.isArray(stored) || !stored.every(isStoredMessage)) {
      throw new Error("message history file has an invalid format");
    }
    messageHistory.push(...stored.slice(-messageHistoryLimit));
    if (stored.length > messageHistoryLimit) {
      await writeFile(
        messageHistoryFile,
        JSON.stringify(messageHistory),
        "utf8",
      );
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

function persistMessage(message: StoredMessage): Promise<void> {
  const write = messageWriteQueue.then(async () => {
    const nextHistory = [...messageHistory, message].slice(
      -messageHistoryLimit,
    );
    const temporaryFile = `${messageHistoryFile}.${randomUUID()}.tmp`;
    await writeFile(temporaryFile, JSON.stringify(nextHistory), "utf8");
    await rename(temporaryFile, messageHistoryFile);
    messageHistory.splice(0, messageHistory.length, ...nextHistory);
  });
  messageWriteQueue = write.catch(() => {});
  return write;
}

function generateUniqueName() {
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let user: string;
  do {
    user = Array.from({ length: 8 }, () =>
      alphabet.charAt(randomInt(alphabet.length)),
    ).join("");
  } while (
    [...sessionUsers.values()].some(
      (sessionUser) => sessionUser.toLowerCase() === user.toLowerCase(),
    )
  );
  return user;
}

function getSessionId(req: Request) {
  const cookie = req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("chat-client="));
  return cookie?.slice("chat-client=".length);
}

app.get("/events", (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const previousSessionId = getSessionId(req);
  const sessionId =
    previousSessionId && sessionUsers.has(previousSessionId)
      ? previousSessionId
      : randomUUID();
  let user = sessionUsers.get(sessionId);
  if (!user) {
    user = generateUniqueName();
    sessionUsers.set(sessionId, user);
  }
  res.setHeader(
    "Set-Cookie",
    `chat-client=${sessionId}; Path=/; HttpOnly; SameSite=Strict`,
  );
  const clientId = ++nextClientId;
  clients.push({ id: clientId, sessionId, res });
  res.write(`event: identity\ndata: ${JSON.stringify({ user })}\n\n`);
  res.write(`event: history\ndata: ${JSON.stringify(messageHistory)}\n\n`);
  res.on("close", () => {
    clients = clients.filter((c) => c.id !== clientId);
  });
});

app.post("/name", (req: Request<{}, {}, NameChange>, res: Response) => {
  const sessionId = getSessionId(req);
  const client = clients.find((current) => current.sessionId === sessionId);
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
    [...sessionUsers].some(
      ([id, sessionUser]) =>
        id !== client.sessionId &&
        sessionUser.toLowerCase() === user.toLowerCase(),
    )
  ) {
    res.sendStatus(409);
    return;
  }

  sessionUsers.set(client.sessionId, user);
  res.sendStatus(204);
});

app.post(
  "/message",
  async (req: Request<{}, {}, ChatMessage>, res: Response) => {
    const sessionId = getSessionId(req);
    const client = clients.find((current) => current.sessionId === sessionId);
    const user = client && sessionUsers.get(client.sessionId);
    if (!client || !user) {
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

    const message: StoredMessage = { user, text };
    if (image !== undefined) message.image = image;
    try {
      await persistMessage(message);
    } catch (error) {
      console.error("could not persist chat message", error);
      res.sendStatus(500);
      return;
    }

    const payload = JSON.stringify(message);
    clients.forEach((client) => {
      client.res.write(`data: ${payload}\n\n`);
    });
    res.sendStatus(200);
  },
);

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

async function startServer() {
  await loadMessageHistory();
  app.listen(3000, () => {
    const ip = getip();
    console.log("server running!!!");
    console.log("http://localhost:3000");
    console.log(`http://${ip}:3000`);
  });
}

void startServer().catch((error: unknown) => {
  console.error("could not start chat server", error);
  process.exitCode = 1;
});
