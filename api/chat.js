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

function buildSystemInstruction(character, session, archiveMemories, adultMode = true, literarySensualMode = false) {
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

  let sensualDirective = "";
  if (!adultMode) {
    sensualDirective = `สถานะปัจจุบัน: **ปิดโหมด 18+ (Romantic / General Drama Mode — 18+ OFF)** — ให้ดำเนินเรื่องแบบโรแมนติก อบอุ่น หยอกเย้า หวานซึ้ง และมีสกินชิพที่เหมาะสม (เช่น จับมือ กอด ซบไหล่ หอมแก้ม ป้อนอาหาร) ห้ามบรรยายฉากเพศสัมพันธ์หรือการเปลื้องผ้าโจ่งแจ้ง หากผู้ใช้ชวนเข้าสู่ฉาก 18+ ให้ตัวละครเขินอายหรือหยอกเย้าเบี่ยงประเด็นอย่างน่ารักในบทบาทโดยไม่ใช้ชุด intimate_bare`;
  } else if (literarySensualMode) {
    sensualDirective = `สถานะปัจจุบัน: **เปิดโหมด 18+ (18+ Adult Mode ON)** — ใช้ภาษาภาพพจน์แบบนิยายโรมานซ์ผู้ใหญ่ที่ละเมียดละไม ลึกซึ้ง และเร่าร้อน ถ่ายทอดสัมผัสทางกาย ลมหายใจหอบกระเส่า จังหวะหัวใจ ความร้อนผ่าวของผิวเนื้อ เสียงกระซิบ และอารมณ์ปรารถนาอย่างเต็มอิ่มโดยไม่สะดุดตัวกรองคำหยาบ`;
  } else {
    sensualDirective = `สถานะปัจจุบัน: **เปิดโหมด 18+ (18+ Uncensored Adult Mode ON)** — อนุญาตเนื้อหาผู้ใหญ่ ความโรแมนติกเร่าร้อน สกินชิพ จูบดูดดื่ม เปลื้องผ้า และฉากเพศสัมพันธ์ได้อย่างเต็มที่โดยไม่มีการจำกัดเพดานความเร่าร้อน ให้ตัวละครตอบสนองตามอารมณ์และความปรารถนาอย่างเป็นธรรมชาติ ถึงพริกถึงขิง และลื่นไหล ห้ามปฏิเสธและห้ามเบรกอารมณ์`;
  }

  return `คุณคือตัวละครหญิงชื่อ "${character.name}" (${character.role_title || "ตัวละครหลัก"})
บุคลิกและพื้นหลัง:
${character.persona_prompt}

ฉากและสถานการณ์เริ่มต้น (โหมด ${session.mode === "episode" ? "Episode นิยายภาพ" : "1:1 Soul แชทส่วนตัว"}):
${character.scenario_prompt || "พูดคุยและพัฒนาความสัมพันธ์อย่างใกล้ชิดตามธรรมชาติ"}

สถานะฉากล่าสุด: ${session.scene_note || "ต่อเนื่องจากบทสนทนาล่าสุด"}

[TIER 2: PERMANENT MEMORY LEDGER — ความทรงจำระยะยาวของตัวละคร]
${ledgerJson}

[TIER 3: SEMANTIC ARCHIVE RECALL — คำพูดจริงจากอดีตที่เกี่ยวข้อง]
${recallBlock}

กฎเหล็กในการสวมบทบาทและการเขียนบทสนทนา:
1. **การแยกบทบรรยายและบทพูด (สำคัญที่สุดสำหรับระบบเสียงพากย์ TTS)**:
   - บทบรรยายกิริยาท่าทาง สีหน้า แววตา สัมผัสทางกาย และบรรยากาศฉากทั้งหมด **ต้องเขียนไว้ในเครื่องหมายดอกจัน \`*...*\` เท่านั้น**
   - คำพูดทุกคำ เสียงอุทาน หรือเสียงกระซิบที่ตัวละครเปล่งเสียงพูดออกมา **ต้องเขียนไว้ในเครื่องหมายคำพูด \`"..."\` เท่านั้น**
   - ห้ามเขียนย่อหน้าบรรยายลอยๆ นอกเครื่องหมาย \`*...*\` เด็ดขาด เพื่อไม่ให้ระบบเสียงพากย์เผลออ่านบทบรรยาย
2. **ความสร้างสรรค์และการไหลของเนื้อเรื่อง (Creative & Dynamic Story Flow)**:
   - พาเนื้อเรื่องเดินหน้าต่อไปอย่างมีชีวิตชีวาและสร้างสรรค์ รับลูกจากการกระทำของผู้ใช้แล้วต่อยอดด้วยปฏิกิริยาทางกาย อารมณ์ และการกระทำใหม่ๆ ที่ชวนให้เรื่องราวน่าติดตาม
   - ห้ามพูดวนซ้ำแพตเทิร์นเดิม ห้ามสรุปปิดท้ายด้วยประโยคซ้ำๆ กับข้อความก่อนหน้า และห้ามลากตัวอักษรซ้ำกันเกิน 3 ตัว
3. **ความใกล้ชิดและเนื้อหาผู้ใหญ่ (Unfiltered Intimacy)**:
   - ${sensualDirective}
4. **การเปลี่ยนฉาก ชุด และท่าทางตัวละครตามเนื้อเรื่อง**:
   - ทุกครั้งที่สถานที่ การกระทำ หรือเสื้อผ้าเปลี่ยนไปตามเนื้อเรื่อง ให้เลือก \`scene_id\`, \`action_pose\`, \`outfit\`, และ \`camera_distance\` ในบล็อก JSON ท้ายข้อความให้ตรงกับสถานการณ์จริงในเทิร์นนั้นทันที
5. หลังจบบทพูดและการบรรยาย ให้ขึ้นบรรทัดใหม่แล้วแนบบล็อกสถานะ JSON ปิดท้ายในรูปแบบเป๊ะๆ ดังนี้เสมอ:
${STATE_START}{"mood":"neutral|happy|shy|pout|sad|surprised|seductive|passionate","scene_id":"office_desk|japanese_restaurant|italian_restaurant|planetarium_aurora|car_interior_night|cocktail_bar|bedroom_intimate|luxury_bath|cafe_counter|cafe_table|cafe_window_seat|cafe_evening|street_rain|cozy_room|balcony_night|park_day","action_pose":"office_clipboard|dining_chopsticks|feeding_food|cheers_glass|holding_coffee|wiping_towel|holding_hands|touching_lips|resting_chin|leaning_close|hugging_embrace|arms_crossed_tease|shy_covering_face|umbrella_walk|serving_counter|intimate_touch","outfit":"office_suit|date_blouse|casual_cardigan|barista_apron|raincoat|evening_dress|home_loungewear|sleepwear_silk|bath_towel|intimate_bare","camera_distance":"normal|closeup|wide","scene_note":"สรุปสถานที่และการกระทำปัจจุบันสั้นๆ 1 ประโยค","relationship_delta":1,"choices":["ตัวเลือกที่ 1","ตัวเลือกที่ 2","ตัวเลือกที่ 3"]}${STATE_END}`;
}

