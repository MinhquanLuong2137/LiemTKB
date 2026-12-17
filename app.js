/**
 * LiemTKB — Công cụ xếp thời khóa biểu HUST
 * - Giao diện mở đầu (Onboarding) & Workspace toàn màn hình + Cửa sổ Cài đặt & Bộ lọc
 * - Hỗ trợ tìm học phần theo tên/mã có gợi ý tự động & nhập mã hàng loạt
 * - Hỗ trợ lớp tự đi kèm (VD: SSH1111/SSH1121: chọn lớp BT tự kéo theo lớp LT)
 *   với giao diện lồng cha–con trong modal Chọn lớp và bỏ qua mã tự kèm khi Copy mã lớp
 * - Hỗ trợ ghép lớp TN (Thí nghiệm) theo từng môn, tách nhóm LT / BT / LT+BT / TN
 * - Lọc sạch "NULL" từ file Excel (kể cả dữ liệu cũ trong IndexedDB)
 * - Lưu cột Trạng thái (cảnh báo & lọc lớp "Kết thúc ĐK")
 */

const STORAGE_KEYS = {
  SELECTED_COURSES: "liemtkb_courses_v2",
  FAVORITES: "liemtkb_favorites_v2"
};

const IDB_CONFIG = {
  NAME: "LiemTKB_Storage",
  VERSION: 1,
  STORE: "timetable_store",
  DATA_KEY: "current_workbook_data"
};

const HUST_PERIOD_START = {
  1: 405,  // 06:45
  2: 455,  // 07:35
  3: 510,  // 08:30
  4: 560,  // 09:20
  5: 615,  // 10:15
  6: 665,  // 11:05
  7: 750,  // 12:30
  8: 800,  // 13:20
  9: 855,  // 14:15
  10: 905, // 15:05
  11: 960, // 16:00
  12: 1010,// 16:50
  13: 1065,// 17:45
  14: 1115 // 18:35
};

const HUST_PERIOD_END = {
  1: 450,  // 07:30
  2: 500,  // 08:20
  3: 555,  // 09:15
  4: 605,  // 10:05
  5: 660,  // 11:00
  6: 710,  // 11:50
  7: 795,  // 13:15
  8: 845,  // 14:05
  9: 900,  // 15:00
  10: 950, // 15:50
  11: 1005,// 16:45
  12: 1055,// 17:35
  13: 1110,// 18:30
  14: 1160 // 19:20
};

// ============================================================================
// 1. REGISTRY BỘ LỌC MỞ RỘNG
// ============================================================================
const FILTER_REGISTRY = [
  {
    id: "excludeCohorts",
    label: "Loại bỏ lớp khóa Kxx (VD: 71)",
    type: "text",
    placeholder: "VD: 71 hoặc 70, 71",
    defaultValue: "",
    classFilter: (cls, val) => {
      const cohorts = parseCohortNumbers(val);
      if (cohorts.length === 0) return true;
      return !matchesAnyCohort(cls, cohorts);
    }
  },
  {
    id: "hideClosedReg",
    label: "Ẩn lớp đã \"Kết thúc ĐK\"",
    type: "checkbox",
    defaultValue: false,
    classFilter: (cls, checked) => !checked || !isClosedRegistrationStatus(cls.status)
  },
  {
    id: "maxClassGap",
    label: "Khoảng cách các lớp trong ngày",
    type: "select",
    defaultValue: "ALL",
    options: [
      { value: "ALL", text: "Không giới hạn" },
      { value: "45", text: "Sát nhau (tối đa 45 phút)" },
      { value: "90", text: "Gần nhau (tối đa 1.5 tiếng)" },
      { value: "120", text: "Vừa phải (tối đa 2 tiếng)" },
      { value: "180", text: "Cách tối đa 3 tiếng" },
      { value: "240", text: "Cách tối đa 4 tiếng" }
    ],
    predicate: (schedule, val) =>
      val === "ALL" || schedule.metrics.maxSingleGapMinutes <= Number(val)
  },
  {
    id: "excludeTalent",
    label: "Bỏ qua tất cả lớp Tài năng (CNTN)",
    type: "checkbox",
    defaultValue: false,
    classFilter: (cls, checked) => !checked || !isTalentClass(cls)
  },
  {
    id: "avoidEarlyMorning",
    label: "Tránh tiết 1 sáng (không học trước 07:30)",
    type: "checkbox",
    defaultValue: false,
    classFilter: (cls, checked) => !checked || cls.sessions.every((s) => s.start >= 450)
  },
  {
    id: "batchFilter",
    label: "Đợt mở lớp (AB / A / B)",
    type: "select",
    defaultValue: "ALL",
    options: [
      { value: "ALL", text: "Tất cả đợt" },
      { value: "AB", text: "Chỉ đợt AB (Cả kỳ)" },
      { value: "A", text: "Chỉ đợt A (Nửa đầu)" },
      { value: "B", text: "Chỉ đợt B (Nửa sau)" }
    ],
    classFilter: (cls, val) => {
      if (val === "ALL") return true;
      const b = String(cls.batch || "AB").trim().toUpperCase();
      return b === val;
    }
  },
  {
    id: "programFilter",
    label: "Hệ đào tạo / Mã quản lý",
    type: "select",
    defaultValue: "ALL",
    options: [
      { value: "ALL", text: "Tất cả hệ" },
      { value: "CHUAN", text: "CT Chuẩn" },
      { value: "TALENT", text: "Cử nhân Tài năng" },
      { value: "ELITECH", text: "ELITECH / CTTT" },
      { value: "SIE", text: "SIE / Quốc tế" }
    ],
    classFilter: (cls, val) => {
      if (val === "ALL") return true;
      return detectProgramGroup(cls) === val;
    }
  },
  {
    id: "minDaysOff",
    label: "Số ngày nghỉ trọn vẹn tối thiểu (T2–T7)",
    type: "number",
    min: 0,
    max: 6,
    defaultValue: 0,
    predicate: (schedule, val) => val <= 0 || schedule.metrics.fullDaysOff >= val
  },
  {
    id: "maxDaysOff",
    label: "Số ngày nghỉ trọn vẹn tối đa (T2–T7)",
    type: "number",
    min: 0,
    max: 6,
    defaultValue: 6,
    predicate: (schedule, val) => schedule.metrics.fullDaysOff <= val
  },
  {
    id: "minMorningOff",
    label: "Số buổi sáng được nghỉ tối thiểu",
    type: "number",
    min: 0,
    max: 6,
    defaultValue: 0,
    predicate: (schedule, val) => val <= 0 || schedule.metrics.morningSessionsOff >= val
  },
  {
    id: "minAfternoonOff",
    label: "Số buổi chiều được nghỉ tối thiểu",
    type: "number",
    min: 0,
    max: 6,
    defaultValue: 0,
    predicate: (schedule, val) => val <= 0 || schedule.metrics.afternoonSessionsOff >= val
  }
];

// ============================================================================
// 2. TRẠNG THÁI ỨNG DỤNG & INDEXEDDB
// ============================================================================
const state = {
  allClasses: [],
  courseCatalog: new Map(),
  selectedCourses: [],
  allMatchedSchedules: [],
  uniqueTimeCount: 0,
  displayedSchedules: [],
  isSearchCapped: false,
  emptyReason: "",
  currentIndex: 0,
  favorites: [],
  activeFilterCourseCode: null,
  hasEnteredWorkspace: false
};

function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_CONFIG.NAME, IDB_CONFIG.VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_CONFIG.STORE)) {
        db.createObjectStore(IDB_CONFIG.STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveWorkbookToIDB(classes, meta) {
  try {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_CONFIG.STORE, "readwrite");
      tx.objectStore(IDB_CONFIG.STORE).put({ classes, meta }, IDB_CONFIG.DATA_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("Lỗi lưu IndexedDB:", err);
  }
}

async function loadWorkbookFromIDB() {
  try {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_CONFIG.STORE, "readonly");
      const req = tx.objectStore(IDB_CONFIG.STORE).get(IDB_CONFIG.DATA_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("Lỗi đọc IndexedDB:", err);
    return null;
  }
}

async function clearAllStoredData() {
  localStorage.removeItem(STORAGE_KEYS.SELECTED_COURSES);
  localStorage.removeItem(STORAGE_KEYS.FAVORITES);
  try {
    const db = await openIDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_CONFIG.STORE, "readwrite");
      tx.objectStore(IDB_CONFIG.STORE).clear();
      tx.oncomplete = () => resolve();
    });
  } catch (e) {
    console.warn(e);
  }
}

// ============================================================================
// 3. QUẢN LÝ CHUYỂN ĐỔI GIỮA TRANG MỞ ĐẦU & MÀN HÌNH THỜI KHÓA BIỂU
// ============================================================================
function showOnboardingView() {
  state.hasEnteredWorkspace = false;
  const configRoot = document.getElementById("configWorkspaceRoot");
  const onboardingMount = document.getElementById("onboardingMount");
  onboardingMount.appendChild(configRoot);

  document.getElementById("onboardingScreen").classList.remove("hidden");
  document.getElementById("mainWorkspace").classList.add("hidden");
  document.getElementById("btnOpenSettings").classList.add("hidden");
}

function showWorkspaceView() {
  state.hasEnteredWorkspace = true;
  const configRoot = document.getElementById("configWorkspaceRoot");
  const settingsMount = document.getElementById("settingsMount");
  settingsMount.appendChild(configRoot);

  document.getElementById("onboardingScreen").classList.add("hidden");
  document.getElementById("mainWorkspace").classList.remove("hidden");
  document.getElementById("btnOpenSettings").classList.remove("hidden");
}

// ============================================================================
// 4. TIỆN ÍCH CHUẨN HÓA DỮ LIỆU EXCEL, BITMASK TUẦN & TÌM KIẾM TIẾNG VIỆT
// ============================================================================
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "#39;");
}

function cleanExcelText(val) {
  const s = String(val ?? "").trim();
  if (!s || /^(null|undefined|nan)$/i.test(s)) return "";
  return s;
}

function isClosedRegistrationStatus(status) {
  return /kết thúc\s*đk|ket thuc\s*dk|đóng\s*đk|dong\s*dk/i.test(cleanExcelText(status));
}

