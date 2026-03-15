/**
 * Portfolio Chatbot — Express Dev Server
 * Calls Hugging Face Inference API (free tier) server-side.
 * Vite proxies /api/* -> localhost:5000 during local dev.
 */

import { fileURLToPath } from "url";
import { dirname, join } from "path";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

// Resolve .env from project root (one level up from server/)
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: join(__dirname, "..", ".env") });

const app = express();
const PORT = process.env.PORT || 5000;
app.use(cors());
app.use(express.json());

const HF_API_KEY = process.env.HF_API_KEY;
const MODEL = "mistralai/Mistral-7B-Instruct-v0.3";
const API_URL = `https://api-inference.huggingface.co/models/${MODEL}`;

const SYSTEM_PROMPT =
  "You are Ali, a friendly AI assistant on Ahmed Arshad's portfolio website. " +
  "Ahmed Arshad is a Full-Stack Developer specialising in the MERN stack (MongoDB, Express, React, Node.js), React, and Next.js. " +
  "He is available for freelance work. " +
  "Answer questions about Ahmed's skills, projects, and experience. " +
  "Keep replies concise — 2 to 4 sentences. " +
  "If asked something unrelated to Ahmed, politely redirect the conversation back to him.";

app.post("/api/chat", async (req, res) => {
  const { message, history } = req.body || {};
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }
  if (!HF_API_KEY) {
    return res.status(500).json({ error: "Server misconfiguration: missing HF_API_KEY." });
  }

  try {
    // Build prompt in Mistral instruct format
    let prompt = `<s>[INST] ${SYSTEM_PROMPT}\n\n`;

    // Add conversation history
    if (history && history.length > 0) {
      for (const m of history) {
        if (m.role === "user") {
          prompt += `${m.text} [/INST] `;
        } else {
          prompt += `${m.text} </s><s>[INST] `;
        }
      }
    }

    // Add the current message
    prompt += `${message.trim()} [/INST]`;

    const apiRes = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${HF_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          max_new_tokens: 300,
          temperature: 0.7,
          return_full_text: false,
        },
      }),
    });

    if (!apiRes.ok) {
      const errText = await apiRes.text();
      console.error("HF API error:", apiRes.status, errText.slice(0, 300));

      if (apiRes.status === 429) {
        return res.status(429).json({ error: "Too many requests — please wait a moment and try again." });
      }
      if (apiRes.status === 503) {
        return res.status(503).json({ error: "Model is loading, please try again in a few seconds." });
      }
      return res.status(500).json({ error: "AI service error: " + apiRes.status });
    }

    const data = await apiRes.json();
    let reply = "";

    // HF Inference API returns an array: [{ generated_text: "..." }]
    if (Array.isArray(data) && data[0]?.generated_text) {
      reply = data[0].generated_text.trim();
    }

    if (!reply) {
      console.error("Unexpected response:", JSON.stringify(data).slice(0, 300));
      return res.status(500).json({ error: "Unexpected response from AI." });
    }

    return res.json({ reply });
  } catch (err) {
    console.error("Server chat error:", err);
    return res.status(500).json({ error: "Failed to reach AI service. Please try again." });
  }
});

app.get("/api/health", (_req, res) =>
  res.json({ status: "OK", engine: MODEL })
);

app.listen(PORT, () => {
  console.log(`Chatbot server (HF Mistral) running on http://localhost:${PORT}`);
  console.log(`HF_API_KEY loaded: ${HF_API_KEY ? "Yes (" + HF_API_KEY.slice(0, 8) + "...)" : "NO — check .env"}`);
});
