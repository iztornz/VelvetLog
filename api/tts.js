import { verifyPin, getSupabase } from "./_lib/clients.js";

/**
 * สกัดเฉพาะ "บทสนทนาที่ตัวละครพูดออกมา" (Spoken Dialogue Only)
 * - ตัดบทบรรยายใน *...* และ (...) ออกทั้งหมด
 * - หากมีข้อความในเครื่องหมายคำพูด "..." หรือ “...” จะดึงเฉพาะข้อความในเครื่องหมายคำพูดมาอ่านเท่านั้น
 *   โดยตัดเนื้อหาบรรยายกิริยา/ฉาก/ความคิดนอกเครื่องหมายคำพูดทิ้ง 100%
 */
export function extractSpokenDialogue(rawContent) {
  const raw = String(rawContent || "").trim();
  if (!raw) return "";

  const withoutStage = raw
    .replace(/\*[^*]*\*/g, "\n")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1");

  const quotedSegments = [];
  const quoteRegex = /["“]([^"”]+)["”]/g;
  let match;
  while ((match = quoteRegex.exec(withoutStage)) !== null) {
    const seg = match[1].trim();
    if (seg) quotedSegments.push(seg);
  }

  let candidate = "";
  if (quotedSegments.length > 0) {
    const fullSentences = quotedSegments.filter(
      (s) => s.length > 10 || /(?:[!?.~]|ค่ะ|คะ|นะ|จ๊ะ|เลย|เหรอ|ไหม|ไง|สิ|อื้ม|อืม|โอ๊ย|ฮ่า)/.test(s)
    );
    candidate = (fullSentences.length > 0 ? fullSentences : quotedSegments).join(" ");
  } else {
    const lines = withoutStage
      .split(/\r?\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const spokenLines = lines.filter(
      (line) =>
        !/^(ฉัน|เธอ|เขา|ริน|เม)(พยักหน้า|ชะงัก|หันไป|ยกมือ|ยิ้ม|หัวเราะ|มอง|เดิน|ค่อยๆ|สูดลมหายใจ|ก้มหน้า|เงยหน้า|ขยับ|ซบ|กอด|จูบ|สัมผัส)/.test(
          line
        )
    );
    candidate = (spokenLines.length ? spokenLines : lines).join(" ");
  }

  return (
    candidate
      .replace(/['’]/g, "")
      .replace(/(.)\1{2,}/g, "$1$1")
      .replace(/\s+/g, " ")
      .trim() || raw.replace(/(.)\1{2,}/g, "$1$1").slice(0, 300)
  );
}

/**
 * เอนจินเสียงพากย์หญิงภาษาไทยฟรี 100% (Free Thai Neural Female TTS • ฿0.00 / Unlimited Quota)
 * ไม่เสียค่าใช้จ่ายและไม่หักโควต้า Gemini API
 */
async function synthesizeFreeThaiMp3(spokenText) {
  const words = spokenText.split(/\s+/).filter(Boolean);
  const chunks = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length > 170) {
      if (current) chunks.push(current.trim());
      current = w;
    } else {
      current = (current + " " + w).trim();
    }
  }
  if (current) chunks.push(current.trim());
  if (!chunks.length) chunks.push(spokenText.slice(0, 170));

  const buffers = [];
  for (const chunk of chunks) {
    const url =
      "https://translate.google.com/translate_tts?ie=UTF-8&tl=th&client=tw-ob&q=" +
      encodeURIComponent(chunk);
    const resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }
    });
    if (!resp.ok) throw new Error(`Free Thai TTS HTTP ${resp.status}`);
    buffers.push(Buffer.from(await resp.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!verifyPin(req, res)) return;

  const { message_id, force } = req.body || {};
  if (!message_id) return res.status(400).json({ error: "message_id is required." });

  const supabase = getSupabase();

  try {
    // 1. ตรวจสอบ Cache ก่อน — หากเคยสร้างเสียงแล้วคืน URL ทันที (ต้นทุน 0.00 THB)
    const { data: msg, error: mErr } = await supabase
      .from("messages")
      .select("id, content, audio_url, mood_tag")
      .eq("id", message_id)
      .single();
    if (mErr || !msg) return res.status(404).json({ error: "Message not found." });

    if (msg.audio_url && !force) {
      return res.status(200).json({ audio_url: msg.audio_url, cached: true, cost: "฿0.00 (Cached)" });
    }

    const spokenText = extractSpokenDialogue(msg.content);

    // 2. ใช้ Free Thai Neural Female TTS (ฟรี 100% ไม่เสียเครดิต AI Studio)
    const finalBuffer = await synthesizeFreeThaiMp3(spokenText);
    const storagePath = `voice/${msg.id}.mp3`;

    // 3. อัปโหลดแคชลง Supabase Storage และผูกกับ Message ID ถาวร
    const { error: upErr } = await supabase.storage
      .from("tts-cache")
      .upload(storagePath, finalBuffer, { contentType: "audio/mpeg", upsert: true });
    if (upErr) throw upErr;

    const { data: pub } = supabase.storage.from("tts-cache").getPublicUrl(storagePath);
    const audioUrl = `${pub.publicUrl}?v=${Date.now()}`;

    await supabase
      .from("messages")
      .update({ audio_url: audioUrl })
      .eq("id", msg.id);

    return res.status(200).json({
      audio_url: audioUrl,
      spoken_text: spokenText,
      cached: false,
      engine: "Free Thai Neural TTS (฿0.00)"
    });
  } catch (err) {
    console.error("tts API error:", err);
    return res.status(500).json({ error: err.message || "TTS generation failed." });
  }
}
