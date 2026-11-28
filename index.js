import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason
} from "@whiskeysockets/baileys";
import OpenAI from "openai";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";

// ===============================
// CODED BOT SETTINGS
// ===============================
const BOT_NAME = "CODED BOT";
const OWNER_NUMBER = (process.env.OWNER_NUMBER || "2349018345636").replace(/\D/g, "");
const OWNER_WHATSAPP_LINK = "https://wa.me/2349018345636";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const DATA_DIR = process.env.DATA_DIR || "./data";
const AUTH_DIR = path.join(DATA_DIR, "auth");
const STORE_FILE = path.join(DATA_DIR, "archive.json");
const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

fs.mkdirSync(DATA_DIR, { recursive: true });

// Render health-check web server
const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`${BOT_NAME} is running`);
});
server.listen(process.env.PORT || 3000, "0.0.0.0", () => {
  console.log(`${BOT_NAME} web server is ready`);
});

// ===============================
// ARCHIVE STORAGE
// ===============================
let archive = {};
try {
  archive = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
} catch {
  archive = {};
}

function saveArchive() {
  fs.writeFileSync(STORE_FILE, JSON.stringify(archive, null, 2));
}

function isOwner(jid) {
  if (!OWNER_NUMBER || !jid) return false;
  const ownerJid = `${OWNER_NUMBER}@s.whatsapp.net`;
  return jid.split(":")[0] === ownerJid;
}

function getText(message) {
  let msg = message?.message;
  if (msg?.ephemeralMessage) msg = msg.ephemeralMessage.message;

  // Do not process view-once media.
  if (msg?.viewOnceMessage || msg?.viewOnceMessageV2 || msg?.viewOnceMessageV2Extension) {
    return "";
  }

  return (msg?.conversation || msg?.extendedTextMessage?.text || "").trim();
}

function getCommand(text) {
  const parts = text.split(/\s+/);
  return {
    command: (parts.shift() || "").toLowerCase(),
    args: parts.join(" ").trim()
  };
}

async function isGroupAdmin(sock, chat, sender) {
  if (!chat.endsWith("@g.us")) return false;
  const metadata = await sock.groupMetadata(chat);
  const senderId = sender?.split(":")[0];
  const participant = metadata.participants.find(
    p => p.id?.split(":")[0] === senderId
  );
  return participant?.admin === "admin" || participant?.admin === "superadmin";
}

