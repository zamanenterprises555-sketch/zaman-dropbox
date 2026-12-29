// Zaman Dropbox — Mobile-First Malayalam PWA
(() => {
  const STORAGE_KEY = "zaman_dropbox_session_v1";

  const POST_TYPE_META = {
    qa: { label: "📝 ചോദ്യം & ഉത്തരം", short: "📝 Q&A", cls: "type-qa" },
    image_qa: { label: "🖼️ ചിത്രം ചോദ്യം & ഉത്തരം", short: "🖼️ ചിത്രം Q&A", cls: "type-image" },
    video_exp: { label: "🎬 വീഡിയോ Explanation", short: "🎬 വീഡിയോ Exp", cls: "type-video" },
  };

  const state = {
    session: loadSession(),
    entryMode: "student", // student | parent | admin
    parentSubMode: "login", // login | generate | reset
    generatedPinResult: null, // { pin, token, student, isReset }
    activeTab: "feed",
    // Student
    posts: [],
    myStats: null,
    leaderboard: [],
    search: "",
    filterChip: "all", // all | mine | videos
    dateFilter: "",
    // Parent
    parentOverview: null,
    parentFilter: "all", // all | videos
    parentMessages: [],
    // Admin
    adminPosts: [],
    adminStudents: [],
    adminTodayIst: "",
    adminSearch: "",
    adminFilterVideos: false,
    adminParentViewFilter: "all", // all | viewed | not_viewed
    loading: false,
    error: "",
  };

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSession(sess) {
    state.session = sess;
    if (sess) localStorage.setItem(STORAGE_KEY, JSON.stringify(sess));
    else localStorage.removeItem(STORAGE_KEY);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toast(msg) {
    const root = document.getElementById("toast-root");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function parseUtcDate(sqliteDate) {
    if (!sqliteDate) return null;
    const s = String(sqliteDate).trim();
    const iso = s.includes("T") ? (s.endsWith("Z") ? s : s + "Z") : s.replace(" ", "T") + "Z";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatIstDateTime(sqliteDate) {
    const d = parseUtcDate(sqliteDate);
    if (!d) return "—";
    return formatIstNow(d);
  }

  function formatIstTime(sqliteDate) {
    const d = parseUtcDate(sqliteDate);
    if (!d) return "";
    return (
      new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(d) + " IST"
    );
  }

  function formatIstDate(sqliteDate) {
    const d = parseUtcDate(sqliteDate);
    if (!d) return "ഇതുവരെ ഇല്ല";
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
  }

  // Current date + time in IST, e.g. "29 Dec 2026, 2:17 PM IST"
  function formatIstNow(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).formatToParts(date);
    const g = (t) => parts.find((p) => p.type === t)?.value || "";
    return `${g("day")} ${g("month")} ${g("year")}, ${g("hour")}:${g("minute")} ${g("dayPeriod").toUpperCase()} IST`;
  }

  // Keep every live IST clock on screen updated (without re-rendering the page).
  setInterval(() => {
    const txt = formatIstNow();
    document.querySelectorAll("[data-ist-clock]").forEach((el) => {
      if (el.textContent !== txt) el.textContent = txt;
    });
  }, 15000);

  function fmtSigned(n) {
    const num = Number(n || 0);
    return num > 0 ? `+${num}` : String(num);
  }

  function parseVideoEmbed(rawUrl) {
    if (!rawUrl) return null;
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    const host = url.hostname.replace(/^www\./, "");
    if (host === "drive.google.com" || host === "docs.google.com") {
      let id = null;
      const m = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (m) id = m[1];
      if (!id) id = url.searchParams.get("id");
      if (id) {
        return {
          kind: "drive",
          embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`,
          openUrl: rawUrl,
          openLabel: "▶ Drive-ൽ തുറക്കുക",
        };
      }
    }

    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
      let id = null;
      if (host === "youtu.be") {
        id = url.pathname.slice(1).split("/")[0];
      } else if (url.pathname === "/watch") {
        id = url.searchParams.get("v");
      } else {
        const m = url.pathname.match(/^\/(?:shorts|embed)\/([a-zA-Z0-9_-]+)/);
        if (m) id = m[1];
      }
      if (id) {
        return {
          kind: "youtube",
          embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(id)}`,
          openUrl: rawUrl,
          openLabel: "▶ YouTube-ൽ തുറക്കുക",
        };
      }
    }

    return {
      kind: "link",
      embedUrl: null,
      openUrl: rawUrl,
      openLabel: "▶ വീഡിയോ കാണുക",
    };
  }

  function renderVideoBlock(videoUrl) {
    const v = parseVideoEmbed(videoUrl);
    if (!v) return "";
    if (v.embedUrl) {
      return `
        <div class="video-box">
          <div class="video-frame-wrap">
            <iframe src="${escapeHtml(v.embedUrl)}" allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe>
          </div>
          <div class="video-fallback-row">
            <a class="btn btn-secondary btn-sm" href="${escapeHtml(v.openUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(v.openLabel)}</a>
          </div>
        </div>
      `;
    }
    return `
      <div class="video-box">
        <a class="btn btn-secondary btn-sm" href="${escapeHtml(v.openUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(v.openLabel)}</a>
      </div>
    `;
  }

  function renderPostTypeBadge(postType) {
    const meta = POST_TYPE_META[postType] || POST_TYPE_META.qa;
    return `<span class="type-badge ${meta.cls}">${escapeHtml(meta.label)}</span>`;
  }

  function renderDailyTargetCard(stats, title = "🎯 ഇന്നത്തെ ഡെയിലി ടാർഗറ്റ്") {
    if (!stats || !stats.today) return "";
    const t = stats.today;
    const qaMarks = Math.min(t.qa_count, 3) * 1;
    const imgMarks = Math.min(t.image_qa_count, 1) * 2;
    const vidMarks = Math.min(t.video_exp_count, 1) * 3;
    const earned = qaMarks + imgMarks + vidMarks;
    const qaPct = Math.min(100, Math.round((t.qa_count / 3) * 100));
    const imgPct = Math.min(100, Math.round((t.image_qa_count / 1) * 100));
    const vidPct = Math.min(100, Math.round((t.video_exp_count / 1) * 100));

    let statusBadge = "";
    if (t.is_overridden) {
      statusBadge = `<span class="badge badge-points" data-testid="today-marks-badge">✏️ ഇന്ന്: ${fmtSigned(t.override_points)} മാർക്ക്</span>`;
    } else if (earned >= 8) {
      statusBadge = `<span class="badge badge-success" data-testid="today-marks-badge">✅ ഇന്നത്തെ 8/8 ടാർഗറ്റ് പൂർത്തിയായി!</span>`;
    } else {
      statusBadge = `<span class="badge ${earned > 0 ? "badge-points" : "badge-muted"}" data-testid="today-marks-badge">ഇന്ന്: ${earned} / 8 മാർക്ക്</span>`;
    }

    const overridesHtml = (stats.overrides || [])
      .slice(0, 3)
      .map(
        (ov) => `
          <div class="override-note">
            ✏️ <strong>തിരുത്തിയ മാർക്ക് (${escapeHtml(ov.ist_date)}): ${fmtSigned(ov.override_points)} മാർക്ക്</strong>${
              ov.reason ? ` — കാരണം: ${escapeHtml(ov.reason)}` : ""
            }
          </div>
        `
      )
      .join("");

    return `
      <div class="target-card" data-testid="daily-target-card">
        <div class="target-head">
          <div>
            <h3 class="target-title">${escapeHtml(title)}</h3>
            <div class="target-now" data-testid="target-now" style="font-size:0.82rem;font-weight:700;color:var(--slate);margin-top:2px;">📅 <span data-ist-clock>${escapeHtml(formatIstNow())}</span></div>
            <div class="target-rule">Q&amp;A: 1 വീതം (3) · ചിത്രം: 2 · വീഡിയോ: 3 (ആകെ 8) · ഒന്നും ചെയ്തില്ലെങ്കിൽ -8</div>
          </div>
          ${statusBadge}
        </div>
        <div class="target-items">
          <div class="target-item ${t.qa_count >= 3 ? "done" : ""}">
            <div class="target-item-top">
              <span>📝 Q&amp;A: ${t.qa_count}/3 (+${qaMarks})</span>
              <strong>${t.qa_count >= 3 ? "✅" : ""}</strong>
            </div>
            <div class="target-bar"><div class="target-bar-fill" style="width:${qaPct}%"></div></div>
          </div>
          <div class="target-item ${t.image_qa_count >= 1 ? "done" : ""}">
            <div class="target-item-top">
              <span>🖼️ ചിത്രം: ${t.image_qa_count}/1 (+${imgMarks})</span>
              <strong>${t.image_qa_count >= 1 ? "✅" : ""}</strong>
            </div>
            <div class="target-bar"><div class="target-bar-fill" style="width:${imgPct}%"></div></div>
          </div>
          <div class="target-item ${t.video_exp_count >= 1 ? "done" : ""}">
            <div class="target-item-top">
              <span>🎬 വീഡിയോ: ${t.video_exp_count}/1 (+${vidMarks})</span>
              <strong>${t.video_exp_count >= 1 ? "✅" : ""}</strong>
            </div>
            <div class="target-bar"><div class="target-bar-fill" style="width:${vidPct}%"></div></div>
          </div>
        </div>
        <div class="target-today-total" data-testid="today-marks-total" style="margin-top:8px;font-weight:800;">🎯 ഇന്ന്: ${t.is_overridden ? `${fmtSigned(t.override_points)} (തിരുത്തിയത്)` : earned} / 8 മാർക്ക്</div>
        <div class="target-foot">
          <strong>⭐ ആകെ മാർക്ക്: ${stats.total_points}</strong>
          <span>✅ ${stats.completed_days} ദിവസം 8/8 · ❌ ${stats.missed_days} ദിവസം ഒന്നും ചെയ്തില്ല (-8)</span>
        </div>
        ${overridesHtml}
      </div>
    `;
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (state.session?.token) {
      headers["Authorization"] = `Bearer ${state.session.token}`;
    }
    const res = await fetch(path, {
      ...options,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && state.session && !path.startsWith("/api/auth/") && !path.startsWith("/api/parent/login")) {
        saveSession(null);
        render();
      }
      const err = new Error(data.error || "എന്തോ പിശക് സംഭവിച്ചു.");
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("ചിത്രം വായിക്കാൻ കഴിഞ്ഞില്ല."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("സാധുവായ ചിത്രം തിരഞ്ഞെടുക്കുക."));
        img.onload = () => {
          const maxW = 900;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openLightbox(src) {
    const root = document.getElementById("modal-root");
    root.innerHTML = `
      <div class="modal-backdrop" id="lb-bg">
        <button class="lightbox-close" id="lb-close" aria-label="അടയ്ക്കുക">✕</button>
        <img class="lightbox-img" src="${escapeHtml(src)}" alt="പഠന ചിത്രം" />
      </div>
    `;
    const close = () => (root.innerHTML = "");
    document.getElementById("lb-close").onclick = close;
    document.getElementById("lb-bg").onclick = (e) => {
      if (e.target.id === "lb-bg") close();
    };
  }

  function closeModal() {
    document.getElementById("modal-root").innerHTML = "";
  }

  // ================= DATA LOADERS =================
  async function loadCurrentView() {
    if (!state.session) {
      render();
      return;
    }
    state.loading = true;
    state.error = "";
    render();
    try {
      if (state.session.role === "student") {
        const [pData, lData] = await Promise.all([api("/api/posts"), api("/api/leaderboard")]);
        state.posts = pData.posts || [];
        state.myStats = pData.target_stats || null;
        state.leaderboard = lData.leaderboard || [];
      } else if (state.session.role === "parent") {
        const ov = await api("/api/parent/overview");
        state.parentOverview = ov;
        if (state.activeTab === "chat") {
          const cData = await api("/api/parent/chat?markRead=1");
          state.parentMessages = cData.messages || [];
          if (state.parentOverview?.summary) state.parentOverview.summary.unread_chat_count = 0;
        }
      } else if (state.session.role === "admin") {
        const [pData, sData, lData] = await Promise.all([
          api("/api/admin/posts"),
          api("/api/admin/students"),
          api("/api/leaderboard"),
        ]);
        state.adminPosts = pData.posts || [];
        state.adminStudents = sData.students || [];
        state.adminTodayIst = sData.today_ist || "";
        state.leaderboard = lData.leaderboard || [];
      }
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
      render();
    }
  }

  // ================= RENDER ENTRY SCREEN =================
  function renderParentEntryCard() {
    if (state.generatedPinResult) {
      const res = state.generatedPinResult;
      return `
        <div class="card" style="text-align:center;">
          <h2 class="card-title">✅ ${res.isReset ? "പുതിയ Parent PIN തയ്യാറായി!" : "Parent PIN Generate ചെയ്തു!"}</h2>
          <p style="font-size:0.9rem;color:var(--slate);margin:0 0 10px;">
            <strong>${escapeHtml(res.student.name)}</strong> — നിങ്ങളുടെ 4-അക്ക Parent PIN:
          </p>
          <div id="generated-pin-display" style="font-size:2rem;font-weight:800;letter-spacing:8px;background:var(--primary-light);color:var(--primary-dark);padding:14px;border-radius:12px;margin:0 0 12px;border:2px dashed var(--primary);">
            ${escapeHtml(res.pin)}
          </div>
          <div class="helper-tip" style="margin-bottom:14px;">
            📌 ഇത് സേവ് ചെയ്തു വെക്കൂ. അടുത്ത തവണ ഈ PIN ഉപയോഗിച്ച് നേരിട്ട് Parents ലോഗിൻ ചെയ്യാം.
          </div>
          <button type="button" class="btn btn-primary btn-block" id="btn-enter-parent-after-pin">
            Parents പോർട്ടൽ തുറക്കുക →
          </button>
        </div>
      `;
    }

    const sub = state.parentSubMode;
    return `
      <div class="card">
        <h2 class="card-title">👨‍👩‍👦 Parents പോർട്ടൽ</h2>
        <div class="filter-row" style="margin-bottom:12px;">
          <button type="button" class="chip ${sub === "login" ? "active" : ""}" data-psub="login">🔓 Parent ലോഗിൻ</button>
          <button type="button" class="chip ${sub === "generate" ? "active" : ""}" data-psub="generate">🔑 പുതിയ PIN Generate</button>
          <button type="button" class="chip ${sub === "reset" ? "active" : ""}" data-psub="reset">🔁 PIN മറന്നുപോയോ?</button>
        </div>
        ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}

        ${
          sub === "login"
            ? `
              <form id="parent-login-form">
                <div class="field">
                  <label for="pr-phone">ഫോൺ നമ്പർ (പാരന്റിന്റെയോ കുട്ടിയുടെയോ)</label>
                  <input id="pr-phone" class="input" type="tel" placeholder="ഉദാ: 9876543210" required />
                </div>
                <div class="field">
                  <label for="pr-pin">4-അക്ക Parent PIN</label>
                  <input id="pr-pin" class="input" type="password" inputmode="numeric" maxlength="4" placeholder="••••" required />
                </div>
                <button type="submit" class="btn btn-primary btn-block" ${state.loading ? "disabled" : ""}>
                  ${state.loading ? "പരിശോധിക്കുന്നു..." : "Parents പോർട്ടൽ തുറക്കുക →"}
                </button>
                <div style="margin-top:10px;text-align:center;font-size:0.82rem;color:var(--muted);">
                  ആദ്യമായി കയറുകയാണോ? <a href="#" data-psub="generate">പുതിയ PIN Generate ചെയ്യുക</a>
                </div>
              </form>
            `
            : sub === "generate"
            ? `
              <form id="parent-generate-form">
                <div class="helper-tip" style="margin-bottom:10px;">
                  ആദ്യമായി Parents പോർട്ടലിൽ കയറാൻ കുട്ടിയുടെ നമ്പരും നിങ്ങളുടെ (പാരന്റിന്റെ) ഫോൺ നമ്പരും നൽകുക — 4-അക്ക PIN തനിയെ ലഭിക്കും.
                </div>
                <div class="field">
                  <label for="pg-child-phone">കുട്ടിയുടെ രജിസ്റ്റർ ചെയ്ത ഫോൺ നമ്പർ</label>
                  <input id="pg-child-phone" class="input" type="tel" placeholder="കുട്ടിയുടെ 10 അക്ക നമ്പർ" required />
                </div>
                <div class="field">
                  <label for="pg-parent-phone">പാരന്റിന്റെ ഫോൺ നമ്പർ</label>
                  <input id="pg-parent-phone" class="input" type="tel" placeholder="നിങ്ങളുടെ 10 അക്ക നമ്പർ" required />
                </div>
                <button type="submit" class="btn btn-primary btn-block" ${state.loading ? "disabled" : ""}>
                  ${state.loading ? "PIN ഉണ്ടാക്കുന്നു..." : "🔑 4-അക്ക PIN Generate ചെയ്യുക"}
                </button>
              </form>
            `
            : `
              <form id="parent-reset-form">
                <div class="helper-tip" style="margin-bottom:10px;">
                  PIN മറന്നുപോയെങ്കിൽ കുട്ടിയുടെ നമ്പരും മുമ്പ് രജിസ്റ്റർ ചെയ്ത പാരന്റിന്റെ ഫോൺ നമ്പരും നൽകി പുതിയ PIN ഉണ്ടാക്കാം.
                </div>
                <div class="field">
                  <label for="prst-child-phone">കുട്ടിയുടെ ഫോൺ നമ്പർ</label>
                  <input id="prst-child-phone" class="input" type="tel" placeholder="കുട്ടിയുടെ 10 അക്ക നമ്പർ" required />
                </div>
                <div class="field">
                  <label for="prst-parent-phone">രജിസ്റ്റർ ചെയ്ത പാരന്റിന്റെ ഫോൺ നമ്പർ</label>
                  <input id="prst-parent-phone" class="input" type="tel" placeholder="രജിസ്റ്റർ ചെയ്ത പാരന്റ് നമ്പർ" required />
                </div>
                <button type="submit" class="btn btn-primary btn-block" ${state.loading ? "disabled" : ""}>
                  ${state.loading ? "പുതിയ PIN ഉണ്ടാക്കുന്നു..." : "🔁 പുതിയ PIN Reset ചെയ്യുക"}
                </button>
              </form>
            `
        }
      </div>
    `;
  }

  function renderEntry() {
    const mode = state.entryMode;
    let formHtml = "";

    if (mode === "student") {
      formHtml = `
        <form id="student-login-form" class="card">
          <h2 class="card-title">👨‍🎓 Student ജോയിൻ / ലോഗിൻ</h2>
          ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}
          <div class="field">
            <label for="st-name">കുട്ടിയുടെ പേര്</label>
            <input id="st-name" class="input" type="text" placeholder="ഉദാ: അഹമ്മദ്" required maxlength="80" />
          </div>
          <div class="field">
            <label for="st-phone">ഫോൺ നമ്പർ (10 അക്കം)</label>
            <input id="st-phone" class="input" type="tel" placeholder="ഉദാ: 9876543210" required />
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${state.loading ? "disabled" : ""}>
            ${state.loading ? "കയറുന്നു..." : "ഉടൻ ജോയിൻ ചെയ്യുക →"}
          </button>
        </form>
      `;
    } else if (mode === "parent") {
      formHtml = renderParentEntryCard();
    } else {
      formHtml = `
        <form id="admin-login-form" class="card">
          <h2 class="card-title">🔐 Admin ലോഗിൻ (അൻവർ)</h2>
          ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}
          <div class="field">
            <label for="ad-pass">Admin പാസ്‌വേഡ്</label>
            <input id="ad-pass" class="input" type="password" placeholder="പാസ്‌വേഡ് നൽകുക" required />
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${state.loading ? "disabled" : ""}>
            ${state.loading ? "ലോഗിൻ ചെയ്യുന്നു..." : "Admin പാനൽ തുറക്കുക →"}
          </button>
        </form>
      `;
    }

    return `
      <div class="app-shell">
        <div class="main">
          <div class="entry-hero">
            <img src="/icon.svg" alt="Zaman Dropbox" />
            <h1>Zaman Dropbox</h1>
            <p>പഠിച്ച കാര്യങ്ങൾ, ചിത്രങ്ങൾ, Google Drive വീഡിയോകൾ &amp; ഡെയിലി ടാർഗറ്റ് — എല്ലാം ഒരിടത്ത്</p>
          </div>
          <div class="role-tabs">
            <button class="role-tab ${mode === "student" ? "active" : ""}" data-entry="student">
              👨‍🎓 Student
              <span class="role-tab-sub">നോട്ട്‌സ് &amp; ടാർഗറ്റ്</span>
            </button>
            <button class="role-tab ${mode === "parent" ? "active" : ""}" data-entry="parent">
              👨‍👩‍👦 Parents
              <span class="role-tab-sub">പഠന വിവരം &amp; ടീച്ചർ ചാറ്റ്</span>
            </button>
          </div>
          ${formHtml}
          <div class="admin-entry-footer">
            <button class="btn btn-secondary btn-sm" data-entry="admin">🔐 Admin ലോഗിൻ</button>
          </div>
        </div>
      </div>
    `;
  }

  // ================= RENDER STUDENT VIEW =================
  function renderLeaderboardList() {
    if (!state.leaderboard.length) {
      return `<div class="card empty-state">ഇതുവരെ കുട്ടികളാരും ജോയിൻ ചെയ്തിട്ടില്ല.</div>`;
    }
    return `
      <div class="card" style="padding: 4px 12px;">
        ${state.leaderboard
          .map((row) => {
            const topCls = row.rank === 1 ? "top1" : row.rank === 2 ? "top2" : row.rank === 3 ? "top3" : "";
            return `
              <div class="lb-row">
                <div class="lb-rank ${topCls}">${row.rank}</div>
                <div class="lb-info">
                  <div class="lb-name">${escapeHtml(row.name)} ${row.today_completed ? "✅" : ""}</div>
                  <div class="lb-sub">📝 ${row.posts_count} നോട്ട്‌സ് · ✅ ${row.completed_days} ദിവസം · ❌ ${row.missed_days} മുടങ്ങി</div>
                </div>
                <span class="badge badge-points">⭐ ${row.total_points} മാർക്ക്</span>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderPostCard(post, { canEdit = false, canAdminDelete = false, showPhone = false } = {}) {
    const imgsHtml =
      post.images && post.images.length
        ? `<div class="post-images">${post.images
            .map((src) => `<img class="post-thumb" src="${escapeHtml(src)}" data-zoom="${escapeHtml(src)}" alt="പഠന ചിത്രം" loading="lazy" />`)
            .join("")}</div>`
        : "";

    const actions = [];
    if (canEdit) {
      actions.push(`<button class="btn btn-secondary btn-sm" data-edit-post="${post.id}">✏️ Edit</button>`);
      actions.push(`<button class="btn btn-danger btn-sm" data-delete-post="${post.id}">🗑️ Delete</button>`);
    }
    if (canAdminDelete) {
      actions.push(`<button class="btn btn-danger btn-sm" data-admin-delete-post="${post.id}">🗑️ പോസ്റ്റ് ഡിലീറ്റ് ചെയ്യുക</button>`);
    }

    return `
      <article class="post-card" data-post-id="${post.id}">
        <div class="post-header">
          <div>
            ${post.student_name ? `<div class="post-author">👨‍🎓 ${escapeHtml(post.student_name)}${showPhone && post.student_phone ? ` (${escapeHtml(post.student_phone)})` : ""}</div>` : ""}
            <div class="post-date">📅 ${escapeHtml(formatIstDateTime(post.created_at))}</div>
          </div>
          ${renderPostTypeBadge(post.post_type)}
        </div>
        <h3 class="post-title">${escapeHtml(post.title)}</h3>
        <p class="post-note">${escapeHtml(post.note)}</p>
        ${imgsHtml}
        ${renderVideoBlock(post.video_url)}
        ${actions.length ? `<div class="post-actions">${actions.join("")}</div>` : ""}
      </article>
    `;
  }

  function renderStudentView() {
    const me = state.session.student;
    const filtered = state.posts.filter((p) => {
      if (state.filterChip === "mine" && p.student_id !== me.id) return false;
      if (state.filterChip === "videos" && !p.video_url) return false;
      if (state.dateFilter && p.ist_date !== state.dateFilter) return false;
      if (state.search.trim()) {
        const q = state.search.trim().toLowerCase();
        const hay = `${p.title} ${p.note} ${p.student_name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const content =
      state.activeTab === "leaderboard"
        ? renderLeaderboardList()
        : `
          <div class="filter-bar">
            <input id="st-search" class="input" type="search" placeholder="🔍 വിഷയം, നോട്ട് അല്ലെങ്കിൽ പേര് തിരയുക..." value="${escapeHtml(state.search)}" />
            <div class="filter-row">
              <button class="chip ${state.filterChip === "all" ? "active" : ""}" data-chip="all">എല്ലാം</button>
              <button class="chip ${state.filterChip === "mine" ? "active" : ""}" data-chip="mine">എന്റെ നോട്ട്‌സ്</button>
              <button class="chip ${state.filterChip === "videos" ? "active" : ""}" data-chip="videos">🎬 വീഡിയോകൾ മാത്രം</button>
              <input id="st-date-filter" class="input" type="date" style="width:auto;padding:5px 9px;font-size:0.8rem;" value="${escapeHtml(state.dateFilter)}" />
              ${state.dateFilter ? `<button class="chip" id="clear-date">✕ തീയതി</button>` : ""}
            </div>
          </div>
          ${
            filtered.length
              ? filtered
                  .map((p) => renderPostCard(p, { canEdit: p.student_id === me.id }))
                  .join("")
              : `<div class="card empty-state">നോട്ട്‌സുകളൊന്നും കണ്ടെത്തിയില്ല. താഴെയുള്ള <strong>+ പുതിയ നോട്ട്</strong> ബട്ടൺ ടാപ്പ് ചെയ്ത് തുടങ്ങൂ!</div>`
          }
        `;

    return `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-row">
            <img class="brand-icon" src="/icon.svg" alt="" />
            <div>
              <div class="brand-title">Zaman Dropbox</div>
              <div class="brand-sub">👨‍🎓 ${escapeHtml(me.name)} · ${escapeHtml(me.phone)}</div>
            </div>
          </div>
          <div class="topbar-actions">
            <button class="btn btn-ghost" id="btn-logout">ലോഗൗട്ട്</button>
          </div>
        </header>
        <main class="main">
          ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}
          ${renderDailyTargetCard(state.myStats)}
          <div class="nav-tabs">
            <button class="nav-tab ${state.activeTab === "feed" ? "active" : ""}" data-tab="feed">📚 ക്ലാസ് ഫീഡ്</button>
            <button class="nav-tab ${state.activeTab === "leaderboard" ? "active" : ""}" data-tab="leaderboard">🏆 ലീഡർബോർഡ്</button>
          </div>
          ${state.loading && !state.posts.length ? `<div class="card empty-state">ലോഡ് ചെയ്യുന്നു...</div>` : content}
        </main>
        <button class="fab" id="btn-new-post">➕ പുതിയ നോട്ട്</button>
      </div>
    `;
  }

  // ================= RENDER PARENTS VIEW =================
  function renderParentView() {
    const ov = state.parentOverview;
    const student = ov?.student || state.session.student;
    const sum = ov?.summary || {
      total_points: 0,
      completed_days: 0,
      missed_days: 0,
      total_notes: 0,
      total_videos: 0,
      last_studied_at: null,
      unread_chat_count: 0,
    };

    const posts = (ov?.posts || []).filter((p) => (state.parentFilter === "videos" ? Boolean(p.video_url) : true));

    let tabContent = "";
    if (state.activeTab === "chat") {
      tabContent = `
        <div class="card">
          <h3 class="card-title">💬 ടീച്ചറുമായുള്ള സ്വകാര്യ ചാറ്റ്</h3>
          <div class="helper-tip" style="margin-bottom:10px;">
            🔒 ഈ ചാറ്റ് അൻവർ ടീച്ചർക്കും <strong>${escapeHtml(student.name)}</strong>-ന്റെ മാതാപിതാക്കൾക്കും മാത്രമേ കാണാൻ കഴിയൂ.
          </div>
          <div class="chat-list" id="parent-chat-list">
            ${
              state.parentMessages.length
                ? state.parentMessages
                    .map(
                      (m) => `
                        <div class="chat-bubble ${m.sender === "parent" ? "mine" : "theirs"}">
                          <div>${escapeHtml(m.message)}</div>
                          <div class="chat-meta">${m.sender === "parent" ? "Parents" : "അൻവർ ടീച്ചർ"} · ${escapeHtml(formatIstDateTime(m.created_at))}</div>
                        </div>
                      `
                    )
                    .join("")
                : `<div class="empty-state">ഇതുവരെ മെസ്സേജുകളൊന്നും ഇല്ല. ടീച്ചർക്ക് താഴെ മെസ്സേജ് അയക്കാം.</div>`
            }
          </div>
          <form id="parent-chat-form" class="chat-form">
            <input id="parent-chat-input" class="input" type="text" placeholder="ടീച്ചർക്കുള്ള മറുപടി എഴുതുക..." required maxlength="2000" />
            <button type="submit" class="btn btn-primary">അയക്കുക</button>
          </form>
        </div>
      `;
    } else {
      tabContent = `
        <div class="filter-row" style="margin-bottom:10px;">
          <button class="chip ${state.parentFilter === "all" ? "active" : ""}" data-pfilter="all">എല്ലാം (${sum.total_notes})</button>
          <button class="chip ${state.parentFilter === "videos" ? "active" : ""}" data-pfilter="videos">🎬 വീഡിയോകൾ മാത്രം (${sum.total_videos})</button>
        </div>
        ${
          posts.length
            ? posts.map((p) => renderPostCard(p)).join("")
            : `<div class="card empty-state">ഈ വിഭാഗത്തിൽ ഇതുവരെ നോട്ട്‌സുകളൊന്നും ഇല്ല.</div>`
        }
      `;
    }

    return `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-row">
            <img class="brand-icon" src="/icon.svg" alt="" />
            <div>
              <div class="brand-title">Zaman Dropbox — Parents</div>
              <div class="brand-sub">👨‍👩‍👦 ${escapeHtml(student.name)} (${escapeHtml(student.phone)})</div>
            </div>
          </div>
          <div class="topbar-actions">
            <button class="btn btn-ghost" id="btn-logout">ലോഗൗട്ട്</button>
          </div>
        </header>
        <main class="main">
          ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <h2 class="card-title" style="margin:0;">👨‍🎓 ${escapeHtml(student.name)}</h2>
              <span class="badge badge-points">⭐ ${sum.total_points} മാർക്ക്</span>
            </div>
            <div class="summary-grid">
              <div class="stat-box">
                <div class="stat-val">✅ ${sum.completed_days}</div>
                <div class="stat-label">8/8 ടാർഗറ്റ് പൂർത്തിയാക്കിയ ദിവസങ്ങൾ</div>
              </div>
              <div class="stat-box">
                <div class="stat-val">❌ ${sum.missed_days}</div>
                <div class="stat-label">ഒന്നും ചെയ്യാത്ത ദിവസങ്ങൾ (-8)</div>
              </div>
              <div class="stat-box">
                <div class="stat-val">${sum.total_notes} / ${sum.total_videos}</div>
                <div class="stat-label">ആകെ നോട്ട്‌സ് / വീഡിയോകൾ</div>
              </div>
              <div class="stat-box">
                <div class="stat-val" style="font-size:0.95rem;">${escapeHtml(formatIstDate(sum.last_studied_at))}</div>
                <div class="stat-label">അവസാനം പഠിച്ച തീയതി</div>
              </div>
            </div>
          </div>

          ${renderDailyTargetCard(ov?.target_stats, "🎯 കുട്ടിയുടെ ഇന്നത്തെ ഡെയിലി ടാർഗറ്റ്")}

          <div class="nav-tabs">
            <button class="nav-tab ${state.activeTab !== "chat" ? "active" : ""}" data-tab="notes">📝 പഠിച്ച കാര്യങ്ങൾ</button>
            <button class="nav-tab ${state.activeTab === "chat" ? "active" : ""}" data-tab="chat">
              💬 ടീച്ചർ ചാറ്റ്
              ${sum.unread_chat_count > 0 ? `<span class="badge badge-danger">${sum.unread_chat_count}</span>` : ""}
            </button>
          </div>

          ${state.loading && !ov ? `<div class="card empty-state">ലോഡ് ചെയ്യുന്നു...</div>` : tabContent}
        </main>
      </div>
    `;
  }

  // ================= RENDER ADMIN VIEW =================
  function renderAdminView() {
    let tabContent = "";
    if (state.activeTab === "students") {
      const viewedCount = state.adminStudents.filter((s) => s.parent_viewed_today).length;
      const notViewedCount = state.adminStudents.length - viewedCount;
      const filteredStudents = state.adminStudents.filter((s) => {
        if (state.adminParentViewFilter === "viewed") return s.parent_viewed_today;
        if (state.adminParentViewFilter === "not_viewed") return !s.parent_viewed_today;
        return true;
      });

      const filterBar = `
        <div class="filter-row" style="margin-bottom:10px;">
          <button class="chip ${state.adminParentViewFilter === "all" ? "active" : ""}" data-pv-filter="all">എല്ലാവരും (${state.adminStudents.length})</button>
          <button class="chip ${state.adminParentViewFilter === "viewed" ? "active" : ""}" data-pv-filter="viewed">👁️ Parent ഇന്ന് നോക്കി (${viewedCount})</button>
          <button class="chip ${state.adminParentViewFilter === "not_viewed" ? "active" : ""}" data-pv-filter="not_viewed">⏳ ഇന്ന് നോക്കിയില്ല (${notViewedCount})</button>
        </div>
      `;

      const listHtml = filteredStudents.length
        ? filteredStudents
            .map((s) => {
              const t = s.today || { qa_count: 0, image_qa_count: 0, video_exp_count: 0, completed: false };
              const aQa = Math.min(t.qa_count, 3) * 1;
              const aImg = Math.min(t.image_qa_count, 1) * 2;
              const aVid = Math.min(t.video_exp_count, 1) * 3;
              const aEarned = aQa + aImg + aVid;
              let todayLabel = `📝 Q&A: ${t.qa_count}/3 (+${aQa}) · 🖼️ ചിത്രം: ${t.image_qa_count}/1 (+${aImg}) · 🎬 വീഡിയോ: ${t.video_exp_count}/1 (+${aVid}) · ഇന്ന്: ${aEarned} / 8 മാർക്ക്`;
              if (t.is_overridden) {
                todayLabel = `✏️ തിരുത്തിയത്: ${fmtSigned(t.override_points)} മാർക്ക് (${todayLabel})`;
              } else if (aEarned >= 8) {
                todayLabel = `✅ ഇന്നത്തെ 8/8 ടാർഗറ്റ് പൂർത്തിയായി! (${todayLabel})`;
              }

              const parentViewBadge = s.parent_viewed_today
                ? `<span class="badge badge-success" data-testid="parent-viewed-badge">👁️ Parent ഇന്ന് നോക്കി · ${escapeHtml(formatIstDateTime(s.parent_today_last_view_at))}</span>`
                : `<span class="badge badge-points" data-testid="parent-not-viewed-badge">⏳ Parent ഇന്ന് നോക്കിയില്ല</span>`;

              const lastViewSub = s.parent_viewed_today
                ? `ആകെ ${s.parent_viewed_days} ദിവസം നോക്കി`
                : s.parent_last_view_at
                ? `അവസാനം നോക്കിയത്: ${formatIstDateTime(s.parent_last_view_at)}`
                : "ഇതുവരെ നോക്കിയിട്ടില്ല";

              return `
                <div class="card" data-student-id="${s.id}">
                  <div class="post-header">
                    <div>
                      <div class="post-author" style="font-size:1rem;">👨‍🎓 ${escapeHtml(s.name)} ${s.is_blocked ? '<span class="badge badge-danger">Blocked</span>' : ""}</div>
                      <div class="post-date">
                        📞 കുട്ടി: ${escapeHtml(s.phone)} · 📝 ${s.posts_count} നോട്ട്‌സ്
                      </div>
                      <div class="post-date">
                        👨‍👩‍👦 Parent: ${s.parent_phone ? escapeHtml(s.parent_phone) : "രജിസ്റ്റർ ചെയ്തിട്ടില്ല"} · ${s.parent_pin ? `🔒 PIN: <strong>${escapeHtml(s.parent_pin)}</strong>` : "🔓 PIN ഇല്ല"}
                      </div>
                    </div>
                    <span class="badge badge-points">⭐ ${s.total_points} മാർക്ക്</span>
                  </div>
                  <div style="margin:8px 0;display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                    ${parentViewBadge}
                    <span style="font-size:0.76rem;color:var(--muted);">${escapeHtml(lastViewSub)}</span>
                  </div>
                  <div style="font-size:0.84rem;color:var(--slate);margin:6px 0;">
                    <div><strong>ഇന്നത്തെ ടാർഗറ്റ്:</strong> ${escapeHtml(todayLabel)}</div>
                    <div style="font-size:0.78rem;color:var(--muted);margin-top:2px;">✅ ${s.completed_days} ദിവസം 8/8 · ❌ ${s.missed_days} ദിവസം ഒന്നും ചെയ്തില്ല (-8)</div>
                  </div>
                  <div class="post-actions">
                    <button class="btn btn-primary btn-sm" data-admin-chat="${s.id}">
                      💬 Parent Chat
                      ${s.unread_parent_messages > 0 ? `<span class="badge badge-danger">${s.unread_parent_messages}</span>` : ""}
                    </button>
                    <button class="btn btn-secondary btn-sm" data-admin-override="${s.id}">✏️ മാർക്ക് തിരുത്തുക</button>
                    <button class="btn btn-secondary btn-sm" data-admin-pin="${s.id}">🔑 Parent PIN</button>
                    <button class="btn ${s.is_blocked ? "btn-success" : "btn-danger"} btn-sm" data-admin-block="${s.id}" data-blocked="${s.is_blocked ? "1" : "0"}">
                      ${s.is_blocked ? "✅ Unblock" : "🚫 Block"}
                    </button>
                    ${s.parent_phone || s.parent_pin ? `<button class="btn btn-danger btn-sm" data-admin-del-parent="${s.id}">🗑️ Parent ഡിലീറ്റ്</button>` : ""}
                    <button class="btn btn-danger btn-sm" data-admin-del-student="${s.id}">🗑️ കുട്ടിയെ ഡിലീറ്റ്</button>
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="card empty-state">ഈ ഫിൽട്ടറിൽ കുട്ടികളാരും ഇല്ല.</div>`;

      tabContent = filterBar + listHtml;
    } else if (state.activeTab === "leaderboard") {
      tabContent = renderLeaderboardList();
    } else {
      const filtered = state.adminPosts.filter((p) => {
        if (state.adminFilterVideos && !p.video_url) return false;
        if (state.adminSearch.trim()) {
          const q = state.adminSearch.trim().toLowerCase();
          const hay = `${p.title} ${p.note} ${p.student_name || ""} ${p.student_phone || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      tabContent = `
        <div class="filter-bar">
          <input id="ad-search" class="input" type="search" placeholder="🔍 കുട്ടി, ഫോൺ, ടൈറ്റിൽ തിരയുക..." value="${escapeHtml(state.adminSearch)}" />
          <div class="filter-row">
            <button class="chip ${!state.adminFilterVideos ? "active" : ""}" data-ad-vfilter="0">എല്ലാം (${state.adminPosts.length})</button>
            <button class="chip ${state.adminFilterVideos ? "active" : ""}" data-ad-vfilter="1">🎬 വീഡിയോകൾ മാത്രം</button>
          </div>
        </div>
        ${
          filtered.length
            ? filtered.map((p) => renderPostCard(p, { canAdminDelete: true, showPhone: true })).join("")
            : `<div class="card empty-state">പോസ്റ്റുകളൊന്നും ഇല്ല.</div>`
        }
      `;
    }

    const totalUnread = state.adminStudents.reduce((s, x) => s + Number(x.unread_parent_messages || 0), 0);

    return `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-row">
            <img class="brand-icon" src="/icon.svg" alt="" />
            <div>
              <div class="brand-title">Zaman Dropbox — Admin</div>
              <div class="brand-sub">🔐 അൻവർ · ഡെയിലി ടാർഗറ്റ് (8 മാർക്ക് / -8) &amp; Parents ചാറ്റ്</div>
            </div>
          </div>
          <div class="topbar-actions">
            <button class="btn btn-ghost" id="btn-logout">ലോഗൗട്ട്</button>
          </div>
        </header>
        <main class="main">
          ${state.error ? `<div class="error-box">${escapeHtml(state.error)}</div>` : ""}
          <div class="nav-tabs">
            <button class="nav-tab ${state.activeTab === "posts" || state.activeTab === "feed" ? "active" : ""}" data-tab="posts">📋 പോസ്റ്റുകൾ</button>
            <button class="nav-tab ${state.activeTab === "students" ? "active" : ""}" data-tab="students">
              👥 കുട്ടികൾ
              ${totalUnread > 0 ? `<span class="badge badge-danger">${totalUnread}</span>` : ""}
            </button>
            <button class="nav-tab ${state.activeTab === "leaderboard" ? "active" : ""}" data-tab="leaderboard">🏆 ലീഡർബോർഡ്</button>
          </div>
          ${state.loading && !state.adminPosts.length && !state.adminStudents.length ? `<div class="card empty-state">ലോഡ് ചെയ്യുന്നു...</div>` : tabContent}
        </main>
      </div>
    `;
  }

  // ================= MODALS =================
  function openPostModal(existingPost = null) {
    let selectedType = existingPost?.post_type || "qa";
    let images = existingPost?.images ? [...existingPost.images] : [];

    const root = document.getElementById("modal-root");
    function renderModal() {
      root.innerHTML = `
        <div class="modal-backdrop" id="post-modal-bg">
          <div class="modal-card">
            <div class="modal-header">
              <h3>${existingPost ? "✏️ നോട്ട് തിരുത്തുക" : "➕ പുതിയ പഠന നോട്ട്"}</h3>
              <button class="btn btn-secondary btn-sm" id="pm-close">✕</button>
            </div>
            <form id="post-form">
              <div id="pm-err" class="error-box" style="display:none;"></div>
              <div class="field">
                <label>പോസ്റ്റ് തരം തിരഞ്ഞെടുക്കുക (🎯 ഡെയിലി ടാർഗറ്റ്)</label>
                <div class="type-picker">
                  <button type="button" class="type-chip ${selectedType === "qa" ? "active" : ""}" data-ptype="qa">📝 ചോദ്യം &amp; ഉത്തരം<br/><small>(3 / ദിവസം)</small></button>
                  <button type="button" class="type-chip ${selectedType === "image_qa" ? "active" : ""}" data-ptype="image_qa">🖼️ ചിത്രം Q&amp;A<br/><small>(1 / ദിവസം)</small></button>
                  <button type="button" class="type-chip ${selectedType === "video_exp" ? "active" : ""}" data-ptype="video_exp">🎬 വീഡിയോ Exp<br/><small>(1 / ദിവസം)</small></button>
                </div>
              </div>
              <div class="field">
                <label for="pm-title">ടൈറ്റിൽ</label>
                <input id="pm-title" class="input" type="text" placeholder="ഉദാ: ചാർജിംഗ് സെക്ഷൻ ചോദ്യവും ഉത്തരവും" value="${escapeHtml(existingPost?.title || "")}" required maxlength="160" />
              </div>
              <div class="field">
                <label for="pm-note">പഠിച്ച കാര്യങ്ങൾ</label>
                <textarea id="pm-note" class="textarea" placeholder="ഇന്ന് പഠിച്ച കാര്യങ്ങൾ ഇവിടെ എഴുതുക..." required maxlength="6000">${escapeHtml(existingPost?.note || "")}</textarea>
              </div>
              <div class="field">
                <label for="pm-images">ചിത്രങ്ങൾ (പരമാവധി 4 ${selectedType === "image_qa" ? "— നിർബന്ധമാണ് *" : "— Optional"})</label>
                <input id="pm-images" class="input" type="file" accept="image/*" multiple />
                <div class="upload-previews" id="pm-previews">
                  ${images
                    .map(
                      (src, idx) => `
                        <div class="upload-preview-item">
                          <img src="${escapeHtml(src)}" alt="" />
                          <button type="button" class="upload-remove" data-rm-img="${idx}">✕</button>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>
              <div class="field">
                <label for="pm-video">വീഡിയോ ലിങ്ക് (${selectedType === "video_exp" ? "നിർബന്ധമാണ് *" : "Optional"})</label>
                <input id="pm-video" class="input" type="url" placeholder="https://drive.google.com/file/d/..." value="${escapeHtml(existingPost?.video_url || "")}" />
                <div class="helper-tip">
                  Google Drive-ൽ വീഡിയോ ഇട്ട് Share → 'Anyone with the link' ആക്കിയ ശേഷം ആ ലിങ്ക് ഇവിടെ പേസ്റ്റ് ചെയ്യുക.
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-block" id="pm-submit">
                ${existingPost ? "മാറ്റങ്ങൾ സേവ് ചെയ്യുക" : "പോസ്റ്റ് ചെയ്യുക"}
              </button>
            </form>
          </div>
        </div>
      `;

      document.getElementById("pm-close").onclick = closeModal;
      document.getElementById("post-modal-bg").onclick = (e) => {
        if (e.target.id === "post-modal-bg") closeModal();
      };

      root.querySelectorAll("[data-ptype]").forEach((btn) => {
        btn.onclick = () => {
          const titleVal = document.getElementById("pm-title").value;
          const noteVal = document.getElementById("pm-note").value;
          const videoVal = document.getElementById("pm-video").value;
          selectedType = btn.dataset.ptype;
          existingPost = { ...(existingPost || {}), title: titleVal, note: noteVal, video_url: videoVal };
          renderModal();
        };
      });

      root.querySelectorAll("[data-rm-img]").forEach((btn) => {
        btn.onclick = () => {
          const titleVal = document.getElementById("pm-title").value;
          const noteVal = document.getElementById("pm-note").value;
          const videoVal = document.getElementById("pm-video").value;
          images.splice(Number(btn.dataset.rmImg), 1);
          existingPost = { ...(existingPost || {}), title: titleVal, note: noteVal, video_url: videoVal };
          renderModal();
        };
      });

      document.getElementById("pm-images").onchange = async (e) => {
        const files = Array.from(e.target.files || []);
        const errEl = document.getElementById("pm-err");
        errEl.style.display = "none";
        if (images.length + files.length > 4) {
          errEl.textContent = "പരമാവധി 4 ചിത്രങ്ങൾ മാത്രമേ ചേർക്കാനാകൂ.";
          errEl.style.display = "block";
          return;
        }
        try {
          for (const f of files) {
            const dataUrl = await compressImageFile(f);
            images.push(dataUrl);
          }
          const titleVal = document.getElementById("pm-title").value;
          const noteVal = document.getElementById("pm-note").value;
          const videoVal = document.getElementById("pm-video").value;
          existingPost = { ...(existingPost || {}), title: titleVal, note: noteVal, video_url: videoVal };
          renderModal();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = "block";
        }
      };

      document.getElementById("post-form").onsubmit = async (e) => {
        e.preventDefault();
        const errEl = document.getElementById("pm-err");
        errEl.style.display = "none";
        const btn = document.getElementById("pm-submit");
        const payload = {
          post_type: selectedType,
          title: document.getElementById("pm-title").value.trim(),
          note: document.getElementById("pm-note").value.trim(),
          video_url: document.getElementById("pm-video").value.trim(),
          images,
        };
        if (selectedType === "image_qa" && images.length === 0) {
          errEl.textContent = "ചിത്രം ചോദ്യം & ഉത്തരം പോസ്റ്റിന് കുറഞ്ഞത് ഒരു ചിത്രമെങ്കിലും ചേർക്കുക.";
          errEl.style.display = "block";
          return;
        }
        if (selectedType === "video_exp" && !payload.video_url) {
          errEl.textContent = "വീഡിയോ Explanation പോസ്റ്റിന് വീഡിയോ ലിങ്ക് നിർബന്ധമാണ്.";
          errEl.style.display = "block";
          return;
        }
        btn.disabled = true;
        btn.textContent = "സേവ് ചെയ്യുന്നു...";
        try {
          if (existingPost && existingPost.id) {
            await api(`/api/posts/${existingPost.id}`, { method: "PUT", body: payload });
            toast("നോട്ട് തിരുത്തി!");
          } else {
            await api("/api/posts", { method: "POST", body: payload });
            toast("പുതിയ നോട്ട് പോസ്റ്റ് ചെയ്തു!");
          }
          closeModal();
          await loadCurrentView();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = "block";
          btn.disabled = false;
          btn.textContent = existingPost?.id ? "മാറ്റങ്ങൾ സേവ് ചെയ്യുക" : "പോസ്റ്റ് ചെയ്യുക";
        }
      };
    }
    renderModal();
  }

  async function openAdminChatModal(student) {
    const root = document.getElementById("modal-root");
    root.innerHTML = `
      <div class="modal-backdrop" id="ac-bg">
        <div class="modal-card">
          <div class="modal-header">
            <h3>💬 Parent Chat — ${escapeHtml(student.name)}</h3>
            <button class="btn btn-secondary btn-sm" id="ac-close">✕</button>
          </div>
          <div class="chat-list" id="ac-list"><div class="empty-state">ലോഡ് ചെയ്യുന്നു...</div></div>
          <form id="ac-form" class="chat-form">
            <input id="ac-input" class="input" type="text" placeholder="മാതാപിതാക്കൾക്കുള്ള മെസ്സേജ്..." required maxlength="2000" />
            <button type="submit" class="btn btn-primary">അയക്കുക</button>
          </form>
        </div>
      </div>
    `;
    document.getElementById("ac-close").onclick = () => {
      closeModal();
      loadCurrentView();
    };
    document.getElementById("ac-bg").onclick = (e) => {
      if (e.target.id === "ac-bg") {
        closeModal();
        loadCurrentView();
      }
    };

    async function refreshChat() {
      const data = await api(`/api/admin/students/${student.id}/chat`);
      const list = document.getElementById("ac-list");
      if (!list) return;
      list.innerHTML = data.messages.length
        ? data.messages
            .map(
              (m) => `
                <div class="chat-bubble ${m.sender === "admin" ? "mine" : "theirs"}">
                  <div>${escapeHtml(m.message)}</div>
                  <div class="chat-meta">${m.sender === "admin" ? "Admin (അൻവർ)" : "Parents"} · ${escapeHtml(formatIstDateTime(m.created_at))}</div>
                </div>
              `
            )
            .join("")
        : `<div class="empty-state">ഇതുവരെ മെസ്സേജുകളില്ല.</div>`;
      list.scrollTop = list.scrollHeight;
    }

    document.getElementById("ac-form").onsubmit = async (e) => {
      e.preventDefault();
      const inp = document.getElementById("ac-input");
      const msg = inp.value.trim();
      if (!msg) return;
      inp.disabled = true;
      try {
        await api(`/api/admin/students/${student.id}/chat`, { method: "POST", body: { message: msg } });
        inp.value = "";
        await refreshChat();
      } catch (err) {
        toast(err.message);
      } finally {
        inp.disabled = false;
        inp.focus();
      }
    };

    await refreshChat();
  }

  function openAdminOverrideModal(student) {
    const root = document.getElementById("modal-root");
    const defaultDate = state.adminTodayIst || student.today?.date || new Date().toISOString().slice(0, 10);
    const overrides = student.overrides || [];

    root.innerHTML = `
      <div class="modal-backdrop" id="ov-bg">
        <div class="modal-card">
          <div class="modal-header">
            <h3>✏️ മാർക്ക് തിരുത്തുക — ${escapeHtml(student.name)}</h3>
            <button class="btn btn-secondary btn-sm" id="ov-close">✕</button>
          </div>
          <div class="helper-tip" style="margin-bottom:10px;">
            ടാർഗറ്റിൽ പോരായ്മയുണ്ടെങ്കിൽ ആ ദിവസത്തെ മാർക്ക് ഇവിടെ മാറ്റാം (ഉദാ: 3, 2, 0, -2, -8).
          </div>
          <form id="ov-form">
            <div id="ov-err" class="error-box" style="display:none;"></div>
            <div class="field">
              <label for="ov-date">തീയതി (IST)</label>
              <input id="ov-date" class="input" type="date" value="${escapeHtml(defaultDate)}" required />
            </div>
            <div class="field">
              <label for="ov-pts">പുതിയ മാർക്ക്</label>
              <input id="ov-pts" class="input" type="number" step="1" min="-100" max="100" value="${student.today?.is_overridden ? student.today.override_points : 3}" required />
            </div>
            <div class="field">
              <label for="ov-reason">കാരണം (Optional)</label>
              <input id="ov-reason" class="input" type="text" placeholder="ഉദാ: ചിത്രം വ്യക്തമല്ല / ഉത്തരം പൂർണ്ണമല്ല" value="${escapeHtml(student.today?.override_reason || "")}" maxlength="300" />
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn btn-primary" style="flex:1;">മാർക്ക് സേവ് ചെയ്യുക</button>
              <button type="button" class="btn btn-secondary" id="ov-reset">ഓട്ടോമാറ്റിക് ആക്കുക</button>
            </div>
          </form>
          ${
            overrides.length
              ? `
                <div style="margin-top:14px;">
                  <div style="font-size:0.82rem;font-weight:700;margin-bottom:6px;">തിരുത്തിയ ദിവസങ്ങൾ:</div>
                  ${overrides
                    .map(
                      (o) => `
                        <div class="override-note" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                          <span><strong>${escapeHtml(o.ist_date)}:</strong> ${fmtSigned(o.override_points)} മാർക്ക് ${o.reason ? `(${escapeHtml(o.reason)})` : ""}</span>
                          <button type="button" class="btn btn-danger btn-sm" data-del-ov="${escapeHtml(o.ist_date)}">✕</button>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
        </div>
      </div>
    `;

    document.getElementById("ov-close").onclick = closeModal;
    document.getElementById("ov-bg").onclick = (e) => {
      if (e.target.id === "ov-bg") closeModal();
    };

    document.getElementById("ov-form").onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("ov-err");
      errEl.style.display = "none";
      const ist_date = document.getElementById("ov-date").value;
      const points = Number(document.getElementById("ov-pts").value);
      const reason = document.getElementById("ov-reason").value.trim();
      try {
        await api(`/api/admin/students/${student.id}/daily-override`, {
          method: "PUT",
          body: { ist_date, points, reason },
        });
        toast("മാർക്ക് അപ്ഡേറ്റ് ചെയ്തു!");
        closeModal();
        await loadCurrentView();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = "block";
      }
    };

    document.getElementById("ov-reset").onclick = async () => {
      const ist_date = document.getElementById("ov-date").value;
      try {
        await api(`/api/admin/students/${student.id}/daily-override/${encodeURIComponent(ist_date)}`, {
          method: "DELETE",
        });
        toast("ഓട്ടോമാറ്റിക് 8 മാർക്ക് മോഡിലേക്ക് മാറ്റി!");
        closeModal();
        await loadCurrentView();
      } catch (err) {
        toast(err.message);
      }
    };

    root.querySelectorAll("[data-del-ov]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/admin/students/${student.id}/daily-override/${encodeURIComponent(btn.dataset.delOv)}`, {
            method: "DELETE",
          });
          toast("Override നീക്കം ചെയ്തു!");
          closeModal();
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function openAdminPinModal(student) {
    const root = document.getElementById("modal-root");
    root.innerHTML = `
      <div class="modal-backdrop" id="pin-bg">
        <div class="modal-card">
          <div class="modal-header">
            <h3>🔑 Parent PIN — ${escapeHtml(student.name)}</h3>
            <button class="btn btn-secondary btn-sm" id="pin-close">✕</button>
          </div>
          <div class="helper-tip" style="margin-bottom:10px;">
            നിലവിലെ PIN: <strong>${student.parent_pin ? escapeHtml(student.parent_pin) : "ഇല്ല"}</strong>
            ${student.parent_phone ? ` · Parent നമ്പർ: ${escapeHtml(student.parent_phone)}` : ""}
          </div>
          <form id="pin-form">
            <div id="pin-err" class="error-box" style="display:none;"></div>
            <div class="field">
              <label for="pin-input">പുതിയ 4-അക്ക Parent PIN</label>
              <input id="pin-input" class="input" type="text" inputmode="numeric" maxlength="4" placeholder="ഉദാ: 4321" value="${escapeHtml(student.parent_pin || "")}" />
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn btn-primary" style="flex:1;">PIN സേവ്</button>
              <button type="button" class="btn btn-secondary" id="pin-regen">🔄 പുതിയ PIN</button>
              <button type="button" class="btn btn-danger" id="pin-clear">നീക്കം ചെയ്യുക</button>
            </div>
          </form>
        </div>
      </div>
    `;
    document.getElementById("pin-close").onclick = closeModal;
    document.getElementById("pin-bg").onclick = (e) => {
      if (e.target.id === "pin-bg") closeModal();
    };

    async function updatePin(body) {
      const errEl = document.getElementById("pin-err");
      errEl.style.display = "none";
      try {
        const res = await api(`/api/admin/students/${student.id}/pin`, { method: "PATCH", body });
        toast(res.parent_pin ? `Parent PIN: ${res.parent_pin}` : "Parent PIN നീക്കം ചെയ്തു!");
        closeModal();
        await loadCurrentView();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = "block";
      }
    }

    document.getElementById("pin-form").onsubmit = (e) => {
      e.preventDefault();
      updatePin({ pin: document.getElementById("pin-input").value.trim() });
    };
    document.getElementById("pin-regen").onclick = () => updatePin({ regenerate: true });
    document.getElementById("pin-clear").onclick = () => updatePin({ pin: "" });
  }

  // ================= MAIN RENDER & EVENT BINDING =================
  function render() {
    const app = document.getElementById("app");
    if (!state.session) {
      app.innerHTML = renderEntry();
      bindEntryEvents();
      return;
    }
    if (state.session.role === "student") {
      app.innerHTML = renderStudentView();
      bindStudentEvents();
    } else if (state.session.role === "parent") {
      app.innerHTML = renderParentView();
      bindParentEvents();
    } else if (state.session.role === "admin") {
      app.innerHTML = renderAdminView();
      bindAdminEvents();
    }
    bindCommonEvents();
  }

  function bindCommonEvents() {
    const logoutBtn = document.getElementById("btn-logout");
    if (logoutBtn) {
      logoutBtn.onclick = () => {
        saveSession(null);
        state.generatedPinResult = null;
        state.error = "";
        render();
      };
    }
    document.querySelectorAll("[data-zoom]").forEach((img) => {
      img.onclick = () => openLightbox(img.dataset.zoom);
    });
  }

  function bindEntryEvents() {
    document.querySelectorAll("[data-entry]").forEach((btn) => {
      btn.onclick = () => {
        state.entryMode = btn.dataset.entry;
        state.error = "";
        state.generatedPinResult = null;
        render();
      };
    });

    document.querySelectorAll("[data-psub]").forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        state.parentSubMode = btn.dataset.psub;
        state.error = "";
        state.generatedPinResult = null;
        render();
      };
    });

    const enterAfterPinBtn = document.getElementById("btn-enter-parent-after-pin");
    if (enterAfterPinBtn && state.generatedPinResult) {
      enterAfterPinBtn.onclick = async () => {
        const res = state.generatedPinResult;
        state.generatedPinResult = null;
        saveSession({ role: "parent", token: res.token, student: res.student });
        state.activeTab = "notes";
        await loadCurrentView();
      };
    }

    const stForm = document.getElementById("student-login-form");
    if (stForm) {
      stForm.onsubmit = async (e) => {
        e.preventDefault();
        state.loading = true;
        state.error = "";
        const name = document.getElementById("st-name").value.trim();
        const phone = document.getElementById("st-phone").value.trim();
        render();
        try {
          const data = await api("/api/auth/student", { method: "POST", body: { name, phone } });
          saveSession({ role: "student", token: data.token, student: data.student });
          state.activeTab = "feed";
          await loadCurrentView();
        } catch (err) {
          state.loading = false;
          state.error = err.message;
          render();
        }
      };
    }

    const prLoginForm = document.getElementById("parent-login-form");
    if (prLoginForm) {
      prLoginForm.onsubmit = async (e) => {
        e.preventDefault();
        state.loading = true;
        state.error = "";
        const phone = document.getElementById("pr-phone").value.trim();
        const pin = document.getElementById("pr-pin").value.trim();
        render();
        try {
          const data = await api("/api/parent/login", { method: "POST", body: { phone, pin } });
          saveSession({ role: "parent", token: data.token, student: data.student });
          state.activeTab = "notes";
          await loadCurrentView();
        } catch (err) {
          state.loading = false;
          state.error = err.message;
          render();
        }
      };
    }

    const prGenForm = document.getElementById("parent-generate-form");
    if (prGenForm) {
      prGenForm.onsubmit = async (e) => {
        e.preventDefault();
        state.loading = true;
        state.error = "";
        const child_phone = document.getElementById("pg-child-phone").value.trim();
        const parent_phone = document.getElementById("pg-parent-phone").value.trim();
        render();
        try {
          const data = await api("/api/parent/generate-pin", {
            method: "POST",
            body: { child_phone, parent_phone },
          });
          state.loading = false;
          state.generatedPinResult = { ...data, isReset: false };
          render();
        } catch (err) {
          state.loading = false;
          state.error = err.message;
          render();
        }
      };
    }

    const prResetForm = document.getElementById("parent-reset-form");
    if (prResetForm) {
      prResetForm.onsubmit = async (e) => {
        e.preventDefault();
        state.loading = true;
        state.error = "";
        const child_phone = document.getElementById("prst-child-phone").value.trim();
        const parent_phone = document.getElementById("prst-parent-phone").value.trim();
        render();
        try {
          const data = await api("/api/parent/reset-pin", {
            method: "POST",
            body: { child_phone, parent_phone },
          });
          state.loading = false;
          state.generatedPinResult = { ...data, isReset: true };
          render();
        } catch (err) {
          state.loading = false;
          state.error = err.message;
          render();
        }
      };
    }

    const adForm = document.getElementById("admin-login-form");
    if (adForm) {
      adForm.onsubmit = async (e) => {
        e.preventDefault();
        state.loading = true;
        state.error = "";
        const password = document.getElementById("ad-pass").value;
        render();
        try {
          const data = await api("/api/auth/admin", { method: "POST", body: { password } });
          saveSession({ role: "admin", token: data.token });
          state.activeTab = "posts";
          await loadCurrentView();
        } catch (err) {
          state.loading = false;
          state.error = err.message;
          render();
        }
      };
    }
  }

  function bindStudentEvents() {
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        state.activeTab = btn.dataset.tab;
        render();
      };
    });
    document.querySelectorAll("[data-chip]").forEach((btn) => {
      btn.onclick = () => {
        state.filterChip = btn.dataset.chip;
        render();
      };
    });
    const searchEl = document.getElementById("st-search");
    if (searchEl) {
      searchEl.oninput = (e) => {
        state.search = e.target.value;
        render();
        const el = document.getElementById("st-search");
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      };
    }
    const dateEl = document.getElementById("st-date-filter");
    if (dateEl) {
      dateEl.onchange = (e) => {
        state.dateFilter = e.target.value;
        render();
      };
    }
    const clearDate = document.getElementById("clear-date");
    if (clearDate) {
      clearDate.onclick = () => {
        state.dateFilter = "";
        render();
      };
    }
    const newBtn = document.getElementById("btn-new-post");
    if (newBtn) newBtn.onclick = () => openPostModal(null);

    document.querySelectorAll("[data-edit-post]").forEach((btn) => {
      btn.onclick = () => {
        const post = state.posts.find((p) => p.id === Number(btn.dataset.editPost));
        if (post) openPostModal(post);
      };
    });
    document.querySelectorAll("[data-delete-post]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("ഈ നോട്ട് ഡിലീറ്റ് ചെയ്യണോ?")) return;
        try {
          await api(`/api/posts/${btn.dataset.deletePost}`, { method: "DELETE" });
          toast("നോട്ട് ഡിലീറ്റ് ചെയ്തു!");
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function bindParentEvents() {
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = async () => {
        state.activeTab = btn.dataset.tab;
        if (state.activeTab === "chat") {
          try {
            const cData = await api("/api/parent/chat?markRead=1");
            state.parentMessages = cData.messages || [];
            if (state.parentOverview?.summary) state.parentOverview.summary.unread_chat_count = 0;
          } catch (err) {
            toast(err.message);
          }
        }
        render();
        const chatList = document.getElementById("parent-chat-list");
        if (chatList) chatList.scrollTop = chatList.scrollHeight;
      };
    });

    document.querySelectorAll("[data-pfilter]").forEach((btn) => {
      btn.onclick = () => {
        state.parentFilter = btn.dataset.pfilter;
        render();
      };
    });

    const chatForm = document.getElementById("parent-chat-form");
    if (chatForm) {
      chatForm.onsubmit = async (e) => {
        e.preventDefault();
        const inp = document.getElementById("parent-chat-input");
        const msg = inp.value.trim();
        if (!msg) return;
        inp.disabled = true;
        try {
          await api("/api/parent/chat", { method: "POST", body: { message: msg } });
          inp.value = "";
          const cData = await api("/api/parent/chat?markRead=1");
          state.parentMessages = cData.messages || [];
          render();
          const chatList = document.getElementById("parent-chat-list");
          if (chatList) chatList.scrollTop = chatList.scrollHeight;
        } catch (err) {
          toast(err.message);
          inp.disabled = false;
        }
      };
    }
  }

  function bindAdminEvents() {
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        state.activeTab = btn.dataset.tab;
        render();
      };
    });

    document.querySelectorAll("[data-pv-filter]").forEach((btn) => {
      btn.onclick = () => {
        state.adminParentViewFilter = btn.dataset.pvFilter;
        render();
      };
    });

    const searchEl = document.getElementById("ad-search");
    if (searchEl) {
      searchEl.oninput = (e) => {
        state.adminSearch = e.target.value;
        render();
        const el = document.getElementById("ad-search");
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      };
    }

    document.querySelectorAll("[data-ad-vfilter]").forEach((btn) => {
      btn.onclick = () => {
        state.adminFilterVideos = btn.dataset.adVfilter === "1";
        render();
      };
    });

    document.querySelectorAll("[data-admin-delete-post]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("ഈ പോസ്റ്റ് ഡിലീറ്റ് ചെയ്യണോ? ആ ദിവസത്തെ ഡെയിലി ടാർഗറ്റ് പോയിന്റ് തനിയെ പുതുക്കപ്പെടും.")) return;
        try {
          await api(`/api/admin/posts/${btn.dataset.adminDeletePost}`, { method: "DELETE" });
          toast("പോസ്റ്റ് ഡിലീറ്റ് ചെയ്തു! പോയിന്റ്സ് പുതുക്കി.");
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    document.querySelectorAll("[data-admin-chat]").forEach((btn) => {
      btn.onclick = () => {
        const st = state.adminStudents.find((s) => s.id === Number(btn.dataset.adminChat));
        if (st) openAdminChatModal(st);
      };
    });

    document.querySelectorAll("[data-admin-override]").forEach((btn) => {
      btn.onclick = () => {
        const st = state.adminStudents.find((s) => s.id === Number(btn.dataset.adminOverride));
        if (st) openAdminOverrideModal(st);
      };
    });

    document.querySelectorAll("[data-admin-pin]").forEach((btn) => {
      btn.onclick = () => {
        const st = state.adminStudents.find((s) => s.id === Number(btn.dataset.adminPin));
        if (st) openAdminPinModal(st);
      };
    });

    document.querySelectorAll("[data-admin-del-parent]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.adminDelParent);
        const st = state.adminStudents.find((x) => x.id === id);
        const nm = st ? st.name : "ഈ കുട്ടി";
        if (!confirm(`"${nm}"-ന്റെ Parent രജിസ്ട്രേഷൻ മാത്രം ഡിലീറ്റ് ചെയ്യണോ?\n\nParent നമ്പർ, PIN, Parent വ്യൂ, Parent ചാറ്റ് എന്നിവ നീങ്ങും. കുട്ടിയുടെ അക്കൗണ്ടും നോട്ട്‌സും മാർക്കും അതേപടി നിലനിൽക്കും.`)) return;
        try {
          await api(`/api/admin/students/${id}/parent`, { method: "DELETE" });
          toast("Parent രജിസ്ട്രേഷൻ ഡിലീറ്റ് ചെയ്തു. കുട്ടിയുടെ വിവരങ്ങൾ നിലനിൽക്കുന്നു.");
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    document.querySelectorAll("[data-admin-del-student]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.adminDelStudent);
        const st = state.adminStudents.find((x) => x.id === id);
        const nm = st ? st.name : "ഈ കുട്ടി";
        if (!confirm(`"${nm}" എന്ന കുട്ടിയെ പൂർണ്ണമായി ഡിലീറ്റ് ചെയ്യണോ?\n\nകുട്ടിയുടെ എല്ലാ നോട്ട്‌സും, ചിത്രങ്ങളും, മാർക്കും, Parent വിവരങ്ങളും, ചാറ്റും ശാശ്വതമായി നീങ്ങും. ഇത് തിരികെ കൊണ്ടുവരാൻ കഴിയില്ല!`)) return;
        if (!confirm(`ഉറപ്പാണോ? "${nm}"-നെ പൂർണ്ണമായി ഡിലീറ്റ് ചെയ്യുക.`)) return;
        try {
          await api(`/api/admin/students/${id}`, { method: "DELETE" });
          toast("കുട്ടിയെയും എല്ലാ വിവരങ്ങളും ഡിലീറ്റ് ചെയ്തു.");
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    document.querySelectorAll("[data-admin-block]").forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.adminBlock);
        const currentlyBlocked = btn.dataset.blocked === "1";
        try {
          await api(`/api/admin/students/${id}/block`, {
            method: "PATCH",
            body: { is_blocked: !currentlyBlocked },
          });
          toast(!currentlyBlocked ? "കുട്ടിയെ ബ്ലോക്ക് ചെയ്തു." : "ബ്ലോക്ക് നീക്കം ചെയ്തു.");
          await loadCurrentView();
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  // Register Service Worker
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // Boot
  if (state.session) {
    loadCurrentView();
  } else {
    render();
  }
})();
