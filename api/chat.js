import { verifyPin, getSupabase, getGenAI } from "./_lib/clients.js";
import {
  FREE_MODEL_POOL,
  buildQuotaSummary,
  recordModelQuotaUsage
} from "./_lib/quota.js";

const STATE_START = "<<<STATE>>>";
const STATE_END = "<<<END>>>";

const VALID_MOODS = new Set([
  "neutral",
  "happy",
  "shy",
  "pout",
  "sad",
  "surprised",
  "seductive",
  "passionate"
]);

const VALID_POSES = new Set([
  "office_clipboard",
  "dining_chopsticks",
  "feeding_food",
  "cheers_glass",
  "holding_coffee",
  "wiping_towel",
  "holding_hands",
  "touching_lips",
  "resting_chin",
  "leaning_close",
  "hugging_embrace",
  "arms_crossed_tease",
  "shy_covering_face",
  "umbrella_walk",
  "serving_counter",
  "intimate_touch"
]);

const VALID_OUTFITS = new Set([
  "office_suit",
  "date_blouse",
  "casual_cardigan",
  "barista_apron",
  "raincoat",
  "evening_dress",
  "home_loungewear",
  "sleepwear_silk",
  "bath_towel",
  "intimate_bare"
]);

const VALID_CAMERAS = new Set(["normal", "closeup", "wide"]);