function normalizeSearchText(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

function normalizeHeader(str) {
  return normalizeSearchText(str).replace(/[^a-z0-9]/g, "");
}

function normalizeClassType(rawType) {
  const cleaned = cleanExcelText(rawType).toUpperCase().replace(/\s+/g, "");
  if (!cleaned) return "LT+BT";
  if (
    cleaned === "TN" ||
    cleaned === "TNH" ||
    cleaned.includes("THINGHIEM") ||
    cleaned.includes("THÍNGHIỆM")
  ) {
    return "TN";
  }
  if (
    cleaned === "TH" ||
    cleaned.includes("THUCHANH") ||
    cleaned.includes("THỰCHÀNH")
  ) {
    return "TH";
  }
  if (cleaned === "LT+BT" || cleaned === "BT+LT") return "LT+BT";
  if (cleaned === "LT") return "LT";
  if (cleaned === "BT") return "BT";
  return cleaned;
}

function isLabType(classType) {
  const t = normalizeClassType(classType);
  return t === "TN" || t === "TH";
}

function getClassTypeOrder(classType) {
  const t = normalizeClassType(classType);
  if (t === "LT") return 1;
  if (t === "BT") return 2;
  if (t === "LT+BT") return 3;
  if (t === "TN") return 4;
  if (t === "TH") return 5;
  return 6;
}

function parseCohortNumbers(rawVal) {
  const txt = String(rawVal || "").trim().toUpperCase();
  if (!txt) return [];
  const tokens = txt.split(/[\s,;]+/).filter(Boolean);
  const nums = new Set();
  for (const tok of tokens) {
    const m = tok.match(/^K?(\d{1,3})$/);
    if (m) nums.add(m[1]);
  }
  return Array.from(nums);
}

function matchesAnyCohort(cls, cohortNumbers) {
  const combined = `${cls.program || ""} ${cls.note || ""}`.toUpperCase();
  if (!combined.trim()) return false;
  for (const xx of cohortNumbers) {
    const regexK = new RegExp(`(?:^|[^A-Z0-9])K${xx}(?![0-9])`, "i");
    const regexKhoa = new RegExp(`(?:KHÓA|KHOA)\\s*${xx}(?![0-9])`, "i");
    if (regexK.test(combined) || regexKhoa.test(combined)) return true;
  }
  return false;
}

function parseTimeRange(rawTime, startPeriod, endPeriod) {
  const txt = cleanExcelText(rawTime);
  const m = txt.match(/(\d{1,2})[:hH]?(\d{2})\s*[-–~]\s*(\d{1,2})[:hH]?(\d{2})/);
  if (m) {
    const start = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const end = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
    if (end > start) return { start, end };
  }

  const pStart = parseInt(startPeriod, 10);
  const pEnd = parseInt(endPeriod, 10);
  if (HUST_PERIOD_START[pStart] && HUST_PERIOD_END[pEnd]) {
    return { start: HUST_PERIOD_START[pStart], end: HUST_PERIOD_END[pEnd] };
  }
  return null;
}

function formatMinutes(mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, "0");
  const m = String(mins % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function parseDay(rawDay) {
  const s = cleanExcelText(rawDay).toUpperCase();
  if (!s) return null;
  if (s.includes("CN") || s === "8" || s.includes("CHỦ NHẬT")) return 8;
  const m = s.match(/([2-7])/);
  return m ? parseInt(m[1], 10) : null;
}

function parseWeeks(rawWeeks) {
  const text = cleanExcelText(rawWeeks).toLowerCase();
  const weeks = new Set();
  if (!text) {
    for (let w = 1; w <= 16; w++) weeks.add(w);
    return weeks;
  }

  const onlyEven = text.includes("chan") || text.includes("chẵn");
  const onlyOdd = text.includes("le") || text.includes("lẻ");

  const tokens = text.replace(/\(.*?\)/g, "").split(/[,;\s]+/);
  for (const tok of tokens) {
    if (!tok) continue;
    const rangeMatch = tok.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      let a = parseInt(rangeMatch[1], 10);
      let b = parseInt(rangeMatch[2], 10);
      if (a > b) [a, b] = [b, a];
      for (let w = a; w <= b; w++) {
        if (onlyEven && w % 2 !== 0) continue;
        if (onlyOdd && w % 2 === 0) continue;
        weeks.add(w);
      }
    } else if (/^\d+$/.test(tok)) {
      const w = parseInt(tok, 10);
      if (onlyEven && w % 2 !== 0) continue;
      if (onlyOdd && w % 2 === 0) continue;
      weeks.add(w);
    }
  }

  if (weeks.size === 0) {
    for (let w = 1; w <= 16; w++) weeks.add(w);
  }
  return weeks;
}

function computeWeekMasks(weeksArr) {
  let wLo = 0;
  let wHi = 0;
  let wBig = false;
  if (Array.isArray(weeksArr)) {
    for (let i = 0; i < weeksArr.length; i++) {
      const w = Number(weeksArr[i]);
      if (Number.isInteger(w) && w >= 0) {
        if (w < 32) wLo |= 1 << w;
        else if (w < 64) wHi |= 1 << (w - 32);
        else wBig = true;
      }
    }
  }
  return { wLo, wHi, wBig };
}

function sessionsHaveWeekOverlap(s1, s2) {
  if (s1.wLo !== undefined && s2.wLo !== undefined && !s1.wBig && !s2.wBig) {
    return (s1.wLo & s2.wLo) !== 0 || (s1.wHi & s2.wHi) !== 0;
  }
  for (let i = 0; i < s1.weeks.length; i++) {
    if (s2.weeks.includes(s1.weeks[i])) return true;
  }
  return false;
}

function classifyWeekParity(weekSet) {
  let hasEven = false;
  let hasOdd = false;
  for (const w of weekSet) {
    if (w % 2 === 0) hasEven = true;
    else hasOdd = true;
  }
  if (hasEven && !hasOdd) return "EVEN";
  if (hasOdd && !hasEven) return "ODD";
  return "BOTH";
}

function detectLabFromMetadata(rawCreditStr, rawNeedLabStr) {
  const labCol = normalizeHeader(rawNeedLabStr);
  if (["co", "yes", "true", "1", "x", "tn", "thinghiem", "cantn"].includes(labCol)) {
    return true;
  }
  const creditMatch = String(rawCreditStr || "").match(
    /\(\s*\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?\s*[-–]\s*(\d+(?:[.,]\d+)?)/
  );
  if (creditMatch && parseFloat(creditMatch[1].replace(",", ".")) > 0) {
    return true;
  }
  return false;
}

function isTalentClass(cls) {
  const prog = String(cls.program || "").trim().toUpperCase();
  const note = String(cls.note || "").trim().toUpperCase();
  const combined = `${prog} ${note}`;
  return (
    prog === "TN" ||
    combined.includes("TÀI NĂNG") ||
    combined.includes("TAI NANG") ||
    /\b(CNTN|KSTN)\b/.test(combined)
  );
}

function detectProgramGroup(cls) {
  if (isTalentClass(cls)) return "TALENT";
  const t = `${cls.program || ""} ${cls.note || ""}`.toUpperCase();
  if (t.includes("ELITECH") || t.includes("CTTT") || t.includes("ICT")) return "ELITECH";
  if (t.includes("SIE") || t.includes("QUỐC TẾ") || t.includes("TROY") || t.includes("NUT")) return "SIE";
  return "CHUAN";
}

function extractBuilding(room) {
  const m = cleanExcelText(room).toUpperCase().match(/^([A-Z]+\d*)/);
  return m ? m[1] : "";
}

// ============================================================================
// 5. ĐỌC FILE EXCEL TỰ ĐỘNG
// ============================================================================
const COLUMN_ALIASES = {
  classId: ["malop", "malophoc", "classid", "maloptc"],
  linkedId: ["malopkem", "lopkem", "malopdikem", "malopbt"],
  courseCode: ["mahp", "mahocphan", "mamon", "mamonhoc", "coursecode"],
  courseName: ["tenhp", "tenhocphan", "tenmon", "tenmonhoc", "coursename"],
  credits: ["khoiluong", "sotc", "sotinchi", "tinchi", "tc"],
  needLab: ["cantn", "canthinghiem", "thinghiem", "cotn", "dktn"],
  classType: ["loailop", "hinhthuc", "loai"],
  batch: ["dotmo", "dot", "dothoc", "batch"],
  day: ["thu", "ngayhoc", "day"],
  time: ["thoigian", "giohoc", "time", "khunggio"],
  startPeriod: ["bd", "tietbd", "tietbatdau", "batdau"],
  endPeriod: ["kt", "tietkt", "tietketthuc", "ketthuc"],
  room: ["phong", "phonghoc", "giangduong", "room"],
  weeks: ["tuan", "tuanhoc", "weeks"],
  enrolled: ["sldk", "dadangky", "dangky", "siso"],
  maxSeats: ["slmax", "toida", "chitieu", "max"],
  status: ["trangthai", "tinhtrang", "status"],
  program: ["maql", "ctdt", "chuongtrinh", "he", "truongvienkhoa", "khoavien"],
  note: ["ghichu", "note", "chuthich"]
};

function findColumnMapping(headerRow) {
  const map = {};
  headerRow.forEach((cell, idx) => {
    const norm = normalizeHeader(cell);
    if (!norm) return;
    for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
      if (map[key] !== undefined) continue;
      if (aliases.includes(norm)) {
        map[key] = idx;
      }
    }
  });
  return map;
}

function parseExcelWorkbook(workbook) {
  let bestSheetName = null;
  let bestHeaderRowIdx = -1;
  let bestColMap = null;
  let bestScore = 0;

  for (const sheetName of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "" });
    const scanLimit = Math.min(rows.length, 30);
    for (let r = 0; r < scanLimit; r++) {
      const colMap = findColumnMapping(rows[r]);
      const score = Object.keys(colMap).length;
      if (colMap.classId !== undefined && colMap.courseCode !== undefined && score > bestScore) {
        bestScore = score;
        bestSheetName = sheetName;
        bestHeaderRowIdx = r;
        bestColMap = colMap;
      }
    }
  }

  if (!bestSheetName || !bestColMap) {
    throw new Error("Không tìm thấy bảng dữ liệu TKB hợp lệ (thiếu cột Mã lớp hoặc Mã học phần).");
  }

  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[bestSheetName], { header: 1, defval: "" });
  const classMap = new Map();
  let skippedCancelled = 0;
  let validSessionRows = 0;

  for (let r = bestHeaderRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    const classId = cleanExcelText(row[bestColMap.classId]);
    const courseCode = cleanExcelText(row[bestColMap.courseCode]).toUpperCase();
    if (!classId || !courseCode) continue;

    const status = bestColMap.status !== undefined ? cleanExcelText(row[bestColMap.status]) : "";
    if (/hủy|huỷ|cancel/i.test(status)) {
      skippedCancelled++;
      continue;
    }

    const day = bestColMap.day !== undefined ? parseDay(row[bestColMap.day]) : null;
    const timeRange = parseTimeRange(
      bestColMap.time !== undefined ? row[bestColMap.time] : "",
      bestColMap.startPeriod !== undefined ? row[bestColMap.startPeriod] : "",
      bestColMap.endPeriod !== undefined ? row[bestColMap.endPeriod] : ""
    );

    if (!classMap.has(classId)) {
      const rawCredit = bestColMap.credits !== undefined ? cleanExcelText(row[bestColMap.credits]) : "";
      const creditMatch = rawCredit.match(/(\d+(?:[.,]\d+)?)/);
      const credits = creditMatch ? parseFloat(creditMatch[1].replace(",", ".")) : 0;

      const rawNeedLab = bestColMap.needLab !== undefined ? cleanExcelText(row[bestColMap.needLab]) : "";
      const requiresLab = detectLabFromMetadata(rawCredit, rawNeedLab);

      const rawType = bestColMap.classType !== undefined ? row[bestColMap.classType] : "LT+BT";
      const linkedId = bestColMap.linkedId !== undefined ? cleanExcelText(row[bestColMap.linkedId]) : "";
      const batch = bestColMap.batch !== undefined ? cleanExcelText(row[bestColMap.batch]).toUpperCase() : "AB";

      classMap.set(classId, {
        classId,
        linkedId: linkedId && linkedId !== classId ? linkedId : "",
        courseCode,
        courseName:
          bestColMap.courseName !== undefined
            ? cleanExcelText(row[bestColMap.courseName]) || courseCode
            : courseCode,
        credits,
        requiresLab,
        classType: normalizeClassType(rawType),
        batch: batch || "AB",
        status,
        enrolled: bestColMap.enrolled !== undefined ? parseInt(row[bestColMap.enrolled], 10) || 0 : 0,
        maxSeats: bestColMap.maxSeats !== undefined ? parseInt(row[bestColMap.maxSeats], 10) || 0 : 0,
        program: bestColMap.program !== undefined ? cleanExcelText(row[bestColMap.program]) : "",
        note: bestColMap.note !== undefined ? cleanExcelText(row[bestColMap.note]) : "",
        sessions: []
      });
    }

    if (day && timeRange) {
      const rawWeeks = bestColMap.weeks !== undefined ? cleanExcelText(row[bestColMap.weeks]) : "";
      const weekSet = parseWeeks(rawWeeks);
      const weeksArr = Array.from(weekSet);
      const { wLo, wHi, wBig } = computeWeekMasks(weeksArr);
      const room = bestColMap.room !== undefined ? cleanExcelText(row[bestColMap.room]) : "";
      const weeksRaw = rawWeeks || "1-16";

      const existingSessions = classMap.get(classId).sessions;
      const isDuplicate = existingSessions.some(
        (s) =>
          s.day === day &&
          s.start === timeRange.start &&
          s.end === timeRange.end &&
          s.room === room &&
          s.weeksRaw === weeksRaw
      );

      if (!isDuplicate) {
        existingSessions.push({
          day,
          start: timeRange.start,
          end: timeRange.end,
          room,
          building: extractBuilding(room),
          weeksRaw,
          weeks: weeksArr,
          wLo,
          wHi,
          wBig,
          parity: classifyWeekParity(weekSet)
        });
        validSessionRows++;
      }
    }
  }

  const classes = Array.from(classMap.values()).filter((c) => c.sessions.length > 0);

  return {
    classes,
    meta: {
      sheetName: bestSheetName,
      headerRow: bestHeaderRowIdx + 1,
      mappedColumns: Object.keys(bestColMap),
      totalClasses: classes.length,
      totalSessions: validSessionRows,
      skippedCancelled
    }
  };
}

// ============================================================================
// 6. PHÂN TÍCH LỚP TỰ ĐI KÈM (LT ↔ BT), GHÉP CẶP & THUẬT TOÁN XẾP LỊCH
// ============================================================================
function analyzeCourseLinks(classes) {
  const ltList = [];
  const btList = [];
  const combinedList = [];
  const labList = [];
  const byId = new Map();

  for (const cls of classes) {
    byId.set(cls.classId, cls);
    const t = normalizeClassType(cls.classType);
    if (t === "LT") ltList.push(cls);
    else if (t === "BT") btList.push(cls);
    else if (isLabType(t)) labList.push(cls);
    else combinedList.push(cls);
  }

  const ltById = new Map(ltList.map((c) => [c.classId, c]));
  const btById = new Map(btList.map((c) => [c.classId, c]));

  // Phổ biến ở SSH1111 (Triết), SSH1121 (KTCT): BT.linkedId === LT.classId
  // => chỉ cần đăng ký lớp BT, lớp LT tự động đi kèm
  const ltChildrenMap = new Map(); // ltId -> BT[]
  const btParentLTMap = new Map(); // btId -> LT

  for (const bt of btList) {
    if (bt.linkedId && ltById.has(bt.linkedId)) {
      const parentLT = ltById.get(bt.linkedId);
      if (!ltChildrenMap.has(parentLT.classId)) {
        ltChildrenMap.set(parentLT.classId, []);
      }
      ltChildrenMap.get(parentLT.classId).push(bt);
      btParentLTMap.set(bt.classId, parentLT);
    }
  }

  // Trường hợp ngược lại (nếu file ghi LT.linkedId === BT.classId)
  const btChildrenLTMap = new Map(); // btId -> LT[]
  const ltParentBTMap = new Map(); // ltId -> BT

  for (const lt of ltList) {
    if (lt.linkedId && btById.has(lt.linkedId) && !ltChildrenMap.has(lt.classId)) {
      const parentBT = btById.get(lt.linkedId);
      if (!btChildrenLTMap.has(parentBT.classId)) {
        btChildrenLTMap.set(parentBT.classId, []);
      }
      btChildrenLTMap.get(parentBT.classId).push(lt);
      ltParentBTMap.set(lt.classId, parentBT);
    }
  }

  for (const arr of ltChildrenMap.values()) {
    arr.sort((a, b) => a.classId.localeCompare(b.classId));
  }
  for (const arr of btChildrenLTMap.values()) {
    arr.sort((a, b) => a.classId.localeCompare(b.classId));
  }

  const ltWithChildren = ltList
    .filter((lt) => ltChildrenMap.has(lt.classId))
    .sort((a, b) => a.classId.localeCompare(b.classId));

  const btWithChildren = btList
    .filter((bt) => btChildrenLTMap.has(bt.classId))
    .sort((a, b) => a.classId.localeCompare(b.classId));

  const standaloneLT = ltList.filter(
    (lt) => !ltChildrenMap.has(lt.classId) && !ltParentBTMap.has(lt.classId)
  );
  const standaloneBT = btList.filter(
    (bt) => !btParentLTMap.has(bt.classId) && !btChildrenLTMap.has(bt.classId)
  );

  return {
    byId,
    ltList,
    btList,
    combinedList,
    labList,
    ltChildrenMap,
    btParentLTMap,
    btChildrenLTMap,
    ltParentBTMap,
    ltWithChildren,
    btWithChildren,
    standaloneLT,
    standaloneBT,
    hasAutoLinkedLTBT: ltWithChildren.length > 0 || btWithChildren.length > 0
  };
}

