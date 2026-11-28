import { verifyPin, getSupabase, getGenAI } from "./_lib/clients.js";

function pcmToWav(pcmBuffer, sampleRate = 24000, channels = 1, bitDepth = 16) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

/**
 * สกัดเฉพาะ "บทสนทนาที่ตัวละครพูดออกมา" (Spoken Dialogue Only)
 * - ตัดบทบรรยายใน *...* และ (...) ออกทั้งหมด
 * - หากมีข้อความในเครื่องหมายคำพูด "..." หรือ “...” จะดึงเฉพาะข้อความในเครื่องหมายคำพูดมาอ่านเท่านั้น
 *   โดยตัดเนื้อหาบรรยายกิริยา/ฉาก/ความคิดนอกเครื่องหมายคำพูดทิ้ง 100%
 * - ลดตัวอักษรที่ลากยาวเกินจริง (เช่น "โอ๊ยยยยยยยย" -> "โอ๊ยย") เพื่อให้อ่านออกเสียงเป็นธรรมชาติ
 */
export function extractSpokenDialogue(rawContent) {
  const raw = String(rawContent || "").trim();
  if (!raw) return "";

  // 1. ตัดบล็อกบรรยาย *...* และวงเล็บ (...) ออกก่อน
  const withoutStage = raw
    .replace(/\*[^*]*\*/g, "\n")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1");

  // 2. ค้นหาประโยคคำพูดในเครื่องหมายคำพูด "..." หรือ “...”
  const quotedSegments = [];
  const quoteRegex = /["“]([^"”]+)["”]/g;
  let match;
  while ((match = quoteRegex.exec(withoutStage)) !== null) {
    const seg = match[1].trim();
    if (seg) quotedSegments.push(seg);
  }

  let candidate = "";
  if (quotedSegments.length > 0) {
    // กรองคำเรียกชื่อสั้นๆ ที่ถูกครอบเครื่องหมายคำพูดในย่อหน้าบรรยายออก (เช่น ในฐานะ "แม่เม") หากมีประโยคบทพูดจริงอยู่แล้ว
    const fullSentences = quotedSegments.filter(
      (s) => s.length > 10 || /(?:[!?.~]|ค่ะ|คะ|นะ|จ๊ะ|เลย|เหรอ|ไหม|ไง|สิ|อื้ม|อืม|โอ๊ย|ฮ่า)/.test(s)
    );
    candidate = (fullSentences.length > 0 ? fullSentences : quotedSegments).join(" ");
  } else {
    // กรณีข้อความสั้นที่ไม่ได้ใส่เครื่องหมายคำพูด ให้กรองย่อหน้าบรรยายกิริยาออก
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

  // 3. ทำความสะอาดเครื่องหมายและลดตัวอักษรลากยาวเกิน 2 ตัวติดกัน
  return (
    candidate
      .replace(/['’]/g, "")
      .replace(/(.)\1{2,}/g, "$1$1")
      .replace(/\s+/g, " ")
      .trim() || raw.replace(/(.)\1{2,}/g, "$1$1").slice(0, 300)
  );
}

/**
 * ระบบสำรองสังเคราะห์เสียงภาษาไทย (Thai Female TTS Fallback)
 * ทำงานอัตโนมัติเมื่อ Gemini TTS ติดโควตาหรือเครดิตหมด (HTTP 402/429)
 */
async function synthesizeFallbackThaiMp3(spokenText) {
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
    if (!resp.ok) throw new Error(`Fallback TTS HTTP ${resp.status}`);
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
  const ai = getGenAI();

  try {
    // 1. ตรวจสอบ Cache ก่อน — หากเคยสร้างเสียงแล้วคืน URL ทันที (ยกเว้นสั่ง force)
    const { data: msg, error: mErr } = await supabase
      .from("messages")
      .select("id, content, audio_url, mood_tag, characters(voice_name)")
      .eq("id", message_id)
      .single();
    if (mErr || !msg) return res.status(404).json({ error: "Message not found." });

    if (msg.audio_url && !force) {
      return res.status(200).json({ audio_url: msg.audio_url, cached: true });
    }

    const voiceName = msg.characters?.voice_name || "Aoede";
    const spokenText = extractSpokenDialogue(msg.content);

    let finalBuffer = null;
    let ext = "wav";
    let contentType = "audio/wav";

    // 2. เรียก Gemini 3.8 Flash Lite TTS อ่านเฉพาะบทพูดล้วนๆ โดยไม่อ่าน details
    try {
      const ttsResp = await ai.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: spokenText,
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName }
            }
          }
        }
      });

      const audioPart =
        ttsResp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData ||
        ttsResp.output_audio;
      if (!audioPart?.data) {
        throw new Error("TTS model returned no audio data.");
      }

      const rawBuffer = Buffer.isBuffer(audioPart.data)
        ? audioPart.data
        : Buffer.from(audioPart.data, "base64");
      const mime = String(audioPart.mimeType || audioPart.mime_type || "audio/pcm").toLowerCase();
      const isPcm = mime.includes("pcm") || mime.includes("l16");
      finalBuffer = isPcm ? pcmToWav(rawBuffer, 24000) : rawBuffer;
      ext = isPcm || mime.includes("wav") ? "wav" : "mp3";
      contentType = ext === "wav" ? "audio/wav" : "audio/mpeg";
    } catch (geminiTtsErr) {
      console.warn("Gemini TTS unavailable, using Thai female TTS fallback:", geminiTtsErr?.message);
      finalBuffer = await synthesizeFallbackThaiMp3(spokenText);
      ext = "mp3";
      contentType = "audio/mpeg";
    }

    const storagePath = `voice/${msg.id}.${ext}`;

    // 3. อัปโหลดแคชลง Supabase Storage และผูกกับ Message ID ถาวร
    const { error: upErr } = await supabase.storage
      .from("tts-cache")
      .upload(storagePath, finalBuffer, { contentType, upsert: true });
    if (upErr) throw upErr;

    const { data: pub } = supabase.storage.from("tts-cache").getPublicUrl(storagePath);
    const audioUrl = `${pub.publicUrl}?v=${Date.now()}`;

    await supabase
      .from("messages")
      .update({ audio_url: audioUrl })
      .eq("id", msg.id);

    return res.status(200).json({ audio_url: audioUrl, spoken_text: spokenText, cached: false });
  } catch (err) {
    console.error("tts API error:", err);
    return res.status(500).json({ error: err.message || "TTS generation failed." });
  }
}
