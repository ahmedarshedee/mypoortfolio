// Writes both server/index.js and api/chat.js with Mistral-7B-Instruct-v0.2
// Uses the [INST] prompt format for Mistral
const fs = require('fs');
const path = require('path');

const HF_MODEL = "mistralai/Mistral-7B-Instruct-v0.2";
const HF_URL = "https://api-inference.huggingface.co/models/" + HF_MODEL;
const HF_KEY = "";

const SYSTEM_PROMPT =
  "You are Ali, a friendly AI assistant on Ahmed Arshad portfolio website. " +
  "Ahmed Arshad is a Full-Stack Developer in the MERN stack (MongoDB, Express, React, Node.js), React, and Next.js. " +
  "He is available for freelance work. " +
  "Answer questions about Ahmed skills, projects, and experience. " +
  "Keep replies to 2-4 sentences. If asked something unrelated, politely redirect.";

const MAX_HISTORY = 3;

// Mistral [INST] format builder
// <s>[INST] {system + first user msg} [/INST] {assistant} </s> <s>[INST] {user} [/INST] ...
function buildMistralPrompt(history, userMessage) {
  // combine system prompt into first user turn
  const sysPrefix = "<<SYS>>\n" + SYSTEM_PROMPT + "\n<</SYS>>\n\n";

  const trimmed = (history || []).slice(-(MAX_HISTORY * 2));

  let isSys = true;      // inject system on the very first user turn
  let prompt = "<s>";

  // if no history, start fresh with system + current message
  if (trimmed.length === 0) {
    prompt += "[INST] " + sysPrefix + userMessage.trim() + " [/INST]";
    return prompt;
  }

  for (let i = 0; i < trimmed.length; i++) {
    const m = trimmed[i];
    if (m.role === "user") {
      const prefix = isSys ? sysPrefix : "";
      isSys = false;
      prompt += "[INST] " + prefix + m.text.trim() + " [/INST]";
    } else {
      prompt += " " + m.text.trim() + " </s><s>";
    }
  }
  // tack on current user message
  prompt += "[INST] " + userMessage.trim() + " [/INST]";
  return prompt;
}

// parse a Mistral response — strip everything before last [/INST]
function parseReply(raw) {
  const marker = "[/INST]";
  const last = raw.lastIndexOf(marker);
  let text = last !== -1 ? raw.slice(last + marker.length) : raw;
  // remove trailing cruft
  text = text.replace(/<\/s>/g, "").replace(/\[INST\].*/s, "").trim();
  return text || "I am not sure — ask me something else about Ahmed!";
}

// ── server/index.js ───────────────────────────────────────────────────────────
const serverCode = `/**
 * Portfolio Chatbot — Express Dev Server
 * Calls HuggingFace (Mistral-7B-Instruct-v0.2) server-side — no CORS.
 * Vite proxies /api/* -> localhost:5000 during local dev.
 */

import express from "express";
import cors from "cors";

const app = express();
const PORT = process.env.PORT || 5000;
app.use(cors());
app.use(express.json());

const HF_API_KEY = ${JSON.stringify(HF_KEY)};
const HF_API_URL = ${JSON.stringify(HF_URL)};

const SYSTEM_PROMPT = ${JSON.stringify(SYSTEM_PROMPT)};
const MAX_HISTORY = ${MAX_HISTORY};

function buildPrompt(history, userMessage) {
  const sysPrefix = "<<SYS>>\\n" + SYSTEM_PROMPT + "\\n<</SYS>>\\n\\n";
  const trimmed = (history || []).slice(-(MAX_HISTORY * 2));
  let isSys = true;
  let prompt = "<s>";
  if (trimmed.length === 0) {
    prompt += "[INST] " + sysPrefix + userMessage.trim() + " [/INST]";
    return prompt;
  }
  for (const m of trimmed) {
    if (m.role === "user") {
      const prefix = isSys ? sysPrefix : "";
      isSys = false;
      prompt += "[INST] " + prefix + m.text.trim() + " [/INST]";
    } else {
      prompt += " " + m.text.trim() + " </s><s>";
    }
  }
  prompt += "[INST] " + userMessage.trim() + " [/INST]";
  return prompt;
}

function parseReply(raw) {
  const marker = "[/INST]";
  const last = raw.lastIndexOf(marker);
  let text = last !== -1 ? raw.slice(last + marker.length) : raw;
  text = text.replace(/<\\/s>/g, "").replace(/\\[INST\\][\\s\\S]*/g, "").trim();
  return text || "I'm not sure — please ask something about Ahmed!";
}

app.post("/api/chat", async (req, res) => {
  const { message, history } = req.body || {};
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }
  const prompt = buildPrompt(history, message);
  try {
    const hfRes = await fetch(HF_API_URL, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + HF_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          max_new_tokens: 220,
          temperature: 0.7,
          top_p: 0.9,
          repetition_penalty: 1.1,
          return_full_text: true,
        },
        options: { wait_for_model: true, use_cache: true },
      }),
    });
    if (!hfRes.ok) {
      const t = await hfRes.text();
      console.error("HF error", hfRes.status, t.slice(0, 200));
      if (hfRes.status === 503) {
        return res.status(503).json({ error: "AI model warming up, please retry in 30 seconds." });
      }
      return res.status(500).json({ error: "AI service error: " + hfRes.status });
    }
    const data = await hfRes.json();
    if (Array.isArray(data) && data[0] && data[0].generated_text) {
      const reply = parseReply(data[0].generated_text);
      return res.json({ reply });
    }
    return res.status(500).json({ error: "Unexpected response from AI." });
  } catch (err) {
    console.error("Server chat error:", err);
    return res.status(500).json({ error: "Failed to reach AI service. Please try again." });
  }
});

app.get("/api/health", (_req, res) => res.json({ status: "OK" }));

app.listen(PORT, () => {
  console.log("Chatbot server running on http://localhost:" + PORT);
});
`;