function getAutoAttachedIdSet(classes) {
  const autoSet = new Set();
  const byId = new Map(classes.map((c) => [c.classId, c]));
  for (const cls of classes) {
    if (!cls.linkedId || cls.linkedId === cls.classId) continue;
    const target = byId.get(cls.linkedId);
    if (!target) continue;

    // Phòng trường hợp 2 lớp trỏ chéo nhau: ưu tiên coi LT là lớp tự đi kèm
    if (target.linkedId === cls.classId) {
      const targetIsLT = normalizeClassType(target.classType) === "LT";
      const clsIsLT = normalizeClassType(cls.classType) === "LT";
      if (targetIsLT && !clsIsLT) {
        autoSet.add(target.classId);
      } else if (targetIsLT === clsIsLT && target.classId < cls.classId) {
        autoSet.add(target.classId);
      }
    } else {
      autoSet.add(target.classId);
    }
  }
  return autoSet;
}

function filterCandidatesByProgram(refCls, eligibleCandidates, fullCandidatePool) {
  const refGroup = detectProgramGroup(refCls);
  if (fullCandidatePool.some((c) => detectProgramGroup(c) === refGroup)) {
    return eligibleCandidates.filter((c) => detectProgramGroup(c) === refGroup);
  }
  if (refGroup !== "TALENT") {
    return eligibleCandidates.filter((c) => !isTalentClass(c));
  }
  return eligibleCandidates;
}

function classMatchesFreeSessions(cls, blockedSessionsSet) {
  if (blockedSessionsSet.size === 0) return true;
  for (let i = 0; i < cls.sessions.length; i++) {
    const s = cls.sessions[i];
    if (s.start < 720 && blockedSessionsSet.has(`${s.day}-S`)) return false;
    if (s.end > 720 && blockedSessionsSet.has(`${s.day}-C`)) return false;
  }
  return true;
}

function areTwoSessionsCompatible(s1, s2) {
  if (s1.day !== s2.day) return true;
  if (!sessionsHaveWeekOverlap(s1, s2)) return true;

  const [first, second] = s1.start <= s2.start ? [s1, s2] : [s2, s1];

  if (first.end > second.start) return false;

  const gap = second.start - first.end;
  const sameRoom =
    first.room &&
    second.room &&
    first.room.toUpperCase() === second.room.toUpperCase();

  if (!sameRoom && gap < 10) return false;
  if (first.end > 660 && second.start <= 750) return false;

  return true;
}

function areTwoClassesCompatible(c1, c2) {
  const s1 = c1.sessions;
  const s2 = c2.sessions;
  for (let i = 0; i < s1.length; i++) {
    for (let j = 0; j < s2.length; j++) {
      if (!areTwoSessionsCompatible(s1[i], s2[j])) return false;
    }
  }
  return true;
}

function isClassCompatibleWithList(cls, list) {
  for (let i = 0; i < list.length; i++) {
    if (!areTwoClassesCompatible(cls, list[i])) return false;
  }
  return true;
}

function isBundleCompatibleWithCurrent(bundle, currentClasses) {
  for (let b = 0; b < bundle.length; b++) {
    const bCls = bundle[b];
    for (let c = 0; c < currentClasses.length; c++) {
      if (!areTwoClassesCompatible(bCls, currentClasses[c])) return false;
    }
  }
  return true;
}

function buildCourseBundles(courseEntry, filterValues, blockedSessionsSet) {
  const courseData = state.courseCatalog.get(courseEntry.code);
  if (!courseData) return { bundles: [], reason: "không tìm thấy dữ liệu học phần." };

  const links = analyzeCourseLinks(courseData.classes);
  const classFilters = FILTER_REGISTRY.filter((f) => typeof f.classFilter === "function");
  const passesGlobalFilters = (cls) =>
    classFilters.every((f) => f.classFilter(cls, filterValues[f.id])) &&
    classMatchesFreeSessions(cls, blockedSessionsSet);

  // Trường hợp học phần chỉ mở lớp TN/TH độc lập
  if (
    links.ltList.length === 0 &&
    links.btList.length === 0 &&
    links.combinedList.length === 0 &&
    links.labList.length > 0
  ) {
    const eligibleLabs = links.labList.filter(
      (c) => !courseEntry.excludedIds.has(c.classId) && passesGlobalFilters(c)
    );
    return {
      bundles: eligibleLabs.map((c) => [c]),
      reason:
        eligibleLabs.length === 0
          ? "không còn lớp TN/TH thỏa mãn điều kiện lọc hoặc buổi nghỉ."
          : ""
    };
  }

  const mainBundles = [];

  // 1) Các lớp LT+BT (hoặc dạng gộp sẵn)
  for (const c of links.combinedList) {
    if (!courseEntry.excludedIds.has(c.classId) && passesGlobalFilters(c)) {
      mainBundles.push([c]);
    }
  }

  // 2) Cặp tự đi kèm: BT là mã đăng ký, LT cha tự động đi kèm (SSH1111, SSH1121...)
  let activeAutoBT = 0;
  let matchedAutoBT = 0;
  for (const [btId, parentLT] of links.btParentLTMap.entries()) {
    const bt = links.byId.get(btId);
    if (courseEntry.excludedIds.has(bt.classId)) continue;
    activeAutoBT++;
    if (
      passesGlobalFilters(bt) &&
      passesGlobalFilters(parentLT) &&
      areTwoClassesCompatible(parentLT, bt)
    ) {
      mainBundles.push([parentLT, bt]);
      matchedAutoBT++;
    }
  }

  // 3) Trường hợp ngược lại: LT là mã đăng ký, BT tự đi kèm
  let activeAutoLT = 0;
  let matchedAutoLT = 0;
  for (const [ltId, parentBT] of links.ltParentBTMap.entries()) {
    const lt = links.byId.get(ltId);
    if (courseEntry.excludedIds.has(lt.classId)) continue;
    activeAutoLT++;
    if (
      passesGlobalFilters(lt) &&
      passesGlobalFilters(parentBT) &&
      areTwoClassesCompatible(lt, parentBT)
    ) {
      mainBundles.push([lt, parentBT]);
      matchedAutoLT++;
    }
  }

  // 4) Các lớp LT và BT độc lập (không gắn linkedId)
  const freeLT = links.standaloneLT.filter(
    (c) => !courseEntry.excludedIds.has(c.classId) && passesGlobalFilters(c)
  );
  const freeBT = links.standaloneBT.filter(
    (c) => !courseEntry.excludedIds.has(c.classId) && passesGlobalFilters(c)
  );

  if (freeLT.length > 0 && freeBT.length > 0) {
    for (const lt of freeLT) {
      const candidates = filterCandidatesByProgram(lt, freeBT, links.standaloneBT);
      for (const bt of candidates) {
        if (areTwoClassesCompatible(lt, bt)) {
          mainBundles.push([lt, bt]);
        }
      }
    }
  } else if (links.standaloneLT.length > 0 && links.standaloneBT.length === 0) {
    for (const lt of freeLT) mainBundles.push([lt]);
  } else if (links.standaloneBT.length > 0 && links.standaloneLT.length === 0) {
    for (const bt of freeBT) mainBundles.push([bt]);
  }

  if (mainBundles.length === 0) {
    let reason = "không còn lớp nào thỏa mãn điều kiện lọc hoặc buổi nghỉ.";
    if (links.btParentLTMap.size > 0 && links.combinedList.length === 0) {
      if (activeAutoBT === 0) {
        reason = "bạn chưa chọn lớp BT nào (lớp LT sẽ tự động đi kèm khi chọn lớp BT).";
      } else if (matchedAutoBT === 0) {
        reason = "lớp BT đang chọn hoặc lớp LT tự đi kèm vướng điều kiện lọc, buổi nghỉ hoặc trùng giờ.";
      }
    } else if (links.ltParentBTMap.size > 0 && links.combinedList.length === 0) {
      if (activeAutoLT === 0) {
        reason = "bạn chưa chọn lớp LT nào (lớp BT sẽ tự động đi kèm khi chọn lớp LT).";
      } else if (matchedAutoLT === 0) {
        reason = "lớp LT đang chọn hoặc lớp BT tự đi kèm vướng điều kiện lọc, buổi nghỉ hoặc trùng giờ.";
      }
    } else if (links.standaloneLT.length > 0 && links.standaloneBT.length > 0) {
      if (freeLT.length === 0) reason = "không còn lớp LT thỏa mãn điều kiện lọc hoặc buổi nghỉ.";
      else if (freeBT.length === 0) reason = "không còn lớp BT thỏa mãn điều kiện lọc hoặc buổi nghỉ.";
      else reason = "các lớp LT và BT đang chọn bị trùng giờ/nghỉ trưa.";
    }
    return { bundles: [], reason };
  }

  const shouldIncludeTN = links.labList.length > 0 && courseEntry.includeTN !== false;
  if (!shouldIncludeTN) {
    return { bundles: mainBundles, reason: "" };
  }

  const eligibleTNs = links.labList.filter(
    (c) => !courseEntry.excludedIds.has(c.classId) && passesGlobalFilters(c)
  );
  if (eligibleTNs.length === 0) {
    return {
      bundles: [],
      reason:
        "không còn lớp thí nghiệm (TN) thỏa mãn điều kiện lọc hoặc buổi nghỉ. Bạn có thể bỏ tick 'Ghép lớp Thí nghiệm (TN)' trong mục Chọn lớp nếu chưa muốn xếp TN."
    };
  }

  const allMainIdSet = new Set(
    [...links.ltList, ...links.btList, ...links.combinedList].map((c) => c.classId)
  );
  const fullBundles = [];

  for (const mainBundle of mainBundles) {
    const mainIds = new Set(mainBundle.map((c) => c.classId));
    const mainLinkedIds = new Set(mainBundle.map((c) => c.linkedId).filter(Boolean));
    const allLinkedTNs = links.labList.filter(
      (tn) => mainIds.has(tn.linkedId) || mainLinkedIds.has(tn.classId)
    );

    let tnCandidates;
    if (allLinkedTNs.length > 0) {
      tnCandidates = eligibleTNs.filter(
        (tn) => mainIds.has(tn.linkedId) || mainLinkedIds.has(tn.classId)
      );
    } else {
      const freeTNs = eligibleTNs.filter(
        (tn) => !tn.linkedId || mainIds.has(tn.linkedId) || !allMainIdSet.has(tn.linkedId)
      );
      tnCandidates = filterCandidatesByProgram(mainBundle[0], freeTNs, links.labList);
    }

    for (const tn of tnCandidates) {
      if (isClassCompatibleWithList(tn, mainBundle)) {
        fullBundles.push([...mainBundle, tn]);
      }
    }
  }

  if (fullBundles.length === 0) {
    return {
      bundles: [],
      reason:
        "các lớp LT/BT/LT+BT không ghép được với lớp TN (bị trùng giờ, nghỉ trưa hoặc khác hệ Tài năng / CT Chuẩn)."
    };
  }

  return { bundles: fullBundles, reason: "" };
}

// ============================================================================
// 7. CHỮ KÝ KHUNG GIỜ, PHÂN HÓA CẤU TRÚC TKB & LƯU Ý PHƯƠNG ÁN
// ============================================================================
function computeTimeSignature(classes) {
  const tokens = [];
  for (const cls of classes) {
    const sessParts = cls.sessions
      .map((s) => `D${s.day}:${s.start}-${s.end}:W${s.weeksRaw}`)
      .sort()
      .join(",");
    tokens.push(`${cls.courseCode}[${cls.classType}]=${sessParts}`);
  }
  tokens.sort();
  return tokens.join("|");
}

function computeLayoutBucket(sessions) {
  const halfMask = [];
  for (let d = 2; d <= 7; d++) {
    const daySess = sessions.filter((s) => s.day === d);
    if (daySess.length === 0) {
      halfMask.push("00");
      continue;
    }
    const hasM = daySess.some((s) => s.start < 720) ? "1" : "0";
    const hasA = daySess.some((s) => s.end > 720) ? "1" : "0";
    const minHour = Math.floor(Math.min(...daySess.map((s) => s.start)) / 60);
    const maxHour = Math.floor(Math.max(...daySess.map((s) => s.end)) / 60);
    halfMask.push(`${hasM}${hasA}(${minHour}-${maxHour})`);
  }
  return halfMask.join("_");
}

