import express, { Request, Response } from "express";
import path from "path";
import * as os from "node:os";

interface Client {
  id: number;
  res: Response;
}
interface ChatMessage {
  user: string;
  text: string;
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
let clients: Client[] = [];

app.get("/events", (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const clientId = Date.now();
  clients.push({ id: clientId, res });
  req.on("close", () => {
    clients = clients.filter((c) => c.id !== clientId);
  });
});

app.post("/message", (req: Request<{}, {}, ChatMessage>, res: Response) => {
  const { user, text } = req.body;
  const payload = JSON.stringify({ user, text });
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
