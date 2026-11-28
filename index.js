
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason
} from "@whiskeysockets/baileys";

import OpenAI from "openai";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";

// =================================
// CODED BOT SETTINGS
// =================================

const BOT_NAME = "CODED BOT";

const OWNER_NUMBER = (
  process.env.OWNER_NUMBER || "2349018345636"
).replace(/\D/g, "");

const DATA_DIR = process.env.DATA_DIR || "/tmp/codedbot";

const AUTH_DIR = path.join(DATA_DIR, "auth-new");

const ARCHIVE_FILE = path.join(DATA_DIR, "archive.json");

const MODE_FILE = path.join(DATA_DIR, "botmode.json");

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: OPENAI_API_KEY })
  : null;

// =================================
// CREATE DATA FOLDER
// =================================

try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(AUTH_DIR, { recursive: true });

  console.log("Data folders ready.");
} catch (error) {
  console.error("DATA FOLDER ERROR:", error.message);
  throw error;
}

// =================================
// BOT MODE
// =================================

let botMode = "public";

function saveBotMode() {
  try {
    fs.writeFileSync(
      MODE_FILE,
      JSON.stringify({ mode: botMode }, null, 2)
    );

    console.log("Bot mode saved:", botMode);
  } catch (error) {
    console.error("Failed to save bot mode:", error.message);
  }
}

function loadBotMode() {
  try {
    if (fs.existsSync(MODE_FILE)) {
      const data = JSON.parse(
        fs.readFileSync(MODE_FILE, "utf8")
      );

      if (
        data.mode === "public" ||
        data.mode === "private"
      ) {
        botMode = data.mode;
      }
    }
  } catch (error) {
    console.error("Failed to load bot mode:", error.message);
  }

  console.log("Current bot mode:", botMode);
}

loadBotMode();

// =================================
// RENDER WEB SERVER
// =================================

const server = http.createServer((req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/plain"
  });

  res.end(`${BOT_NAME} is running!`);
});

server.listen(process.env.PORT || 3000, "0.0.0.0", () => {
  console.log(`${BOT_NAME} web server started.`);
});

// =================================
// MESSAGE ARCHIVE
// =================================

let archive = {};

try {
  if (fs.existsSync(ARCHIVE_FILE)) {
    archive = JSON.parse(
      fs.readFileSync(ARCHIVE_FILE, "utf8")
    );
  }
} catch (error) {
  console.error("Archive loading error:", error.message);
  archive = {};
}

function saveArchive() {
  try {
    fs.writeFileSync(
      ARCHIVE_FILE,
      JSON.stringify(archive, null, 2)
    );
  } catch (error) {
    console.error("Archive saving error:", error.message);
  }
}

// =================================
// OWNER CHECK
// =================================

function cleanNumber(jid) {
  if (!jid) return "";

  return String(jid)
    .split("@")[0]
    .split(":")[0]
    .replace(/\D/g, "");
}

function isOwner(jid) {
  return cleanNumber(jid) === OWNER_NUMBER;
}

// =================================
// MESSAGE TEXT
// =================================

function getText(message) {
  let msg = message?.message;

  if (msg?.ephemeralMessage) {
    msg = msg.ephemeralMessage.message;
  }

  // Do not process view-once media
  if (
    msg?.viewOnceMessage ||
    msg?.viewOnceMessageV2 ||
    msg?.viewOnceMessageV2Extension
  ) {
    return "";
  }

  return (
    msg?.conversation ||
    msg?.extendedTextMessage?.text ||
    ""
  ).trim();
}

function getCommand(text) {
  const parts = text.split(/\s+/);

  return {
    command: (parts.shift() || "").toLowerCase(),
    args: parts.join(" ").trim()
  };
}

// =================================
// GROUP ADMIN CHECK
// =================================

async function isGroupAdmin(sock, chat, sender) {
  if (!chat.endsWith("@g.us")) {
    return false;
  }

  const metadata = await sock.groupMetadata(chat);

  const senderNumber = cleanNumber(sender);

  const participant = metadata.participants.find(
    p => cleanNumber(p.id) === senderNumber
  );

  return (
    participant?.admin === "admin" ||
    participant?.admin === "superadmin"
  );
}

// =================================
// WHATSAPP CONNECTION
// =================================

let reconnecting = false;

