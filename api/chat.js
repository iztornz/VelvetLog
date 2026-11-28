import { verifyPin, getSupabase, getGenAI, embedText } from "./_lib/clients.js";

const STATE_START = "<<<STATE>>>";
const STATE_END = "<<<END>>>";
const VALID_MOODS = new Set(["neutral", "happy", "shy", "pout", "sad", "surprised"]);
const VALID_POSES = new Set([
  "holding_coffee",
  "wiping_towel",
  "holding_hands",
  "leaning_close",
  "touching_lips",
  "resting_chin",
  "umbrella_walk",
  "serving_counter"
]);
const VALID_OUTFITS = new Set(["barista_apron", "casual_cardigan", "evening_dress", "raincoat"]);
const VALID_CAMERAS = new Set(["normal", "closeup", "wide"]);
const VALID_SCENES = new Set([
  "cafe_counter",
  "cafe_table",
  "cafe_window_seat",
  "cafe_evening",
  "street_rain",
  "cozy_room",
  "balcony_night",
  "park_day"
]);
const ROLEPLAY_SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "BLOCK_NONE" }
];

function buildSystemInstruction(character, session, archiveMemories) {
  const ledgerJson = JSON.stringify(character.memory_ledger || {}, null, 2);
  const recallBlock = archiveMemories.length
    ? archiveMemories
        .map((m) => `- [${new Date(m.created_at).toLocaleDateString("th-TH")}] ${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
        .join("\n")
    : "- ยังไม่มีความทรงจำย้อนหลังจากอดีตที่ตรงกับบริบทนี้";

  return `คุณคือตัวละครหญิงชื่อ "${character.name}" (${character.role_title || "ตัวละครหลัก"})
บุคลิกและพื้นหลัง:
${character.persona_prompt}

ฉากและสถานการณ์ปัจจุบัน (โหมด ${session.mode === "episode" ? "Episode นิยายภาพ" : "1:1 Soul แชทส่วนตัว"}):
${character.scenario_prompt || "พูดคุยใกล้ชิดตามธรรมชาติ"}

[TIER 2: PERMANENT MEMORY LEDGER — ห้ามลืมข้อเท็จจริงเหล่านี้เด็ดขาด]
${ledgerJson}

[TIER 3: SEMANTIC ARCHIVE RECALL — คำพูดจริงจากอดีตที่เกี่ยวข้อง]
${recallBlock}

กฎการโต้ตอบ:
1. ตอบเป็นภาษาไทยที่เป็นธรรมชาติ สมจริง มีอารมณ์และความต่อเนื่องตามบุคลิก ห้ามหลุดบทบาทและห้ามพูดถึงระบบ AI
2. รักษาระดับเนื้อหาแบบโรแมนติก/ดราม่า/สวมบทบาท (PG-13 ถึง R-15 โดยไม่ลามกอนาจาร)
3. หลังจบบทพูดและการบรรยาย ให้ขึ้นบรรทัดใหม่แล้วแนบบล็อกสถานะ JSON ปิดท้ายในรูปแบบเป๊ะๆ ดังนี้เสมอ (เลือก scene_id, action_pose, outfit และ camera_distance ให้ตรงกับการกระทำและสถานที่ที่เปลี่ยนไปในเทิร์นนั้นจริงๆ):
${STATE_START}{"mood":"neutral|happy|shy|pout|sad|surprised","scene_id":"cafe_counter|cafe_table|cafe_window_seat|cafe_evening|street_rain|cozy_room|balcony_night|park_day","action_pose":"holding_coffee|wiping_towel|holding_hands|leaning_close|touching_lips|resting_chin|umbrella_walk|serving_counter","outfit":"barista_apron|casual_cardigan|evening_dress|raincoat","camera_distance":"normal|closeup|wide","scene_note":"สรุปฉากและการกระทำปัจจุบันสั้นๆ 1 ประโยค","relationship_delta":0,"choices":["ตัวเลือกที่ 1","ตัวเลือกที่ 2","ตัวเลือกที่ 3"]}${STATE_END}`;
}

async function compactMemoryLedger(ai, supabase, character, recentTurns) {
  const transcript = recentTurns
    .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
    .join("\n");

  const prompt = `อัปเดต Memory Ledger ปัจจุบันจากบทสนทนาล่าสุด โดยคงข้อเท็จจริงเดิมไว้และเพิ่มเฉพาะข้อเท็จจริงถาวรใหม่ (ชื่อเล่น, คำสัญญา, เหตุการณ์สำคัญ, ความชอบ/ไม่ชอบ) ตอบเป็น JSON ล้วนตามโครงสร้างเดิมเท่านั้น

Ledger เดิม:
${JSON.stringify(character.memory_ledger || {})}

บทสนทนาล่าสุด:
${transcript}`;

  try {
    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: prompt,
      config: { temperature: 0.2, maxOutputTokens: 1024 }
    });
    const raw = (result.text || "").replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(raw);
    await supabase
      .from("characters")
      .update({ memory_ledger: parsed, updated_at: new Date().toISOString() })
      .eq("id", character.id);
    return parsed;
  } catch (err) {
    console.error("Ledger compaction skipped:", err?.message || err);
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!verifyPin(req, res)) return;

  const { session_id, user_message } = req.body || {};
  if (!session_id || !String(user_message || "").trim()) {
    return res.status(400).json({ error: "session_id and user_message are required." });
  }

  const supabase = getSupabase();
  const ai = getGenAI();

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");

  const sendEvent = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const cleanUserMsg = String(user_message).trim();

    // โหลด Session + Character และดึง 39 ข้อความล่าสุดพร้อมกันในรอบเดียว (ลด Latency ก่อนเริ่มสตรีม)
    const embedPromise = embedText(ai, cleanUserMsg);
    const [{ data: session, error: sErr }, { data: recentDesc, error: rErr }] = await Promise.all([
      supabase.from("sessions").select("*, characters(*)").eq("id", session_id).single(),
      supabase
        .from("messages")
        .select("id, role, content, created_at")
        .eq("session_id", session_id)
        .order("created_at", { ascending: false })
        .limit(39)
    ]);

    if (sErr || !session) throw new Error("Session not found.");
    if (rErr) throw rErr;
    const character = session.characters;

    const priorMessages = (recentDesc || [])
      .filter((m) => m.content && String(m.content).trim().length > 0)
      .reverse();
    const excludeIds = priorMessages.map((m) => m.id);

    // บันทึกข้อความผู้ใช้ลง PostgreSQL 100% แบบขนาน (ไม่บล็อกการเริ่มสตรีมเมื่อแชทยังไม่เกิน 40 ข้อความ)
    const userSavePromise = (async () => {
      const userEmbedding = await embedPromise;
      const { data: savedUserMsg, error: uInsertErr } = await supabase
        .from("messages")
        .insert({
          session_id,
          character_id: character.id,
          role: "user",
          content: cleanUserMsg,
          embedding: userEmbedding
        })
        .select("id, created_at")
        .single();
      if (uInsertErr) throw uInsertErr;
      return { savedUserMsg, userEmbedding };
    })();

    // Tier 3: ค้นหาความจำเก่าด้วย pgvector เฉพาะเมื่อบทสนทนามีข้อความเกินหน้าต่าง 39 ข้อความล่าสุด
    let archiveMemories = [];
    if (priorMessages.length >= 39) {
      const userEmbedding = await embedPromise;
      if (userEmbedding) {
        const { data: recalled } = await supabase.rpc("match_session_messages", {
          p_session_id: session_id,
          p_query_embedding: userEmbedding,
          p_match_count: 6,
          p_exclude_ids: excludeIds
        });
        archiveMemories = (recalled || []).filter((r) => r.similarity >= 0.55);
      }
    }

    const tier1Messages = [...priorMessages, { role: "user", content: cleanUserMsg }];

    sendEvent({
      type: "meta",
      recalled_count: archiveMemories.length
    });

    const systemInstruction = buildSystemInstruction(character, session, archiveMemories);
    const conversationText = tier1Messages
      .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
      .join("\n\n");

    // ใช้ gemini-2.5-flash พร้อมปิด thinkingBudget และปลดล็อก Safety Filter สำหรับบทโรแมนติก/ดราม่า
    const promptInput = `ประวัติการสนทนาล่าสุด:\n${conversationText}\n\nตอบกลับในฐานะ ${character.name}:`;
    let stream = await ai.models.generateContentStream({
      model: "gemini-2.5-flash",
      contents: promptInput,
      config: {
        systemInstruction,
        temperature: 0.85,
        maxOutputTokens: 1536,
        thinkingConfig: { thinkingBudget: 0 },
        safetySettings: ROLEPLAY_SAFETY_SETTINGS
      }
    });

    // สตรีมเฉพาะเนื้อหาบทพูด โดยกันไม่ให้แท็ก <<<STATE>>> หลุดโชว์บนหน้าจอ
    let fullRaw = "";
    let emittedLength = 0;
    let inStateBlock = false;
    const GUARD_TAIL = STATE_START.length;

    const consumeStream = async (activeStream) => {
      for await (const chunk of activeStream) {
        const deltaText = chunk.text || "";
        if (deltaText) {
          fullRaw += deltaText;
          if (!inStateBlock) {
            const stateIdx = fullRaw.indexOf(STATE_START);
            if (stateIdx !== -1) {
              const remainingClean = fullRaw.slice(emittedLength, stateIdx);
              if (remainingClean) sendEvent({ type: "delta", text: remainingClean });
              emittedLength = stateIdx;
              inStateBlock = true;
            } else if (fullRaw.length - emittedLength > GUARD_TAIL) {
              const safeEnd = fullRaw.length - GUARD_TAIL;
              const outChunk = fullRaw.slice(emittedLength, safeEnd);
              if (outChunk) sendEvent({ type: "delta", text: outChunk });
              emittedLength = safeEnd;
            }
          }
        }
      }
    };

    await consumeStream(stream);

    // Fallback ไปที่ gemini-3.8-flash ทันทีหากคำตอบว่างเปล่าจากตัวกรองเนื้อหา
    if (!fullRaw.trim()) {
      const fallbackStream = await ai.models.generateContentStream({
        model: "gemini-3.8-flash",
        contents: promptInput,
        config: {
          systemInstruction,
          temperature: 0.85,
          maxOutputTokens: 1536,
          thinkingConfig: { thinkingBudget: 0 },
          safetySettings: ROLEPLAY_SAFETY_SETTINGS
        }
      });
      await consumeStream(fallbackStream);
    }

    // หากยังว่างอยู่ ให้ใช้บทตอบกลับในบทบาทแบบเขินอายแทนการบันทึกค่าว่างลงฐานข้อมูล
    if (!fullRaw.trim()) {
      fullRaw = `*${character.name}ชะงักไปครู่หนึ่ง พวงแก้มทั้งสองข้างขึ้นสีแดงระเรื่อด้วยความเขินอายจนพูดแทบไม่ออก*\n\n"พะ... พูดอะไรแบบนั้นกันคะ ขี้แกล้งเกินไปแล้วนะ..."\n${STATE_START}{"mood":"shy","scene_note":"${character.name}เขินจนแก้มแดงจัด","relationship_delta":1,"choices":["แกล้งหยอกต่ออีกนิด","ยิ้มแล้วเปลี่ยนเรื่องคุย","จ้องตาอย่างอ่อนโยน"]}${STATE_END}`;
      const stateIdx = fullRaw.indexOf(STATE_START);
      sendEvent({ type: "delta", text: fullRaw.slice(0, stateIdx).trim() });
      emittedLength = stateIdx;
      inStateBlock = true;
    }

    // แยกเนื้อหาบทพูดออกจาก JSON State ท้ายข้อความ
    let cleanReply = fullRaw;
    const prevVisual = character.memory_ledger?.visual_state || {};
    let parsedState = {
      mood: session.current_mood || "neutral",
      scene_id: prevVisual.scene_id || "cafe_table",
      action_pose: prevVisual.action_pose || "holding_coffee",
      outfit: prevVisual.outfit || "barista_apron",
      camera_distance: prevVisual.camera_distance || "normal",
      scene_note: "",
      relationship_delta: 0,
      choices: []
    };
    const startIdx = fullRaw.indexOf(STATE_START);

    if (startIdx !== -1) {
      cleanReply = fullRaw.slice(0, startIdx).trim();
      const endIdx = fullRaw.indexOf(STATE_END, startIdx);
      const jsonStr = fullRaw
        .slice(startIdx + STATE_START.length, endIdx !== -1 ? endIdx : undefined)
        .trim();
      try {
        const obj = JSON.parse(jsonStr);
        if (VALID_MOODS.has(obj.mood)) parsedState.mood = obj.mood;
        if (VALID_SCENES.has(obj.scene_id)) parsedState.scene_id = obj.scene_id;
        if (VALID_POSES.has(obj.action_pose)) parsedState.action_pose = obj.action_pose;
        if (VALID_OUTFITS.has(obj.outfit)) parsedState.outfit = obj.outfit;
        if (VALID_CAMERAS.has(obj.camera_distance)) parsedState.camera_distance = obj.camera_distance;
        if (typeof obj.scene_note === "string") parsedState.scene_note = obj.scene_note;
        if (typeof obj.relationship_delta === "number") parsedState.relationship_delta = obj.relationship_delta;
        if (Array.isArray(obj.choices)) parsedState.choices = obj.choices.slice(0, 3);
      } catch {
        // คงค่า default หาก JSON ท้ายข้อความไม่สมบูรณ์
      }
    } else {
      const leftover = fullRaw.slice(emittedLength);
      if (leftover) sendEvent({ type: "delta", text: leftover });
      cleanReply = fullRaw.trim();
    }

    const nextTurnCount = (session.turn_count || 0) + 1;
    const currentLedger = character.memory_ledger || { relationship_level: 10, permanent_facts: [], promises: [], shared_memories: [] };
    const nextRel = Math.max(0, Math.min(100, (currentLedger.relationship_level || 10) + (parsedState.relationship_delta || 0)));
    currentLedger.relationship_level = nextRel;
    currentLedger.visual_state = {
      scene_id: parsedState.scene_id,
      action_pose: parsedState.action_pose,
      outfit: parsedState.outfit,
      camera_distance: parsedState.camera_distance
    };

    // บันทึกคำตอบ AI + อัปเดตสถานะ Session และ Character แบบขนานทั้งหมด
    const [, savedAssistantRes] = await Promise.all([
      userSavePromise,
      (async () => {
        const assistantEmbedding = await embedText(ai, cleanReply);
        const { data: savedAssistant, error: aInsertErr } = await supabase
          .from("messages")
          .insert({
            session_id,
            character_id: character.id,
            role: "assistant",
            content: cleanReply,
            mood_tag: parsedState.mood,
            choices: parsedState.choices,
            embedding: assistantEmbedding
          })
          .select("id, created_at")
          .single();
        if (aInsertErr) throw aInsertErr;
        return savedAssistant;
      })(),
      supabase
        .from("sessions")
        .update({
          current_mood: parsedState.mood,
          scene_note: parsedState.scene_note || session.scene_note,
          turn_count: nextTurnCount,
          updated_at: new Date().toISOString()
        })
        .eq("id", session_id),
      supabase
        .from("characters")
        .update({ memory_ledger: currentLedger, updated_at: new Date().toISOString() })
        .eq("id", character.id)
    ]);

    // ทุกๆ 15 Turns สกัด Tier 2 Memory Ledger อัตโนมัติ (โดยไม่ลบ Raw Log)
    let updatedLedger = currentLedger;
    if (nextTurnCount % 15 === 0) {
      const compacted = await compactMemoryLedger(ai, supabase, { ...character, memory_ledger: currentLedger }, [
        ...tier1Messages.slice(-20),
        { role: "assistant", content: cleanReply }
      ]);
      if (compacted) updatedLedger = compacted;
    }

    sendEvent({
      type: "done",
      message_id: savedAssistantRes.id,
      content: cleanReply,
      mood: parsedState.mood,
      visual_state: currentLedger.visual_state,
      scene_note: parsedState.scene_note,
      choices: parsedState.choices,
      turn_count: nextTurnCount,
      memory_ledger: updatedLedger
    });
    res.end();
  } catch (err) {
    console.error("chat API error:", err);
    sendEvent({ type: "error", error: err.message || "Stream failed." });
    res.end();
  }
}
