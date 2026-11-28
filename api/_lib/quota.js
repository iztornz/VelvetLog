/**
 * ระบบจัดการโมเดลฟรีคุณภาพสูง (100% Free-Tier Model Pool) และคำนวณโควต้า + วันที่รีเฟรช
 * - Google Gemini Free Tier รีเฟรชโควต้ารายวัน (RPD) ทุกเวลา 00:00 น. เวลาแปซิฟิก (PT)
 *   ซึ่งตรงกับเวลา 14:00 น. (บ่ายสองโมงตรง) ตามเวลาประเทศไทย (Asia/Bangkok, UTC+7) ของทุกวัน
 */

export const FREE_MODEL_POOL = [
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Free Tier)",
    quality_tier: "สูงสุด • บทสนทนาธรรมชาติ",
    cost_label: "ฟรี ฿0.00",
    daily_limit: 500,
    rpm_limit: 15
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite (Free Tier)",
    quality_tier: "ความเร็วสูง • โควต้าเยอะ",
    cost_label: "ฟรี ฿0.00",
    daily_limit: 1500,
    rpm_limit: 30
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash (Free Tier)",
    quality_tier: "สมดุล • เสถียร",
    cost_label: "ฟรี ฿0.00",
    daily_limit: 500,
    rpm_limit: 15
  },
  {
    id: "gemma-4-31b-it",
    label: "Gemma 4 31B IT (Free Open-Weights)",
    quality_tier: "อิสระ • ไม่จำกัดเนื้อหา",
    cost_label: "ฟรี ฿0.00",
    daily_limit: 1500,
    rpm_limit: 30
  }
];

export const TOTAL_POOL_DAILY_LIMIT = FREE_MODEL_POOL.reduce((acc, m) => acc + m.daily_limit, 0);

/**
 * คำนวณรอบวันโควต้าปัจจุบัน (`cycle_key`) และเวลาที่จะรีเฟรชโควต้ารอบถัดไป (14:00 น. เวลาไทย)
 */
export function getQuotaCycleInfo(now = new Date()) {
  // แปลงเวลาปัจจุบันเป็นเวลาประเทศไทย (UTC+7)
  const utcMs = now.getTime();
  const thaiOffsetMs = 7 * 60 * 60 * 1000;
  const thaiNow = new Date(utcMs + thaiOffsetMs);

  const y = thaiNow.getUTCFullYear();
  const m = thaiNow.getUTCMonth();
  const d = thaiNow.getUTCDate();
  const h = thaiNow.getUTCHours();

  // หากรอบเวลาไทยยังไม่ถึง 14:00 น. จะยังอยู่ในรอบโควต้าของเมื่อวาน และจะรีเฟรชวันนี้เวลา 14:00 น.
  // หากเลย 14:00 น. แล้ว จะอยู่ในรอบโควต้าของวันนี้ และจะรีเฟรชพรุ่งนี้เวลา 14:00 น.
  let refreshThaiDate;
  let cycleStartThaiDate;
  if (h < 14) {
    refreshThaiDate = new Date(Date.UTC(y, m, d, 14, 0, 0));
    cycleStartThaiDate = new Date(Date.UTC(y, m, d - 1, 14, 0, 0));
  } else {
    refreshThaiDate = new Date(Date.UTC(y, m, d + 1, 14, 0, 0));
    cycleStartThaiDate = new Date(Date.UTC(y, m, d, 14, 0, 0));
  }

  const refreshUtcMs = refreshThaiDate.getTime() - thaiOffsetMs;
  const refreshAtIso = new Date(refreshUtcMs).toISOString();
  const remainingMs = Math.max(0, refreshUtcMs - utcMs);
  const remainingHours = Math.floor(remainingMs / (1000 * 60 * 60));
  const remainingMinutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));

  const cycleKey = cycleStartThaiDate.toISOString().slice(0, 10);

  const THAI_MONTHS = [
    "ม.ค.",
    "ก.พ.",
    "มี.ค.",
    "เม.ย.",
    "พ.ค.",
    "มิ.ย.",
    "ก.ค.",
    "ส.ค.",
    "ก.ย.",
    "ต.ค.",
    "พ.ย.",
    "ธ.ค."
  ];
  const rDay = refreshThaiDate.getUTCDate();
  const rMonth = THAI_MONTHS[refreshThaiDate.getUTCMonth()];
  const rYearBE = refreshThaiDate.getUTCFullYear() + 543;
  const rYearAD = refreshThaiDate.getUTCFullYear();

  const refreshDateText = `${rDay} ${rMonth} ${rYearAD} (${rYearBE}) เวลา 14:00 น.`;
  const countdownText = `อีก ${remainingHours} ชม. ${remainingMinutes} นาที`;

  return {
    cycle_key: cycleKey,
    refresh_at_iso: refreshAtIso,
    refresh_date_th: refreshDateText,
    refresh_countdown_th: countdownText,
    rpm_refresh_th: "รีเฟรชโควต้ารายนาที (RPM) ทุก 60 วินาที",
    remaining_ms: remainingMs
  };
}