function evaluateSchedule(classes) {
  const sessions = [];
  for (const cls of classes) {
    for (const s of cls.sessions) {
      sessions.push({ ...s, cls });
    }
  }

  const busyDays = new Set();
  const busyHalfSessions = new Set();
  const dayMinutes = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };

  for (const s of sessions) {
    if (s.day >= 2 && s.day <= 7) {
      busyDays.add(s.day);
      if (s.start < 720) busyHalfSessions.add(`${s.day}-S`);
      if (s.end > 720) busyHalfSessions.add(`${s.day}-C`);
      dayMinutes[s.day] += s.end - s.start;
    }
  }

  const fullDaysOff = 6 - busyDays.size;
  let morningSessionsOff = 0;
  let afternoonSessionsOff = 0;
  for (let d = 2; d <= 7; d++) {
    if (!busyHalfSessions.has(`${d}-S`)) morningSessionsOff++;
    if (!busyHalfSessions.has(`${d}-C`)) afternoonSessionsOff++;
  }

  let maxSingleGapMinutes = 0;
  let totalWeeklyIdleMinutes = 0;

  for (let d = 2; d <= 7; d++) {
    const daySess = sessions.filter((s) => s.day === d);
    if (daySess.length <= 1) continue;

    const weeksOnDay = new Set();
    for (const s of daySess) {
      for (const w of s.weeks) weeksOnDay.add(w);
    }

    if (weeksOnDay.size === 0) continue;

    let daySumGapAcrossWeeks = 0;
    for (const w of weeksOnDay) {
      const activeInWeek = daySess
        .filter((s) => s.weeks.includes(w))
        .sort((a, b) => a.start - b.start);

      for (let i = 1; i < activeInWeek.length; i++) {
        const gap = activeInWeek[i].start - activeInWeek[i - 1].end;
        if (gap > 0) {
          if (gap > maxSingleGapMinutes) maxSingleGapMinutes = gap;
          daySumGapAcrossWeeks += gap;
        }
      }
    }
    totalWeeklyIdleMinutes += Math.round(daySumGapAcrossWeeks / weeksOnDay.size);
  }

  const warnings = [];
  const warnedKeys = new Set();
  const pushWarning = (key, text) => {
    if (!warnedKeys.has(key)) {
      warnedKeys.add(key);
      warnings.push(text);
    }
  };

  const courseCodesInSchedule = Array.from(new Set(classes.map((c) => c.courseCode)));
  for (const code of courseCodesInSchedule) {
    const info = state.courseCatalog.get(code);
    if (!info || !info.requiresLab) continue;

    const hasLabInSchedule = classes.some(
      (c) => c.courseCode === code && isLabType(c.classType)
    );
    if (hasLabInSchedule) continue;

    const courseEntry = state.selectedCourses.find((c) => c.code === code);
    if (info.hasLabClasses && courseEntry && courseEntry.includeTN === false) {
      pushWarning(
        `lab-disabled-${code}`,
        `Chưa ghép lớp thí nghiệm (TN) cho ${info.code} – ${info.name} (đang tắt ghép TN trong mục Chọn lớp).`
      );
    } else if (!info.hasLabClasses) {
      pushWarning(
        `has-lab-${code}`,
        `Học phần có thí nghiệm: ${info.code} – ${info.name} (file Excel chưa có lịch lớp TN đi kèm — cần đăng ký/theo dõi lịch TN riêng).`
      );
    }
  }

  for (const cls of classes) {
    const courseTag = `${cls.courseCode} – ${cls.courseName}`;
    if (isClosedRegistrationStatus(cls.status)) {
      pushWarning(
        `closed-${cls.classId}`,
        `Lớp ${cls.classId} (${courseTag}) đang ở trạng thái "${cls.status}".`
      );
    }
    if (cls.note) {
      pushWarning(
        `note-${cls.classId}`,
        `Ghi chú lớp ${cls.classId} (${courseTag}): ${cls.note}`
      );
    }
  }

  const programs = new Set(classes.map((c) => detectProgramGroup(c)));
  if (programs.size > 1) {
    pushWarning(
      "mixed-prog",
      "Tổ hợp có chứa lớp thuộc nhiều hệ đào tạo khác nhau (Chuẩn / Tài năng / ELITECH / SIE)."
    );
  }

  for (let d = 2; d <= 7; d++) {
    if (dayMinutes[d] > 360) {
      pushWarning(
        `heavy-${d}`,
        `Thứ ${d} có lịch học dày (${Math.round(dayMinutes[d] / 45)} tiết trong ngày).`
      );
    }
  }

  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const a = sessions[i];
      const b = sessions[j];
      if (a.day !== b.day) continue;

      const overlapTime = Math.max(a.start, b.start) < Math.min(a.end, b.end);
      if (overlapTime) {
        pushWarning(
          `parity-${a.cls.classId}-${b.cls.classId}`,
          `Học đan xen tuần (không trùng tuần học) vào Thứ ${a.day}: lớp ${a.cls.classId} (${a.cls.courseCode} – ${a.cls.courseName}, tuần ${a.weeksRaw}) và lớp ${b.cls.classId} (${b.cls.courseCode} – ${b.cls.courseName}, tuần ${b.weeksRaw}).`
        );
      } else {
        const [first, second] = a.start <= b.start ? [a, b] : [b, a];
        const gap = second.start - first.end;
        if (
          gap >= 10 &&
          gap <= 15 &&
          first.building &&
          second.building &&
          first.building !== second.building
        ) {
          pushWarning(
            `move-${first.cls.classId}-${second.cls.classId}`,
            `Chuyển tòa nhà vào Thứ ${a.day} (cách ${gap} phút): ${first.room} → ${second.room}.`
          );
        }
      }
    }
  }

  return {
    classes: [...classes],
    sessions,
    warnings,
    timeSignature: computeTimeSignature(classes),
    layoutBucket: computeLayoutBucket(sessions),
    sameTimeVariantsCount: 1,
    metrics: {
      fullDaysOff,
      morningSessionsOff,
      afternoonSessionsOff,
      maxSingleGapMinutes,
      idleGapMinutes: totalWeeklyIdleMinutes
    }
  };
}

function compareSchedules(a, b, mode) {
  if (mode === "compact") {
    return (
      a.metrics.maxSingleGapMinutes - b.metrics.maxSingleGapMinutes ||
      a.metrics.idleGapMinutes - b.metrics.idleGapMinutes ||
      b.metrics.fullDaysOff - a.metrics.fullDaysOff
    );
  }
  return (
    b.metrics.fullDaysOff - a.metrics.fullDaysOff ||
    a.metrics.maxSingleGapMinutes - b.metrics.maxSingleGapMinutes ||
    a.metrics.idleGapMinutes - b.metrics.idleGapMinutes
  );
}

function applyResultViewMode() {
  const sortMode = document.getElementById("sortSelect").value;
  const viewMode = document.getElementById("resultModeSelect").value;

  const sortedAll = [...state.allMatchedSchedules].sort((a, b) =>
    compareSchedules(a, b, sortMode)
  );

  const uniqueByTimeMap = new Map();
  for (const sched of sortedAll) {
    const existing = uniqueByTimeMap.get(sched.timeSignature);
    if (!existing) {
      sched.sameTimeVariantsCount = 1;
      uniqueByTimeMap.set(sched.timeSignature, sched);
    } else {
      existing.sameTimeVariantsCount++;
    }
  }

  const uniqueTimeSchedules = Array.from(uniqueByTimeMap.values());
  state.uniqueTimeCount = uniqueTimeSchedules.length;

  if (viewMode === "ALL_RAW") {
    state.displayedSchedules = sortedAll;
  } else if (viewMode === "ALL_UNIQUE_TIME") {
    state.displayedSchedules = uniqueTimeSchedules;
  } else {
    const bucketsMap = new Map();
    for (const sched of uniqueTimeSchedules) {
      if (!bucketsMap.has(sched.layoutBucket)) {
        bucketsMap.set(sched.layoutBucket, []);
      }
      bucketsMap.get(sched.layoutBucket).push(sched);
    }

    const bucketArrays = Array.from(bucketsMap.values());
    const diversified = [];
    const TARGET_LIMIT = 500;
    let round = 0;

    while (diversified.length < TARGET_LIMIT) {
      let addedInThisRound = false;
      for (const bucket of bucketArrays) {
        if (round < bucket.length) {
          diversified.push(bucket[round]);
          addedInThisRound = true;
          if (diversified.length >= TARGET_LIMIT) break;
        }
      }
      if (!addedInThisRound) break;
      round++;
    }

    state.displayedSchedules = diversified;
  }

  state.currentIndex = 0;
  renderCurrentSchedule();
}

function countBits6(mask) {
  let c = 0;
  for (let d = 2; d <= 7; d++) {
    if (mask & (1 << d)) c++;
  }
  return c;
}

function generateAllSchedules(silent = false) {
  if (state.allClasses.length === 0) {
    if (!silent) alert("Vui lòng tải lên file Excel thời khóa biểu trước.");
    return false;
  }

  const activeCourses = state.selectedCourses.filter((c) => c.enabled);
  if (activeCourses.length === 0) {
    if (!silent) alert("Vui lòng chọn ít nhất 1 học phần để xếp lịch.");
    return false;
  }

  const filterValues = readFilterValues();
  const blockedSessionsSet = new Set();
  document.querySelectorAll("[data-free-session]:checked").forEach((el) => {
    blockedSessionsSet.add(el.dataset.freeSession);
  });

  const courseBundlesList = activeCourses
    .map((entry) => {
      const { bundles, reason } = buildCourseBundles(entry, filterValues, blockedSessionsSet);
      bundles.sort((b1, b2) => {
        const closed1 = b1.reduce((acc, c) => acc + (isClosedRegistrationStatus(c.status) ? 1 : 0), 0);
        const closed2 = b2.reduce((acc, c) => acc + (isClosedRegistrationStatus(c.status) ? 1 : 0), 0);
        if (closed1 !== closed2) return closed1 - closed2;
        const note1 = b1.reduce((acc, c) => acc + (c.note ? 1 : 0), 0);
        const note2 = b2.reduce((acc, c) => acc + (c.note ? 1 : 0), 0);
        return note1 - note2;
      });
      return { code: entry.code, bundles, reason };
    })
    .sort((a, b) => a.bundles.length - b.bundles.length);

  const emptyCourse = courseBundlesList.find((item) => item.bundles.length === 0);
  if (emptyCourse) {
    const msg = `Học phần ${emptyCourse.code}: ${emptyCourse.reason}`;
    state.allMatchedSchedules = [];
    state.displayedSchedules = [];
    state.uniqueTimeCount = 0;
    state.isSearchCapped = false;
    state.emptyReason = msg;
    state.currentIndex = 0;
    showWorkspaceView();
    renderCurrentSchedule();
    if (!silent) alert(msg);
    return true;
  }

  const allResults = [];
  const MAX_RAW_STORE = 50000;
  const MAX_EVALUATE = 250000;
  const TIME_BUDGET_MS = 2200;
  const startTime = performance.now();

  let evaluatedCount = 0;
  let aborted = false;

  const minDaysOff = Number(filterValues.minDaysOff || 0);
  const minMorningOff = Number(filterValues.minMorningOff || 0);
  const minAfternoonOff = Number(filterValues.minAfternoonOff || 0);
  const useSessionPruning = minDaysOff > 0 || minMorningOff > 0 || minAfternoonOff > 0;

  const chosenClasses = [];

  function backtrack(idx, busyDayMask, busyMorningMask, busyAfternoonMask) {
    if (aborted) return;

    if (idx === courseBundlesList.length) {
      evaluatedCount++;
      if (evaluatedCount >= MAX_EVALUATE || allResults.length >= MAX_RAW_STORE) {
        aborted = true;
      } else if ((evaluatedCount & 1023) === 0 && performance.now() - startTime > TIME_BUDGET_MS) {
        aborted = true;
      }

      const evaluated = evaluateSchedule(chosenClasses);
      const passAll = FILTER_REGISTRY.every((f) =>
        f.predicate ? f.predicate(evaluated, filterValues[f.id]) : true
      );
      if (passAll) {
        allResults.push(evaluated);
      }
      return;
    }

    const bundles = courseBundlesList[idx].bundles;
    const prevLen = chosenClasses.length;

    for (let i = 0; i < bundles.length; i++) {
      if (aborted) return;
      const bundle = bundles[i];
      if (!isBundleCompatibleWithCurrent(bundle, chosenClasses)) continue;

      let nextDay = busyDayMask;
      let nextM = busyMorningMask;
      let nextA = busyAfternoonMask;

      if (useSessionPruning) {
        for (let b = 0; b < bundle.length; b++) {
          const sess = bundle[b].sessions;
          for (let sIdx = 0; sIdx < sess.length; sIdx++) {
            const s = sess[sIdx];
            if (s.day >= 2 && s.day <= 7) {
              const bit = 1 << s.day;
              nextDay |= bit;
              if (s.start < 720) nextM |= bit;
              if (s.end > 720) nextA |= bit;
            }
          }
        }
        if (6 - countBits6(nextDay) < minDaysOff) continue;
        if (6 - countBits6(nextM) < minMorningOff) continue;
        if (6 - countBits6(nextA) < minAfternoonOff) continue;
      }

      for (let b = 0; b < bundle.length; b++) chosenClasses.push(bundle[b]);
      backtrack(idx + 1, nextDay, nextM, nextA);
      chosenClasses.length = prevLen;
    }
  }

  backtrack(0, 0, 0, 0);

  state.allMatchedSchedules = allResults;
  state.isSearchCapped = aborted;
  state.emptyReason =
    allResults.length === 0
      ? "Các học phần đang chọn đều có lớp mở nhưng bị trùng lịch hoặc không đạt điều kiện lọc (ngày/buổi nghỉ, khoảng cách tối đa giữa các lớp)."
      : "";
  showWorkspaceView();
  applyResultViewMode();
  return true;
}