async function startBot() {
  const { state, saveCreds } =
    await useMultiFileAuthState(AUTH_DIR);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    browser: ["Ubuntu", "Chrome", "20.0.04"],
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 30000
  });

  sock.ev.on("creds.update", saveCreds);

  // =================================
  // PAIRING CODE
  // =================================

  if (!state.creds.registered) {
    console.log("WhatsApp account is not paired yet.");

    try {
      await new Promise(resolve =>
        setTimeout(resolve, 5000)
      );

      const code = await sock.requestPairingCode(
        OWNER_NUMBER
      );

      console.log("");
      console.log("==============================");
      console.log(`${BOT_NAME} PAIRING CODE`);
      console.log(code);
      console.log("==============================");
      console.log("");

      console.log(
        "Enter this code on your own WhatsApp."
      );
    } catch (error) {
      console.error(
        "PAIRING ERROR:",
        error.message
      );
    }
  } else {
    console.log("Saved WhatsApp session found.");
    console.log("Trying to connect using saved session...");
  }

  // =================================
  // CONNECTION STATUS
  // =================================

  sock.ev.on("connection.update", async update => {
    const { connection, lastDisconnect } = update;

    if (connection === "open") {
      reconnecting = false;

      console.log("");
      console.log("==============================");
      console.log(`${BOT_NAME} CONNECTED!`);
      console.log("==============================");
      console.log("");
    }

    if (connection === "close") {
      const statusCode =
        lastDisconnect?.error?.output?.statusCode;

      console.log(
        "WhatsApp connection closed:",
        statusCode
      );

      if (statusCode === DisconnectReason.loggedOut) {
        console.log("WhatsApp session logged out.");
        console.log("You need to pair the account again.");
        return;
      }

      if (!reconnecting) {
        reconnecting = true;

        console.log("Reconnecting in 5 seconds...");

        setTimeout(() => {
          reconnecting = false;

          startBot().catch(error => {
            console.error(
              "Reconnect failed:",
              error.message
            );
          });
        }, 5000);
      }
    }
  });

  // =================================
  // INCOMING MESSAGES
  // =================================

  sock.ev.on(
    "messages.upsert",
    async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        try {
          if (!msg.message) continue;

          const chat = msg.key.remoteJid;

          if (!chat) continue;

          const text = getText(msg);

          if (!text) continue;

          // Ignore non-command messages sent by the bot itself
          if (
            msg.key.fromMe &&
            !text.trim().startsWith(".")
          ) {
            continue;
          }

          const sender = msg.key.fromMe
            ? OWNER_NUMBER
            : (msg.key.participant || chat);

          const { command, args } = getCommand(text);

          // =================================
          // PUBLIC / PRIVATE MODE COMMANDS
          // =================================

          // Accept both .public and public
          // Accept both .private and private

          const modeCommand = command.replace(/^\./, "");

          if (
            modeCommand === "private" ||
            modeCommand === "public"
          ) {
            if (!msg.key.fromMe && !isOwner(sender)) {
              await sock.sendMessage(
                chat,
                {
                  text:
                    "Only the bot owner can change bot mode."
                },
                { quoted: msg }
              );

              continue;
            }

            botMode = modeCommand;

            saveBotMode();

            await sock.sendMessage(
              chat,
              {
                text:
                  botMode === "private"
                    ? "🔒 CODED BOT is now PRIVATE. Only the owner can use commands."
                    : "🌐 CODED BOT is now PUBLIC. Everyone can use commands."
              },
              { quoted: msg }
            );

            continue;
          }

          // =================================
          // PRIVATE MODE RESTRICTION
          // =================================

          const owner =
            msg.key.fromMe || isOwner(sender);

          if (botMode === "private" && !owner) {
            continue;
          }

          // =================================
          // ARCHIVE TEXT MESSAGES
          // =================================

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

          // =================================
          // .PING
          // =================================

          if (command === ".ping") {
            await sock.sendMessage(
              chat,
              {
                text: `${BOT_NAME} is online!\n🏓 Pong!`
              },
              { quoted: msg }
            );

            continue;
          }

          // =================================
          // .LOCKGRP
          // =================================

          if (command === ".lockgrp") {
            if (!chat.endsWith("@g.us")) {
              await sock.sendMessage(chat, {
                text: "This command works in groups only."
              });

              continue;
            }

            const admin = await isGroupAdmin(
              sock,
              chat,
              sender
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
              text:
                "🔒 Group locked!\n" +
                "Only admins can send messages."
            });

            continue;
          }

          // =================================
          // .UNLOCKGRP
          // =================================

          if (command === ".unlockgrp") {
            if (!chat.endsWith("@g.us")) {
              await sock.sendMessage(chat, {
                text: "This command works in groups only."
              });

              continue;
            }

            const admin = await isGroupAdmin(
              sock,
              chat,
              sender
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
              text:
                "🔓 Group unlocked!\n" +
                "Everyone can send messages."
            });

            continue;
          }

          // =================================
          // .PAIR
          // =================================

          if (command === ".pair") {
            if (!isOwner(sender)) {
              await sock.sendMessage(chat, {
                text: "Only the bot owner can use .pair."
              });

              continue;
            }

            await sock.sendMessage(chat, {
              text:
                "📲 CODED BOT PAIRING\n\n" +
                "Check your Render Logs for the pairing code.\n\n" +
                "WhatsApp > Settings > Linked devices > " +
                "Link a device > Link with phone number.\n\n" +
                "Never share your pairing code."
            });

            continue;
          }

          // =================================
          // .ARCHIVE ON / OFF
          // =================================

          if (command === ".archive") {
            if (!chat.endsWith("@g.us")) {
              await sock.sendMessage(chat, {
                text: "Archive works in groups only."
              });

              continue;
            }

            const admin = await isGroupAdmin(
              sock,
              chat,
              sender
            );

            if (!admin && !isOwner(sender)) {
              await sock.sendMessage(chat, {
                text: "Only admins can change archive settings."
              });

              continue;
            }

            if (args.toLowerCase() === "on") {
              archive[chat] = {
                enabled: true,
                messages: archive[chat]?.messages || []
              };

              saveArchive();

              await sock.sendMessage(chat, {
                text:
                  "🗂 Text archive enabled.\n" +
                  "Up to 5 ordinary text messages will be stored."
              });
            } else if (args.toLowerCase() === "off") {
              if (archive[chat]) {
                archive[chat].enabled = false;
              }

              saveArchive();

              await sock.sendMessage(chat, {
                text: "Text archive disabled."
              });
            } else {
              await sock.sendMessage(chat, {
                text: "Use .archive on or .archive off"
              });
            }

            continue;
          }

          // =================================
          // .DEL1 TO .DEL5
          // =================================

          const delMatch = command.match(
            /^\.del([1-5])$/
          );

          if (delMatch) {
            const slot = Number(delMatch[1]) - 1;

            const saved =
              archive[chat]?.messages?.[slot];

            if (!saved) {
              await sock.sendMessage(chat, {
                text:
                  "No archived message in slot " +
                  delMatch[1] + "."
              });

              continue;
            }

            await sock.sendMessage(chat, {
              text:
                "🗂 Archived message " +
                delMatch[1] + "\n\n" +
                saved.text
            });

            continue;
          }

          // =================================
          // .GENERATE
          // =================================

          if (command === ".generate") {
            if (!isOwner(sender)) {
              await sock.sendMessage(chat, {
                text: "Only the bot owner can generate images."
              });

              continue;
            }

            if (!openai) {
              await sock.sendMessage(chat, {
                text:
                  "Image generation is not configured.\n" +
                  "Add OPENAI_API_KEY to Render."
              });

              continue;
            }

            if (!args) {
              await sock.sendMessage(chat, {
                text:
                  "Example:\n" +
                  ".generate a black luxury car at night"
              });

              continue;
            }

            await sock.sendMessage(chat, {
              text: "🎨 Generating your picture..."
            });

            try {
              const result = await openai.images.generate({
                model: "gpt-image-1",
                prompt: args,
                size: "1024x1024"
              });

              const imageBase64 =
                result.data[0].b64_json;

              const imageBuffer = Buffer.from(
                imageBase64,
                "base64"
              );

              await sock.sendMessage(chat, {
                image: imageBuffer,
                caption: "🎨 Generated by CODED BOT"
              });
            } catch (error) {
              console.error(
                "Image generation error:",
                error.message
              );

              await sock.sendMessage(chat, {
                text:
                  "Image generation failed.\n" +
                  "Check your OpenAI API key and billing."
              });
            }

            continue;
          }

        } catch (error) {
          console.error(
            "Message error:",
            error.message
          );
        }
      }
    }
  );
}

// =================================
// START CODED BOT
// =================================

startBot().catch(error => {
  console.error(
    "CODED BOT startup error:",
    error.message
  );
});
          