// ── api/chat.js (Vercel serverless) ──────────────────────────────────────────
const apiCode = `/**
 * Vercel Serverless Function — /api/chat
 * Proxies HuggingFace (Mistral-7B-Instruct-v0.2) calls server-side.
 */

const HF_API_KEY = ${JSON.stringify(HF_KEY)};
const HF_API_URL = ${JSON.stringify(HF_URL)};

const SYSTEM_PROMPT = ${JSON.stringify(SYSTEM_PROMPT)};
const MAX_HISTORY = ${MAX_HISTORY};

function buildPrompt(history, userMessage) {
  const sysPrefix = "<<SYS>>\\n" + SYSTEM_PROMPT + "\\n<</SYS>>\\n\\n";
  const trimmed = (history || []).slice(-(MAX_HISTORY * 2));
  let isSys = true;
  let prompt = "<s>";
  if (trimmed.length === 0) {
    prompt += "[INST] " + sysPrefix + userMessage.trim() + " [/INST]";
    return prompt;
  }
  for (const m of trimmed) {
    if (m.role === "user") {
      const prefix = isSys ? sysPrefix : "";
      isSys = false;
      prompt += "[INST] " + prefix + m.text.trim() + " [/INST]";
    } else {
      prompt += " " + m.text.trim() + " </s><s>";
    }
  }
  prompt += "[INST] " + userMessage.trim() + " [/INST]";
  return prompt;
}

function parseReply(raw) {
  const marker = "[/INST]";
  const last = raw.lastIndexOf(marker);
  let text = last !== -1 ? raw.slice(last + marker.length) : raw;
  text = text.replace(/<\\/s>/g, "").replace(/\\[INST\\][\\s\\S]*/g, "").trim();
  return text || "I'm not sure — please ask something about Ahmed!";
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { message, history } = req.body || {};
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }

  const prompt = buildPrompt(history, message);

  try {
    const hfRes = await fetch(HF_API_URL, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + HF_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          max_new_tokens: 220,
          temperature: 0.7,
          top_p: 0.9,
          repetition_penalty: 1.1,
          return_full_text: true,
        },
        options: { wait_for_model: true, use_cache: true },
      }),
    });
    if (!hfRes.ok) {
      const t = await hfRes.text();
      if (hfRes.status === 503) {
        return res.status(503).json({ error: "AI model warming up, please retry in 30 seconds." });
      }
      return res.status(500).json({ error: "AI service error: " + hfRes.status });
    }
    const data = await hfRes.json();
    if (Array.isArray(data) && data[0] && data[0].generated_text) {
      return res.json({ reply: parseReply(data[0].generated_text) });
    }
    return res.status(500).json({ error: "Unexpected response from AI." });
  } catch (err) {
    console.error("Serverless chat error:", err);
    return res.status(500).json({ error: "Failed to reach AI service. Please try again." });
  }
}
`;

fs.writeFileSync(path.join(__dirname, 'server', 'index.js'), serverCode, 'utf8');
console.log('server/index.js written, bytes:', serverCode.length);

fs.writeFileSync(path.join(__dirname, 'api', 'chat.js'), apiCode, 'utf8');
console.log('api/chat.js written, bytes:', apiCode.length);