// ============================================================================
// 8. HIỂN THỊ GIAO DIỆN & LƯỚI THỜI KHÓA BIỂU
// ============================================================================
function renderDynamicFilters() {
  const container = document.getElementById("dynamicFiltersContainer");
  container.innerHTML = "";

  for (const f of FILTER_REGISTRY) {
    const row = document.createElement("div");
    row.className = "filter-row";

    const label = document.createElement("label");
    label.htmlFor = `filter_${f.id}`;
    label.textContent = f.label;

    let input;
    if (f.type === "select") {
      input = document.createElement("select");
      input.id = `filter_${f.id}`;
      for (const opt of f.options) {
        const o = document.createElement("option");
        o.value = opt.value;
        o.textContent = opt.text;
        input.appendChild(o);
      }
      input.value = f.defaultValue;
    } else if (f.type === "checkbox") {
      input = document.createElement("input");
      input.type = "checkbox";
      input.id = `filter_${f.id}`;
      input.checked = Boolean(f.defaultValue);
      input.style.accentColor = "var(--red-primary)";
      input.style.width = "16px";
      input.style.height = "16px";
      input.style.cursor = "pointer";
    } else if (f.type === "text") {
      input = document.createElement("input");
      input.type = "text";
      input.id = `filter_${f.id}`;
      input.placeholder = f.placeholder || "";
      input.value = f.defaultValue || "";
    } else {
      input = document.createElement("input");
      input.type = "number";
      input.id = `filter_${f.id}`;
      input.min = f.min;
      input.max = f.max;
      input.value = f.defaultValue;
    }

    row.appendChild(label);
    row.appendChild(input);
    container.appendChild(row);
  }
}

function readFilterValues() {
  const values = {};
  for (const f of FILTER_REGISTRY) {
    const el = document.getElementById(`filter_${f.id}`);
    if (f.type === "checkbox") values[f.id] = el.checked;
    else if (f.type === "number") values[f.id] = Number(el.value);
    else values[f.id] = el.value;
  }
  return values;
}

function indexClassesToCatalog(classes, meta) {
  state.allClasses = classes;
  state.courseCatalog.clear();

  for (const cls of classes) {
    // Làm sạch lại các giá trị "NULL" cũ (nếu dữ liệu đang nằm sẵn trong IndexedDB)
    cls.classId = cleanExcelText(cls.classId);
    cls.linkedId = cleanExcelText(cls.linkedId);
    if (cls.linkedId === cls.classId) cls.linkedId = "";
    cls.program = cleanExcelText(cls.program);
    cls.note = cleanExcelText(cls.note);
    cls.status = cleanExcelText(cls.status);
    cls.classType = normalizeClassType(cls.classType);

    if (Array.isArray(cls.sessions)) {
      for (const s of cls.sessions) {
        s.room = cleanExcelText(s.room);
        s.building = extractBuilding(s.room);
        if (s.wLo === undefined) {
          const { wLo, wHi, wBig } = computeWeekMasks(s.weeks);
          s.wLo = wLo;
          s.wHi = wHi;
          s.wBig = wBig;
        }
      }
    }

    if (!state.courseCatalog.has(cls.courseCode)) {
      state.courseCatalog.set(cls.courseCode, {
        code: cls.courseCode,
        name: cls.courseName,
        searchBlob: normalizeSearchText(`${cls.courseCode} ${cls.courseName}`),
        credits: cls.credits,
        requiresLab: Boolean(cls.requiresLab),
        hasLabClasses: false,
        classes: []
      });
    }
    const entry = state.courseCatalog.get(cls.courseCode);
    entry.classes.push(cls);
    if (isLabType(cls.classType)) {
      entry.hasLabClasses = true;
      entry.requiresLab = true;
    } else if (cls.requiresLab) {
      entry.requiresLab = true;
    }
  }

  const statusBox = document.getElementById("fileStatus");
  statusBox.classList.remove("hidden");
  document.getElementById("fileNameLabel").textContent = meta.fileName || "Dữ liệu TKB";
  document.getElementById("rowCountBadge").textContent = `${classes.length} lớp`;
  document.getElementById("parseSummaryText").textContent =
    `Sheet "${meta.sheetName}" · ${state.courseCatalog.size} học phần · ${meta.totalSessions} buổi học (bỏ qua ${meta.skippedCancelled} lớp hủy).`;
  document.getElementById("columnMapDetails").textContent =
    `Dòng tiêu đề #${meta.headerRow}: ${meta.mappedColumns.join(", ")}`;

  document.getElementById("btnOpenStats").disabled = false;
  renderCourseList();
}

function summarizeCourseMeta(info, entry) {
  const links = analyzeCourseLinks(info.classes);
  const parts = [];
  let isMissingRequired = false;

  if (links.ltWithChildren.length > 0) {
    const totalBT = links.btParentLTMap.size;
    let selBT = 0;
    for (const btId of links.btParentLTMap.keys()) {
      if (!entry.excludedIds.has(btId)) selBT++;
    }
    if (selBT === 0) isMissingRequired = true;
    parts.push(`${selBT}/${totalBT} BT (kèm LT)`);
  }

  if (links.btWithChildren.length > 0) {
    const totalLT = links.ltParentBTMap.size;
    let selLT = 0;
    for (const ltId of links.ltParentBTMap.keys()) {
      if (!entry.excludedIds.has(ltId)) selLT++;
    }
    if (selLT === 0) isMissingRequired = true;
    parts.push(`${selLT}/${totalLT} LT (kèm BT)`);
  }

  const flatGroups = new Map();
  const pushFlat = (list) => {
    for (const c of list) {
      const t = normalizeClassType(c.classType);
      if (!flatGroups.has(t)) flatGroups.set(t, { total: 0, selected: 0 });
      const g = flatGroups.get(t);
      g.total++;
      if (!entry.excludedIds.has(c.classId)) g.selected++;
    }
  };
  pushFlat(links.standaloneLT);
  pushFlat(links.standaloneBT);
  pushFlat(links.combinedList);
  pushFlat(links.labList);

  const hasNonLab = info.classes.some((c) => !isLabType(c.classType));
  const includeTN = entry.includeTN !== false;
  const orderedFlatTypes = Array.from(flatGroups.keys()).sort(
    (a, b) => getClassTypeOrder(a) - getClassTypeOrder(b) || a.localeCompare(b)
  );
  for (const type of orderedFlatTypes) {
    const g = flatGroups.get(type);
    if (isLabType(type) && hasNonLab && !includeTN) {
      parts.push(`Tắt ${type}`);
    } else {
      if (g.selected === 0) isMissingRequired = true;
      parts.push(`${g.selected}/${g.total} ${type}`);
    }
  }

  return { parts, isMissingRequired, hasAutoLinkedLTBT: links.hasAutoLinkedLTBT };
}

function renderCourseList() {
  const listEl = document.getElementById("courseList");
  const validEntries = state.selectedCourses.filter((c) => state.courseCatalog.has(c.code));
  state.selectedCourses = validEntries;

  let totalCredits = 0;
  let enabledCount = 0;
  for (const item of validEntries) {
    if (item.enabled) {
      enabledCount++;
      totalCredits += state.courseCatalog.get(item.code).credits || 0;
    }
  }

  document.getElementById("selectedCredits").textContent = totalCredits;
  document.getElementById("selectedCourseCount").textContent = enabledCount;

  if (validEntries.length === 0) {
    listEl.innerHTML = `<div class="empty-inline">Chưa có học phần nào được chọn.</div>`;
    return;
  }

  listEl.innerHTML = "";
  for (const entry of validEntries) {
    const info = state.courseCatalog.get(entry.code);
    const card = document.createElement("div");
    card.className = `course-item ${entry.enabled ? "" : "unchecked"}`;

    const includeTN = entry.includeTN !== false;
    const { parts, isMissingRequired, hasAutoLinkedLTBT } = summarizeCourseMeta(info, entry);

    const labTag = info.hasLabClasses
      ? includeTN
        ? `<span class="lab-badge">Có TN</span>`
        : `<span class="lab-badge lab-badge-muted">Tắt TN</span>`
      : info.requiresLab
      ? `<span class="lab-badge">Có TN</span>`
      : "";

    const linkedTag = hasAutoLinkedLTBT
      ? `<span class="lab-badge lab-badge-linked">Tự kèm LT</span>`
      : "";

    card.innerHTML = `
      <div class="course-item-main">
        <input type="checkbox" ${entry.enabled ? "checked" : ""} data-toggle-course="${escapeHtml(entry.code)}" />
        <div>
          <div><span class="course-code">${escapeHtml(info.code)}</span> <span class="course-name">${escapeHtml(info.name)}</span>${labTag}${linkedTag}</div>
          <div class="course-meta ${isMissingRequired ? "warn-text" : ""}">${info.credits} TC · ${parts.join(" · ")}</div>
        </div>
      </div>
      <div class="course-actions">
        <button type="button" class="btn btn-outline btn-sm" data-filter-course="${escapeHtml(entry.code)}">Chọn lớp</button>
        <button type="button" class="btn btn-ghost btn-sm" data-remove-course="${escapeHtml(entry.code)}">×</button>
      </div>
    `;
    listEl.appendChild(card);
  }

  persistSelectedCourses();
}

