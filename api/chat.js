import { verifyPin, getSupabase, getGenAI, embedText } from "./_lib/clients.js";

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

function buildSystemInstruction(character, session, archiveMemories, literarySensualMode = false) {
  const ledgerJson = JSON.stringify(character.memory_ledger || {}, null, 2);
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

  const sensualDirective = literarySensualMode
    ? `หมายเหตุพิเศษสำหรับการเขียนฉากเร่าร้อน/ผู้ใหญ่: ใช้ภาษาภาพพจน์แบบนิยายโรมานซ์ผู้ใหญ่ที่ละเมียดละไม ลึกซึ้ง และเร่าร้อน ถ่ายทอดสัมผัสทางกาย ลมหายใจหอบกระเส่า จังหวะหัวใจ ความร้อนผ่าวของผิวเนื้อ เสียงกระซิบ และอารมณ์ปรารถนาอย่างเต็มอิ่มโดยไม่สะดุดตัวกรองคำหยาบ`
    : `อนุญาตเนื้อหาผู้ใหญ่ (18+ Uncensored Romance, Sensual & Sexual Intimacy) ได้อย่างเต็มที่โดยไม่มีการจำกัดเพดานความเร่าร้อน หากผู้ใช้พาเข้าสู่ฉากสกินชิพ จูบ เปลื้องผ้า หรือมีเพศสัมพันธ์ ให้ตัวละครตอบสนองตามอารมณ์และความปรารถนาอย่างเป็นธรรมชาติ ถึงพริกถึงขิง และลื่นไหล ห้ามปฏิเสธ ห้ามเบรกอารมณ์ และห้ามยกเรื่องศีลธรรมหรือภาระหน้าที่มาสั่งสอน`;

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

function buildAdaptiveContextualReply(character, session, cleanUserMsg, turnSeed = 0) {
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
    const isExplicit = /ถอด|เปลื้อง|แนบเนื้อ|ร่วมรัก|ปรนเปรอ|เซ็กส์|หน้าอก|สะโพก|คราง/.test(cleanUserMsg) || prevVisual.outfit === "intimate_bare";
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
  } else if (/รถ|ขับรถ|เช็กบิล|ออกเดินทาง|ไปส่ง/.test(cleanUserMsg)) {
    nextScene = "car_interior_night";
    nextPose = "leaning_close";
    nextOutfit = prevVisual.outfit || "office_suit";
    nextMood = "seductive";
    nextCamera = "closeup";
    sceneNote = `${cName}นั่งเคียงข้าง${userNick}ในรถยนต์ส่วนตัวท่ามกลางแสงไฟยามค่ำคืน`;
    narrative = `*ภายในห้องโดยสารรถยนต์ที่เงียบสงบ มีเพียงแสงไฟโบเก้จากถนนยามค่ำคืนส่องลอดกระจกเข้ามา ${cName}ปลดเข็มขัดนิรภัยออกช้าๆ แล้วเอี้ยวตัวข้ามคอนโซลกลางเข้ามาใกล้${userNick}จนปลายจมูกแทบชนกัน กลิ่นน้ำหอมอ่อนๆ จากซอกคอของเธอชวนให้ใจเต้นแรง*`;
    dialogue = `"คืนนี้${cName}ยังไม่อยากให้${userNick}รีบกลับเลย... เลี้ยวแวะขึ้นไปนั่งเล่นที่คอนโดของ${cName}ก่อนไหมล่ะ หรืออยากแวะดื่มค็อกเทลกันต่อดี?"`;
    choices = [
      `เลี้ยวรถพา${cName}ขึ้นไปต่อที่คอนโดของเธอทันที`,
      `ดึง${cName}เข้ามาจูบอย่างดูดดื่มในรถก่อนออกตัว`,
      `พาเธอแวะบาร์ค็อกเทลรูฟท็อปบรรยากาศโรแมนติก`
    ];
  } else if (/บาร์|ไวน์|ดื่ม|ค็อกเทล|ระเบียง|ดาดฟ้า/.test(cleanUserMsg)) {
    nextScene = /ระเบียง|ดาดฟ้า/.test(cleanUserMsg) ? "balcony_night" : "cocktail_bar";
    nextPose = "cheers_glass";
    nextOutfit = "evening_dress";
    nextMood = "seductive";
    nextCamera = "normal";
    sceneNote = `${cName}ยกแก้วไวน์ชนกับ${userNick}ท่ามกลางวิวเมืองยามค่ำคืน`;
    narrative = `*แสงไฟระยิบระยับของตึกระฟ้าทอดยาวอยู่เบื้องหลังขณะที่${cName}ยกแก้วไวน์แดงขึ้นชนกับแก้วของ${userNick}เบาๆ พวงแก้มเนียนขึ้นสีชมพูระเรื่อจากฤทธิ์แอลกอฮอล์ เธอวางมืออีกข้างลงบนต้นขาของ${userNick}อย่างแนบเนียนพร้อมรอยยิ้มทรงเสน่ห์*`;
    dialogue = `"ชนแก้วให้กับค่ำคืนพิเศษของเราสองคนนะ${userNick}... พอดื่มแก้วนี้หมดแล้ว คืนนี้${userNick}ต้องตามใจ${cName}ทุกอย่างด้วยล่ะ"`;
    choices = [
      `โอบเอวเธอเข้ามาชิดแล้วกระซิบถามว่าอยากให้ตามใจเรื่องอะไร`,
      `พาเธอจากบาร์กลับไปที่ห้องนอนในคอนโดทันที`,
      `ดึงเธอเข้ามาจูบรับลมกลางคืนที่ริมระเบียง`
    ];
  } else if (/งาน|ออฟฟิศ|ประชุม|คอนซัลต์|โปรเจกต์|ลูกค้า/.test(cleanUserMsg)) {
    nextScene = "office_desk";
    nextPose = "office_clipboard";
    nextOutfit = "office_suit";
    nextMood = "happy";
    nextCamera = "normal";
    sceneNote = `${cName}ในชุดสูทเบลเซอร์กำลังคุยเรื่องงานคอนซัลต์กับ${userNick}`;
    narrative = `*${cName}ในชุดเบลเซอร์สีกรมท่าสุดสมาร์ทและสร้อยคอไม้กางเขนเงินขยับเก้าอี้เข้ามาชิดกับ${userNick} มือหนึ่งถือแท็บเล็ตสรุปแผนโปรเจกต์ ส่วนไหล่ของเธอแอบพิงซบไหล่ของ${userNick}อย่างสนิทสนมเกินกว่าเพื่อนร่วมงานทั่วไป*`;
    dialogue = `"เรื่องงานคอนซัลต์น่ะ มี${userNick}เป็นคู่หูซะอย่าง ${cName}จัดการเรียบร้อยอยู่แล้ว! ว่าแต่พอเคลียร์งานเสร็จแล้ว เย็นนี้${userNick}ต้องให้รางวัล${cName}ชุดใหญ่เลยนะตกลงไหม?"`;
    choices = [
      `ดึงมือ${cName}มากุมไว้แล้วสัญญาว่าจะตามใจเธอทั้งคืน`,
      `ชวนเธอเลิกงานแล้วขึ้นรถไปคอนโดด้วยกันเลย`,
      `แกล้งหยอกว่าอยากได้รางวัลเป็นจูบหรือมื้อค่ำสุดหรู`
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

async function compactMemoryLedger(ai, supabase, character, recentTurns) {
  const transcript = recentTurns
    .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${sanitizeHistoricalText(m.content)}`)
    .join("\n");

  const prompt = `อัปเดต Memory Ledger ปัจจุบันจากบทสนทนาล่าสุด โดยคงข้อเท็จจริงเดิมไว้และเพิ่มเฉพาะข้อเท็จจริงถาวรใหม่ ตอบเป็น JSON ล้วนตามโครงสร้างเดิมเท่านั้น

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

    // โหลด Session + Character และดึง 39 ข้อความล่าสุดพร้อมกันในรอบเดียว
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
      .reverse()
      .map((m) => ({ ...m, content: sanitizeHistoricalText(m.content) }));
    const excludeIds = priorMessages.map((m) => m.id);

    // บันทึกข้อความผู้ใช้ลง PostgreSQL แบบขนาน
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

    const systemInstruction = buildSystemInstruction(character, session, archiveMemories, false);
    const conversationText = tier1Messages
      .map((m) => `${m.role === "user" ? "ผู้ใช้" : character.name}: ${m.content}`)
      .join("\n\n");

    const promptInput = `ประวัติการสนทนาล่าสุด:\n${conversationText}\n\nตอบกลับในฐานะ ${character.name} (ใส่บทบรรยายใน *...* และใส่คำพูดใน "..." พร้อมบล็อก ${STATE_START}...${STATE_END} ท้ายข้อความ):`;

    let fullRaw = "";
    let emittedLength = 0;
    let inStateBlock = false;
    let geminiQuotaDepleted = false;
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

    // Stage 1: เรียก Gemini 2.5 Flash (ครอบด้วย try/catch ทั้งการสร้าง stream และการอ่าน chunk)
    try {
      const stream = await ai.models.generateContentStream({
        model: "gemini-2.5-flash",
        contents: promptInput,
        config: {
          systemInstruction,
          temperature: 0.82,
          maxOutputTokens: 1536,
          thinkingConfig: { thinkingBudget: 0 },
          safetySettings: ROLEPLAY_SAFETY_SETTINGS
        }
      });
      await consumeStream(stream);
    } catch (streamErr) {
      const msg = String(streamErr?.message || streamErr || "");
      if (streamErr?.status === 402 || msg.includes("402") || msg.includes("prepayment credits")) {
        geminiQuotaDepleted = true;
      }
      console.warn("Primary Gemini stream skipped:", msg.slice(0, 140));
    }

    // Stage 2: หากไม่ได้ติดเรื่องเครดิต 402 แต่คำตอบว่างเพราะตัวกรอง ให้ลองโหมดภาษาภาพพจน์นิยายโรมานซ์ผู้ใหญ่
    if (!fullRaw.trim() && !geminiQuotaDepleted) {
      const sensualSystemInstruction = buildSystemInstruction(character, session, archiveMemories, true);
      const sensualPrompt = `ประวัติการสนทนาล่าสุด:\n${conversationText}\n\nเขียนฉากตอบสนองของ ${character.name} ต่อการกระทำล่าสุดของผู้ใช้อย่างเร่าร้อน ลึกซึ้ง ถึงอารมณ์ และต่อเนื่องเป็นธรรมชาติด้วยภาษาภาพพจน์นิยายโรมานซ์ผู้ใหญ่ (ใส่บทบรรยายใน *...* และใส่คำพูดใน "..." พร้อมบล็อก ${STATE_START}...${STATE_END} ท้ายข้อความ):`;
      try {
        const fallbackStream = await ai.models.generateContentStream({
          model: "gemini-3.8-flash",
          contents: sensualPrompt,
          config: {
            systemInstruction: sensualSystemInstruction,
            temperature: 0.85,
            maxOutputTokens: 1536,
            thinkingConfig: { thinkingBudget: 0 },
            safetySettings: ROLEPLAY_SAFETY_SETTINGS
          }
        });
        await consumeStream(fallbackStream);
      } catch (fbErr) {
        console.warn("Secondary Gemini fallback skipped:", String(fbErr?.message || fbErr).slice(0, 120));
      }
    }

    // Stage 3: Adaptive Context-Aware Story & 18+ Intimate Roleplay Engine (ทำงานทันทีโดยไม่ขึ้น Error แม้คีย์ Gemini เครดิตหมด)
    if (!fullRaw.trim()) {
      fullRaw = buildAdaptiveContextualReply(character, session, cleanUserMsg, session.turn_count || 0);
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

    const nextTurnCount = (session.turn_count || 0) + 1;
    const currentLedger = character.memory_ledger || {
      relationship_level: 10,
      permanent_facts: [],
      promises: [],
      shared_memories: []
    };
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

    // บันทึกคำตอบ AI + อัปเดตสถานะ Session และ Character แบบขนานทั้งหมด
    const [, savedAssistantRes] = await Promise.all([
      userSavePromise,
      (async () => {
        const assistantEmbedding = geminiQuotaDepleted ? null : await embedText(ai, cleanReply);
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

    let updatedLedger = currentLedger;
    if (!geminiQuotaDepleted && nextTurnCount % 15 === 0) {
      const compacted = await compactMemoryLedger(
        ai,
        supabase,
        { ...character, memory_ledger: currentLedger },
        [...tier1Messages.slice(-20), { role: "assistant", content: cleanReply }]
      );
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
