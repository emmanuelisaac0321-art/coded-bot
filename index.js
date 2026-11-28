
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason
} from "@whiskeysockets/baileys";

import OpenAI from "openai";
import fs from "fs";
import path from "path";
import { Boom } from "@hapi/boom";

// ===============================
// CODED BOT SETTINGS
// ===============================

const BOT_NAME = "CODED BOT";

const OWNER_NUMBER = process.env.09018345636 || "";
const OPENAI_API_KEY = process.env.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 || "";

const DATA_DIR = process.env.DATA_DIR || "./data";
const AUTH_DIR = path.join(DATA_DIR, "auth");
const STORE_FILE = path.join(DATA_DIR, "archive.json");

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: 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 })
  : null;

// Create storage folders
fs.mkdirSync(DATA_DIR, { recursive: true });

// ===============================
// MESSAGE ARCHIVE
// ===============================

let archive = {};

try {
  archive = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
} catch {
  archive = {};
}

function saveArchive() {
  fs.writeFileSync(
    STORE_FILE,
    JSON.stringify(archive, null, 2)
  );
}

function isOwner(jid) {
  if (!09018345636) return false;

  const ownerJid = 09018345636 + "https://wa.me/2349018345636";

  return jid?.split(":")[0] === ownerJid;
}

function getText(message) {
  let msg = message?.message;

  if (msg?.ephemeralMessage) {
    msg = msg.ephemeralMessage.message;
  }

  if (msg?.viewOnceMessage) return "";
  if (msg?.viewOnceMessageV2) return "";

  return (
    msg?.conversation ||
    msg?.extendedTextMessage?.text ||
    ""
  ).trim();
}

function getCommand(text) {
  const parts = text.split(" ");
  const command = (parts.shift() || "").toLowerCase();

  return {
    command,
    args: parts.join(" ").trim()
  };
}

// ===============================
// GROUP ADMIN CHECK
// ===============================

async function isGroupAdmin(sock, chat, sender) {
  if (!chat.endsWith("@g.us")) return false;

  const metadata = await sock.groupMetadata(chat);

  const participant = metadata.participants.find(
    p => p.id?.split(":")[0] === sender?.split(":")[0]
  );

  return (
    participant?.admin === "admin" ||
    participant?.admin === "superadmin"
  );
}

// ===============================
// BOT CONNECTION
// ===============================

