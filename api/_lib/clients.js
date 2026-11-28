import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";

const LOCAL_VAULT_DIR = "C:\\Users\\User\\AppData\\Roaming\\OpenBot\\agent-api-keys\\.vault";
const DEFAULT_SUPABASE_URL = "https://dwgmiyidssslnacfeghm.supabase.co";

export function readConfig(name, fallback = "") {
  if (process.env[name]) return String(process.env[name]).trim();
  try {
    const vaultFile = path.join(LOCAL_VAULT_DIR, name);
    if (fs.existsSync(vaultFile)) {
      return fs.readFileSync(vaultFile, "utf8").trim();
    }
  } catch {
    // Ignore local vault lookup errors in cloud environments
  }
  return fallback;
}

export function verifyPin(req, res) {
  const expected = readConfig("APP_PIN");
  const provided = String(req.headers["x-app-pin"] || "");

  if (!expected) {
    res.status(500).json({ error: "Server missing APP_PIN environment variable." });
    return false;
  }

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!valid) {
    res.status(401).json({ error: "Invalid PIN." });
    return false;
  }
  return true;
}

export function getSupabase() {
  return createClient(
    readConfig("SUPABASE_URL", DEFAULT_SUPABASE_URL),
    readConfig("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false } }
  );
}

export function getGenAI() {
  return new GoogleGenAI({ apiKey: readConfig("GEMINI_API_KEY") });
}

export async function embedText(ai, text) {
  const clean = String(text || "").trim();
  if (!clean) return null;
  try {
    const resp = await ai.models.embedContent({
      model: "gemini-embedding-001",
      contents: clean,
      config: { outputDimensionality: 768 }
    });
    const values = resp?.embeddings?.[0]?.values || resp?.embedding?.values || null;
    return values;
  } catch (err) {
    console.error("Embedding error:", err?.message || err);
    return null;
  }
}
