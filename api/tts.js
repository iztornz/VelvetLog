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

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!verifyPin(req, res)) return;

  const { message_id } = req.body || {};
  if (!message_id) return res.status(400).json({ error: "message_id is required." });

  const supabase = getSupabase();
  const ai = getGenAI();

  try {
    // 1. ตรวจสอบ Cache ก่อน — หากเคยสร้างเสียงแล้วคืน URL ทันที (ต้นทุน 0.00 THB)
    const { data: msg, error: mErr } = await supabase
      .from("messages")
      .select("id, content, audio_url, mood_tag, characters(voice_name)")
      .eq("id", message_id)
      .single();
    if (mErr || !msg) return res.status(404).json({ error: "Message not found." });

    if (msg.audio_url) {
      return res.status(200).json({ audio_url: msg.audio_url, cached: true });
    }

    const voiceName = msg.characters?.voice_name || "Aoede";
    const spokenText =
      msg.content
        .replace(/\*[^*]+\*/g, " ")
        .replace(/\s+/g, " ")
        .trim() || msg.content.trim();

    // 2. เรียก Gemini 3.8 Flash Lite TTS อ่านเฉพาะบทสนทนาโดยไม่มีคำสั่งนำ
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
    const finalBuffer = isPcm ? pcmToWav(rawBuffer, 24000) : rawBuffer;
    const ext = isPcm || mime.includes("wav") ? "wav" : "mp3";
    const contentType = ext === "wav" ? "audio/wav" : "audio/mpeg";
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

    return res.status(200).json({ audio_url: audioUrl, cached: false });
  } catch (err) {
    console.error("tts API error:", err);
    return res.status(500).json({ error: err.message || "TTS generation failed." });
  }
}