async function startBot() {
  const { state, saveCreds } =
    await useMultiFileAuthState(AUTH_DIR);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    markOnlineOnConnect: false
  });

  sock.ev.on("creds.update", saveCreds);

  // Pairing code for the owner's WhatsApp
  if (!state.creds.registered && 09018345636) {
    try {
      const code = await sock.requestPairingCode(
        09018345636
      );

      console.log("==============================");
      console.log(CODED-BOT + " PAIRING CODE");
      console.log(code);
      console.log("==============================");
    } catch (error) {
      console.log("Pairing code error:", error.message);
    }
  }

  sock.ev.on("connection.update", update => {
    const { connection, lastDisconnect } = update;

    if (connection === "open") {
      console.log(CODED-BOT + " is connected!");
    }

    if (connection === "close") {
      const statusCode =
        new Boom(lastDisconnect?.error)?.output?.statusCode;

      if (statusCode !== DisconnectReason.loggedOut) {
        console.log("Connection closed. Reconnecting...");
        startBot();
      } else {
        console.log("WhatsApp logged out. Re-pair the bot.");
      }
    }
  });

  // ===============================
  // INCOMING MESSAGES
  // ===============================

  sock.ev.on("messages.upsert", async ({ messages }) => {
    for (const msg of messages) {
      try {
        if (!msg.message) continue;
        if (msg.key.fromMe) continue;

        const chat = msg.key.remoteJid;
        if (!chat) continue;

        const sender =
          msg.key.participant || chat;

        const text = getText(msg);
        if (!text) continue;

        const { command, args } = getCommand(text);

        // ===============================
        // ARCHIVE NORMAL TEXT MESSAGES
        // ===============================

        if (
          chat.endsWith("@g.us") &&
          archive[chat]?.enabled &&
          !command.startsWith(".")
        ) {
          archive[chat].messages.unshift({
            sender,
            text,
            time: new Date().toISOString()
          });

          archive[chat].messages =
            archive[chat].messages.slice(0, 5);

          saveArchive();
        }

        // ===============================
        // .PING
        // ===============================

        if (command === ".ping") {
          await sock.sendMessage(chat, {
            text: "🏓 " + CODED-BOT + " is online!\nPong: " +
              (Date.now() - (msg.messageTimestamp * 1000)) +
              "ms"
          }, { quoted: msg });
        }

        // ===============================
        // .LOCKGRP
        // Only admins can send messages
        // ===============================

        if (command === ".lockgrp") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, {
              text: "This command works in groups only."
            });
            continue;
          }

          const admin = await isGroupAdmin(
            sock, chat, sender
          );

          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, {
              text: "Only group admins can use this command."
            });
            continue;
          }

          await sock.groupSettingUpdate(
            chat,
            "announcement"
          );

          await sock.sendMessage(chat, {
            text: "🔒 Group locked!\nOnly admins can send messages."
          });
        }

        // ===============================
        // .UNLOCKGRP
        // Everyone can send messages
        // ===============================

        if (command === ".unlockgrp") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, {
              text: "This command works in groups only."
            });
            continue;
          }

          const admin = await isGroupAdmin(
            sock, chat, sender
          );

          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, {
              text: "Only group admins can use this command."
            });
            continue;
          }

          await sock.groupSettingUpdate(
            chat,
            "not_announcement"
          );

          await sock.sendMessage(chat, {
            text: "🔓 Group unlocked!\nEveryone can send messages."
          });
        }

        // ===============================
        // .PAIR
        // ===============================

        if (command === ".pair") {
          if (!isOwner(sender)) {
            await sock.sendMessage(chat, {
              text: "Only the bot owner can use .pair."
            });
            continue;
          }

          await sock.sendMessage(chat, {
            text:
              "📲 CODED BOT pairing\n\n" +
              "For first-time linking, open Render Logs " +
              "and use the pairing code printed there.\n\n" +
              "On WhatsApp:\n" +
              "Settings > Linked devices > Link a device > " +
              "Link with phone number.\n\n" +
              "Never share your pairing code or session files."
          });
        }

        // ===============================
        // .ARCHIVE ON / OFF
        // ===============================

        if (command === ".archive") {
          if (!chat.endsWith("@g.us")) {
            await sock.sendMessage(chat, {
              text: "Archive settings work in groups only."
            });
            continue;
          }

          const admin = await isGroupAdmin(
            sock, chat, sender
          );

          if (!admin && !isOwner(sender)) {
            await sock.sendMessage(chat, {
              text: "Only group admins can change archive settings."
            });
            continue;
          }

          const mode = args.toLowerCase();

          if (mode === "on") {
            archive[chat] = {
              enabled: true,
              messages: archive[chat]?.messages || []
            };

            saveArchive();

            await sock.sendMessage(chat, {
              text:
                "🗂 Text archive enabled.\n" +
                "The bot will store up to 5 normal text messages " +
                "in this group. View-once media is not saved."
            });
          } else if (mode === "off") {
            if (archive[chat]) {
              archive[chat].enabled = false;
              saveArchive();
            }

            await sock.sendMessage(chat, {
              text: "Text archive disabled."
            });
          } else {
            await sock.sendMessage(chat, {
              text: "Use .archive on or .archive off"
            });
          }
        }

        // ===============================
        // .DEL1 - .DEL5
        // Retrieve archived text messages
        // ===============================

        const delMatch = command.match(/^\.del([1-5])$/);

        if (delMatch) {
          const slot = Number(delMatch[1]) - 1;
          const saved = archive[chat]?.messages?.[slot];

          if (!saved) {
            await sock.sendMessage(chat, {
              text: "No archived message in slot " +
                delMatch[1] + "."
            });
            continue;
          }

          await sock.sendMessage(chat, {
            text:
              "🗂 Archived message " + delMatch[1] + "\n\n" +
              saved.text
          }, { quoted: msg });
        }

        // ===============================
        // .GENERATE IMAGE
        // ===============================

        if (command === ".generate") {
          if (!isOwner(sender)) {
            await sock.sendMessage(chat, {
              text: "Only the bot owner can generate images."
            });
            continue;
          }

          if (!openai) {
            await sock.sendMessage(chat, {
              text: "Image generation is not configured. Add OPENAI_API_KEY on Render."
            });
            continue;
          }

          if (!args) {
            await sock.sendMessage(chat, {
              text: "Example:\n.generate a luxury black sports car at night"
            });
            continue;
          }

          await sock.sendMessage(chat, {
            text: "🎨 CODED BOT is generating your picture..."
          });

          try {
            const result = await openai.images.generate({
              model: "gpt-image-2.6-flare",
              prompt: args,
              size: "1024x1024"
            });

            const imageBase64 = result.data[0].b64_json;
            const imageBuffer = Buffer.from(
              imageBase64,
              "base64"
            );

            await sock.sendMessage(chat, {
              image: imageBuffer,
              caption: "🎨 Generated by " + CODED-BOT
            });
          } catch (error) {
            console.log("Image error:", error.message);

            await sock.sendMessage(chat, {
              text: "Sorry, image generation failed. Check your API key and API credits."
            });
          }
        }

      } catch (error) {
        console.log("Message error:", error.message);
      }
    }
  });
}

startBot();
    