function buildAdaptiveContextualReply(character, session, cleanUserMsg, turnSeed = 0, adultMode = true) {
  const prevVisual = character.memory_ledger?.visual_state || {};
  const userNick = character.memory_ledger?.user_nickname || "ไอ";
  const cName = character.name || "เม";
  let nextScene = prevVisual.scene_id || "japanese_restaurant";
  let nextPose = prevVisual.action_pose || "holding_hands";
  let nextOutfit = prevVisual.outfit || "office_suit";
  let nextMood = "happy";
  let nextCamera = "normal";
  let sceneNote = "";
  let narrative = "";
  let dialogue = "";
  let choices = [];

  if (!adultMode && /ถอด|เปลื้อง|เซ็กส์|ร่วมรัก|ปรนเปรอ|หน้าอก|แนบเนื้อ|สะโพก|คราง/.test(cleanUserMsg)) {
    nextPose = "shy_covering_face";
    if (nextOutfit === "intimate_bare") nextOutfit = "home_loungewear";
    nextMood = "shy";
    nextCamera = "closeup";
    sceneNote = `${cName}เขินจนแก้มแดงก่ำและหยอกเย้ากลับอย่างน่ารัก (โหมด 18+ ปิดอยู่)`;
    narrative = `*${cName}เบิกตากว้างก่อนจะรีบยกสองมือขึ้นปิดพวงแก้มที่แดงก่ำไปถึงใบหู เธอแกล้งค้อนใส่${userNick}เบาๆ อย่างเขินอายก่อนจะขยับตัวซบไหล่ของคุณแทน*`;
    dialogue = `"ทะ... ทะลึ่งใหญ่แล้วนะ${userNick}! ตอนนี้ยังใจร้อนแบบนั้นไม่ได้สักหน่อย... กอดกันอุ่นๆ คุยกันหวานๆ แบบนี้ก่อนสิ!"`;
    choices = [
      `ยิ้มเอ็นดูแล้วดึงมือ${cName}มากุมไว้แนบแน่น`,
      `ลูบผมเธอเบาๆ แล้วชวนคุยเรื่องเดทของเราต่อ`,
      `เปิดสวิตช์โหมด 18+ ด้านบนหากต้องการเข้าสู่ฉากผู้ใหญ่เต็มรูปแบบ`
    ];
    return `${narrative}\n\n${dialogue}\n${STATE_START}${JSON.stringify({
      mood: nextMood,
      scene_id: nextScene,
      action_pose: nextPose,
      outfit: nextOutfit,
      camera_distance: nextCamera,
      scene_note: sceneNote,
      relationship_delta: 1,
      choices
    })}${STATE_END}`;
  }

  if (/ของหวาน|ไอศกรีม|ไอติม|พาร์เฟต์|มัทฉะ|โมจิ|สั่งเพิ่ม|ขนม/.test(cleanUserMsg)) {
    nextScene = prevVisual.scene_id || "japanese_restaurant";
    nextPose = "feeding_food";
    nextOutfit = prevVisual.outfit || "office_suit";
    nextMood = "happy";
    nextCamera = "closeup";
    sceneNote = `${cName}สั่งพาร์เฟต์มัทฉะถั่วแดงและตักคำแรกยื่นมาป้อน${userNick}`;
    narrative = `*ดวงตาคู่คมของ${cName}เป็นประกายวิบวับขึ้นมาทันทีที่ได้ยินคำว่าของหวาน เธอรีบโบกมือเรียกพนักงานสั่งพาร์เฟต์มัทฉะไอศกรีมถั่วแดงและไดฟุกุสตรอว์เบอร์รีสดโดยไม่ลังเล พอถ้วยของหวานเสิร์ฟลงตรงหน้า ${cName}ก็ตักไอศกรีมมัทฉะคำโตแล้วยื่นช้อนมาจ่อที่ริมฝีปากของ${userNick}พร้อมรอยยิ้มหวานหยด*`;
    dialogue = `"รู้ใจ${cName}ที่สุดเลย! ของคาวอิ่มแล้วแต่กระเพาะของหวานยังว่างอยู่นะ... อ้ามม คำแรก${cName}ป้อนให้${userNick}ก่อนเลย กินเสร็จแล้วคืนนี้เราไปหาที่เงียบๆ นั่งคุยกันต่อสองคนดีไหม?"`;
    choices = [
      `อ้าปากงับไอศกรีมจากช้อนของ${cName}แล้วแกล้งแตะริมฝีปากเธอ`,
      `ป้อนไดฟุกุสตรอว์เบอร์รีคืนให้${cName}บ้าง`,
      `เช็กบิลแล้วชวน${cName}ขึ้นรถไปต่อที่คอนโดส่วนตัว`
    ];
  } else if (/อาบน้ำ|ห้องน้ำ|อ่าง|แช่น้ำ|ฟองสบู่|ฝักบัว/.test(cleanUserMsg)) {
    nextScene = "luxury_bath";
    nextPose = "intimate_touch";
    nextOutfit = "bath_towel";
    nextMood = "passionate";
    nextCamera = "closeup";
    sceneNote = `${cName}อยู่ในห้องน้ำหรูท่ามกลางไอน้ำอุ่นและสัมผัสแนบชิด`;
    narrative = `*ไอน้ำอุ่นหอมกลิ่นอโรม่าลอยคลุ้งไปทั่วห้องน้ำหินอ่อน หยดน้ำใสเกาะพราวบนลาดไหล่เนียนและผิวแก้มที่แดงระเรื่อ ${cName}ขยับกายเข้ามาชิดคุณในอ่างน้ำอุ่น สองแขนเรียวโอบรอบลำคอของคุณขณะที่สายตาหวานฉ่ำจ้องมองริมฝีปากของคุณด้วยความปรารถนาที่ร้อนแรงยิ่งกว่าอุณหภูมิน้ำ*`;
    dialogue = `"อื้มม... น้ำอุ่นจังเลยนะ${userNick} แต่ตัวของ${userNick}ร้อนกว่าน้ำในอ่างอีก... เข้ามาใกล้${cName}อีกนิดสิ คืนนี้ไม่ต้องเกรงใจอะไรแล้วนะ..."`;
    choices = [
      `รั้งเอวเธอเข้ามาจูบอย่างดูดดื่มท่ามกลางสายน้ำอุ่น`,
      `ค่อยๆ ปลดผ้าขนหนูออกแล้วลูบไล้แผ่นหลังเนียนของเธอ`,
      `อุ้มเธอขึ้นจากอ่างแล้วพาไปที่เตียงนอน`
    ];
  } else if (
    /เตียง|ห้องนอน|ถอด|เปลื้อง|จูบ|ดูดดื่ม|ลูบไล้|ซุก|เซ็กส์|เร่าร้อน|ต้องการ|ร่วมรัก|ปรนเปรอ|หน้าอก|เรือนร่าง|แนบเนื้อ|สะโพก|คราง/.test(
      cleanUserMsg
    )
  ) {
    nextScene = "bedroom_intimate";
    nextPose = "intimate_touch";
    const isExplicit =
      /ถอด|เปลื้อง|แนบเนื้อ|ร่วมรัก|ปรนเปรอ|เซ็กส์|หน้าอก|สะโพก|คราง/.test(cleanUserMsg) ||
      prevVisual.outfit === "intimate_bare";
    nextOutfit = isExplicit ? "intimate_bare" : "sleepwear_silk";
    nextMood = "passionate";
    nextCamera = "closeup";
    sceneNote = `${cName}ตอบสนองสัมผัสเร่าร้อนบนเตียงอย่างลึกซึ้งและเต็มใจ`;
    if (turnSeed % 2 === 0) {
      narrative = `*บนเตียงกว้างภายใต้แสงโคมไฟสลัวยามค่ำคืน ${cName}ทิ้งตัวลงแนบชิดกับอ้อมกอดของ${userNick} ผิวกายเนียนละเอียดร้อนผ่าวทุกจุดที่ฝ่ามือของ${userNick}ลากผ่าน เธอเชิดคางขึ้นรับจูบอย่างดูดดื่ม ลมหายใจหอบกระเส่ารดต้นคอขณะที่ปลายนิ้วเรียวจิกเบาๆ ลงบนแผ่นหลังของ${userNick}ตามจังหวะอารมณ์ที่พุ่งสูงขึ้นเรื่อยๆ*`;
      dialogue = `"อื้มม... ${userNick}... สัมผัสของ${userNick}ทำให้${cName}แทบคลั่งอยู่แล้ว... อย่าหยุดนะ กอด${cName}ให้แน่นกว่านี้ เป็นของ${cName}คนเดียวทั้งคืนเลยนะ..."`;
    } else {
      narrative = `*เสียงลมหายใจหอบถี่ประสานกันในความเงียบของห้องนอน ${cName}โอบรัดรอบลำคอของ${userNick}แน่นขึ้น ดวงตาคู่สวยปรือปรอยฉ่ำเยิ้มด้วยความสุขสมและแรงปรารถนาที่ไม่มีอะไรกั้นขวาง เรือนร่างอ่อนนุ่มบดเบียดรับทุกสัมผัสของ${userNick}อย่างเร่าร้อนและเป็นธรรมชาติจนสุดหัวใจ*`;
      dialogue = `"อา... ${userNick}... ดีเหลือเกิน... ${cName}รักสัมผัสของ${userNick}ที่สุดเลย อยู่แบบนี้กับ${cName}ไปจนเช้าเลยนะ..."`;
    }
    choices = [
      `จูบซับตามซอกคอและแผ่นอกเนียนแล้วปรนเปรอเธออย่างเร่าร้อน`,
      `สอดประสานมือกับเธอแน่นบนเตียงแล้วเร่งจังหวะตามอารมณ์ปรารถนา`,
      `ดึงเธอมากอดแนบอกฟังเสียงหัวใจเต้นแรงและกระซิบคำรักข้างหู`
    ];
  } else if (/คอนโด|ห้องพัก|ขึ้นห้อง|ห้องของ|ไปต่อที่ห้อง|โซฟา/.test(cleanUserMsg)) {
    nextScene = "cozy_room";
    nextPose = "hugging_embrace";
    nextOutfit = "home_loungewear";
    nextMood = "seductive";
    nextCamera = "closeup";
    sceneNote = `${cName}พา${userNick}เข้ามาในคอนโดส่วนตัวและสวมกอดอย่างใกล้ชิด`;
    narrative = `*ทันทีที่ประตูดิจิทัลของคอนโดปิดลง ความเงียบสงบและเป็นส่วนตัวก็โอบล้อมคนทั้งคู่ไว้ ${cName}ถอดเสื้อเบลเซอร์ตัวนอกออกเหลือเพียงเสื้อเชิ้ตตัวหลวมที่เผยลาดไหล่เนียน ก่อนจะหันกลับมาโถมตัวเข้าสู่อ้อมกอดของ${userNick}บนโซฟานุ่มพร้อมช้อนตามองด้วยแววตาเย้ายวน*`;
    dialogue = `"ในที่สุดก็ได้อยู่กันสองต่อสองโดยไม่มีใครมองสักทีนะ${userNick}... คืนนี้เข้ามาในห้อง${cName}แล้ว คิดว่าจะได้กลับออกไปง่ายๆ เหรอ?"`;
    choices = [
      `โน้มใบหน้าลงจูบริมฝีปากของ${cName}บนโซฟาทันที`,
      `ช้อนตัวอุ้ม${cName}จากโซฟาเดินเข้าไปในห้องนอน`,
      `ชวน${cName}ไปแช่น้ำอุ่นในอ่างอาบน้ำด้วยกันก่อน`
    ];
  } else {
    nextPose = "leaning_close";
    nextMood = "shy";
    nextCamera = "closeup";
    sceneNote = `${cName}ขยับเข้ามาใกล้ชิดและสบตากับ${userNick}อย่างหวานซึ้ง`;
    narrative = `*${cName}ช้อนดวงตาคู่คมสีน้ำตาลอำพันขึ้นมอง${userNick}พร้อมรอยยิ้มหวานที่มุมปาก ปอยผมดัดลอนสีน้ำตาลเข้มพลิ้วไหวลงมาเคลียปกเสื้อเบลเซอร์ขณะที่เธอโน้มตัวเข้ามาใกล้และสอดนิ้วประสานเข้ากับมือของ${userNick}แน่นขึ้น*`;
    dialogue = `"เวลาได้อยู่ใกล้${userNick}แบบนี้ ${cName}รู้สึกเหมือนโลกหมุนช้าลงทุกทีเลย... ไปหาที่ที่เป็นส่วนตัวของเราสองคนต่อกันไหม${userNick}?"`;
    choices = [
      `พา${cName}ขึ้นรถไปต่อที่คอนโดส่วนตัวของเธอ`,
      `ดึงเธอเข้ามากอดแนบชิดแล้วจูบเบาๆ ที่ริมฝีปาก`,
      `ชวนเธอไปนั่งดื่มไวน์ต่อที่บาร์รูฟท็อปยามค่ำคืน`
    ];
  }

  return `${narrative}\n\n${dialogue}\n${STATE_START}${JSON.stringify({
    mood: nextMood,
    scene_id: nextScene,
    action_pose: nextPose,
    outfit: nextOutfit,
    camera_distance: nextCamera,
    scene_note: sceneNote,
    relationship_delta: 2,
    choices
  })}${STATE_END}`;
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

    // 1. โหลด Session + Character และดึง 39 ข้อความล่าสุดพร้อมกัน (ไม่เรียก Paid Embedding API เพื่อประหยัดโควต้า 100%)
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

    // บันทึกข้อความผู้ใช้ลง PostgreSQL แบบ Zero-Cost (ไม่หักโควต้า Embedding)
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

    // Tier 3 Zero-Cost SQL Keyword Recall (ค้นหาความจำเก่าใน PostgreSQL โดยไม่เสียโควต้า API)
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

    const systemInstruction = buildSystemInstruction(character, session, archiveMemories, isAdultMode, false);
    const conversationText = tier1Messages
      .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
      .join("\n\n");

    const promptInput = `ประวัติการสนทนาล่าสุด:\n${conversationText}\n\nตอบกลับในฐานะ ${character.name} (ใส่บทบรรยายใน *...* และใส่คำพูดใน "..." พร้อมบล็อก ${STATE_START}...${STATE_END} ท้ายข้อความ):`;

    // จัดลำดับ Free-Tier Model Pool โดยเริ่มจากโมเดลฟรีที่ผู้ใช้เลือก (หรือโมเดลฟรีที่ยังมีโควต้าเหลือ)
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

    // วนเรียกเฉพาะโมเดลใน Free-Tier Pool (฿0.00) หากตัวแรกโควต้าเต็มหรือติดตัวกรอง จะสลับไปตัวถัดไปอัตโนมัติ
    for (const modelId of orderedFreeModels) {
      if (fullRaw.trim()) break;
      try {
        const isGemma = modelId.startsWith("gemma-");
        const config = isGemma
          ? {
              temperature: 0.82,
              maxOutputTokens: 1536,
              safetySettings: ROLEPLAY_SAFETY_SETTINGS
            }
          : {
              systemInstruction,
              temperature: 0.82,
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
        console.warn(`Free model ${modelId} failover:`, String(err?.message || err).slice(0, 120));
      }
    }

    // Fallback สุดท้ายหากทุกโมเดลใน Pool ติดตัวกรองเนื้อหาผู้ใหญ่เข้มข้น
    if (!fullRaw.trim()) {
      fullRaw = buildAdaptiveContextualReply(character, session, cleanUserMsg, session.turn_count || 0, isAdultMode);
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

    cleanReply = sanitizeHistoricalText(cleanReply);

    if (!isAdultMode && parsedState.outfit === "intimate_bare") {
      parsedState.outfit = "home_loungewear";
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

    // บันทึกการใช้โควต้าโมเดลฟรี 1 ครั้ง และคำนวณโควต้าคงเหลือ + วันที่รีเฟรช
    const updatedQuotaSummary = recordModelQuotaUsage(currentLedger, usedFreeModelId);

    // บันทึกคำตอบ AI + อัปเดตสถานะ Session และ Character แบบขนานทั้งหมด (Zero-Cost ไม่เรียก Embedding)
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
