// Zaman Dropbox — Cloudflare Worker API + Static Assets
// Features:
// - Automatic Daily Target Scoring: 8 marks/day (Q&A 1 each up to 3, image 2, video 3); -8 for a past day with zero work
// - Admin Quality Control (Delete post recalculates + Per-Day Mark Override)
// - Parent Self-Generate PIN + Forgot PIN Self-Reset + Parent Daily View Tracking
// - Private 1-to-1 Parent-Teacher Chat (strictly hidden from Students)

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAX_IMAGES_PER_POST = 4;
const MAX_IMAGE_DATA_URL_LEN = 450_000;
const VALID_POST_TYPES = new Set(["qa", "image_qa", "video_exp"]);

const TARGET_QA = 3;
const TARGET_IMAGE_QA = 1;
const TARGET_VIDEO_EXP = 1;
const MARK_PER_QA = 1;
const MARK_PER_IMAGE_QA = 2;
const MARK_PER_VIDEO_EXP = 3;
const MAX_DAILY_MARKS = 8;
const POINTS_MISSED = -8;

// Marks earned on one IST day from that day's post counts.
function dayEarnedMarks(c) {
  const qaMarks = Math.min(Number(c.qa || 0), TARGET_QA) * MARK_PER_QA;
  const imageMarks = Math.min(Number(c.image_qa || 0), TARGET_IMAGE_QA) * MARK_PER_IMAGE_QA;
  const videoMarks = Math.min(Number(c.video_exp || 0), TARGET_VIDEO_EXP) * MARK_PER_VIDEO_EXP;
  return {
    qa_marks: qaMarks,
    image_marks: imageMarks,
    video_marks: videoMarks,
    earned: qaMarks + imageMarks + videoMarks,
  };
}

// Automatic score for day d: +earned if any work; -8 if a past day with zero work; 0 if today has no work yet.
function autoDayScore(earned, d, todayIst) {
  if (earned > 0) return earned;
  if (d < todayIst) return POINTS_MISSED;
  return 0;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function getTodayIstDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return `${y}-${m}-${d}`;
}

function nextDateStr(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function isValidDateStr(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
}

function generateRandomPin() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1000 + (arr[0] % 9000));
}

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  return digits.slice(-10);
}

function validatePostType(raw) {
  const t = String(raw || "qa").trim();
  if (!VALID_POST_TYPES.has(t)) {
    return { ok: false, error: "ശരിയായ പോസ്റ്റ് തരം തിരഞ്ഞെടുക്കുക." };
  }
  return { ok: true, value: t };
}

function validateVideoUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { ok: true, value: null };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "ശരിയായ http/https വീഡിയോ ലിങ്ക് നൽകുക." };
    }
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, error: "ശരിയായ വീഡിയോ ലിങ്ക് നൽകുക." };
  }
}

function validateImages(images) {
  if (images === undefined || images === null) return { ok: true, list: [] };
  if (!Array.isArray(images)) return { ok: false, error: "ചിത്രങ്ങളുടെ ഫോർമാറ്റ് ശരിയല്ല." };
  if (images.length > MAX_IMAGES_PER_POST) {
    return { ok: false, error: `പരമാവധി ${MAX_IMAGES_PER_POST} ചിത്രങ്ങൾ മാത്രമേ ചേർക്കാനാകൂ.` };
  }
  const clean = [];
  for (const item of images) {
    const url = typeof item === "string" ? item.trim() : "";
    if (!url.startsWith("data:image/")) {
      return { ok: false, error: "സാധുവായ ചിത്രം മാത്രം അപ്‌ലോഡ് ചെയ്യുക." };
    }
    if (url.length > MAX_IMAGE_DATA_URL_LEN) {
      return { ok: false, error: "ചിത്രത്തിന്റെ വലിപ്പം വളരെ കൂടുതലാണ്. ചെറിയ ചിത്രം തിരഞ്ഞെടുക്കുക." };
    }
    clean.push(url);
  }
  return { ok: true, list: clean };
}

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Bytes(str) {
  const data = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(hash);
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function timingSafeStringEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(String(a || "")), sha256Bytes(String(b || ""))]);
  return constantTimeEqual(ha, hb);
}

async function getHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function signToken(payload, secret) {
  const body = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sig));
  return `${payloadB64}.${sigB64}`;
}