// ===============================
// WHATSAPP CONNECTION
// ===============================
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    markOnlineOnConnect: false
  });

  sock.ev.on("creds.update", saveCreds);

  // First-time pairing code: check Render Logs.
  if (!state.creds.registered && OWNER_NUMBER) {
    try {
      const code = await sock.requestPairingCode(2349018345636);
      console.log("================================");
      console.log(`${BOT_NAME} PAIRING CODE: ${code}`);
      console.log("Enter this code only on your own WhatsApp.");
      console.log("================================");
    } catch (error) {
      console.error("Pairing code error:", error.message);
    }
  }

  sock.ev.on("connection.update", update => {
    const { connection, lastDisconnect } = update;
    if (connection === "open") console.log(`${BOT_NAME} connected!`);

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      if (statusCode !== DisconnectReason.loggedOut) {
        console.log("Connection closed. Reconnecting...");
        startBot().catch(err => console.error("Reconnect error:", err));
      } else {
        console.log("WhatsApp logged out. Remove the old session and pair again.");
      }
    }
  });

  // ===============================
  // INCOMING MESSAGES / COMMANDS
  // ===============================
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;
        const chat = msg.key.remoteJid;
        if (!chat) continue;
        const sender = msg.key.participant || chat;
        const text = getText(msg);
        if (!text) continue;
        const { command, args } = getCommand(text);

        // Archive only ordinary text in groups where admins enabled it.
        if (chat.endsWith("@g.us") && archive[chat]?.enabled && !command.startsWith(".")) {
          archive[chat].messages.unshift({
            sender,
            text,
            time: new Date().toISOString()
          });
          archive[chat].messages = archive[chat].messages.slice(0, 5);
          saveArchive();
        }

        // .ping
        if (command === ".ping") {
          await sock.sendMessage(chat, { text: `🏓 ${BOT_NAME} is online!\nPong!` }, { quoted: msg });
        }

        // .contact: share the owner's WhatsApp contact link
        if (command === ".contact") {
          await sock.sendMessage(chat, {
            text: `📲 ${BOT_NAME} contact\nWhatsApp: ${OWNER_WHATSAPP_LINK}`
          }, { quoted: msg });
        }

        // .lockgrp: only admins can send messages
        if (command === ".lockgrp") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, { text: "This command works in groups only." });
            continue;
          }
          const admin = await isGroupAdmin(sock, chat, sender);
          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, { text: "Only group admins can use this command." });
            continue;
          }
          await sock.groupSettingUpdate(chat, "announcement");
          await sock.sendMessage(chat, { text: "🔒 Group locked! Only admins can send messages." });
        }

        // .unlockgrp: all members can send messages
        if (command === ".unlockgrp") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, { text: "This command works in groups only." });
            continue;
          }
          const admin = await isGroupAdmin(sock, chat, sender);
          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, { text: "Only group admins can use this command." });
            continue;
          }
          await sock.groupSettingUpdate(chat, "not_announcement");
          await sock.sendMessage(chat, { text: "🔓 Group unlocked! Everyone can send messages." });
        }

        // .pair: owner-only pairing guidance
        if (command === ".pair") {
          if (!isOwner(sender)) {
            await sock.sendMessage(chat, { text: "Only the bot owner can use .pair." });
            continue;
          }
          await sock.sendMessage(chat, {
            text: "📲 CODED BOT pairing\n\nFor first-time linking, open Render Logs and use the pairing code printed there.\n\nOn WhatsApp: Settings > Linked devices > Link a device > Link with phone number.\n\nNever share your pairing code or session files."
          });
        }

        // .archive on / .archive off
        if (command === ".archive") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, { text: "Archive settings work in groups only." });
            continue;
          }
          const admin = await isGroupAdmin(sock, chat, sender);
          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, { text: "Only group admins can change archive settings." });
            continue;
          }
          const mode = args.toLowerCase();
          if (mode === "on") {
            archive[chat] = { enabled: true, messages: archive[chat]?.messages || [] };
            saveArchive();
            await sock.sendMessage(chat, {
              text: "🗂 Text archive enabled. The bot stores up to 5 normal text messages in this group. View-once media is not saved."
            });
          } else if (mode === "off") {
            if (archive[chat]) archive[chat].enabled = false;
            saveArchive();
            await sock.sendMessage(chat, { text: "Text archive disabled." });
          } else {
            await sock.sendMessage(chat, { text: "Use .archive on or .archive off" });
          }
        }

        // .del1 through .del5 retrieve the five archived text slots
        const delMatch = command.match(/^\.del([1-5])$/);
        if (delMatch) {
          const slot = Number(delMatch[1]) - 1;
          const saved = archive[chat]?.messages?.[slot];
          if (!saved) {
            await sock.sendMessage(chat, { text: `No archived message in slot ${delMatch[1]}.` });
            continue;
          }
          await sock.sendMessage(chat, {
            text: `🗂 Archived message ${delMatch[1]}\n\n${saved.text}`
          }, { quoted: msg });
        }

        // .generate <prompt> (owner-only; API usage may cost money)
        if (command === ".generate") {
          if (!isOwner(sender)) {
            await sock.sendMessage(chat, { text: "Only the bot owner can generate images." });
            continue;
          }
          if (!openai) {
            await sock.sendMessage(chat, { text: "Image generation is not configured. Add OPENAI_API_KEY on Render." });
            continue;
          }
          if (!args) {
            await sock.sendMessage(chat, { text: "Example: .generate a luxury black sports car at night" });
            continue;
          }
          await sock.sendMessage(chat, { text: "🎨 CODED BOT is generating your picture..." });
          try {
            const result = await openai.images.generate({
              model: "gpt-image-2.6-flare",
              prompt: args,
              size: "1024x1024"
            });
            const imageBase64 = result.data[0].b64_json;
            const imageBuffer = Buffer.from(imageBase64, "base64");
            await sock.sendMessage(chat, {
              image: imageBuffer,
              caption: `🎨 Generated by ${BOT_NAME}`
            });
          } catch (error) {
            console.error("Image generation error:", error.message);
            await sock.sendMessage(chat, { text: "Image generation failed. Check your API key, API billing, and Render logs." });
          }
        }
      } catch (error) {
        console.error("Message handler error:", error.message);
      }
    }
  });
}

startBot().catch(err => console.error("Bot startup error:", err));
    