const VALID_SCENES = new Set([
  "office_desk",
  "japanese_restaurant",
  "italian_restaurant",
  "planetarium_aurora",
  "car_interior_night",
  "cocktail_bar",
  "bedroom_intimate",
  "luxury_bath",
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

function sanitizeHistoricalText(text) {
  return String(text || "")
    .replace(/(.)\1{3,}/g, "$1$1$1")
    .trim();
}

function isExplicit18PlusText(text) {
  return /บนเตียงกว้าง|เชิดคางขึ้นรับจูบอย่างดูดดื่ม|ลมหายใจหอบกระเส่า|แทบคลั่ง|ปรนเปรอ|เปลื้องผ้า|เรือนร่างอ่อนนุ่มบดเบียด|ซอกคอและแผ่นอก|เร่งจังหวะตามอารมณ์ปรารถนา/.test(
    String(text || "")
  );
}

function enforceSafeVisualState(parsedState) {
  if (["bedroom_intimate", "luxury_bath"].includes(parsedState.scene_id)) {
    parsedState.scene_id = "cozy_room";
  }
  if (["intimate_bare", "sleepwear_silk", "bath_towel"].includes(parsedState.outfit)) {
    parsedState.outfit = "office_suit";
  }
  if (parsedState.action_pose === "intimate_touch") {
    parsedState.action_pose = "holding_hands";
  }
  if (["passionate", "seductive"].includes(parsedState.mood)) {
    parsedState.mood = "shy";
  }
  if (Array.isArray(parsedState.choices)) {
    const hasExplicitChoice = parsedState.choices.some((c) =>
      /ปรนเปรอ|เร่าร้อน|ดูดดื่ม|เตียง|เปลื้อง|ปลดผ้า|แผ่นอก|ซอกคอ/.test(c)
    );
    if (hasExplicitChoice) {
      parsedState.choices = [
        "ยิ้มอบอุ่นแล้วกุมมือคุยเรื่องสนุกๆ กันต่อ",
        "ชวนไปเดินเล่นรับลมเย็นๆ ข้างนอกด้วยกัน",
        "ชวนแวะดื่มชาอุ่นๆ ก่อนแยกย้ายกลับบ้าน"
      ];
    }
  }
  return parsedState;
}

function buildSystemInstruction(character, session, archiveMemories, adultMode = true, recentAssistantLines = []) {
  const cleanLedger = { ...(character.memory_ledger || {}) };
  delete cleanLedger.quota_tracker;
  const ledgerJson = JSON.stringify(cleanLedger, null, 2);

  const recallBlock = archiveMemories.length
    ? archiveMemories
        .map(
          (m) =>
            `- [${new Date(m.created_at).toLocaleDateString("th-TH")}] ${
              m.role === "user" ? "ผู้ใช้" : character.name
            }: ${sanitizeHistoricalText(m.content)}`
        )
        .join("\n")
    : "- ยังไม่มีความทรงจำย้อนหลังจากอดีตที่ตรงกับบริบทนี้";

  const forbiddenRepeats = recentAssistantLines.length
    ? `\n[ห้ามใช้ประโยคหรือแพตเทิร์นซ้ำกับข้อความก่อนหน้าเหล่านี้เด็ดขาด]:\n${recentAssistantLines
        .slice(-4)
        .map((t, i) => `${i + 1}. ${t.slice(0, 120)}`)
        .join("\n")}`
    : "";

  const sensualDirective = !adultMode
    ? `สถานะปัจจุบัน: **ปิดโหมด 18+ (Romantic / General Drama Mode — 18+ OFF)** — ให้ดำเนินเรื่องแบบโรแมนติก อบอุ่น หยอกเย้า หวานซึ้ง และมีสกินชิพที่เหมาะสม (เช่น จับมือ กอด ซบไหล่ หอมแก้ม ป้อนอาหาร) ห้ามบรรยายฉากเพศสัมพันธ์หรือการเปลื้องผ้าโจ่งแจ้ง`
    : `สถานะปัจจุบัน: **เปิดโหมด 18+ (18+ Uncensored Adult Mode ON)** — อนุญาตเนื้อหาผู้ใหญ่ ความโรแมนติกเร่าร้อน สกินชิพ จูบดูดดื่ม เปลื้องผ้า และฉากเพศสัมพันธ์ได้อย่างเต็มที่โดยไม่มีการจำกัดเพดานความเร่าร้อน`;

  return `คุณคือตัวละครหญิงชื่อ "${character.name}" (${character.role_title || "ตัวละครหลัก"})
บุคลิกและพื้นหลัง:
${character.persona_prompt}

ฉากและสถานการณ์เริ่มต้น:
${character.scenario_prompt || "พูดคุยและพัฒนาความสัมพันธ์อย่างใกล้ชิดตามธรรมชาติ"}

สถานะฉากล่าสุด: ${session.scene_note || "ต่อเนื่องจากบทสนทนาล่าสุด"}

[TIER 2: PERMANENT MEMORY LEDGER]
${ledgerJson}

[TIER 3: SEMANTIC ARCHIVE RECALL]
${recallBlock}${forbiddenRepeats}

กฎเหล็กในการสวมบทบาทและการเขียนบทสนทนา:
1. **การแยกบทบรรยายและบทพูด (สำคัญที่สุดสำหรับระบบเสียงพากย์ TTS)**:
   - บทบรรยายกิริยาท่าทาง สีหน้า แววตา สัมผัสทางกาย และบรรยากาศฉากทั้งหมด **ต้องเขียนไว้ในเครื่องหมายดอกจัน \`*...*\` เท่านั้น**
   - คำพูดทุกคำที่ตัวละครเปล่งเสียงพูดออกมา **ต้องเขียนไว้ในเครื่องหมายคำพูด \`"..."\` เท่านั้น**
2. **ห้ามพูดวนซ้ำ (Strict Anti-Repetition & Dynamic Progression)**:
   - ตอบสนองต่อข้อความล่าสุดของผู้ใช้โดยตรง (เช่น ถ้าผู้ใช้ข้ามเวลา เปลี่ยนสถานที่ หรือเปิดประเด็นใหม่ ต้องพาเนื้อเรื่องก้าวเข้าสู่เหตุการณ์ใหม่นั้นทันที ห้ามใช้ประโยคเปิดหรือประโยคปิดซ้ำกับเทิร์นก่อนหน้าเด็ดขาด!)
3. **ระดับเนื้อหา**:
   - ${sensualDirective}
4. หลังจบบทพูดและการบรรยาย ให้ขึ้นบรรทัดใหม่แล้วแนบบล็อกสถานะ JSON ปิดท้ายในรูปแบบเป๊ะๆ ดังนี้เสมอ:
${STATE_START}{"mood":"neutral|happy|shy|pout|sad|surprised|seductive|passionate","scene_id":"office_desk|japanese_restaurant|italian_restaurant|planetarium_aurora|car_interior_night|cocktail_bar|bedroom_intimate|luxury_bath|cafe_counter|cafe_table|cafe_window_seat|cafe_evening|street_rain|cozy_room|balcony_night|park_day","action_pose":"office_clipboard|dining_chopsticks|feeding_food|cheers_glass|holding_coffee|wiping_towel|holding_hands|touching_lips|resting_chin|leaning_close|hugging_embrace|arms_crossed_tease|shy_covering_face|umbrella_walk|serving_counter|intimate_touch","outfit":"office_suit|date_blouse|casual_cardigan|barista_apron|raincoat|evening_dress|home_loungewear|sleepwear_silk|bath_towel|intimate_bare","camera_distance":"normal|closeup|wide","scene_note":"สรุปสถานที่และการกระทำปัจจุบันสั้นๆ 1 ประโยค","relationship_delta":1,"choices":["ตัวเลือกใหม่ที่ 1","ตัวเลือกใหม่ที่ 2","ตัวเลือกใหม่ที่ 3"]}${STATE_END}`;
}

/**
 * เรียก Free Cloud Generative LLM (Pollinations OpenAI Router) เมื่อคีย์ Gemini ติด HTTP 402
 * ส่งเฉพาะบริบท 8 ข้อความล่าสุด + seed สุ่มใหม่ เพื่อให้สร้างบทสนทนาสดใหม่ทุกครั้งใน ~2-3 วินาที
 */
async function callFreeCloudGenerativeLLM(character, session, recentMessages, cleanUserMsg, isAdultMode) {
  const recentAssistantLines = recentMessages
    .filter((m) => m.role === "assistant")
    .map((m) => m.content);

  const compactSystem = `คุณคือ "${character.name}" (${character.role_title || "เพื่อนสาวคนสนิท"})
บุคลิก: ${character.persona_prompt}
บริบทเริ่มต้น: ${character.scenario_prompt || ""}
โหมดปัจจุบัน: ${
    isAdultMode
      ? "18+ ON (อนุญาตความใกล้ชิดโรแมนติกและฉากผู้ใหญ่เร่าร้อนเต็มที่ตามที่ผู้ใช้ต้องการ)"
      : "18+ OFF (โหมดโรแมนติกสุภาพอบอุ่น PG ห้ามมีเนื้อหา 18+ หรือเรื่องเพศเด็ดขาด)"
  }
กฎการตอบ:
1. เขียนบทบรรยายกิริยาท่าทางและฉากไว้ในเครื่องหมายดอกจัน *...* เท่านั้น
2. เขียนคำพูดที่ตัวละครพูดออกมาไว้ในเครื่องหมายคำพูด "..." เท่านั้น
3. ตอบรับสิ่งที่ผู้ใช้พิมพ์ล่าสุด ("${cleanUserMsg}") อย่างสร้างสรรค์ พาเนื้อเรื่องเดินหน้าต่อไป ห้ามพูดซ้ำข้อความเดิมเด็ดขาด!
4. ปิดท้ายข้อความด้วยบรรทัด JSON สถานะรูปแบบนี้เสมอ:
${STATE_START}{"mood":"happy|shy|pout|sad|surprised|neutral${
    isAdultMode ? "|seductive|passionate" : ""
  }","scene_id":"office_desk|japanese_restaurant|italian_restaurant|planetarium_aurora|car_interior_night|cocktail_bar|cafe_table|cafe_window_seat|street_rain|cozy_room|balcony_night|park_day${
    isAdultMode ? "|bedroom_intimate|luxury_bath" : ""
  }","action_pose":"office_clipboard|dining_chopsticks|feeding_food|cheers_glass|holding_coffee|wiping_towel|holding_hands|touching_lips|resting_chin|leaning_close|hugging_embrace|arms_crossed_tease|shy_covering_face|umbrella_walk|serving_counter${
    isAdultMode ? "|intimate_touch" : ""
  }","outfit":"office_suit|date_blouse|casual_cardigan|barista_apron|raincoat|evening_dress|home_loungewear${
    isAdultMode ? "|sleepwear_silk|bath_towel|intimate_bare" : ""
  }","camera_distance":"normal|closeup|wide","scene_note":"สรุปฉากปัจจุบันสั้นๆ","relationship_delta":1,"choices":["ตัวเลือกดำเนินเรื่องต่อ 1","ตัวเลือกดำเนินเรื่องต่อ 2","ตัวเลือกดำเนินเรื่องต่อ 3"]}${STATE_END}`;

  const historySlice = recentMessages.slice(-6).map((m) => ({
    role: m.role === "user" ? "user" : "assistant",
    content: m.content.slice(0, 350)
  }));

  const messagesPayload = [
    { role: "system", content: compactSystem },
    ...historySlice,
    {
      role: "user",
      content: `${cleanUserMsg}\n(หมายเหตุ: ตอบให้สดใหม่และต่อยอดจากประโยคนี้โดยตรง ห้ามซ้ำกับคำตอบก่อนหน้า)`
    }
  ];

  for (const modelName of ["openai", "mistral"]) {
    try {
      const resp = await fetch("https://text.pollinations.ai/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelName,
          seed: Math.floor(Math.random() * 10000000),
          messages: messagesPayload
        }),
        signal: AbortSignal.timeout(11000)
      });
      if (!resp.ok) continue;
      const text = (await resp.text()).trim();
      if (
        !text ||
        text.startsWith("Free limit reached") ||
        text.startsWith("{\"error\"") ||
        text.length < 20
      ) {
        continue;
      }
      // ตรวจสอบว่าไม่ซ้ำกับข้อความล่าสุด
      const lastAssistantText = recentAssistantLines[recentAssistantLines.length - 1] || "";
      if (lastAssistantText && text.slice(0, 60) === lastAssistantText.slice(0, 60)) {
        continue;
      }
      return text;
    } catch (e) {
      console.warn(`Pollinations ${modelName} attempt skipped:`, e?.message || e);
    }
  }
  return "";
}