async function verifyToken(token, secret) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  try {
    const key = await getHmacKey(secret);
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64))
    );
    const providedSig = fromBase64Url(sigB64);
    if (!constantTimeEqual(expectedSig, providedSig)) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function getAuth(request, env) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  return verifyToken(token, env.SESSION_SECRET);
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function recordParentView(db, studentId) {
  const todayIst = getTodayIstDate();
  const nowIso = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO parent_views (student_id, ist_date, first_viewed_at, last_viewed_at, view_count)
      VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(student_id, ist_date) DO UPDATE SET
        last_viewed_at = excluded.last_viewed_at,
        view_count = parent_views.view_count + 1
    `)
    .bind(studentId, todayIst, nowIso, nowIso)
    .run();
}

function computeTargetStatsFromMap(joinedIstDate, dayMap, overrideMap, todayIst) {
  const start = joinedIstDate && joinedIstDate <= todayIst ? joinedIstDate : todayIst;
  let completedDays = 0;
  let missedDays = 0;
  let totalPoints = 0;
  const overridesList = [];

  let cur = start;
  let guard = 0;

  while (cur <= todayIst && guard < 3660) {
    const c = dayMap.get(cur) || { qa: 0, image_qa: 0, video_exp: 0 };
    const earned = dayEarnedMarks(c).earned;
    const isCompleted = earned >= MAX_DAILY_MARKS;
    const ov = overrideMap.get(cur);

    if (isCompleted) completedDays += 1;
    if (cur !== todayIst && earned === 0) missedDays += 1;

    if (ov) {
      totalPoints += Number(ov.override_points);
      overridesList.push({
        ist_date: cur,
        override_points: Number(ov.override_points),
        reason: ov.reason || "",
      });
    } else {
      totalPoints += autoDayScore(earned, cur, todayIst);
    }

    if (cur === todayIst) break;
    cur = nextDateStr(cur);
    guard += 1;
  }

  for (const [d, ov] of overrideMap.entries()) {
    if (d < start || d > todayIst) {
      overridesList.push({
        ist_date: d,
        override_points: Number(ov.override_points),
        reason: ov.reason || "",
      });
    }
  }
  overridesList.sort((a, b) => b.ist_date.localeCompare(a.ist_date));

  const todayCounts = dayMap.get(todayIst) || { qa: 0, image_qa: 0, video_exp: 0 };
  const todayMarks = dayEarnedMarks(todayCounts);
  const todayCompleted = todayMarks.earned >= MAX_DAILY_MARKS;
  const todayOv = overrideMap.get(todayIst);
  const pointsToday = todayOv
    ? Number(todayOv.override_points)
    : autoDayScore(todayMarks.earned, todayIst, todayIst);

  return {
    total_points: totalPoints,
    completed_days: completedDays,
    missed_days: missedDays,
    overrides: overridesList,
    today: {
      date: todayIst,
      qa_count: todayCounts.qa,
      image_qa_count: todayCounts.image_qa,
      video_exp_count: todayCounts.video_exp,
      qa_marks: todayMarks.qa_marks,
      image_marks: todayMarks.image_marks,
      video_marks: todayMarks.video_marks,
      earned: todayMarks.earned,
      max_marks: MAX_DAILY_MARKS,
      completed: todayCompleted,
      points_today: pointsToday,
      is_overridden: Boolean(todayOv),
      override_points: todayOv ? Number(todayOv.override_points) : null,
      override_reason: todayOv ? todayOv.reason || "" : "",
    },
  };
}

async function computeStatsForStudents(db, students) {
  const todayIst = getTodayIstDate();
  if (!students.length) return new Map();

  const ids = students.map((s) => s.id);
  const placeholders = ids.map(() => "?").join(",");

  const [{ results: postRows }, { results: ovRows }] = await Promise.all([
    db
      .prepare(`
        SELECT student_id, ist_date, post_type, COUNT(*) AS cnt
        FROM posts
        WHERE student_id IN (${placeholders})
        GROUP BY student_id, ist_date, post_type
      `)
      .bind(...ids)
      .all(),
    db
      .prepare(`
        SELECT student_id, ist_date, override_points, reason
        FROM daily_overrides
        WHERE student_id IN (${placeholders})
      `)
      .bind(...ids)
      .all(),
  ]);

  const byStudent = new Map();
  for (const r of postRows) {
    if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, new Map());
    const dMap = byStudent.get(r.student_id);
    if (!dMap.has(r.ist_date)) dMap.set(r.ist_date, { qa: 0, image_qa: 0, video_exp: 0 });
    const entry = dMap.get(r.ist_date);
    if (r.post_type === "qa") entry.qa = Number(r.cnt || 0);
    else if (r.post_type === "image_qa") entry.image_qa = Number(r.cnt || 0);
    else if (r.post_type === "video_exp") entry.video_exp = Number(r.cnt || 0);
  }

  const ovByStudent = new Map();
  for (const r of ovRows) {
    if (!ovByStudent.has(r.student_id)) ovByStudent.set(r.student_id, new Map());
    ovByStudent.get(r.student_id).set(r.ist_date, {
      override_points: Number(r.override_points),
      reason: r.reason || "",
    });
  }

  const out = new Map();
  for (const st of students) {
    const dMap = byStudent.get(st.id) || new Map();
    const oMap = ovByStudent.get(st.id) || new Map();
    out.set(st.id, computeTargetStatsFromMap(st.joined_ist_date, dMap, oMap, todayIst));
  }
  return out;
}

async function attachImagesToPosts(db, posts) {
  if (!posts.length) return [];
  const ids = posts.map((p) => p.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: imgs } = await db
    .prepare(
      `SELECT post_id, data_url, sort_order FROM post_images WHERE post_id IN (${placeholders}) ORDER BY sort_order ASC, id ASC`
    )
    .bind(...ids)
    .all();

  const map = new Map();
  for (const row of imgs) {
    if (!map.has(row.post_id)) map.set(row.post_id, []);
    map.get(row.post_id).push(row.data_url);
  }
  return posts.map((p) => ({
    ...p,
    images: map.get(p.id) || [],
  }));
}

async function getLeaderboard(db) {
  const { results: students } = await db
    .prepare(`
      SELECT
        s.id, s.name, s.joined_ist_date,
        (SELECT COUNT(*) FROM posts p WHERE p.student_id = s.id) AS posts_count
      FROM students s
      WHERE s.is_blocked = 0
    `)
    .all();

  const statsMap = await computeStatsForStudents(db, students);
  const list = students.map((s) => {
    const st = statsMap.get(s.id);
    return {
      id: s.id,
      name: s.name,
      posts_count: Number(s.posts_count || 0),
      total_points: st.total_points,
      completed_days: st.completed_days,
      missed_days: st.missed_days,
      today_completed: st.today.completed,
    };
  });

  list.sort((a, b) => {
    if (b.total_points !== a.total_points) return b.total_points - a.total_points;
    if (b.completed_days !== a.completed_days) return b.completed_days - a.completed_days;
    if (b.posts_count !== a.posts_count) return b.posts_count - a.posts_count;
    return a.name.localeCompare(b.name);
  });

  return list.map((item, idx) => ({ rank: idx + 1, ...item }));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      if (path === "/api/health" && method === "GET") {
        return json({ ok: true, app: "zaman-dropbox", today_ist: getTodayIstDate() });
      }

      // ================= STUDENT AUTH =================
      if (path === "/api/auth/student" && method === "POST") {
        const body = await parseJson(request);
        const name = String(body?.name || "").trim();
        const phone = normalizePhone(body?.phone);
        if (!phone) {
          return json({ error: "10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }

        let student = await env.DB.prepare("SELECT * FROM students WHERE phone = ?").bind(phone).first();
        if (student) {
          if (student.is_blocked) {
            return json(
              { error: "നിങ്ങളുടെ ഫോൺ നമ്പർ Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്. ടീച്ചറുമായി ബന്ധപ്പെടുക." },
              403
            );
          }
          if (name && name !== student.name) {
            await env.DB.prepare(
              "UPDATE students SET name = ?, updated_at = datetime('now') WHERE id = ?"
            )
              .bind(name.slice(0, 80), student.id)
              .run();
            student.name = name.slice(0, 80);
          }
        } else {
          if (!name) {
            return json({ error: "കുട്ടിയുടെ പേര് നൽകുക." }, 400);
          }
          const cleanName = name.slice(0, 80);
          const todayIst = getTodayIstDate();
          student = await env.DB.prepare(
            "INSERT INTO students (name, phone, joined_ist_date) VALUES (?, ?, ?) RETURNING *"
          )
            .bind(cleanName, phone, todayIst)
            .first();
        }

        const token = await signToken({ role: "student", studentId: student.id }, env.SESSION_SECRET);
        return json({
          token,
          student: {
            id: student.id,
            name: student.name,
            phone: student.phone,
            joined_ist_date: student.joined_ist_date,
          },
        });
      }

      // ================= PARENT SELF-GENERATE PIN =================
      if (path === "/api/parent/generate-pin" && method === "POST") {
        const body = await parseJson(request);
        const childPhone = normalizePhone(body?.child_phone);
        const parentPhone = normalizePhone(body?.parent_phone);
        if (!childPhone) {
          return json({ error: "കുട്ടിയുടെ 10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }
        if (!parentPhone) {
          return json({ error: "പാരന്റിന്റെ 10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }

        const student = await env.DB.prepare(
          "SELECT id, name, phone, parent_phone, parent_pin, is_blocked FROM students WHERE phone = ?"
        )
          .bind(childPhone)
          .first();
        if (!student) {
          return json({ error: "ഈ ഫോൺ നമ്പറിൽ ഒരു കുട്ടിയും രജിസ്റ്റർ ചെയ്തിട്ടില്ല." }, 404);
        }
        if (student.is_blocked) {
          return json({ error: "ഈ കുട്ടിയുടെ അക്കൗണ്ട് Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }

        if (student.parent_pin) {
          if (student.parent_phone && student.parent_phone === parentPhone) {
            return json(
              {
                error:
                  "നിങ്ങൾക്ക് ഇതിനകം Parent PIN ഉണ്ട്. 'Parent ലോഗിൻ' വഴി കയറുകയോ 'PIN മറന്നുപോയോ?' വഴി പുതിയ PIN ഉണ്ടാക്കുകയോ ചെയ്യുക.",
                alreadyHasPin: true,
              },
              409
            );
          }
          return json(
            {
              error: "ഈ കുട്ടിക്ക് ഇതിനകം Parent PIN ഉണ്ട്; മാറ്റാൻ Admin-നെ ബന്ധപ്പെടുക.",
              alreadyHasPin: true,
            },
            409
          );
        }

        const newPin = generateRandomPin();
        await env.DB.prepare(
          "UPDATE students SET parent_phone = ?, parent_pin = ?, updated_at = datetime('now') WHERE id = ?"
        )
          .bind(parentPhone, newPin, student.id)
          .run();

        await recordParentView(env.DB, student.id);
        const token = await signToken({ role: "parent", studentId: student.id }, env.SESSION_SECRET);
        return json({
          pin: newPin,
          token,
          student: {
            id: student.id,
            name: student.name,
            phone: student.phone,
            parent_phone: parentPhone,
          },
        });
      }

      // ================= PARENT FORGOT PIN SELF-RESET =================
      if (path === "/api/parent/reset-pin" && method === "POST") {
        const body = await parseJson(request);
        const childPhone = normalizePhone(body?.child_phone);
        const parentPhone = normalizePhone(body?.parent_phone);
        if (!childPhone) {
          return json({ error: "കുട്ടിയുടെ 10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }
        if (!parentPhone) {
          return json({ error: "പാരന്റിന്റെ 10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }
        const student = await env.DB.prepare(
          "SELECT id, name, phone, parent_phone, parent_pin, is_blocked FROM students WHERE phone = ?"
        )
          .bind(childPhone)
          .first();
        if (!student) {
          return json({ error: "ഈ ഫോൺ നമ്പറിൽ ഒരു കുട്ടിയും രജിസ്റ്റർ ചെയ്തിട്ടില്ല." }, 404);
        }
        if (student.is_blocked) {
          return json({ error: "ഈ കുട്ടിയുടെ അക്കൗണ്ട് Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }
        if (!student.parent_phone || student.parent_phone !== parentPhone) {
          return json(
            { error: "രജിസ്റ്റർ ചെയ്ത പാരന്റ് ഫോൺ നമ്പർ പൊരുത്തപ്പെടുന്നില്ല; Admin-നെ ബന്ധപ്പെടുക." },
            403
          );
        }

        const newPin = generateRandomPin();
        await env.DB.prepare(
          "UPDATE students SET parent_pin = ?, updated_at = datetime('now') WHERE id = ?"
        )
          .bind(newPin, student.id)
          .run();

        await recordParentView(env.DB, student.id);
        const token = await signToken({ role: "parent", studentId: student.id }, env.SESSION_SECRET);
        return json({
          pin: newPin,
          token,
          student: {
            id: student.id,
            name: student.name,
            phone: student.phone,
            parent_phone: student.parent_phone,
          },
        });
      }

      // ================= PARENT LOGIN =================
      if ((path === "/api/parent/login" || path === "/api/auth/parent") && method === "POST") {
        const body = await parseJson(request);
        const phone = normalizePhone(body?.phone);
        const pin = String(body?.pin || "").trim();
        if (!phone) {
          return json({ error: "10 അക്ക ഫോൺ നമ്പർ ശരിയായി നൽകുക." }, 400);
        }

        const { results: matches } = await env.DB.prepare(
          "SELECT id, name, phone, parent_phone, parent_pin, is_blocked FROM students WHERE phone = ? OR parent_phone = ?"
        )
          .bind(phone, phone)
          .all();

        if (!matches.length) {
          return json({ error: "ഈ ഫോൺ നമ്പറിൽ ഒരു കുട്ടിയും കണ്ടെത്തിയില്ല." }, 404);
        }

        let matchedStudent = null;
        for (const candidate of matches) {
          if (candidate.parent_pin) {
            const ok = await timingSafeStringEqual(pin, candidate.parent_pin);
            if (ok) {
              matchedStudent = candidate;
              break;
            }
          }
        }

        if (!matchedStudent) {
          const anyWithoutPin = matches.some((m) => !m.parent_pin);
          if (anyWithoutPin && !pin) {
            return json(
              {
                error: "ആദ്യം 'പുതിയ PIN Generate' ടാബ് വഴി 4-അക്ക Parent PIN ഉണ്ടാക്കുക.",
                needsGeneratePin: true,
              },
              400
            );
          }
          return json({ error: "തെറ്റായ Parent PIN. ശരിയായ 4-അക്ക PIN നൽകുക." }, 401);
        }

        if (matchedStudent.is_blocked) {
          return json({ error: "ഈ കുട്ടിയുടെ അക്കൗണ്ട് Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }

        await recordParentView(env.DB, matchedStudent.id);
        const token = await signToken({ role: "parent", studentId: matchedStudent.id }, env.SESSION_SECRET);
        return json({
          token,
          student: {
            id: matchedStudent.id,
            name: matchedStudent.name,
            phone: matchedStudent.phone,
            parent_phone: matchedStudent.parent_phone,
          },
        });
      }

      // ================= ADMIN AUTH =================
      if (path === "/api/auth/admin" && method === "POST") {
        const body = await parseJson(request);
        const rawPassword = String(body?.password || "");
        const trimmedPassword = rawPassword.trim();
        let ok = false;
        if (env.ADMIN_PASSWORD && trimmedPassword) {
          ok =
            (await timingSafeStringEqual(rawPassword, env.ADMIN_PASSWORD)) ||
            (await timingSafeStringEqual(trimmedPassword, env.ADMIN_PASSWORD.trim()));
        }
        if (!ok && env.ANGADI && trimmedPassword) {
          for (const candidate of rawPassword === trimmedPassword ? [rawPassword] : [rawPassword, trimmedPassword]) {
            try {
              const r = await env.ANGADI.fetch(
                new Request("https://angadi.angadi-valanchery.workers.dev/api/login/admin", {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "Origin": "https://angadi.angadi-valanchery.workers.dev",
                    "X-Demo-Client": "valanchery",
                  },
                  body: JSON.stringify({ password: candidate }),
                })
              );
              if (r.ok) {
                ok = true;
                break;
              }
            } catch (_) {}
          }
        }
        if (!ok) {
          return json({ error: "തെറ്റായ Admin പാസ്‌വേഡ്." }, 401);
        }
        const token = await signToken({ role: "admin" }, env.SESSION_SECRET);
        return json({ token, role: "admin" });
      }

      // ================= AUTH REQUIRED BELOW =================
      const auth = await getAuth(request, env);
      if (!auth) {
        return json({ error: "ദയവായി വീണ്ടും ലോഗിൻ ചെയ്യുക." }, 401);
      }

      if (path === "/api/me" && method === "GET") {
        if (auth.role === "admin") {
          return json({ role: "admin", today_ist: getTodayIstDate() });
        }
        const student = await env.DB.prepare(
          "SELECT id, name, phone, joined_ist_date, is_blocked FROM students WHERE id = ?"
        )
          .bind(auth.studentId)
          .first();
        if (!student) return json({ error: "അക്കൗണ്ട് കണ്ടെത്തിയില്ല." }, 401);
        if (auth.role === "student" && student.is_blocked) {
          return json({ error: "നിങ്ങളുടെ നമ്പർ Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }
        const statsMap = await computeStatsForStudents(env.DB, [student]);
        return json({
          role: auth.role,
          student: {
            id: student.id,
            name: student.name,
            phone: student.phone,
            joined_ist_date: student.joined_ist_date,
          },
          target_stats: statsMap.get(student.id),
        });
      }

      // ================= LEADERBOARD =================
      if (path === "/api/leaderboard" && method === "GET") {
        if (auth.role !== "student" && auth.role !== "admin") {
          return json({ error: "അനുമതിയില്ല." }, 403);
        }
        const leaderboard = await getLeaderboard(env.DB);
        return json({ leaderboard });
      }

      // ================= STUDENT POSTS =================
      if (path === "/api/posts" && method === "GET") {
        if (auth.role !== "student" && auth.role !== "admin") {
          return json({ error: "അനുമതിയില്ല." }, 403);
        }
        let myStats = null;
        if (auth.role === "student") {
          const st = await env.DB.prepare(
            "SELECT id, joined_ist_date, is_blocked FROM students WHERE id = ?"
          )
            .bind(auth.studentId)
            .first();
          if (!st || st.is_blocked) {
            return json({ error: "നിങ്ങളുടെ നമ്പർ Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
          }
          const statsMap = await computeStatsForStudents(env.DB, [st]);
          myStats = statsMap.get(st.id);
        }
        const { results } = await env.DB.prepare(`
          SELECT
            p.id, p.student_id, s.name AS student_name,
            p.post_type, p.ist_date, p.title, p.note, p.video_url,
            p.created_at, p.updated_at
          FROM posts p
          JOIN students s ON s.id = p.student_id
          WHERE s.is_blocked = 0
          ORDER BY p.created_at DESC, p.id DESC
          LIMIT 200
        `).all();
        const posts = await attachImagesToPosts(env.DB, results);
        return json({ posts, target_stats: myStats });
      }

      if (path === "/api/posts" && method === "POST") {
        if (auth.role !== "student") {
          return json({ error: "കുട്ടികൾക്ക് മാത്രമേ നോട്ട് പോസ്റ്റ് ചെയ്യാനാകൂ." }, 403);
        }
        const st = await env.DB.prepare("SELECT id, joined_ist_date, is_blocked FROM students WHERE id = ?")
          .bind(auth.studentId)
          .first();
        if (!st || st.is_blocked) {
          return json({ error: "നിങ്ങളുടെ നമ്പർ Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }

        const body = await parseJson(request);
        const typeCheck = validatePostType(body?.post_type);
        if (!typeCheck.ok) return json({ error: typeCheck.error }, 400);

        const title = String(body?.title || "").trim();
        const note = String(body?.note || "").trim();
        if (!title || !note) {
          return json({ error: "ടൈറ്റിലും പഠിച്ച കാര്യങ്ങളും നിർബന്ധമായും എഴുതുക." }, 400);
        }

        const vCheck = validateVideoUrl(body?.video_url);
        if (!vCheck.ok) return json({ error: vCheck.error }, 400);

        const iCheck = validateImages(body?.images);
        if (!iCheck.ok) return json({ error: iCheck.error }, 400);

        if (typeCheck.value === "image_qa" && iCheck.list.length === 0) {
          return json({ error: "ചിത്രം ചോദ്യം & ഉത്തരം പോസ്റ്റിന് കുറഞ്ഞത് ഒരു ചിത്രമെങ്കിലും ചേർക്കുക." }, 400);
        }
        if (typeCheck.value === "video_exp" && !vCheck.value) {
          return json({ error: "വീഡിയോ Explanation പോസ്റ്റിന് വീഡിയോ ലിങ്ക് നിർബന്ധമാണ്." }, 400);
        }

        const istDate = getTodayIstDate();
        const created = await env.DB.prepare(
          "INSERT INTO posts (student_id, post_type, ist_date, title, note, video_url) VALUES (?, ?, ?, ?, ?, ?) RETURNING *"
        )
          .bind(auth.studentId, typeCheck.value, istDate, title.slice(0, 160), note.slice(0, 6000), vCheck.value)
          .first();

        for (let i = 0; i < iCheck.list.length; i++) {
          await env.DB.prepare(
            "INSERT INTO post_images (post_id, data_url, sort_order) VALUES (?, ?, ?)"
          )
            .bind(created.id, iCheck.list[i], i)
            .run();
        }

        const statsMap = await computeStatsForStudents(env.DB, [st]);
        return json({ post: { ...created, images: iCheck.list }, target_stats: statsMap.get(st.id) }, 201);
      }

      const postIdMatch = path.match(/^\/api\/posts\/(\d+)$/);
      if (postIdMatch && method === "PUT") {
        if (auth.role !== "student") {
          return json({ error: "അനുമതിയില്ല." }, 403);
        }
        const postId = Number(postIdMatch[1]);
        const existing = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(postId).first();
        if (!existing) return json({ error: "പോസ്റ്റ് കണ്ടെത്തിയില്ല." }, 404);
        if (existing.student_id !== auth.studentId) {
          return json({ error: "സ്വന്തം പോസ്റ്റ് മാത്രമേ തിരുത്താൻ കഴിയൂ." }, 403);
        }
        const st = await env.DB.prepare("SELECT id, joined_ist_date, is_blocked FROM students WHERE id = ?")
          .bind(auth.studentId)
          .first();
        if (!st || st.is_blocked) {
          return json({ error: "നിങ്ങളുടെ നമ്പർ Admin ബ്ലോക്ക് ചെയ്തിട്ടുണ്ട്." }, 403);
        }

        const body = await parseJson(request);
        const typeCheck = validatePostType(body?.post_type ?? existing.post_type);
        if (!typeCheck.ok) return json({ error: typeCheck.error }, 400);

        const title = String(body?.title || "").trim();
        const note = String(body?.note || "").trim();
        if (!title || !note) {
          return json({ error: "ടൈറ്റിലും പഠിച്ച കാര്യങ്ങളും നിർബന്ധമായും എഴുതുക." }, 400);
        }
        const vCheck = validateVideoUrl(body?.video_url);
        if (!vCheck.ok) return json({ error: vCheck.error }, 400);

        let finalImages;
        if (body?.images !== undefined) {
          const iCheck = validateImages(body.images);
          if (!iCheck.ok) return json({ error: iCheck.error }, 400);
          finalImages = iCheck.list;
        } else {
          const { results: oldImgs } = await env.DB.prepare(
            "SELECT data_url FROM post_images WHERE post_id = ? ORDER BY sort_order ASC"
          )
            .bind(postId)
            .all();
          finalImages = oldImgs.map((x) => x.data_url);
        }

        if (typeCheck.value === "image_qa" && finalImages.length === 0) {
          return json({ error: "ചിത്രം ചോദ്യം & ഉത്തരം പോസ്റ്റിന് കുറഞ്ഞത് ഒരു ചിത്രമെങ്കിലും ചേർക്കുക." }, 400);
        }
        if (typeCheck.value === "video_exp" && !vCheck.value) {
          return json({ error: "വീഡിയോ Explanation പോസ്റ്റിന് വീഡിയോ ലിങ്ക് നിർബന്ധമാണ്." }, 400);
        }

        await env.DB.prepare(
          "UPDATE posts SET post_type = ?, title = ?, note = ?, video_url = ?, updated_at = datetime('now') WHERE id = ?"
        )
          .bind(typeCheck.value, title.slice(0, 160), note.slice(0, 6000), vCheck.value, postId)
          .run();

        if (body?.images !== undefined) {
          await env.DB.prepare("DELETE FROM post_images WHERE post_id = ?").bind(postId).run();
          for (let i = 0; i < finalImages.length; i++) {
            await env.DB.prepare(
              "INSERT INTO post_images (post_id, data_url, sort_order) VALUES (?, ?, ?)"
            )
              .bind(postId, finalImages[i], i)
              .run();
          }
        }

        const updated = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(postId).first();
        const statsMap = await computeStatsForStudents(env.DB, [st]);
        return json({ post: { ...updated, images: finalImages }, target_stats: statsMap.get(st.id) });
      }

      if (postIdMatch && method === "DELETE") {
        if (auth.role !== "student") {
          return json({ error: "അനുമതിയില്ല." }, 403);
        }
        const postId = Number(postIdMatch[1]);
        const existing = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(postId).first();
        if (!existing) return json({ error: "പോസ്റ്റ് കണ്ടെത്തിയില്ല." }, 404);
        if (existing.student_id !== auth.studentId) {
          return json({ error: "സ്വന്തം പോസ്റ്റ് മാത്രമേ ഡിലീറ്റ് ചെയ്യാൻ കഴിയൂ." }, 403);
        }
        await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId).run();
        return json({ ok: true });
      }

      // ================= PARENT ROUTES =================
      if (path.startsWith("/api/parent/")) {
        if (auth.role !== "parent") {
          return json({ error: "Parents ലോഗിൻ മാത്രമേ ഈ ഭാഗം തുറക്കാൻ കഴിയൂ." }, 403);
        }

        {
          const preg = await env.DB.prepare("SELECT parent_phone, parent_pin FROM students WHERE id = ?")
            .bind(auth.studentId)
            .first();
          if (!preg || (!preg.parent_phone && !preg.parent_pin)) {
            return json({ error: "Parent രജിസ്ട്രേഷൻ നീക്കം ചെയ്തിട്ടുണ്ട്. വീണ്ടും രജിസ്റ്റർ ചെയ്യുക." }, 401);
          }
        }

        if ((path === "/api/parent/overview" || path === "/api/parent/profile") && method === "GET") {
          const student = await env.DB.prepare(
            "SELECT id, name, phone, parent_phone, joined_ist_date FROM students WHERE id = ?"
          )
            .bind(auth.studentId)
            .first();
          if (!student) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);

          await recordParentView(env.DB, student.id);

          const { results: rawPosts } = await env.DB.prepare(`
            SELECT id, student_id, post_type, ist_date, title, note, video_url, created_at, updated_at
            FROM posts
            WHERE student_id = ?
            ORDER BY created_at DESC, id DESC
          `)
            .bind(auth.studentId)
            .all();
          const posts = await attachImagesToPosts(env.DB, rawPosts);

          const unreadRow = await env.DB.prepare(
            "SELECT COUNT(*) AS cnt FROM parent_messages WHERE student_id = ? AND sender = 'admin' AND is_read = 0"
          )
            .bind(auth.studentId)
            .first();

          const statsMap = await computeStatsForStudents(env.DB, [student]);
          const targetStats = statsMap.get(student.id);
          const totalVideos = posts.filter((p) => Boolean(p.video_url)).length;
          const lastStudiedAt = posts.length > 0 ? posts[0].created_at : null;

          return json({
            student: {
              id: student.id,
              name: student.name,
              phone: student.phone,
              parent_phone: student.parent_phone,
            },
            summary: {
              total_points: targetStats.total_points,
              completed_days: targetStats.completed_days,
              missed_days: targetStats.missed_days,
              total_notes: posts.length,
              total_videos: totalVideos,
              last_studied_at: lastStudiedAt,
              unread_chat_count: Number(unreadRow?.cnt || 0),
            },
            target_stats: targetStats,
            posts,
          });
        }

        if (path === "/api/parent/chat" && method === "GET") {
          const markRead = url.searchParams.get("markRead") === "1";
          if (markRead) {
            await env.DB.prepare(
              "UPDATE parent_messages SET is_read = 1 WHERE student_id = ? AND sender = 'admin' AND is_read = 0"
            )
              .bind(auth.studentId)
              .run();
          }
          const { results: messages } = await env.DB.prepare(
            "SELECT id, sender, message, is_read, created_at FROM parent_messages WHERE student_id = ? ORDER BY created_at ASC, id ASC"
          )
            .bind(auth.studentId)
            .all();
          return json({ messages });
        }

        if (path === "/api/parent/chat" && method === "POST") {
          const body = await parseJson(request);
          const message = String(body?.message || "").trim();
          if (!message) {
            return json({ error: "മെസ്സേജ് എഴുതുക." }, 400);
          }
          const inserted = await env.DB.prepare(
            "INSERT INTO parent_messages (student_id, sender, message, is_read) VALUES (?, 'parent', ?, 0) RETURNING *"
          )
            .bind(auth.studentId, message.slice(0, 2000))
            .first();
          return json({ message: inserted }, 201);
        }

        return json({ error: "Not found" }, 404);
      }

      // ================= ADMIN ROUTES =================
      if (path.startsWith("/api/admin/")) {
        if (auth.role !== "admin") {
          return json({ error: "Admin അനുമതി ആവശ്യമാണ്." }, 403);
        }

        if (path === "/api/admin/posts" && method === "GET") {
          const { results } = await env.DB.prepare(`
            SELECT
              p.id, p.student_id, s.name AS student_name, s.phone AS student_phone,
              p.post_type, p.ist_date, p.title, p.note, p.video_url,
              p.created_at, p.updated_at
            FROM posts p
            JOIN students s ON s.id = p.student_id
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT 300
          `).all();
          const posts = await attachImagesToPosts(env.DB, results);
          return json({ posts });
        }

        const adminPostDelMatch = path.match(/^\/api\/admin\/posts\/(\d+)$/);
        if (adminPostDelMatch && method === "DELETE") {
          const postId = Number(adminPostDelMatch[1]);
          await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId).run();
          return json({ ok: true });
        }

        if (path === "/api/admin/students" && method === "GET") {
          const todayIst = getTodayIstDate();
          const { results: rows } = await env.DB.prepare(`
            SELECT
              s.id, s.name, s.phone, s.parent_phone, s.parent_pin, s.is_blocked, s.joined_ist_date,
              s.created_at,
              (SELECT COUNT(*) FROM posts p WHERE p.student_id = s.id) AS posts_count,
              (SELECT COUNT(*) FROM parent_messages m WHERE m.student_id = s.id AND m.sender = 'parent' AND m.is_read = 0) AS unread_parent_messages,
              (SELECT pv.last_viewed_at FROM parent_views pv WHERE pv.student_id = s.id AND pv.ist_date = ?) AS parent_today_last_view_at,
              (SELECT MAX(pv.last_viewed_at) FROM parent_views pv WHERE pv.student_id = s.id) AS parent_last_view_at,
              (SELECT COUNT(*) FROM parent_views pv WHERE pv.student_id = s.id) AS parent_viewed_days
            FROM students s
            ORDER BY unread_parent_messages DESC, s.created_at DESC
          `)
            .bind(todayIst)
            .all();

          const statsMap = await computeStatsForStudents(env.DB, rows);
          const students = rows.map((r) => {
            const st = statsMap.get(r.id);
            return {
              id: r.id,
              name: r.name,
              phone: r.phone,
              parent_phone: r.parent_phone || "",
              parent_pin: r.parent_pin || "",
              has_pin: Boolean(r.parent_pin),
              joined_ist_date: r.joined_ist_date,
              is_blocked: Boolean(r.is_blocked),
              created_at: r.created_at,
              posts_count: Number(r.posts_count || 0),
              unread_parent_messages: Number(r.unread_parent_messages || 0),
              parent_viewed_today: Boolean(r.parent_today_last_view_at),
              parent_today_last_view_at: r.parent_today_last_view_at || null,
              parent_last_view_at: r.parent_last_view_at || null,
              parent_viewed_days: Number(r.parent_viewed_days || 0),
              total_points: st.total_points,
              completed_days: st.completed_days,
              missed_days: st.missed_days,
              overrides: st.overrides,
              today: st.today,
            };
          });
          return json({ students, today_ist: todayIst });
        }

        const ovPutMatch = path.match(/^\/api\/admin\/students\/(\d+)\/daily-override$/);
        if (ovPutMatch && method === "PUT") {
          const studentId = Number(ovPutMatch[1]);
          const body = await parseJson(request);
          const istDate = String(body?.ist_date || getTodayIstDate()).trim();
          if (!isValidDateStr(istDate)) {
            return json({ error: "തീയതി YYYY-MM-DD ഫോർമാറ്റിൽ നൽകുക." }, 400);
          }
          const pts = Number(body?.points);
          if (!Number.isInteger(pts) || pts < -100 || pts > 100) {
            return json({ error: "ശരിയായ മാർക്ക് സംഖ്യ നൽകുക (-100 മുതൽ +100 വരെ)." }, 400);
          }
          const reason = String(body?.reason || "").trim().slice(0, 300);

          const st = await env.DB.prepare("SELECT id, joined_ist_date FROM students WHERE id = ?")
            .bind(studentId)
            .first();
          if (!st) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);

          await env.DB.prepare(`
            INSERT INTO daily_overrides (student_id, ist_date, override_points, reason, updated_at)
            VALUES (?, ?, ?, ?, datetime('now'))
            ON CONFLICT(student_id, ist_date) DO UPDATE SET
              override_points = excluded.override_points,
              reason = excluded.reason,
              updated_at = datetime('now')
          `)
            .bind(studentId, istDate, pts, reason)
            .run();

          const statsMap = await computeStatsForStudents(env.DB, [st]);
          return json({ ok: true, target_stats: statsMap.get(st.id) });
        }

        const ovDelMatch = path.match(/^\/api\/admin\/students\/(\d+)\/daily-override\/(\d{4}-\d{2}-\d{2})$/);
        if (ovDelMatch && method === "DELETE") {
          const studentId = Number(ovDelMatch[1]);
          const istDate = ovDelMatch[2];
          const st = await env.DB.prepare("SELECT id, joined_ist_date FROM students WHERE id = ?")
            .bind(studentId)
            .first();
          if (!st) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);

          await env.DB.prepare(
            "DELETE FROM daily_overrides WHERE student_id = ? AND ist_date = ?"
          )
            .bind(studentId, istDate)
            .run();

          const statsMap = await computeStatsForStudents(env.DB, [st]);
          return json({ ok: true, target_stats: statsMap.get(st.id) });
        }

        // Admin: delete ONLY the Parent registration (student, posts and marks stay intact)
        const delParentMatch = path.match(/^\/api\/admin\/students\/(\d+)\/parent$/);
        if (delParentMatch && method === "DELETE") {
          const studentId = Number(delParentMatch[1]);
          const st = await env.DB.prepare("SELECT id, name FROM students WHERE id = ?").bind(studentId).first();
          if (!st) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);
          await env.DB.batch([
            env.DB.prepare(
              "UPDATE students SET parent_phone = '', parent_pin = '', updated_at = datetime('now') WHERE id = ?"
            ).bind(studentId),
            env.DB.prepare("DELETE FROM parent_views WHERE student_id = ?").bind(studentId),
            env.DB.prepare("DELETE FROM parent_messages WHERE student_id = ?").bind(studentId),
          ]);
          return json({ ok: true, deleted: "parent", student_id: studentId });
        }

        // Admin: permanently delete a student and ALL related data
        const delStudentMatch = path.match(/^\/api\/admin\/students\/(\d+)$/);
        if (delStudentMatch && method === "DELETE") {
          const studentId = Number(delStudentMatch[1]);
          const st = await env.DB.prepare("SELECT id, name FROM students WHERE id = ?").bind(studentId).first();
          if (!st) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);
          await env.DB.batch([
            env.DB.prepare(
              "DELETE FROM post_images WHERE post_id IN (SELECT id FROM posts WHERE student_id = ?)"
            ).bind(studentId),
            env.DB.prepare("DELETE FROM posts WHERE student_id = ?").bind(studentId),
            env.DB.prepare("DELETE FROM daily_overrides WHERE student_id = ?").bind(studentId),
            env.DB.prepare("DELETE FROM parent_views WHERE student_id = ?").bind(studentId),
            env.DB.prepare("DELETE FROM parent_messages WHERE student_id = ?").bind(studentId),
            env.DB.prepare("DELETE FROM students WHERE id = ?").bind(studentId),
          ]);
          return json({ ok: true, deleted: "student", student_id: studentId });
        }

        const pinMatch = path.match(/^\/api\/admin\/students\/(\d+)\/pin$/);
        if (pinMatch && method === "PATCH") {
          const studentId = Number(pinMatch[1]);
          const body = await parseJson(request);
          let pinVal = "";
          if (body?.regenerate) {
            pinVal = generateRandomPin();
          } else {
            const rawPin = body?.pin === null || body?.pin === undefined ? "" : String(body.pin).trim();
            if (rawPin !== "" && !/^\d{4}$/.test(rawPin)) {
              return json(
                { error: "Parent PIN കൃത്യം 4 അക്ക സംഖ്യ ആയിരിക്കണം (അല്ലെങ്കിൽ ഒഴിച്ചിട്ടാൽ PIN നീക്കം ചെയ്യും)." },
                400
              );
            }
            pinVal = rawPin;
          }
          const updated = await env.DB.prepare(
            "UPDATE students SET parent_pin = ?, updated_at = datetime('now') WHERE id = ? RETURNING id, name, parent_pin"
          )
            .bind(pinVal, studentId)
            .first();
          if (!updated) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);
          return json({ ok: true, has_pin: Boolean(pinVal), parent_pin: pinVal });
        }

        const blockMatch = path.match(/^\/api\/admin\/students\/(\d+)\/block$/);
        if (blockMatch && method === "PATCH") {
          const studentId = Number(blockMatch[1]);
          const body = await parseJson(request);
          const isBlocked = body?.is_blocked ? 1 : 0;
          const updated = await env.DB.prepare(
            "UPDATE students SET is_blocked = ?, updated_at = datetime('now') WHERE id = ? RETURNING id, is_blocked"
          )
            .bind(isBlocked, studentId)
            .first();
          if (!updated) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);
          return json({ ok: true, is_blocked: Boolean(updated.is_blocked) });
        }

        const adminChatMatch = path.match(/^\/api\/admin\/students\/(\d+)\/chat$/);
        if (adminChatMatch && method === "GET") {
          const studentId = Number(adminChatMatch[1]);
          await env.DB.prepare(
            "UPDATE parent_messages SET is_read = 1 WHERE student_id = ? AND sender = 'parent' AND is_read = 0"
          )
            .bind(studentId)
            .run();
          const { results: messages } = await env.DB.prepare(
            "SELECT id, sender, message, is_read, created_at FROM parent_messages WHERE student_id = ? ORDER BY created_at ASC, id ASC"
          )
            .bind(studentId)
            .all();
          return json({ messages });
        }

        if (adminChatMatch && method === "POST") {
          const studentId = Number(adminChatMatch[1]);
          const body = await parseJson(request);
          const message = String(body?.message || "").trim();
          if (!message) {
            return json({ error: "മെസ്സേജ് എഴുതുക." }, 400);
          }
          const st = await env.DB.prepare("SELECT id FROM students WHERE id = ?").bind(studentId).first();
          if (!st) return json({ error: "കുട്ടിയെ കണ്ടെത്തിയില്ല." }, 404);

          const inserted = await env.DB.prepare(
            "INSERT INTO parent_messages (student_id, sender, message, is_read) VALUES (?, 'admin', ?, 0) RETURNING *"
          )
            .bind(studentId, message.slice(0, 2000))
            .first();
          return json({ message: inserted }, 201);
        }

        return json({ error: "Not found" }, 404);
      }

      return json({ error: "Not found" }, 404);
    } catch (err) {
      return json({ error: "സെർവർ പിശക് സംഭവിച്ചു.", detail: err?.message || "unknown" }, 500);
    }
  },
};