function renderCurrentSchedule() {
  const shownTotal = state.displayedSchedules.length;
  const rawTotal = state.allMatchedSchedules.length;
  const distinctTotal = state.uniqueTimeCount;

  const rawText = `${rawTotal.toLocaleString("vi-VN")}${state.isSearchCapped ? "+" : ""}`;
  document.getElementById("totalResultsCount").textContent = rawText;

  const summaryEl = document.getElementById("distinctSummaryText");
  if (rawTotal > 0) {
    const capNote = state.isSearchCapped ? " · chạm giới hạn duyệt" : "";
    summaryEl.textContent = `(${distinctTotal.toLocaleString("vi-VN")} khung giờ khác nhau · đang duyệt ${shownTotal.toLocaleString("vi-VN")}${capNote})`;
  } else {
    summaryEl.textContent = "";
  }

  document.getElementById("currentScheduleIndex").textContent =
    shownTotal > 0 ? `${state.currentIndex + 1} / ${shownTotal}` : "0 / 0";

  const hasResult = shownTotal > 0;
  document.getElementById("btnPrevSchedule").disabled = !hasResult || state.currentIndex === 0;
  document.getElementById("btnNextSchedule").disabled = !hasResult || state.currentIndex >= shownTotal - 1;
  document.getElementById("btnCopyCodes").disabled = !hasResult;
  document.getElementById("btnSaveFavorite").disabled = !hasResult;

  const emptyEl = document.getElementById("timetableEmpty");
  const wrapEl = document.getElementById("timetableWrapper");
  const warnCard = document.getElementById("warningsPanel");
  const tableCard = document.getElementById("selectedClassesCard");

  if (!hasResult) {
    emptyEl.classList.remove("hidden");
    const reasonText =
      state.emptyReason ||
      "Hãy bấm nút Cài đặt & Bộ lọc ở góc trên bên phải để tuỳ chỉnh điều kiện lọc hoặc chọn lại học phần.";
    emptyEl.innerHTML = `
      <h3>Không có phương án phù hợp</h3>
      <p>${escapeHtml(reasonText)}</p>
    `;
    wrapEl.classList.add("hidden");
    warnCard.classList.add("hidden");
    tableCard.classList.add("hidden");
    return;
  }

  emptyEl.classList.add("hidden");
  wrapEl.classList.remove("hidden");
  tableCard.classList.remove("hidden");

  const schedule = state.displayedSchedules[state.currentIndex];
  const autoAttachedIds = getAutoAttachedIdSet(schedule.classes);
  const viewMode = document.getElementById("resultModeSelect").value;

  const variantHintEl = document.getElementById("sameTimeVariantHint");
  if (viewMode !== "ALL_RAW" && schedule.sameTimeVariantsCount > 1) {
    variantHintEl.textContent =
      `Có ${schedule.sameTimeVariantsCount} tổ hợp mã lớp có cùng khung giờ này (chọn "Xem hết tất cả phương án" ở trên nếu muốn xem từng mã lớp trùng giờ).`;
  } else {
    variantHintEl.textContent = "";
  }

  if (schedule.warnings.length > 0) {
    warnCard.classList.remove("hidden");
    document.getElementById("warningCountBadge").textContent = `${schedule.warnings.length} lưu ý`;
    document.getElementById("warningsList").innerHTML = schedule.warnings
      .map((w) => `<li>${escapeHtml(w)}</li>`)
      .join("");
  } else {
    warnCard.classList.add("hidden");
  }

  const START_MIN = 390; // 06:30
  const END_MIN = 1170;  // 19:30
  const PX_PER_MIN = 0.82;
  const COL_HEIGHT = (END_MIN - START_MIN) * PX_PER_MIN;
  const weekView = document.getElementById("weekViewSelect").value;

  const grid = document.getElementById("timetableGrid");
  grid.innerHTML = "";

  const corner = document.createElement("div");
  corner.className = "tt-head";
  corner.textContent = "Giờ";
  grid.appendChild(corner);

  for (let d = 2; d <= 7; d++) {
    const th = document.createElement("div");
    th.className = "tt-head";
    th.textContent = `Thứ ${d}`;
    grid.appendChild(th);
  }

  const timeCol = document.createElement("div");
  timeCol.className = "tt-time-col";
  timeCol.style.height = `${COL_HEIGHT}px`;
  for (let m = 420; m <= 1140; m += 60) {
    const tick = document.createElement("div");
    tick.className = "tt-hour-tick";
    tick.style.top = `${(m - START_MIN) * PX_PER_MIN}px`;
    tick.textContent = formatMinutes(m);
    timeCol.appendChild(tick);
  }
  grid.appendChild(timeCol);

  for (let d = 2; d <= 7; d++) {
    const dayCol = document.createElement("div");
    dayCol.className = "tt-day-col";
    dayCol.style.height = `${COL_HEIGHT}px`;

    for (let m = 420; m <= 1140; m += 60) {
      const line = document.createElement("div");
      line.className = "tt-grid-line";
      line.style.top = `${(m - START_MIN) * PX_PER_MIN}px`;
      dayCol.appendChild(line);
    }

    const lunch = document.createElement("div");
    lunch.className = "tt-lunch-band";
    lunch.style.top = `${(660 - START_MIN) * PX_PER_MIN}px`;
    lunch.style.height = `${(750 - 660) * PX_PER_MIN}px`;
    lunch.textContent = "Nghỉ trưa 11:00–12:30";
    dayCol.appendChild(lunch);

    const daySessions = schedule.sessions.filter((s) => {
      if (s.day !== d) return false;
      if (weekView === "EVEN") return s.parity === "EVEN" || s.parity === "BOTH";
      if (weekView === "ODD") return s.parity === "ODD" || s.parity === "BOTH";
      return true;
    });

    for (let i = 0; i < daySessions.length; i++) {
      const s = daySessions[i];
      const overlappingSibling = daySessions.find(
        (other, idx) =>
          idx !== i && Math.max(s.start, other.start) < Math.min(s.end, other.end)
      );

      const isLab = isLabType(s.cls.classType);
      const isAuto = autoAttachedIds.has(s.cls.classId);
      const block = document.createElement("div");
      block.className = `tt-block ${isLab ? "tt-block-lab" : ""} ${s.parity !== "BOTH" ? "alt-week" : ""}`.trim();
      block.style.top = `${(s.start - START_MIN) * PX_PER_MIN + 1}px`;
      block.style.height = `${Math.max((s.end - s.start) * PX_PER_MIN - 2, 24)}px`;

      if (overlappingSibling && weekView === "ALL") {
        const isLeft =
          s.parity === "ODD" ||
          (s.parity !== "EVEN" && s.cls.classId < overlappingSibling.cls.classId);
        block.style.left = isLeft ? "3px" : "50%";
        block.style.width = "calc(50% - 4px)";
      } else {
        block.style.left = "3px";
        block.style.right = "3px";
      }

      let idDesc = `Mã lớp: #${s.cls.classId}`;
      if (isAuto) idDesc += " (tự đi kèm — không cần nhập mã ĐK)";
      else if (s.cls.linkedId && autoAttachedIds.has(s.cls.linkedId)) {
        idDesc += ` (chỉ cần ĐK mã này, tự kèm ${s.cls.linkedId})`;
      } else if (s.cls.linkedId) {
        idDesc += ` (kèm ${s.cls.linkedId})`;
      }

      block.title = [
        `${s.cls.courseCode} – ${s.cls.courseName} (${s.cls.classType})`,
        idDesc,
        `Thời gian: Thứ ${s.day}, ${formatMinutes(s.start)}–${formatMinutes(s.end)}`,
        `Phòng: ${s.room || "Chưa rõ"} · Tuần: ${s.weeksRaw}`,
        s.cls.status ? `Trạng thái: ${s.cls.status}` : "",
        s.cls.note ? `Ghi chú: ${s.cls.note}` : ""
      ]
        .filter(Boolean)
        .join("\n");

      const parityBadge =
        s.parity === "EVEN"
          ? `<span class="week-pill">CHẴN</span>`
          : s.parity === "ODD"
          ? `<span class="week-pill">LẺ</span>`
          : "";

      block.innerHTML = `
        <div>
          <div class="tt-block-top">${escapeHtml(s.cls.courseCode)} (${escapeHtml(s.cls.classType)})${parityBadge}</div>
          <div class="tt-block-code">#${escapeHtml(s.cls.classId)}${isAuto ? " · tự kèm" : ""} · ${escapeHtml(s.room || "Chưa rõ phòng")}</div>
        </div>
        <div class="tt-block-meta">${formatMinutes(s.start)}–${formatMinutes(s.end)} · T:${escapeHtml(s.weeksRaw)}</div>
      `;
      dayCol.appendChild(block);
    }

    grid.appendChild(dayCol);
  }

  document.getElementById("scheduleMetricsText").textContent =
    `Nghỉ trọn ${schedule.metrics.fullDaysOff} ngày · Khoảng cách max trong ngày: ${schedule.metrics.maxSingleGapMinutes} phút · Sáng nghỉ: ${schedule.metrics.morningSessionsOff} · Chiều nghỉ: ${schedule.metrics.afternoonSessionsOff}`;

  const sortedClasses = [...schedule.classes].sort(
    (a, b) =>
      a.courseCode.localeCompare(b.courseCode) ||
      getClassTypeOrder(a.classType) - getClassTypeOrder(b.classType) ||
      a.classId.localeCompare(b.classId)
  );

  const tbody = document.getElementById("selectedClassesBody");
  tbody.innerHTML = sortedClasses
    .map((cls) => {
      const isAuto = autoAttachedIds.has(cls.classId);
      const isClosed = isClosedRegistrationStatus(cls.status);
      const schedStr = cls.sessions
        .map(
          (s) =>
            `T${s.day} (${formatMinutes(s.start)}–${formatMinutes(s.end)}) - ${escapeHtml(s.room || "?")}`
        )
        .join("<br/>");
      const weeksStr = cls.sessions.map((s) => escapeHtml(s.weeksRaw)).join("; ");
      const extraParts = [cls.program, cls.note].filter(Boolean).map(escapeHtml);
      if (isClosed) extraParts.unshift(`<span class="tag tag-closed">${escapeHtml(cls.status)}</span>`);
      const extraInfo = extraParts.length > 0 ? extraParts.join(" · ") : "—";
      const idCell = isAuto
        ? `<strong>${escapeHtml(cls.classId)}</strong> <span class="tag tag-auto-linked">Tự kèm</span>`
        : `<strong>${escapeHtml(cls.classId)}</strong>`;
      return `
        <tr>
          <td>${idCell}</td>
          <td>${escapeHtml(cls.linkedId || "—")}</td>
          <td>${escapeHtml(cls.courseCode)}</td>
          <td>${escapeHtml(cls.courseName)}</td>
          <td>${escapeHtml(cls.classType)}</td>
          <td>${schedStr}</td>
          <td>${weeksStr}</td>
          <td>${cls.enrolled}/${cls.maxSeats || "?"}</td>
          <td>${extraInfo}</td>
        </tr>
      `;
    })
    .join("");
}

// ============================================================================
// 9. TÌM HỌC PHẦN THEO TÊN / MÃ (GỢI Ý TỰ ĐỘNG) & NHẬP HÀNG LOẠT
// ============================================================================
function addSingleCourseByCode(code) {
  const normCode = String(code || "").trim().toUpperCase();
  if (!state.courseCatalog.has(normCode)) return false;

  const existing = state.selectedCourses.find((c) => c.code === normCode);
  if (existing) {
    existing.enabled = true;
  } else {
    state.selectedCourses.push({
      code: normCode,
      enabled: true,
      includeTN: true,
      excludedIds: new Set()
    });
  }
  renderCourseList();
  return true;
}

function renderCourseSuggestions(query) {
  const dropdown = document.getElementById("courseSuggestDropdown");
  const qNorm = normalizeSearchText(query);

  if (!qNorm) {
    dropdown.classList.add("hidden");
    dropdown.innerHTML = "";
    return;
  }

  if (state.courseCatalog.size === 0) {
    dropdown.innerHTML = `<div class="suggest-empty">Vui lòng tải lên file Excel TKB ở bước 01 trước để tìm học phần.</div>`;
    dropdown.classList.remove("hidden");
    return;
  }

  const tokens = qNorm.split(/\s+/).filter(Boolean);
  const matches = [];
  for (const info of state.courseCatalog.values()) {
    const isMatch = tokens.every((t) => info.searchBlob.includes(t));
    if (isMatch) {
      matches.push(info);
      if (matches.length >= 25) break;
    }
  }

  if (matches.length === 0) {
    dropdown.innerHTML = `<div class="suggest-empty">Không tìm thấy học phần nào khớp với "${escapeHtml(query)}".</div>`;
    dropdown.classList.remove("hidden");
    return;
  }

  const selectedSet = new Set(state.selectedCourses.map((c) => c.code));
  dropdown.innerHTML = matches
    .map((info) => {
      const alreadyAdded = selectedSet.has(info.code);
      return `
        <div class="suggest-item" data-pick-course="${escapeHtml(info.code)}">
          <div class="suggest-item-info">
            <div class="suggest-item-title">
              <span class="course-code">${escapeHtml(info.code)}</span> — ${escapeHtml(info.name)}
            </div>
            <div class="suggest-item-sub">${info.credits} tín chỉ · ${info.classes.length} lớp mở</div>
          </div>
          <span class="tag ${alreadyAdded ? "tag-amber" : "tag-red"}">
            ${alreadyAdded ? "Đã chọn" : "+ Thêm"}
          </span>
        </div>
      `;
    })
    .join("");
  dropdown.classList.remove("hidden");
}

