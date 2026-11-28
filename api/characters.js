import { verifyPin, getSupabase } from "./_lib/clients.js";
import { buildQuotaSummary, FREE_MODEL_POOL } from "./_lib/quota.js";

export default async function handler(req, res) {
  if (!verifyPin(req, res)) return;
  const supabase = getSupabase();
  const { action } = req.query;

  try {
    // 1. ดึงรายการตัวละครทั้งหมด + Session ล่าสุด + สถานะโควต้าโมเดลฟรีและวันที่รีเฟรช
    if (req.method === "GET" && (!action || action === "bootstrap")) {
      const [{ data: characters, error: cErr }, { data: sessions, error: sErr }] =
        await Promise.all([
          supabase.from("characters").select("*").order("created_at", { ascending: false }),
          supabase.from("sessions").select("*").order("updated_at", { ascending: false })
        ]);
      if (cErr) throw cErr;
      if (sErr) throw sErr;
      const firstLedger = characters?.[0]?.memory_ledger || {};
      const quotaSummary = buildQuotaSummary(firstLedger);
      return res.status(200).json({
        characters: characters || [],
        sessions: sessions || [],
        quota_summary: quotaSummary
      });
    }

    // 1.5 สลับโมเดลฟรีคุณภาพสูงใน Free-Tier Pool
    if (req.method === "POST" && action === "select_free_model") {
      const { character_id, model_id } = req.body || {};
      const validModel = FREE_MODEL_POOL.find((m) => m.id === model_id);
      if (!validModel) return res.status(400).json({ error: "Invalid free model selection." });

      if (character_id) {
        const { data: char } = await supabase
          .from("characters")
          .select("memory_ledger")
          .eq("id", character_id)
          .single();
        const ledger = char?.memory_ledger || {};
        ledger.quota_tracker = {
          ...(ledger.quota_tracker || {}),
          active_model: validModel.id
        };
        await supabase
          .from("characters")
          .update({ memory_ledger: ledger, updated_at: new Date().toISOString() })
          .eq("id", character_id);
        return res.status(200).json({ quota_summary: buildQuotaSummary(ledger, validModel.id) });
      }
      return res.status(200).json({ quota_summary: buildQuotaSummary({}, validModel.id) });
    }

    // 1.6 สลับเปิด/ปิด โหมด 18+ (Adult Mode On/Off) ระหว่างสนทนา
    if (req.method === "POST" && action === "toggle_adult_mode") {
      const { character_id, adult_mode } = req.body || {};
      const isAdult = Boolean(adult_mode);
      if (character_id) {
        const { data: char } = await supabase
          .from("characters")
          .select("memory_ledger")
          .eq("id", character_id)
          .single();
        const ledger = char?.memory_ledger || {};
        ledger.adult_mode = isAdult;
        if (!isAdult && ledger.visual_state) {
          if (["intimate_bare", "sleepwear_silk", "bath_towel"].includes(ledger.visual_state.outfit)) {
            ledger.visual_state.outfit = "office_suit";
          }
          if (["bedroom_intimate", "luxury_bath"].includes(ledger.visual_state.scene_id)) {
            ledger.visual_state.scene_id = "cozy_room";
          }
          if (ledger.visual_state.action_pose === "intimate_touch") {
            ledger.visual_state.action_pose = "holding_hands";
          }
        }
        await supabase
          .from("characters")
          .update({ memory_ledger: ledger, updated_at: new Date().toISOString() })
          .eq("id", character_id);
        return res.status(200).json({ adult_mode: isAdult, memory_ledger: ledger });
      }
      return res.status(200).json({ adult_mode: isAdult });
    }

    // 2. ดึงประวัติแชท 100% ของ Session (ไม่มีการตัดข้อความเก่าทิ้ง)
    if (req.method === "GET" && action === "messages") {
      const { session_id } = req.query;
      if (!session_id) return res.status(400).json({ error: "session_id is required." });

      const { data: messages, error } = await supabase
        .from("messages")
        .select("id, role, content, mood_tag, choices, audio_url, created_at")
        .eq("session_id", session_id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return res.status(200).json({ messages: messages || [] });
    }

    // 3. สร้างหรือแก้ไขตัวละครหญิง
    if (req.method === "POST" && action === "upsert_character") {
      const payload = req.body || {};
      const record = {
        name: String(payload.name || "").trim(),
        role_title: String(payload.role_title || "").trim(),
        persona_prompt: String(payload.persona_prompt || "").trim(),
        scenario_prompt: String(payload.scenario_prompt || "").trim(),
        voice_name: String(payload.voice_name || "Aoede").trim(),
        background_url: String(payload.background_url || "").trim(),
        expressions: payload.expressions || {
          neutral: "",
          happy: "",
          shy: "",
          pout: "",
          sad: "",
          surprised: ""
        },
        updated_at: new Date().toISOString()
      };

      if (!record.name || !record.persona_prompt) {
        return res.status(400).json({ error: "Character name and persona prompt are required." });
      }

      if (payload.id) {
        const { data, error } = await supabase
          .from("characters")
          .update(record)
          .eq("id", payload.id)
          .select()
          .single();
        if (error) throw error;
        return res.status(200).json({ character: data });
      } else {
        const { data, error } = await supabase
          .from("characters")
          .insert(record)
          .select()
          .single();
        if (error) throw error;
        return res.status(201).json({ character: data });
      }
    }

    // 4. อัปโหลดภาพ Expression Pack หรือฉากหลังขึ้น Supabase Storage
    if (req.method === "POST" && action === "upload_asset") {
      const { filename, contentType, base64Data } = req.body || {};
      if (!base64Data) return res.status(400).json({ error: "Missing image payload." });

      const buffer = Buffer.from(base64Data, "base64");
      const ext = (filename || "img.png").split(".").pop().replace(/[^a-z0-9]/gi, "") || "png";
      const path = `portraits/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const { error: uploadErr } = await supabase.storage
        .from("character-assets")
        .upload(path, buffer, { contentType: contentType || "image/png", upsert: true });
      if (uploadErr) throw uploadErr;

      const { data: pub } = supabase.storage.from("character-assets").getPublicUrl(path);
      return res.status(200).json({ url: pub.publicUrl });
    }

    // 5. สร้าง Session ใหม่ (Episode หรือ 1:1 Soul)
    if (req.method === "POST" && action === "create_session") {
      const { character_id, mode = "episode", title = "New Story" } = req.body || {};
      if (!character_id) return res.status(400).json({ error: "character_id is required." });

      const { data, error } = await supabase
        .from("sessions")
        .insert({ character_id, mode, title })
        .select()
        .single();
      if (error) throw error;
      return res.status(201).json({ session: data });
    }

    // 6. ลบ Session หรือ Character เฉพาะเมื่อผู้ใช้ยืนยันชัดเจน
    if (req.method === "DELETE" && action === "delete_session") {
      const { session_id } = req.query;
      if (!session_id) return res.status(400).json({ error: "session_id is required." });
      const { error } = await supabase.from("sessions").delete().eq("id", session_id);
      if (error) throw error;
      return res.status(200).json({ deleted: true });
    }

    if (req.method === "DELETE" && action === "delete_character") {
      const { character_id } = req.query;
      if (!character_id) return res.status(400).json({ error: "character_id is required." });
      const { error } = await supabase.from("characters").delete().eq("id", character_id);
      if (error) throw error;
      return res.status(200).json({ deleted: true });
    }

    return res.status(405).json({ error: "Unsupported action or method." });
  } catch (err) {
    console.error("characters API error:", err);
    return res.status(500).json({ error: err.message || "Internal server error." });
  }
}