/**
 * อ่านและปรับสถานะตัวนับโควต้าใน memory_ledger ให้ตรงกับรอบวันปัจจุบัน (รีเซ็ตเป็น 0 อัตโนมัติเมื่อถึงเวลา 14:00 น.)
 */
export function buildQuotaSummary(memoryLedger = {}, preferredModelId = "") {
  const cycle = getQuotaCycleInfo();
  const savedTracker = memoryLedger?.quota_tracker || {};
  const isSameCycle = savedTracker.cycle_key === cycle.cycle_key;

  const usageByModel = isSameCycle && savedTracker.usage_by_model ? { ...savedTracker.usage_by_model } : {};
  const activeModelId =
    FREE_MODEL_POOL.find((m) => m.id === (preferredModelId || savedTracker.active_model))?.id ||
    FREE_MODEL_POOL[0].id;

  const modelsStatus = FREE_MODEL_POOL.map((m) => {
    const used = Number(usageByModel[m.id] || 0);
    const remaining = Math.max(0, m.daily_limit - used);
    const percentRemaining = Math.round((remaining / m.daily_limit) * 100);
    return {
      ...m,
      used_today: used,
      remaining_today: remaining,
      percent_remaining: percentRemaining
    };
  });

  const totalUsed = modelsStatus.reduce((acc, m) => acc + m.used_today, 0);
  const totalRemaining = Math.max(0, TOTAL_POOL_DAILY_LIMIT - totalUsed);
  const activeModelObj = modelsStatus.find((m) => m.id === activeModelId) || modelsStatus[0];

  return {
    mode: "FREE_TIER_ONLY",
    billing_status: "฿0.00 (ปิดการใช้โมเดลที่มีค่าใช้จ่ายทั้งหมด)",
    active_model: activeModelObj,
    pool_total_limit: TOTAL_POOL_DAILY_LIMIT,
    pool_total_used: totalUsed,
    pool_total_remaining: totalRemaining,
    pool_percent_remaining: Math.round((totalRemaining / TOTAL_POOL_DAILY_LIMIT) * 100),
    tts_engine: "Free Thai Neural Female TTS (ฟรีไม่จำกัด • ฿0.00)",
    memory_engine: "Zero-Cost PostgreSQL Hybrid Memory (ฟรีไม่หักโควต้า Embedding • ฿0.00)",
    cycle_key: cycle.cycle_key,
    refresh_at_iso: cycle.refresh_at_iso,
    refresh_date_th: cycle.refresh_date_th,
    refresh_countdown_th: cycle.refresh_countdown_th,
    rpm_refresh_th: cycle.rpm_refresh_th,
    models: modelsStatus
  };
}

/**
 * บันทึกการใช้โควต้า 1 ครั้งลงใน memory_ledger ของตัวละคร
 */
export function recordModelQuotaUsage(memoryLedger = {}, usedModelId = "gemini-3.8-flash") {
  const cycle = getQuotaCycleInfo();
  const prevTracker = memoryLedger?.quota_tracker || {};
  const isSameCycle = prevTracker.cycle_key === cycle.cycle_key;
  const usageByModel = isSameCycle && prevTracker.usage_by_model ? { ...prevTracker.usage_by_model } : {};

  usageByModel[usedModelId] = Number(usageByModel[usedModelId] || 0) + 1;

  memoryLedger.quota_tracker = {
    cycle_key: cycle.cycle_key,
    active_model: usedModelId,
    usage_by_model: usageByModel,
    last_used_at: new Date().toISOString(),
    next_refresh_at: cycle.refresh_at_iso
  };

  return buildQuotaSummary(memoryLedger, usedModelId);
}