function addCoursesFromBatchInput() {
  const raw = document.getElementById("courseCodesInput").value;
  const codes = Array.from(
    new Set(
      raw
        .toUpperCase()
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  if (codes.length === 0) return;

  const missing = [];
  for (const code of codes) {
    if (!state.courseCatalog.has(code)) {
      missing.push(code);
      continue;
    }
    if (!state.selectedCourses.some((c) => c.code === code)) {
      state.selectedCourses.push({
        code,
        enabled: true,
        includeTN: true,
        excludedIds: new Set()
      });
    }
  }

  const alertBox = document.getElementById("courseLookupAlert");
  if (missing.length > 0) {
    alertBox.classList.remove("hidden");
    alertBox.textContent = `Không tìm thấy trong file Excel: ${missing.join(", ")}`;
  } else {
    alertBox.classList.add("hidden");
  }

  document.getElementById("courseCodesInput").value = "";
  renderCourseList();
}

// ============================================================================
// 10. LƯU TRỮ BỀN VỮNG (INDEXEDDB + LOCALSTORAGE)
// ============================================================================
function persistSelectedCourses() {
  const serializable = state.selectedCourses.map((c) => ({
    code: c.code,
    enabled: c.enabled,
    includeTN: c.includeTN !== false,
    excludedIds: Array.from(c.excludedIds)
  }));
  localStorage.setItem(STORAGE_KEYS.SELECTED_COURSES, JSON.stringify(serializable));
}

async function restoreStoredState() {
  const savedWorkbook = await loadWorkbookFromIDB();
  if (savedWorkbook && savedWorkbook.classes && savedWorkbook.meta) {
    indexClassesToCatalog(savedWorkbook.classes, savedWorkbook.meta);
  }

  try {
    const rawCourses = localStorage.getItem(STORAGE_KEYS.SELECTED_COURSES);
    if (rawCourses) {
      const parsed = JSON.parse(rawCourses);
      state.selectedCourses = parsed.map((c) => ({
        code: c.code,
        enabled: c.enabled,
        includeTN: c.includeTN !== false,
        excludedIds: new Set(c.excludedIds || [])
      }));
      renderCourseList();
    }

    const rawFavs = localStorage.getItem(STORAGE_KEYS.FAVORITES);
    if (rawFavs) {
      state.favorites = JSON.parse(rawFavs);
      renderFavorites();
    }
  } catch (e) {
    console.warn("Lỗi khôi phục danh sách học phần:", e);
  }
}

// ============================================================================
// 11. XỬ LÝ SỰ KIỆN GIAO DIỆN
// ============================================================================
async function handleFileUpload(file) {
  if (!file) return;
  try {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const { classes, meta } = parseExcelWorkbook(workbook);
    meta.fileName = file.name;
    indexClassesToCatalog(classes, meta);
    await saveWorkbookToIDB(classes, meta);
  } catch (err) {
    alert(`Lỗi đọc file Excel: ${err.message}`);
  }
}

function renderFavorites() {
  const card = document.getElementById("favoritesCard");
  const list = document.getElementById("favoritesList");
  if (state.favorites.length === 0) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  list.innerHTML = state.favorites
    .map(
      (fav, idx) => `
      <div class="fav-chip" data-load-fav="${idx}">
        <span><strong>PA #${idx + 1}</strong> (${escapeHtml(fav.ids.join(", "))})</span>
        <button type="button" class="link-btn" data-del-fav="${idx}">×</button>
      </div>
    `
    )
    .join("");
}

function ensureClassFilterTNBar() {
  let bar = document.getElementById("classFilterTNBar");
  if (bar) return bar;
  const modalBody = document.querySelector("#classFilterModal .modal-body");
  const tableWrap = modalBody.querySelector(".modal-table-wrap");
  bar = document.createElement("div");
  bar.id = "classFilterTNBar";
  bar.className = "class-filter-tn-bar hidden";
  modalBody.insertBefore(bar, tableWrap);
  return bar;
}

document.addEventListener("DOMContentLoaded", async () => {
  renderDynamicFilters();
  showOnboardingView();
  await restoreStoredState();

  if (state.allClasses.length > 0 && state.selectedCourses.some((c) => c.enabled)) {
    generateAllSchedules(true);
  }

  // Nút Cài đặt & Bộ lọc trên topbar
  const settingsModal = document.getElementById("settingsModal");
  document.getElementById("btnOpenSettings").addEventListener("click", () => {
    settingsModal.showModal();
  });
  document.getElementById("btnCloseSettings").addEventListener("click", () => {
    settingsModal.close();
  });

  // Upload file Excel
  const excelInput = document.getElementById("excelInput");
  const dropZone = document.getElementById("dropZone");

  excelInput.addEventListener("change", (e) => handleFileUpload(e.target.files[0]));
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    if (e.dataTransfer.files[0]) handleFileUpload(e.dataTransfer.files[0]);
  });

  document.getElementById("btnClearStorage").addEventListener("click", async () => {
    if (!confirm("Bạn có chắc muốn xóa file Excel và danh sách học phần đã lưu trên trình duyệt?")) return;
    await clearAllStoredData();
    location.reload();
  });

  // Chuyển tab nhập học phần
  document.querySelectorAll("[data-course-input-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.courseInputTab;
      document.querySelectorAll("[data-course-input-tab]").forEach((b) =>
        b.classList.toggle("active", b === btn)
      );
      document.getElementById("courseSearchPane").classList.toggle("hidden", target !== "search");
      document.getElementById("courseBatchPane").classList.toggle("hidden", target !== "batch");
    });
  });

  // Gợi ý tìm kiếm học phần theo tên / mã
  const courseSearchInput = document.getElementById("courseSearchInput");
  const courseSuggestDropdown = document.getElementById("courseSuggestDropdown");

  courseSearchInput.addEventListener("input", (e) => {
    renderCourseSuggestions(e.target.value);
  });

  courseSearchInput.addEventListener("focus", (e) => {
    if (e.target.value.trim()) renderCourseSuggestions(e.target.value);
  });

  courseSuggestDropdown.addEventListener("click", (e) => {
    const item = e.target.closest("[data-pick-course]");
    if (!item) return;
    addSingleCourseByCode(item.dataset.pickCourse);
    renderCourseSuggestions(courseSearchInput.value);
    courseSearchInput.focus();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-suggest-wrap")) {
      courseSuggestDropdown.classList.add("hidden");
    }
  });

  // Nhập mã hàng loạt
  document.getElementById("btnAddCourses").addEventListener("click", addCoursesFromBatchInput);
  document.getElementById("courseCodesInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      addCoursesFromBatchInput();
    }
  });

  // Danh sách học phần đã chọn
  document.getElementById("courseList").addEventListener("click", (e) => {
    const toggleCode = e.target.dataset.toggleCourse;
    if (toggleCode) {
      const item = state.selectedCourses.find((c) => c.code === toggleCode);
      if (item) item.enabled = e.target.checked;
      renderCourseList();
      return;
    }

    const removeCode = e.target.dataset.removeCourse;
    if (removeCode) {
      state.selectedCourses = state.selectedCourses.filter((c) => c.code !== removeCode);
      renderCourseList();
      return;
    }

    const filterCode = e.target.dataset.filterCourse;
    if (filterCode) {
      openClassFilterModal(filterCode);
    }
  });

  document.getElementById("btnResetSessionMatrix").addEventListener("click", () => {
    document.querySelectorAll("[data-free-session]").forEach((cb) => (cb.checked = false));
  });

  // Nút Xếp thời khóa biểu
  document.getElementById("btnGenerate").addEventListener("click", () => {
    const ok = generateAllSchedules(false);
    if (ok && settingsModal.open) {
      settingsModal.close();
    }
  });

  // Điều hướng phương án
  document.getElementById("btnPrevSchedule").addEventListener("click", () => {
    if (state.currentIndex > 0) {
      state.currentIndex--;
      renderCurrentSchedule();
    }
  });
  document.getElementById("btnNextSchedule").addEventListener("click", () => {
    if (state.currentIndex < state.displayedSchedules.length - 1) {
      state.currentIndex++;
      renderCurrentSchedule();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (!state.hasEnteredWorkspace || settingsModal.open) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "ArrowLeft" && state.currentIndex > 0) {
      state.currentIndex--;
      renderCurrentSchedule();
    } else if (e.key === "ArrowRight" && state.currentIndex < state.displayedSchedules.length - 1) {
      state.currentIndex++;
      renderCurrentSchedule();
    }
  });

  document.getElementById("resultModeSelect").addEventListener("change", () => {
    if (state.allMatchedSchedules.length > 0) applyResultViewMode();
  });
  document.getElementById("sortSelect").addEventListener("change", () => {
    if (state.allMatchedSchedules.length > 0) applyResultViewMode();
  });
  document.getElementById("weekViewSelect").addEventListener("change", renderCurrentSchedule);

  // Copy chỉ các mã lớp cần đăng ký (tự bỏ qua lớp LT/BT tự đi kèm)
  document.getElementById("btnCopyCodes").addEventListener("click", async () => {
    const sched = state.displayedSchedules[state.currentIndex];
    if (!sched) return;
    const autoAttached = getAutoAttachedIdSet(sched.classes);
    const regCodes = sched.classes
      .filter((c) => !autoAttached.has(c.classId))
      .map((c) => c.classId);
    await navigator.clipboard.writeText(regCodes.join(" "));
    const btn = document.getElementById("btnCopyCodes");
    const omittedCount = autoAttached.size;
    btn.textContent = omittedCount > 0 ? `Đã copy ${regCodes.length} mã ĐK!` : "Đã copy!";
    btn.title =
      omittedCount > 0
        ? `Đã bỏ qua ${omittedCount} mã lớp tự đi kèm: ${Array.from(autoAttached).join(", ")}`
        : "";
    setTimeout(() => {
      btn.textContent = "Copy mã lớp";
    }, 2000);
  });

  document.getElementById("btnSaveFavorite").addEventListener("click", () => {
    const sched = state.displayedSchedules[state.currentIndex];
    if (!sched) return;
    const autoAttached = getAutoAttachedIdSet(sched.classes);
    const displayIds = sched.classes
      .filter((c) => !autoAttached.has(c.classId))
      .map((c) => c.classId);
    state.favorites.push({
      ids: displayIds,
      schedule: sched
    });
    localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(state.favorites));
    renderFavorites();
  });

  document.getElementById("btnClearFavorites").addEventListener("click", () => {
    state.favorites = [];
    localStorage.removeItem(STORAGE_KEYS.FAVORITES);
    renderFavorites();
  });

  document.getElementById("favoritesList").addEventListener("click", (e) => {
    const delIdx = e.target.dataset.delFav;
    if (delIdx !== undefined) {
      state.favorites.splice(Number(delIdx), 1);
      localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(state.favorites));
      renderFavorites();
      return;
    }
    const chip = e.target.closest("[data-load-fav]");
    if (chip) {
      const fav = state.favorites[Number(chip.dataset.loadFav)];
      if (fav) {
        state.allMatchedSchedules = [fav.schedule];
        state.displayedSchedules = [fav.schedule];
        state.uniqueTimeCount = 1;
        state.isSearchCapped = false;
        state.emptyReason = "";
        state.currentIndex = 0;
        renderCurrentSchedule();
      }
    }
  });

  // Modal Thống kê lớp mở
  const statsModal = document.getElementById("statsModal");
  document.getElementById("btnOpenStats").addEventListener("click", () => {
    renderStatsTable("");
    statsModal.showModal();
  });
  document.getElementById("btnCloseStats").addEventListener("click", () => statsModal.close());
  document.getElementById("statsSearchInput").addEventListener("input", (e) =>
    renderStatsTable(e.target.value)
  );

  // Modal Chọn lớp (hỗ trợ cả cây lồng LT ← BT & bảng nhóm phẳng)
  const classModal = document.getElementById("classFilterModal");
  document.getElementById("btnCloseClassFilter").addEventListener("click", () => {
    classModal.close();
  });
  classModal.addEventListener("close", () => {
    renderCourseList();
  });

  document.getElementById("btnSelectAllClasses").addEventListener("click", () => {
    const entry = state.selectedCourses.find((c) => c.code === state.activeFilterCourseCode);
    if (!entry) return;
    entry.excludedIds.clear();
    renderClassFilterModalRows();
  });

  document.getElementById("btnDeselectAllClasses").addEventListener("click", () => {
    const code = state.activeFilterCourseCode;
    const info = state.courseCatalog.get(code);
    const entry = state.selectedCourses.find((c) => c.code === code);
    if (!info || !entry) return;
    for (const cls of info.classes) {
      entry.excludedIds.add(cls.classId);
    }
    renderClassFilterModalRows();
  });

  const classModalBody = document.getElementById("classFilterModalBody");

  // Sự kiện change dành riêng cho checkbox lồng cha–con (tránh double-toggle trong <label>)
  classModalBody.addEventListener("change", (e) => {
    const code = state.activeFilterCourseCode;
    const info = state.courseCatalog.get(code);
    const entry = state.selectedCourses.find((c) => c.code === code);
    if (!info || !entry) return;

    const links = analyzeCourseLinks(info.classes);

    if (e.target.matches("input[data-check-parent]")) {
      const parentId = e.target.dataset.checkParent;
      const dir = e.target.dataset.parentDir;
      const children =
        dir === "bt-to-lt"
          ? links.ltChildrenMap.get(parentId) || []
          : links.btChildrenLTMap.get(parentId) || [];
      const shouldSelect = e.target.checked;

      if (shouldSelect) {
        entry.excludedIds.delete(parentId);
        for (const ch of children) entry.excludedIds.delete(ch.classId);
      } else {
        entry.excludedIds.add(parentId);
        for (const ch of children) entry.excludedIds.add(ch.classId);
      }
      renderClassFilterModalRows();
      return;
    }

    if (e.target.matches("input[data-check-child]")) {
      const childId = e.target.dataset.checkChild;
      const parentId = e.target.dataset.parentId;
      const dir = e.target.dataset.parentDir;
      const children =
        dir === "bt-to-lt"
          ? links.ltChildrenMap.get(parentId) || []
          : links.btChildrenLTMap.get(parentId) || [];

      if (e.target.checked) {
        entry.excludedIds.delete(childId);
        entry.excludedIds.delete(parentId); // Tự bật lớp LT/BT đi kèm
      } else {
        entry.excludedIds.add(childId);
        const anyChildRemaining = children.some((ch) => !entry.excludedIds.has(ch.classId));
        if (!anyChildRemaining) {
          entry.excludedIds.add(parentId);
        }
      }
      renderClassFilterModalRows();
    }
  });

  // Sự kiện click cho nút Chọn/Bỏ nhóm & các dòng bảng phẳng
  classModalBody.addEventListener("click", (e) => {
    const code = state.activeFilterCourseCode;
    const info = state.courseCatalog.get(code);
    const entry = state.selectedCourses.find((c) => c.code === code);
    if (!info || !entry) return;

    const linkedGroupBtn = e.target.closest("[data-linked-group-action]");
    if (linkedGroupBtn) {
      const action = linkedGroupBtn.dataset.linkedGroupAction;
      const dir = linkedGroupBtn.dataset.linkedDir;
      const links = analyzeCourseLinks(info.classes);
      const parents = dir === "bt-to-lt" ? links.ltWithChildren : links.btWithChildren;
      const childrenMap = dir === "bt-to-lt" ? links.ltChildrenMap : links.btChildrenLTMap;

      for (const p of parents) {
        const chs = childrenMap.get(p.classId) || [];
        if (action === "select") {
          entry.excludedIds.delete(p.classId);
          for (const ch of chs) entry.excludedIds.delete(ch.classId);
        } else {
          entry.excludedIds.add(p.classId);
          for (const ch of chs) entry.excludedIds.add(ch.classId);
        }
      }
      renderClassFilterModalRows();
      return;
    }

    const groupSelectBtn = e.target.closest("[data-group-action]");
    if (groupSelectBtn) {
      const action = groupSelectBtn.dataset.groupAction;
      const targetType = groupSelectBtn.dataset.groupType;
      const links = analyzeCourseLinks(info.classes);
      const flatPool = [
        ...links.standaloneLT,
        ...links.standaloneBT,
        ...links.combinedList,
        ...links.labList
      ];
      for (const cls of flatPool) {
        if (normalizeClassType(cls.classType) !== targetType) continue;
        if (action === "select") entry.excludedIds.delete(cls.classId);
        else entry.excludedIds.add(cls.classId);
      }
      renderClassFilterModalRows();
      return;
    }

    const row = e.target.closest("tr[data-row-cid]");
    if (!row) return;
    const cid = row.dataset.rowCid;

    if (e.target.matches("input[data-check-cid]")) {
      if (e.target.checked) entry.excludedIds.delete(cid);
      else entry.excludedIds.add(cid);
    } else {
      if (entry.excludedIds.has(cid)) entry.excludedIds.delete(cid);
      else entry.excludedIds.add(cid);
    }
    renderClassFilterModalRows();
  });
});