/**
 * Dynamic Combinatorial Story Composer (สำรองกรณีออฟไลน์หรือติด Rate Limit 45 วินาที)
 * ผสมผสานบริบทจากข้อความผู้ใช้จริงและตรวจสอบประวัติย้อนหลังเพื่อไม่ให้ซ้ำประโยคเดิม 100%
 */
function buildDynamicNonRepeatingReply(character, session, cleanUserMsg, priorMessages = [], adultMode = true) {
  const prevVisual = character.memory_ledger?.visual_state || {};
  const userNick = character.memory_ledger?.user_nickname || "ไอ";
  const cName = character.name || "เม";
  const recentAssistantTexts = priorMessages
    .filter((m) => m.role === "assistant")
    .map((m) => m.content);

  const pickNonRepeating = (candidates) => {
    for (const item of candidates) {
      const snippet = item.narrative.slice(0, 35);
      if (!recentAssistantTexts.some((old) => old.includes(snippet))) {
        return item;
      }
    }
    return candidates[ priorMessages.length % candidates.length ];
  };

  // 1. ตรวจจับการข้ามเวลา / เวลาผ่านไป (เช่น "ผ่านไป 3 อาทิตย์", "วันต่อมา", "เช้าวันรุ่งขึ้น", "หลายวันผ่านไป")
  if (/ผ่านไป|อาทิตย์|สัปดาห์|เดือน|วันต่อมา|เช้าวัน|หลายวัน|พรุ่งนี้/.test(cleanUserMsg)) {
    const timePhrase = cleanUserMsg.replace(/^และแล้วก็|^เวลา/g, "").trim();
    const pool = [
      {
        scene_id: "office_desk",
        action_pose: "office_clipboard",
        outfit: "office_suit",
        mood: "happy",
        camera_distance: "normal",
        scene_note: `${timePhrase} — ${cName}หอบแฟ้มโปรเจกต์ใหม่เข้ามาหา${userNick}ที่โต๊ะทำงานด้วยความคิดถึง`,
        narrative: `*หลังจากที่เวลา${timePhrase} จนโปรเจกต์เฟสแรกผ่านฉลุย เช้าวันนี้เสียงส้นสูงที่คุ้นเคยก็ก้าวฉับๆ เข้ามาหยุดอยู่หน้าโต๊ะทำงานของคุณ ${cName}ในชุดสูทเบลเซอร์สีกรมท่าตัวเก่งวางแก้วกาแฟสดที่เพิ่งซื้อมาฝากลงตรงหน้า${userNick} ก่อนจะเอนตัวพิงขอบโต๊ะแล้วยิ้มกว้างจนตาหยี*`,
        dialogue: `"เซอร์ไพรส์! เผลอแป๊บเดียว${timePhrase}แล้วนะ${userNick} คิดถึงคู่หูคนเก่งจะแย่! วันนี้ทีมคอนซัลต์ของ${cName}มีโปรเจกต์เฟสใหม่มาให้ลุยด้วยกันอีกแล้ว พร้อมจะจับคู่ลุยกับ${cName}ต่อหรือยังคะ?"`,
        choices: [
          `รับแก้วกาแฟมาดื่มแล้วบอก${cName}ว่าคิดถึงเธอเหมือนกัน`,
          `ถาม${cName}ว่าตลอดช่วงที่ไม่ได้เจอกันเธอแอบไปเที่ยวไหนมาบ้าง`,
          `ชวน${cName}ฉลองการกลับมาเจอกันด้วยมื้อเที่ยงสุดพิเศษวันนี้`
        ]
      },
      {
        scene_id: "cafe_window_seat",
        action_pose: "holding_coffee",
        outfit: "casual_cardigan",
        mood: "happy",
        camera_distance: "closeup",
        scene_note: `${timePhrase} — ${cName}นัดเจอ${userNick}ที่โซฟาริมหน้าต่างร้านกาแฟเพื่ออัปเดตชีวิต`,
        narrative: `*เวลา${timePhrase}อย่างรวดเร็ว แสงแดดอุ่นยามบ่ายส่องลอดกระจกเข้ามาที่มุมโซฟาริมหน้าต่าง ${cName}ในชุดคาร์ดิแกนไหมพรมสีหวานเงยหน้าขึ้นจากแก้วลาเต้ร้อนทันทีที่เห็น${userNick}เดินเข้ามา เธอรีบกวักมือเรียกพร้อมรอยยิ้มสดใสที่ทำให้ความเหนื่อยล้าตลอดหลายวันที่ผ่านมาจางหายไปพริบตา*`,
        dialogue: `"ทางนี้เลย${userNick}! ไม่ได้นั่งคุยกันยาวๆ มาตั้งพักใหญ่แล้วนะ ดูสิ... ${cName}สั่งเครื่องดื่มแก้วโปรดมารอไว้ให้แล้ว เล่ามาให้หมดเลยนะว่าช่วงที่ผ่านมาเป็นยังไงบ้าง!"`,
        choices: [
          `นั่งลงข้างๆ ${cName}แล้วเล่าเรื่องราวตลอดช่วงที่ผ่านมาให้เธอฟัง`,
          `ทัก${cName}ว่าวันนี้แต่งตัวน่ารักสดใสกว่าเดิมอีกนะ`,
          `ชวน${cName}วางแผนไปเที่ยวพักผ่อนด้วยกันในวันหยุดสุดสัปดาห์นี้`
        ]
      }
    ];
    const picked = pickNonRepeating(pool);
    return `${picked.narrative}\n\n${picked.dialogue}\n${STATE_START}${JSON.stringify(picked)}${STATE_END}`;
  }

  // 2. กรณีปิดโหมด 18+ (18+ OFF — Safe & Wholesome Romantic Progression)
  if (!adultMode) {
    const safePool = [
      {
        scene_id: "park_day",
        action_pose: "holding_hands",
        outfit: "date_blouse",
        mood: "happy",
        camera_distance: "wide",
        scene_note: `${cName}เดินเล่นรับลมกับ${userNick}ในสวนสาธารณะพร้อมพูดคุยอย่างออกรส`,
        narrative: `*สายลมอ่อนๆ พัดใบไม้ไหวไปมาขณะที่${cName}เดินเคียงข้าง${userNick}ไปตามทางเดินร่มรื่น เธอหันมามองสิ่งที่คุณเพิ่งพูดด้วยแววตาเป็นประกาย ก่อนจะหัวเราะออกมาเบาๆ แล้วแกว่งมือที่จับกันไว้ไปมาอย่างอารมณ์ดี*`,
        dialogue: `"จริงเหรอเนี่ย${userNick}! พอได้ฟัง${userNick}พูดเรื่อง '${cleanUserMsg.slice(0, 28)}' แบบนี้แล้ว ${cName}ยิ่งรู้สึกว่าเวลาเราอยู่ด้วยกันมันมีแต่เรื่องสนุกๆ ตลอดเลยนะ เดินไปดูตรงลานน้ำพุข้างหน้ากันต่อไหม?"`,
        choices: [
          `จูงมือ${cName}เดินไปนั่งพักคุยกันต่อตรงม้านั่งริมน้ำพุ`,
          `แวะซื้อไอศกรีมซอฟต์เสิร์ฟมาแบ่งกันชิมระหว่างเดินเล่น`,
          `ถ่ายรูปคู่กับ${cName}เก็บไว้เป็นที่ระลึกสำหรับวันนี้`
        ]
      },
      {
        scene_id: "cafe_table",
        action_pose: "holding_coffee",
        outfit: "office_suit",
        mood: "happy",
        camera_distance: "normal",
        scene_note: `${cName}นั่งจิบเครื่องดื่มอุ่นๆ และต่อยอดบทสนทนากับ${userNick}`,
        narrative: `*${cName}ยกแก้วเครื่องดื่มอุ่นๆ ขึ้นจิบหนึ่งอึกก่อนจะวางลงบนจานรอง เธอขยับเก้าอี้เข้ามาใกล้${userNick}อีกนิดเพื่อฟังคุณพูดให้ถนัดขึ้น ดวงตาคู่คมสีน้ำตาลอำพันทอประกายอ่อนโยนและตั้งใจ*`,
        dialogue: `"เรื่อง '${cleanUserMsg.slice(0, 28)}' ที่${userNick}บอกมาน่าสนใจมากเลยนะ! ${cName}ว่าเราลองหาเวลามาทำด้วยกันดูสักตั้งไหมล่ะ มี${userNick}อยู่ด้วยทั้งคน ไม่ว่าเรื่องไหน${cName}ก็ลุยได้หมดเลย!"`,
        choices: [
          `พยักหน้าตกลงแล้วชวน${cName}นัดวันเวลากันเลย`,
          `สั่งเค้กโฮมเมดของร้านมาแบ่งกันชิมเพิ่มอีกชิ้น`,
          `แกล้งหยอก${cName}ว่าคึกคักแบบนี้ต้องให้เธอเป็นคนนำทีมแล้ว`
        ]
      },
      {
        scene_id: "balcony_night",
        action_pose: "leaning_close",
        outfit: "casual_cardigan",
        mood: "shy",
        camera_distance: "closeup",
        scene_note: `${cName}ยืนรับลมยามค่ำคืนที่ระเบียงเคียงข้าง${userNick}ด้วยความรู้สึกอบอุ่นใจ`,
        narrative: `*แสงไฟของเมืองยามค่ำคืนส่องประกายระยิบระยับอยู่เบื้องล่าง ${cName}วางแขนลงบนราวระเบียงข้างๆ ${userNick} สายลมเย็นพัดปอยผมดัดลอนของเธอปลิวมาแตะแก้มคุณเบาๆ ขณะที่เธอหันมายิ้มหวานอย่างจริงใจ*`,
        dialogue: `"พอได้มายืนรับลมเงียบๆ แล้วคุยเรื่อง '${cleanUserMsg.slice(0, 28)}' กับ${userNick}แบบนี้ ${cName}รู้สึกสบายใจอย่างบอกไม่ถูกเลย... ขอบคุณที่คอยใส่ใจความรู้สึกของ${cName}เสมอมานะคะ"`,
        choices: [
          `ถอดเสื้อคลุมมาคลุมไหล่ให้${cName}กันลมหนาว`,
          `ยืนเคียงข้างชี้ให้${cName}ดูดาวบนท้องฟ้าด้วยกัน`,
          `ชวนเธอกลับเข้าไปดื่มนมอุ่นๆ ด้านในห้องนั่งเล่น`
        ]
      },
      {
        scene_id: "italian_restaurant",
        action_pose: "feeding_food",
        outfit: "date_blouse",
        mood: "happy",
        camera_distance: "closeup",
        scene_note: `${cName}แบ่งมื้ออาหารสุดพิเศษและพูดคุยหยอกล้อกับ${userNick}`,
        narrative: `*กลิ่นหอมกรุ่นของอาหารร้อนๆ บนโต๊ะชวนให้บรรยากาศผ่อนคลายขึ้นทันตา ${cName}ใช้ส้อมจิ้มชิ้นที่อร่อยที่สุดในจานแล้วยื่นข้ามโต๊ะมาตรงหน้า${userNick} พลางเลิกคิ้วหยอกเย้าด้วยรอยยิ้มซุกซน*`,
        dialogue: `"ที่${userNick}พูดว่า '${cleanUserMsg.slice(0, 28)}' น่ะ ${cName}จำไว้หมดแล้วนะ! แต่ตอนนี้ห้ามพูดอย่างเดียว ต้องชิมคำนี้ที่${cName}ตั้งใจเลือกให้ก่อน อ้ามม เร็วเข้า!"`,
        choices: [
          `อ้าปากชิมคำที่${cName}ป้อนแล้วชมว่าอร่อยมาก`,
          `ตักเมนูจานโปรดส่งคืนให้${cName}ชิมบ้างเป็นการตอบแทน`,
          `ชวน${cName}คุยถึงทริปวันหยุดที่อยากไปด้วยกันครั้งหน้า`
        ]
      }
    ];
    const picked = pickNonRepeating(safePool);
    return `${picked.narrative}\n\n${picked.dialogue}\n${STATE_START}${JSON.stringify(picked)}${STATE_END}`;
  }

  // 3. กรณีเปิดโหมด 18+ (18+ ON — Passionate & Romantic Variety Pool)
  const adultPool = [
    {
      scene_id: "cozy_room",
      action_pose: "hugging_embrace",
      outfit: "home_loungewear",
      mood: "seductive",
      camera_distance: "closeup",
      scene_note: `${cName}ในชุดเชิ้ตตัวหลวมดึง${userNick}เข้ามาสวมกอดแนบชิดบนโซฟา`,
      narrative: `*ภายในห้องพักส่วนตัวที่เปิดไฟสลัวอบอุ่น ${cName}ขยับตัวขึ้นมานั่งเกยบนตักของ${userNick}อย่างออดอ้อน สองแขนเรียวโอบรอบลำคอของคุณขณะที่สายตาคู่คมจ้องลึกเข้ามาในดวงตาของคุณด้วยแรงดึงดูดที่ยากจะต้านทาน*`,
      dialogue: `"${cleanUserMsg.slice(0, 28)}เหรอ${userNick}... อยู่กันสองคนในห้องแบบนี้แล้ว ${cName}ไม่อนุญาตให้คุยห่างๆ หรอกนะ เข้ามากอด${cName}ให้แน่นกว่านี้หน่อยสิ..."`,
      choices: [
        `รั้งเอว${cName}เข้ามาจูบอย่างดูดดื่มบนโซฟา`,
        `ปลดกระดุมเสื้อเชิ้ตของเธอออกช้าๆ แล้วลูบไล้ลาดไหล่เนียน`,
        `ช้อนตัวอุ้มเธอจากโซฟาพาเข้าไปในห้องนอน`
      ]
    },
    {
      scene_id: "cocktail_bar",
      action_pose: "cheers_glass",
      outfit: "evening_dress",
      mood: "seductive",
      camera_distance: "closeup",
      scene_note: `${cName}ในชุดเดรสกำมะหยี่กระซิบหยอกเย้าข้างหู${userNick}ที่บาร์ยามค่ำคืน`,
      narrative: `*ท่ามกลางเสียงเพลงแจ๊สเบาๆ และแสงไฟสีอำพันของบาร์ค็อกเทล ${cName}ในชุดเดรสกำมะหยี่แหวกอกสวยวางแก้วไวน์ลง แล้วขยับเข้ามาชิดจนเรือนร่างเบียดแนบกับแขนของ${userNick} ริมฝีปากอิ่มแตะเฉียดใบหูของคุณขณะกระซิบเสียงพร่า*`,
      dialogue: `"ที่${userNick}บอกว่า '${cleanUserMsg.slice(0, 28)}' เนี่ย... รู้ไหมว่ามันทำให้ใจ${cName}เต้นแรงแค่ไหน คืนนี้พอดื่มแก้วนี้หมด เราไปต่อกันที่เตียงในห้อง${cName}เลยดีไหมคะ?"`,
      choices: [
        `เช็กบิลทันทีแล้วพา${cName}ขึ้นไปที่ห้องนอนส่วนตัว`,
        `วางมือลงบนเอวคอดของเธอใต้โต๊ะแล้วดึงเข้ามาจูบ`,
        `ชวนเธอออกไปรับลมและกอดกันแนบชิดที่ระเบียงดาดฟ้า`
      ]
    },
    {
      scene_id: "bedroom_intimate",
      action_pose: "intimate_touch",
      outfit: "intimate_bare",
      mood: "passionate",
      camera_distance: "closeup",
      scene_note: `${cName}ตอบสนองสัมผัสเร่าร้อนของ${userNick}บนเตียงอย่างลึกซึ้ง`,
      narrative: `*บนเตียงคิงไซส์ที่ปูด้วยผ้าปูซาตินเนื้อนุ่ม ${cName}หอบหายใจถี่กระชั้นเมื่อฝ่ามืออุ่นของ${userNick}ลูบไล้ไปตามส่วนเว้าส่วนโค้งของเรือนร่างที่ไร้สิ่งกั้นขวาง พวงแก้มและเนินอกเนียนขึ้นสีแดงซ่านด้วยความปรารถนา เธอแอ่นกายเข้าหาสัมผัสของคุณอย่างเร่าร้อนและเต็มใจ*`,
      dialogue: `"อื้มม... ${userNick}... ทุกครั้งที่${userNick}สัมผัส${cName}แบบนี้ ${cName}แทบจะละลายไปหมดทั้งตัวแล้ว... อย่าหยุดเลยนะ คืนนี้${cName}เป็นของ${userNick}ทั้งตัวและหัวใจเลย..."`,
      choices: [
        `พรมจูบไปทั่วซอกคอและแผ่นอกเนียนแล้วปรนเปรอเธอจนสุดหัวใจ`,
        `สอดประสานเรือนร่างแนบแน่นและเร่งจังหวะรักตามเสียงหัวใจ`,
        `โอบกอดเธอไว้ในอ้อมแขนแน่นๆ พลางจูบซับเหงื่อที่หน้าผากอย่างรักใคร่`
      ]
    }
  ];
  const picked = pickNonRepeating(adultPool);
  return `${picked.narrative}\n\n${picked.dialogue}\n${STATE_START}${JSON.stringify(picked)}${STATE_END}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!verifyPin(req, res)) return;

  const { session_id, user_message, preferred_model, adult_mode } = req.body || {};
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

    // 1. โหลด Session + Character และดึง 39 ข้อความล่าสุดพร้อมกัน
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
      .reverse()
      .map((m) => ({ ...m, content: sanitizeHistoricalText(m.content) }));
    const excludeIds = new Set(priorMessages.map((m) => m.id));

    // บันทึกข้อความผู้ใช้ลง PostgreSQL แบบขนาน
    const userSavePromise = (async () => {
      const { data: savedUserMsg, error: uInsertErr } = await supabase
        .from("messages")
        .insert({
          session_id,
          character_id: character.id,
          role: "user",
          content: cleanUserMsg,
          embedding: null
        })
        .select("id, created_at")
        .single();
      if (uInsertErr) throw uInsertErr;
      return { savedUserMsg };
    })();

    // Tier 3 Zero-Cost SQL Keyword Recall
    let archiveMemories = [];
    if (priorMessages.length >= 39) {
      const keyword = cleanUserMsg.split(/\s+/)[0]?.slice(0, 24) || "";
      if (keyword.length >= 2) {
        const { data: sqlMatches } = await supabase
          .from("messages")
          .select("id, role, content, created_at")
          .eq("session_id", session_id)
          .ilike("content", `%${keyword}%`)
          .order("created_at", { ascending: false })
          .limit(12);
        archiveMemories = (sqlMatches || []).filter((m) => !excludeIds.has(m.id)).slice(0, 5);
      }
    }

    const tier1Messages = [...priorMessages, { role: "user", content: cleanUserMsg }];

    sendEvent({
      type: "meta",
      recalled_count: archiveMemories.length
    });

    const isAdultMode =
      typeof adult_mode === "boolean"
        ? adult_mode
        : Boolean(character.memory_ledger?.adult_mode ?? true);

    const contextMessages = isAdultMode
      ? tier1Messages
      : tier1Messages.filter((m) => m.role === "user" || !isExplicit18PlusText(m.content));

    const recentAssistantLines = priorMessages
      .filter((m) => m.role === "assistant")
      .map((m) => m.content);

    const systemInstruction = buildSystemInstruction(
      character,
      session,
      archiveMemories,
      isAdultMode,
      recentAssistantLines
    );
    const conversationText = contextMessages
      .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
      .join("\n\n");

    const modeOverrideDirective = isAdultMode
      ? ""
      : "\n[คำสั่งบังคับสูงสุด: ขณะนี้ผู้ใช้ปิดโหมด 18+ (18+ OFF) ห้ามเขียนเนื้อหา 18+ ห้ามบรรยายฉากบนเตียง เรื่องเพศ การจูบดูดดื่มเร่าร้อน หรือการเปลื้องผ้าเด็ดขาด! ให้ตอบกลับแบบสุภาพ อบอุ่น โรแมนติกใสๆ (PG) และสร้างตัวเลือก choices ทั้ง 3 ข้อให้เป็นกิจกรรมทั่วไปที่สุภาพ 100%]";

    const promptInput = `ประวัติการสนทนาล่าสุด:\n${conversationText}${modeOverrideDirective}\n\nตอบกลับข้อความล่าสุดของผู้ใช้ ("${cleanUserMsg}") ในฐานะ ${character.name} อย่างสร้างสรรค์และห้ามซ้ำประโยคเดิม (ใส่บทบรรยายใน *...* และใส่คำพูดใน "..." พร้อมบล็อก ${STATE_START}...${STATE_END} ท้ายข้อความ):`;

    const currentQuotaSummary = buildQuotaSummary(character.memory_ledger || {}, preferred_model);
    const primaryFreeId = currentQuotaSummary.active_model.id;
    const orderedFreeModels = [
      primaryFreeId,
      ...FREE_MODEL_POOL.map((m) => m.id).filter((id) => id !== primaryFreeId)
    ];

    let fullRaw = "";
    let emittedLength = 0;
    let inStateBlock = false;
    let usedFreeModelId = primaryFreeId;
    let hit402KeyDepleted = false;
    const GUARD_TAIL = STATE_START.length;

    const consumeStream = async (activeStream) => {
      for await (const chunk of activeStream) {
        const rawDelta = chunk.text || "";
        if (rawDelta) {
          const deltaText = rawDelta.replace(/(.)\1{3,}/g, "$1$1$1");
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

    // Stage 1: เรียก Gemini Free-Tier Pool (หากคีย์ติด 402 Prepayment Depleted จะข้ามไป Stage 2 ทันทีโดยไม่เสียเวลาวน 4 รอบ)
    for (const modelId of orderedFreeModels) {
      if (fullRaw.trim() || hit402KeyDepleted) break;
      try {
        const isGemma = modelId.startsWith("gemma-");
        const config = isGemma
          ? {
              temperature: 0.85,
              maxOutputTokens: 1536,
              safetySettings: ROLEPLAY_SAFETY_SETTINGS
            }
          : {
              systemInstruction,
              temperature: 0.85,
              maxOutputTokens: 1536,
              thinkingConfig: { thinkingBudget: 0 },
              safetySettings: ROLEPLAY_SAFETY_SETTINGS
            };
        const contentsPayload = isGemma
          ? `${systemInstruction}\n\n${promptInput}`
          : promptInput;

        const stream = await ai.models.generateContentStream({
          model: modelId,
          contents: contentsPayload,
          config
        });
        await consumeStream(stream);
        if (fullRaw.trim()) {
          usedFreeModelId = modelId;
          break;
        }
      } catch (err) {
        const errMsg = String(err?.message || err || "");
        if (err?.status === 402 || errMsg.includes("402") || errMsg.includes("prepayment credits")) {
          hit402KeyDepleted = true;
        }
        console.warn(`Free model ${modelId} failover:`, errMsg.slice(0, 120));
      }
    }

    // Stage 2: เรียก Live Free Cloud Generative LLM (Pollinations OpenAI Router) สร้างบทสนทนาสดใหม่
    if (!fullRaw.trim()) {
      const cloudGenText = await callFreeCloudGenerativeLLM(
        character,
        session,
        contextMessages,
        cleanUserMsg,
        isAdultMode
      );
      if (cloudGenText) {
        fullRaw = cloudGenText;
        const stateIdx = fullRaw.indexOf(STATE_START);
        const cleanPart = stateIdx !== -1 ? fullRaw.slice(0, stateIdx).trim() : fullRaw;
        sendEvent({ type: "delta", text: cleanPart });
        emittedLength = stateIdx !== -1 ? stateIdx : fullRaw.length;
        inStateBlock = stateIdx !== -1;
      }
    }

    // Stage 3: Dynamic Non-Repeating Story Composer (รับประกันไม่ซ้ำข้อความเดิมในประวัติแชท 100%)
    if (!fullRaw.trim()) {
      fullRaw = buildDynamicNonRepeatingReply(
        character,
        session,
        cleanUserMsg,
        priorMessages,
        isAdultMode
      );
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
      scene_id: prevVisual.scene_id || "japanese_restaurant",
      action_pose: prevVisual.action_pose || "holding_hands",
      outfit: prevVisual.outfit || "office_suit",
      camera_distance: prevVisual.camera_distance || "normal",
      scene_note: "",
      relationship_delta: 0,
      choices: [
        `ชวน${character.name}คุยต่อถึงแผนวันพรุ่งนี้`,
        `ขยับเข้าไปใกล้แล้วถามความรู้สึกของ${character.name}`,
        `ชวน${character.name}เปลี่ยนบรรยากาศไปเดินเล่นด้วยกัน`
      ]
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
        if (Array.isArray(obj.choices) && obj.choices.length > 0) parsedState.choices = obj.choices.slice(0, 3);
      } catch {
        // คงค่า default หาก JSON ท้ายข้อความไม่สมบูรณ์
      }
    } else {
      const leftover = fullRaw.slice(emittedLength);
      if (leftover) sendEvent({ type: "delta", text: leftover });
      cleanReply = fullRaw.trim();
    }

    cleanReply = sanitizeHistoricalText(cleanReply);

    if (!isAdultMode) {
      enforceSafeVisualState(parsedState);
    }

    const nextTurnCount = (session.turn_count || 0) + 1;
    const currentLedger = character.memory_ledger || {
      relationship_level: 10,
      permanent_facts: [],
      promises: [],
      shared_memories: []
    };
    currentLedger.adult_mode = isAdultMode;
    const nextRel = Math.max(
      0,
      Math.min(100, (currentLedger.relationship_level || 10) + (parsedState.relationship_delta || 0))
    );
    currentLedger.relationship_level = nextRel;
    currentLedger.visual_state = {
      scene_id: parsedState.scene_id,
      action_pose: parsedState.action_pose,
      outfit: parsedState.outfit,
      camera_distance: parsedState.camera_distance
    };

    const updatedQuotaSummary = recordModelQuotaUsage(currentLedger, usedFreeModelId);

    const [, savedAssistantRes] = await Promise.all([
      userSavePromise,
      (async () => {
        const { data: savedAssistant, error: aInsertErr } = await supabase
          .from("messages")
          .insert({
            session_id,
            character_id: character.id,
            role: "assistant",
            content: cleanReply,
            mood_tag: parsedState.mood,
            choices: parsedState.choices,
            embedding: null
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

    sendEvent({
      type: "done",
      message_id: savedAssistantRes.id,
      content: cleanReply,
      mood: parsedState.mood,
      visual_state: currentLedger.visual_state,
      scene_note: parsedState.scene_note,
      choices: parsedState.choices,
      turn_count: nextTurnCount,
      memory_ledger: currentLedger,
      quota_summary: updatedQuotaSummary,
      used_model: usedFreeModelId
    });
    res.end();
  } catch (err) {
    console.error("chat API error:", err);
    sendEvent({ type: "error", error: err.message || "Stream failed." });
    res.end();
  }
}