function renderStatsTable(keyword) {
  const kw = normalizeSearchText(keyword);
  const tbody = document.getElementById("statsTableBody");
  const rows = [];

  for (const info of state.courseCatalog.values()) {
    if (kw && !info.searchBlob.includes(kw)) continue;
    const totalEnrolled = info.classes.reduce((s, c) => s + c.enrolled, 0);
    const totalMax = info.classes.reduce((s, c) => s + c.maxSeats, 0);
    rows.push(`
      <tr>
        <td><strong>${escapeHtml(info.code)}</strong></td>
        <td>${escapeHtml(info.name)}</td>
        <td>${info.credits}</td>
        <td>${info.requiresLab ? "Có TN" : "Không"}</td>
        <td>${info.classes.length}</td>
        <td>${totalEnrolled} / ${totalMax || "?"}</td>
      </tr>
    `);
  }
  tbody.innerHTML = rows.join("");
}

function getGroupLabel(type) {
  if (type === "LT") return "Lý thuyết (LT)";
  if (type === "BT") return "Bài tập (BT)";
  if (type === "LT+BT") return "Lý thuyết + Bài tập (LT+BT)";
  if (type === "TN") return "Thí nghiệm (TN)";
  if (type === "TH") return "Thực hành (TH)";
  return `Nhóm ${type}`;
}

function formatClassScheduleLine(cls) {
  return cls.sessions
    .map(
      (s) =>
        `T${s.day} (${formatMinutes(s.start)}–${formatMinutes(s.end)}) · ${escapeHtml(s.room || "Chưa rõ phòng")}`
    )
    .join(", ");
}

function buildLinkedTreeSectionHTML(parents, childrenMap, dir, entry) {
  const isBTtoLT = dir === "bt-to-lt";
  const sectionTitle = isBTtoLT
    ? "Lớp Bài tập (BT) tự đi kèm Lý thuyết (LT)"
    : "Lớp Lý thuyết (LT) tự đi kèm Bài tập (BT)";
  const sectionHint = isBTtoLT
    ? "Chỉ cần chọn mã lớp BT để đăng ký, lớp LT tương ứng sẽ tự động đi kèm."
    : "Chỉ cần chọn mã lớp LT để đăng ký, lớp BT tương ứng sẽ tự động đi kèm.";

  let totalChildren = 0;
  let selectedChildren = 0;
  for (const p of parents) {
    const chs = childrenMap.get(p.classId) || [];
    totalChildren += chs.length;
    selectedChildren += chs.filter((c) => !entry.excludedIds.has(c.classId)).length;
  }

  const rows = [
    `
      <tr class="class-group-row">
        <td colspan="7">
          <div class="class-group-head">
            <span>
              <strong>${sectionTitle}</strong>
              — Đang chọn ${selectedChildren} / ${totalChildren} ${isBTtoLT ? "lớp BT" : "lớp LT"} (${parents.length} cụm ${isBTtoLT ? "LT" : "BT"})
              <div class="class-group-sub">${sectionHint}</div>
            </span>
            <span class="class-group-actions">
              <button type="button" class="btn btn-outline btn-sm" data-linked-group-action="select" data-linked-dir="${dir}">Chọn nhóm</button>
              <button type="button" class="btn btn-outline btn-sm" data-linked-group-action="deselect" data-linked-dir="${dir}">Bỏ nhóm</button>
            </span>
          </div>
        </td>
      </tr>
    `
  ];

  const cardsHtml = parents
    .map((parent) => {
      const chs = childrenMap.get(parent.classId) || [];
      const selCount = chs.filter((c) => !entry.excludedIds.has(c.classId)).length;
      const allChecked = selCount === chs.length && chs.length > 0;
      const isIndeterminate = selCount > 0 && selCount < chs.length;
      const parentChecked = selCount > 0;
      const parentWeeks = parent.sessions.map((s) => escapeHtml(s.weeksRaw)).join("; ");
      const parentMeta = [parent.note, formatClassScheduleLine(parent), `Tuần: ${parentWeeks}`]
        .filter(Boolean)
        .join(" · ");
      const parentStatusPill = isClosedRegistrationStatus(parent.status)
        ? `<span class="tag tag-closed">${escapeHtml(parent.status)}</span>`
        : "";

      const childCards = chs
        .map((ch) => {
          const isChChecked = !entry.excludedIds.has(ch.classId);
          const chWeeks = ch.sessions.map((s) => escapeHtml(s.weeksRaw)).join("; ");
          const chStatusPill = isClosedRegistrationStatus(ch.status)
            ? `<span class="tag tag-closed">${escapeHtml(ch.status)}</span>`
            : "";
          return `
            <label class="linked-child-card ${isChChecked ? "" : "is-excluded"}">
              <input
                type="checkbox"
                data-check-child="${escapeHtml(ch.classId)}"
                data-parent-id="${escapeHtml(parent.classId)}"
                data-parent-dir="${dir}"
                ${isChChecked ? "checked" : ""}
              />
              <div class="linked-child-info">
                <div class="linked-child-title">
                  <strong>${escapeHtml(ch.classId)}</strong> · ${escapeHtml(ch.classType)}
                  ${chStatusPill}
                </div>
                <div class="linked-child-meta">${escapeHtml(ch.note || "")}</div>
                <div class="linked-child-sched">${formatClassScheduleLine(ch)}</div>
                <div class="linked-child-meta">Tuần: ${chWeeks} · ${ch.enrolled}/${ch.maxSeats || "?"}</div>
              </div>
            </label>
          `;
        })
        .join("");

      return `
        <div class="linked-pair-card ${parentChecked ? "" : "is-excluded"}">
          <label class="linked-parent-row">
            <input
              type="checkbox"
              data-check-parent="${escapeHtml(parent.classId)}"
              data-parent-dir="${dir}"
              ${allChecked || parentChecked ? "checked" : ""}
              data-indeterminate="${isIndeterminate ? "true" : "false"}"
            />
            <div class="linked-parent-info">
              <div class="linked-parent-title">
                <strong>${escapeHtml(parent.classId)}</strong> · Loại lớp: ${escapeHtml(parent.classType)}
                <span class="tag tag-auto-linked">Tự kèm khi ĐK ${isBTtoLT ? "BT" : "LT"}</span>
                ${parentStatusPill}
                <span class="linked-parent-count">(${selCount}/${chs.length} lớp ${isBTtoLT ? "BT" : "LT"})</span>
              </div>
              <div class="linked-parent-meta">${parentMeta}</div>
            </div>
          </label>
          <div class="linked-children-grid">
            ${childCards}
          </div>
        </div>
      `;
    })
    .join("");

  rows.push(`
    <tr class="class-linked-tree-row">
      <td colspan="7">
        <div class="linked-tree-list">${cardsHtml}</div>
      </td>
    </tr>
  `);

  return rows.join("");
}

function renderClassFilterModalRows() {
  const code = state.activeFilterCourseCode;
  const info = state.courseCatalog.get(code);
  const entry = state.selectedCourses.find((c) => c.code === code);
  if (!info || !entry) return;

  const tbody = document.getElementById("classFilterModalBody");
  const summaryEl = document.getElementById("classFilterSummaryText");
  const tnBar = ensureClassFilterTNBar();
  const links = analyzeCourseLinks(info.classes);

  const hasNonLab = info.classes.some((c) => !isLabType(c.classType));
  const includeTN = entry.includeTN !== false;

  if (info.hasLabClasses && hasNonLab) {
    tnBar.classList.remove("hidden");
    tnBar.innerHTML = `
      <label class="tn-toggle-label">
        <input type="checkbox" id="chkCourseIncludeTN" ${includeTN ? "checked" : ""} />
        <span><strong>Ghép lớp Thí nghiệm (TN)</strong> khi xếp lịch môn này (tự tách riêng Tài năng / CT Chuẩn)</span>
      </label>
    `;
    tnBar.querySelector("#chkCourseIncludeTN").addEventListener("change", (e) => {
      entry.includeTN = e.target.checked;
      persistSelectedCourses();
      renderClassFilterModalRows();
    });
  } else if (info.hasLabClasses && !hasNonLab) {
    tnBar.classList.remove("hidden");
    tnBar.innerHTML = `<span class="muted-text">Đây là học phần thực hành/thí nghiệm độc lập (luôn xếp các lớp TN/TH đang chọn).</span>`;
  } else {
    tnBar.classList.add("hidden");
    tnBar.innerHTML = "";
  }

  const { parts } = summarizeCourseMeta(info, entry);
  summaryEl.textContent = `Đang chọn — ${parts.join(" · ")}`;

  const htmlRows = [];

  // 1) Cây lồng cha–con cho các lớp tự đi kèm (VD: SSH1111, SSH1121)
  if (links.ltWithChildren.length > 0) {
    htmlRows.push(
      buildLinkedTreeSectionHTML(links.ltWithChildren, links.ltChildrenMap, "bt-to-lt", entry)
    );
  }
  if (links.btWithChildren.length > 0) {
    htmlRows.push(
      buildLinkedTreeSectionHTML(links.btWithChildren, links.btChildrenLTMap, "lt-to-bt", entry)
    );
  }

  // 2) Các lớp còn lại (LT+BT, TN, TH hoặc LT/BT không có linkedId)
  const flatGroupedMap = new Map();
  const pushFlat = (list) => {
    for (const cls of list) {
      const t = normalizeClassType(cls.classType);
      if (!flatGroupedMap.has(t)) flatGroupedMap.set(t, []);
      flatGroupedMap.get(t).push(cls);
    }
  };
  pushFlat(links.standaloneLT);
  pushFlat(links.standaloneBT);
  pushFlat(links.combinedList);
  pushFlat(links.labList);

  const orderedTypes = Array.from(flatGroupedMap.keys()).sort(
    (a, b) => getClassTypeOrder(a) - getClassTypeOrder(b) || a.localeCompare(b)
  );

  for (const type of orderedTypes) {
    const list = flatGroupedMap.get(type);
    const selCount = list.filter((c) => !entry.excludedIds.has(c.classId)).length;
    const isGroupDisabled = isLabType(type) && hasNonLab && !includeTN;

    htmlRows.push(`
      <tr class="class-group-row ${isGroupDisabled ? "group-disabled" : ""}">
        <td colspan="7">
          <div class="class-group-head">
            <span>
              <strong>${escapeHtml(getGroupLabel(type))}</strong>
              — ${isGroupDisabled ? "Đang tắt ghép khi xếp lịch" : `${selCount} / ${list.length} lớp đang chọn`}
            </span>
            <span class="class-group-actions">
              <button type="button" class="btn btn-outline btn-sm" data-group-action="select" data-group-type="${escapeHtml(type)}">Chọn nhóm</button>
              <button type="button" class="btn btn-outline btn-sm" data-group-action="deselect" data-group-type="${escapeHtml(type)}">Bỏ nhóm</button>
            </span>
          </div>
        </td>
      </tr>
    `);

    for (const cls of list) {
      const isChecked = !entry.excludedIds.has(cls.classId);
      const schedStr = cls.sessions
        .map(
          (s) =>
            `T${s.day} (${formatMinutes(s.start)}–${formatMinutes(s.end)}) ${escapeHtml(s.room)}`
        )
        .join(", ");
      const weeksStr = cls.sessions.map((s) => escapeHtml(s.weeksRaw)).join("; ");
      const statusBadge = isClosedRegistrationStatus(cls.status)
        ? `<span class="tag tag-closed">${escapeHtml(cls.status)}</span> `
        : "";

      htmlRows.push(`
        <tr class="class-select-row ${isChecked && !isGroupDisabled ? "" : "row-excluded"}" data-row-cid="${escapeHtml(cls.classId)}">
          <td style="text-align: center;">
            <input type="checkbox" data-check-cid="${escapeHtml(cls.classId)}" ${isChecked ? "checked" : ""} />
          </td>
          <td><strong>${escapeHtml(cls.classId)}</strong></td>
          <td>${escapeHtml(cls.classType)}</td>
          <td>${schedStr}</td>
          <td>${weeksStr}</td>
          <td>${cls.enrolled}/${cls.maxSeats || "?"}</td>
          <td>${statusBadge}${escapeHtml(cls.note || (statusBadge ? "" : "—"))}</td>
        </tr>
      `);
    }
  }

  tbody.innerHTML = htmlRows.join("");

  // Áp dụng trạng thái indeterminate cho checkbox LT cha khi chỉ chọn 1 phần BT con
  tbody.querySelectorAll('input[data-indeterminate="true"]').forEach((el) => {
    el.indeterminate = true;
  });
}

function openClassFilterModal(courseCode) {
  const info = state.courseCatalog.get(courseCode);
  const entry = state.selectedCourses.find((c) => c.code === courseCode);
  if (!info || !entry) return;

  state.activeFilterCourseCode = courseCode;
  document.getElementById("classFilterModalTitle").textContent =
    `Chọn lớp: ${info.code} – ${info.name}${info.requiresLab ? " (Học phần có thí nghiệm)" : ""}`;

  renderClassFilterModalRows();
  document.getElementById("classFilterModal").showModal();
}