// 한국반려동물이동장례협회 회원관리 서버 (Supabase Edge Function)
// 구글 Apps Script(Code.gs)의 기능을 그대로 옮긴 것. 로그인 토큰을 이 프로그램이 직접 확인하므로
// Supabase 의 JWT 확인은 끄고(verify_jwt=false) 씁니다. 표는 모두 이 프로그램만 읽고 씁니다.
import { createClient } from "npm:@supabase/supabase-js@2";
const SB_URL = Deno.env.get("SUPABASE_URL");
const sb = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: {
    persistSession: false
  }
});
const FN_URL = SB_URL + "/functions/v1/api";
const BUCKET = "files";
const DEFAULT_SITE = "사무국";
// (11/4) 임원 = 회원 명부 직책에 임원·대표·회장·이사·감사·사무국장이 들어간 재직자
const OFFICER_RE = /임원|대표|회장|이사|감사|사무국장/;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Max-Age": "86400"
};
const json = (o, status = 200)=>new Response(JSON.stringify(o), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
const TABLE = {
  exp: "expenses",
  doc: "docs",
  emp: "employees"
};
const FORM_SLOTS = [
  {
    k: "resume",
    g: "기본",
    t: "이력서",
    d: "필히 최종학력 기재"
  },
  {
    k: "jumin",
    g: "기본",
    t: "주민등록등본",
    d: ""
  },
  {
    k: "idcard",
    g: "기본",
    t: "신분증 사본",
    d: ""
  },
  {
    k: "bank",
    g: "기본",
    t: "통장사본",
    d: ""
  },
  {
    k: "insure",
    g: "기본",
    t: "건강보험자격득실확인서",
    d: ""
  },
  {
    k: "certs",
    g: "기본",
    t: "보유자격증 사본",
    d: "보유 자격증 전부"
  },
  {
    k: "privacy",
    g: "양식",
    t: "개인정보 수집 이용 및 정보제공 동의서",
    d: ""
  },
  {
    k: "health",
    g: "양식",
    t: "건강체크 리스트",
    d: ""
  },
  {
    k: "rules",
    g: "양식",
    t: "취업규칙 동의서",
    d: ""
  },
  {
    k: "safety",
    g: "양식",
    t: "산업안전 보건교육 동의서",
    d: ""
  }
];
const PUBLIC_ACTIONS = {
  login: 1,
  join: 1,
  linkKakao: 1,
  adminSetup: 1,
  apApprove: 1,
  hireUpload: 1
};
const STAFF_ACTIONS = {
  noticeRead: 1,
  resignSubmit: 1,
  sigSet: 1,
  sigGet: 1,
  docAdd: 1,
  lineAct: 1
};
const MANAGER_ACTIONS = {
  officerApprove: 1,
  receiptRead: 1,
  add: 1,
  update: 1,
  docAdd: 1,
  docUpdate: 1,
  delete: 1,
  noticeRead: 1,
  noticeAdd: 1,
  noticeDelete: 1,
  sigSet: 1,
  sigGet: 1,
  lineAct: 1,
  empAdd: 1,
  empUpdate: 1,
  formRead: 1
};
// ---------- 공통 도구 ----------
const enc = new TextEncoder();
function b64url(buf) {
  let s = "";
  const b = new Uint8Array(buf);
  for(let i = 0; i < b.length; i++)s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmac(msg, key) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), {
    name: "HMAC",
    hash: "SHA-256"
  }, false, [
    "sign"
  ]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
async function sha(msg) {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(msg)));
}
function rid(n = 5) {
  return Math.random().toString(36).slice(2, 2 + n);
}
function newId(prefix = "") {
  return prefix + Date.now().toString(36) + rid(5);
}
function today() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}
function normName(s) {
  return String(s || "").replace(/\s+/g, "");
}
function last4(s) {
  return String(s || "").replace(/\D/g, "").slice(-4);
}
// (11/9) 카카오 로그인 확인: 화면이 보낸 Supabase Auth 토큰(sbtk)을 Supabase에 물어 실제 로그인한 사람인지 확인.
// 돌려주는 값: { uid, email, emailVerified, phone, name, nick } — 카카오가 준 것만 채워짐.
async function authUserOf(sbtk) {
  const t = String(sbtk || "");
  if (!t || t.length < 20) return null;
  const { data, error } = await sb.auth.getUser(t);
  if (error || !data || !data.user) return null;
  const u = data.user, m = u.user_metadata || {}, prov = String((u.app_metadata || {}).provider || "");
  const ids = (u.identities || []).map((i)=>String(i.provider || ""));
  if (prov !== "kakao" && ids.indexOf("kakao") < 0) return null;
  return {
    uid: String(u.id),
    email: String(u.email || m.email || ""),
    emailVerified: !!(u.email_confirmed_at || m.email_verified),
    phone: String(u.phone || m.phone_number || m.phone || "").replace(/^\+82/, "0").replace(/\D/g, ""),
    name: String(m.name || m.full_name || "").trim(),
    nick: String(m.nickname || m.preferred_username || m.user_name || "").trim()
  };
}
function must(r) {
  if (r.error) throw new Error(r.error.message || String(r.error));
  return r.data;
}
function b64bytes(b64) {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for(let i = 0; i < s.length; i++)u[i] = s.charCodeAt(i);
  return u;
}
// 한 번의 요청 동안 같은 표를 여러 번 읽지 않도록 기억해 두는 묶음
class Ctx {
  memo = new Map();
  once(k, fn) {
    if (!this.memo.has(k)) this.memo.set(k, fn());
    return this.memo.get(k);
  }
  forget(k) {
    this.memo.delete(k);
  }
  // ----- 설정 -----
  settings() {
    return this.once("settings", async ()=>{
      const rows = must(await sb.from("settings").select("key,value"));
      const m = {};
      rows.forEach((r)=>m[r.key] = r.value);
      return m;
    });
  }
  async get(k) {
    const m = await this.settings();
    return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null;
  }
  async set(k, v) {
    must(await sb.from("settings").upsert({
      key: k,
      value: String(v)
    }));
    (await this.settings())[k] = String(v);
  }
  async del(k) {
    must(await sb.from("settings").delete().eq("key", k));
    delete (await this.settings())[k];
  }
  async getJson(k, dflt) {
    try {
      const v = await this.get(k);
      return v ? JSON.parse(v) : dflt;
    } catch (_e) {
      return dflt;
    }
  }
  async secret() {
    let s = await this.get("SECRET");
    if (!s) {
      s = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
      await this.set("SECRET", s);
    }
    return s;
  }
  async cfg() {
    return {
      role1: await this.get("ROLE1") || "이사",
      role2: await this.get("ROLE2") || "감사"
    };
  }
  async testMode() {
    const v = await this.get("TEST_MODE");
    return v === "1";
  }
  // ----- 표 읽기 -----
  rows(kind) {
    return this.once("rows:" + kind, async ()=>{
      const data = must(await sb.from(TABLE[kind]).select("id,data").order("seq", {
        ascending: true
      }));
      return data.map((r)=>{
        const o = {
          ...r.data || {},
          id: String(r.id)
        };
        if (!Array.isArray(o.attachments)) o.attachments = [];
        if (kind === "exp") {
          o.amount = Number(o.amount) || 0;
          if (!Array.isArray(o.lines)) o.lines = [];
        }
        if (kind === "emp") {
          [
            "base",
            "allow",
            "ot",
            "paySum",
            "annual",
            "sev",
            "total"
          ].forEach((k)=>o[k] = Number(o[k]) || 0);
          o.birth = String(o.birth == null ? "" : o.birth).replace(/\D/g, "");
          if (o.birth) o.birth = ("000000" + o.birth).slice(-6);
          [
            "joinDate",
            "leaveDate",
            "leavePlan"
          ].forEach((k)=>o[k] = String(o[k] || ""));
        }
        return o;
      });
    });
  }
  async find(kind, id) {
    const r = must(await sb.from(TABLE[kind]).select("id,data").eq("id", String(id)).maybeSingle());
    return r ? {
      ...r.data || {},
      id: String(r.id)
    } : null;
  }
  async put(kind, o) {
    must(await sb.from(TABLE[kind]).upsert({
      id: String(o.id),
      data: o
    }));
    this.forget("rows:" + kind);
  }
  async remove(kind, id) {
    must(await sb.from(TABLE[kind]).delete().eq("id", String(id)));
    this.forget("rows:" + kind);
  }
  notices() {
    return this.once("notices", async ()=>{
      const data = must(await sb.from("notices").select("id,data").order("seq", {
        ascending: true
      }));
      return data.map((r)=>{
        const o = {
          ...r.data || {},
          id: String(r.id)
        };
        if (!Array.isArray(o.attachments)) o.attachments = [];
        return o;
      }).sort((a, b)=>String(a.createdAt) < String(b.createdAt) ? 1 : -1);
    });
  }
  reads() {
    return this.once("reads", async ()=>must(await sb.from("notice_reads").select("notice_id,who,name,at")).map((r)=>({
          noticeId: String(r.notice_id),
          who: String(r.who),
          name: String(r.name),
          at: String(r.at)
        })));
  }
  sigIndex() {
    return this.once("sigidx", async ()=>{
      const data = must(await sb.from("signatures").select("id,key").order("seq", {
        ascending: true
      }));
      const out = {};
      data.forEach((r)=>out[String(r.key)] = String(r.id));
      return out;
    });
  }
  async sigIdFor(key) {
    return (await this.sigIndex())[key] || "";
  }
  pay() {
    return this.once("pay", async ()=>must(await sb.from("payslips").select("id,month,emp_id,name,data,open_date,published_at").order("seq", {
        ascending: true
      })).map((r)=>({
          id: r.id,
          month: String(r.month),
          empId: String(r.emp_id),
          name: r.name,
          data: r.data || {},
          openDate: String(r.open_date || ""),
          publishedAt: r.published_at
        })));
  }
  // ----- 로그인 토큰 -----
  async authSecret() {
    return await this.secret() + "|" + (await this.get("TK_EPOCH") || "1");
  }
  async sign(s) {
    return (await hmac(s, await this.authSecret())).slice(0, 24);
  }
  async makeTk(role, id) {
    const p = role + "~" + encodeURIComponent(String(id || ""));
    return p + "." + await this.sign(p);
  }
  async readTk(tkIn) {
    const tk = String(tkIn || "");
    if (tk.indexOf("admin~") !== 0) await Promise.all([
      this.settings(),
      this.rows("emp")
    ]);
    const i = tk.lastIndexOf(".");
    if (i < 0) return null;
    const p = tk.slice(0, i), sg = tk.slice(i + 1);
    if (!sg || await this.sign(p) !== sg) return null;
    const j = p.indexOf("~");
    if (j < 0) return null;
    const role = p.slice(0, j);
    let id = "";
    try {
      id = decodeURIComponent(p.slice(j + 1));
    } catch (_e) {
      return null;
    }
    if (role !== "admin" && role !== "manager" && role !== "staff") return null;
    const who = {
      role,
      id
    };
    if (role === "manager") {
      const me = (await this.rows("emp")).filter((x)=>String(x.id) === String(id) && String(x.status) !== "퇴사" && OFFICER_RE.test(String(x.role || "")))[0];
      if (me) {
        who.id = me.id;
        who.site = String(me.site || DEFAULT_SITE);
        who.name = me.name;
        who.emp = me;
      } else {
        who.site = id;
        who.name = await this.managerName(id);
      }
    }
    if (role === "staff") {
      const me = (await this.rows("emp")).filter((x)=>String(x.id) === id)[0];
      if (!me) return null;
      who.emp = me;
      who.name = me.name;
      who.site = String(me.site || DEFAULT_SITE);
      who.team = me.team || "";
    }
    return who;
  }
  async pinHash(pin) {
    return await sha("pin|" + String(pin) + "|" + await this.secret());
  }
  async tokenFor(role, site) {
    return (await sha(role + "|" + site + "|" + await this.secret())).slice(0, 20);
  }
  async managerName(site) {
    const m = (await this.rows("emp")).filter((x)=>String(x.site || DEFAULT_SITE) === String(site) && String(x.status) !== "퇴사" && OFFICER_RE.test(String(x.role || "")))[0];
    return m ? m.name : "임원";
  }
  async mgrPins() {
    return await this.getJson("MGR_PINS", {});
  }
}
// ---------- 로그인 실패 잠금 (5번 틀리면 10분) ----------
async function failCount(key) {
  const r = must(await sb.from("login_fails").select("n,until").eq("key", key).maybeSingle());
  if (!r) return 0;
  if (new Date(r.until).getTime() < Date.now()) {
    await sb.from("login_fails").delete().eq("key", key);
    return 0;
  }
  return Number(r.n) || 0;
}
async function failCheck(key) {
  return await failCount(key) >= 5;
}
async function failAdd(key) {
  const n = await failCount(key) + 1;
  must(await sb.from("login_fails").upsert({
    key,
    n,
    until: new Date(Date.now() + 600000).toISOString()
  }));
  return n;
}
async function failClear(key) {
  await sb.from("login_fails").delete().eq("key", key);
}
// ---------- 첨부파일 (Storage) ----------
async function fileSig(c, id) {
  return (await hmac("file|" + id, await c.secret())).slice(0, 20);
}
async function fileUrl(c, id) {
  return FN_URL + "?f=" + encodeURIComponent(id) + "&s=" + await fileSig(c, id);
}
function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ""));
  return m ? "." + m[1].toLowerCase() : "";
}
async function saveAtts(c, folder, atts) {
  const links = [];
  for(let i = 0; i < (atts || []).length; i++){
    const at = atts[i];
    if (!at || !at.dataB64) continue;
    const bytes = b64bytes(String(at.dataB64));
    const id = "f" + Date.now().toString(36) + rid(8);
    const name = String(at.name || "file_" + Date.now() + "_" + i);
    const type = String(at.type || "application/octet-stream");
    const path = id.slice(0, 3) + "/" + id + extOf(name);
    const up = await sb.storage.from(BUCKET).upload(path, bytes, {
      contentType: type,
      upsert: false
    });
    if (up.error) throw new Error("파일 저장 실패: " + up.error.message);
    must(await sb.from("files").insert({
      id,
      path,
      name,
      type,
      size: bytes.length,
      folder
    }));
    links.push({
      name,
      url: await fileUrl(c, id),
      id,
      type: String(at.type || "")
    });
  }
  return links;
}
async function removeFile(id) {
  try {
    const f = must(await sb.from("files").select("id,path").eq("id", String(id)).maybeSingle());
    if (!f) return;
    await sb.storage.from(BUCKET).remove([
      f.path
    ]);
    await sb.from("files").delete().eq("id", f.id);
  } catch (_e) {}
}
async function serveFile(c, id, s, dl) {
  if (!id || s !== await fileSig(c, id)) return json({
    ok: false,
    error: "잘못된 파일 링크입니다."
  }, 403);
  const f = must(await sb.from("files").select("path,name").eq("id", id).maybeSingle());
  if (!f) return json({
    ok: false,
    error: "파일을 찾을 수 없습니다."
  }, 404);
  const r = await sb.storage.from(BUCKET).createSignedUrl(f.path, 300, dl ? {
    download: f.name
  } : undefined);
  if (r.error || !r.data) return json({
    ok: false,
    error: "파일을 열 수 없습니다."
  }, 500);
  return new Response(null, {
    status: 302,
    headers: {
      ...CORS,
      Location: r.data.signedUrl,
      "Cache-Control": "no-store"
    }
  });
}
// ---------- 공지 · 서명 · 급여 ----------
function noticeFor(n, who) {
  if (n.site && who.site && String(n.site) !== String(who.site)) return false;
  const t = String(n.target || "all");
  if (t === "all") return true;
  if (t === "mgr") return who.role === "manager";
  if (t === "staff") return who.role === "staff";
  if (t.indexOf("team:") === 0) return who.role === "staff" && String(who.team) === t.slice(5);
  if (t.indexOf("emp:") === 0) return who.role === "staff" && String(who.id) === t.slice(4);
  return false;
}
const whoKey = (who)=>who.role === "manager" ? "mgr:" + who.site : "emp:" + who.id;
// (11/5) 임원은 본인 회원 id로 서명을 따로 보관 (예전 방식 토큰은 지부 공용 키)
const sigKeyOf = (who)=>who.role === "staff" ? "emp:" + who.id : who.role === "manager" ? who.emp ? "emp:" + who.id : "mgr:" + who.site : "admin";
async function myNotices(c, who) {
  const key = whoKey(who), readSet = {};
  (await c.reads()).forEach((r)=>{
    if (r.who === key) readSet[r.noticeId] = 1;
  });
  return (await c.notices()).filter((n)=>String(n.authorKey || "") !== key && noticeFor(n, who)).map((n)=>({
      id: n.id,
      date: n.date,
      title: n.title,
      body: n.body,
      author: n.author,
      attachments: n.attachments,
      read: !!readSet[n.id]
    }));
}
async function mySigs(c, who) {
  const idx = await c.sigIndex();
  if (who.role === "admin") return {
    admin: idx["admin"] || "",
    role1: idx["role1"] || "",
    role2: idx["role2"] || ""
  };
  return {
    me: idx[sigKeyOf(who)] || ""
  };
}
async function myPayslips(c, empId) {
  const t = today();
  return (await c.pay()).filter((r)=>String(r.empId) === String(empId) && (!r.openDate || r.openDate <= t)).map((r)=>({
      month: r.month,
      openDate: r.openDate,
      slip: r.data || {}
    })).sort((a, b)=>a.month < b.month ? 1 : -1);
}
async function paySummary(c) {
  const m = {};
  (await c.pay()).forEach((r)=>{
    const k = r.month;
    if (!m[k]) m[k] = {
      month: k,
      count: 0,
      openDate: r.openDate
    };
    m[k].count++;
  });
  return Object.keys(m).sort().reverse().map((k)=>m[k]);
}
// ---------- 기안 결재선 ----------
function rankOf(role) {
  const r = String(role || "");
  if (OFFICER_RE.test(r)) return 5;
  if (/과장|팀장|대장|감독/.test(r)) return 4;
  if (/대리|반장/.test(r)) return 3;
  if (/주임/.test(r)) return 2;
  return 1;
}
async function keyInfo(c, keyIn) {
  const key = String(keyIn || "");
  const cfg = await c.cfg();
  if (key === "hq:1") return {
    key,
    label: cfg.role1 + " (협회)",
    pos: cfg.role1,
    rank: 9
  };
  if (key === "hq:2") return {
    key,
    label: cfg.role2 + " (협회)",
    pos: cfg.role2,
    rank: 9
  };
  if (key.indexOf("mgr:") === 0) {
    const s = key.slice(4);
    return {
      key,
      label: "임원 " + (await c.managerName(s) || ""),
      pos: "임원",
      rank: 5
    };
  }
  if (key.indexOf("emp:") === 0) {
    const e = (await c.rows("emp")).filter((x)=>String(x.id) === key.slice(4))[0];
    if (e) return {
      key,
      label: e.name + " " + (e.role || ""),
      pos: e.role || "",
      name: e.name,
      rank: rankOf(e.role),
      site: String(e.site || DEFAULT_SITE),
      team: e.team
    };
  }
  return null;
}
async function superiorsOf(c, keyIn) {
  const key = String(keyIn || "");
  const hq = [
    await keyInfo(c, "hq:1"),
    await keyInfo(c, "hq:2")
  ];
  if (key === "hq:1") return [
    hq[1]
  ];
  if (key === "hq:2") return [
    hq[0]
  ];
  if (key.indexOf("mgr:") === 0) return hq;
  const emps = await c.rows("emp"), me = await keyInfo(c, key);
  if (!me) return hq;
  if (me.rank >= 5) return hq;
  const upsE = emps.filter((x)=>{
    const rk = rankOf(x.role);
    return String(x.status) !== "퇴사" && String(x.status) !== "입사예정" && String(x.site || DEFAULT_SITE) === me.site && rk > me.rank && rk < 5;
  }).sort((a, b)=>{
    const ra = rankOf(a.role), rb = rankOf(b.role);
    if (ra !== rb) return ra - rb;
    return (a.team === me.team ? 0 : 1) - (b.team === me.team ? 0 : 1);
  });
  const ups = [];
  for (const x of upsE){
    const k = await keyInfo(c, "emp:" + x.id);
    if (k) ups.push(k);
  }
  const mg = await keyInfo(c, "mgr:" + me.site);
  return ups.concat(mg ? [
    mg
  ] : []).concat(hq);
}
function lineOf(v) {
  try {
    const a = typeof v === "string" ? JSON.parse(v || "[]") : v;
    return Array.isArray(a) ? a : [];
  } catch (_e) {
    return [];
  }
}
const sigKeyForApprover = (k)=>k === "hq:1" ? "role1" : k === "hq:2" ? "role2" : k;
// (11/14) 임원 결재: 1차(ROLE1) = 감사가 아닌 임원 전원 중 1명, 2차(ROLE2) = 감사. 작성자 본인은 제외.
const isAuditorRole = (r)=>/감사/.test(String(r || ""));
const hqKeyOf = (who)=>who && who.role === "manager" && who.emp ? isAuditorRole(who.emp.role) ? "hq:2" : "hq:1" : "";
const isExpAuthor = (x, who)=>String(x.createdEmp || "") ? String(x.createdEmp) === String(who.id) : String(x.createdBy || "") === String(who.name || "");
const myApprKeys = (who)=>who.role === "admin" ? [
    "hq:1",
    "hq:2"
  ] : who.role === "manager" ? Array.from(new Set([
    "mgr:" + who.site,
    sigKeyOf(who)
  ].concat(hqKeyOf(who) ? [
    hqKeyOf(who)
  ] : []))) : [
    sigKeyOf(who)
  ];
async function apprDocs(c, who) {
  const keys = myApprKeys(who);
  return (await c.rows("doc")).filter((d)=>{
    const s = String(d.line || "");
    return keys.some((k)=>s.indexOf('"' + k + '"') >= 0);
  }).sort((a, b)=>String(a.date) < String(b.date) ? 1 : -1).slice(0, 40);
}
// ---------- 역할별 자료 ----------
async function rosterOf(c, site) {
  return (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정" && String(x.site || DEFAULT_SITE) === String(site) && !x.referrer).map((x)=>({
      name: x.name,
      role: x.role,
      team: x.team,
      phone: x.phone,
      work: x.work
    }));
}
// (11/5) 재적 회원 수 (소개로 들어온 일반회원 포함)
async function memberTotalOf(c, site) {
  return (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정" && String(x.site || DEFAULT_SITE) === String(site)).length;
}
// (11/27) 조직도용 회원 구분별 수 (임원 제외, 개인정보 없음)
async function memberTypesOf(c, site) {
  const out = { "특별운영회원": 0, "일반운영회원": 0, "일반회원": 0 };
  (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정" && String(x.site || DEFAULT_SITE) === String(site) && !(OFFICER_RE.test(String(x.role || "")) && !/지부장/.test(String(x.role || "")))).forEach((x)=>{
    const m = String(x.mtype || "");
    if (m === "특별운영회원") out["특별운영회원"]++;
    else if (m === "일반운영회원" || m === "운영회원") out["일반운영회원"]++;
    else out["일반회원"]++; // (11/27) 특별회원 폐지: 남아 있는 특별회원은 일반회원으로 셈
  });
  return out;
}
// (11/6) 임원별 소개 회원 현황 (임원 화면용: 이름·가입일만, 연락처 없음)
async function refStatsOf(c) {
  const emps = await c.rows("emp");
  const live = (x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정";
  return emps.filter((o)=>live(o) && OFFICER_RE.test(String(o.role || ""))).map((o)=>({
      id: o.id,
      name: o.name,
      role: o.role || "",
      members: emps.filter((x)=>live(x) && String(x.referrer || "") === String(o.id)).map((x)=>({
          name: x.name,
          joinDate: x.joinDate || x.applyDate || ""
        }))
    })).sort((a, b)=>b.members.length - a.members.length || String(a.name).localeCompare(String(b.name), "ko"));
}
async function supplyTemplate(c, site) {
  const last = (await c.rows("doc")).filter((d)=>String(d.site) === String(site) && d.doctype === "보급품요청").sort((a, b)=>String(a.date) < String(b.date) ? 1 : -1)[0];
  if (last && last.body) return String(last.body);
  return "1) \n2) \n3) \n\n받을 곳: ";
}
async function mgrPosts(c, who) {
  const key = "mgr:" + who.site, reads = await c.reads();
  return (await c.notices()).filter((n)=>String(n.authorKey || "") === key).map((n)=>({
      id: n.id,
      date: n.date,
      title: n.title,
      body: n.body,
      target: n.target,
      reads: reads.filter((r)=>r.noticeId === n.id).map((r)=>r.name)
    }));
}
async function apkInfo(c) {
  return await c.getJson("APK_FILE", null);
}
// 하루 중 처음 자료를 읽을 때 한 시간에 한 번: 입사예정→재직, 퇴사예정→퇴사, 빈 건물값 채우기
async function maintIfDue(c) {
  try {
    const last = Number(await c.get("MAINT_AT") || 0);
    if (Date.now() - last < 3600000) return;
    await c.set("MAINT_AT", String(Date.now()));
    const t = today();
    for (const e of (await c.rows("emp"))){
      let ch = false;
      const o = {
        ...e
      };
      if (String(o.site || "").trim() === "") {
        o.site = DEFAULT_SITE;
        ch = true;
      }
      let st = String(o.status || "").trim();
      const join = String(o.joinDate || "").slice(0, 10), plan = String(o.leavePlan || "").slice(0, 10);
      if (st === "입사예정" && join && join <= t) {
        o.status = "재직";
        st = "재직";
        ch = true;
      }
      if (st !== "퇴사" && st !== "입사예정" && plan && plan <= t) {
        o.status = "퇴사";
        if (!String(o.leaveDate || "")) o.leaveDate = plan;
        o.leavePlan = "";
        ch = true;
      }
      if (ch) await c.put("emp", o);
    }
    for (const x of (await c.rows("exp"))){
      if (String(x.site || "").trim() === "") await c.put("exp", {
        ...x,
        site: DEFAULT_SITE
      });
    }
  } catch (_e) {}
}
// ---------- (11/5) 공용 자료실 ----------
const LIB_CATS = [
  "협회 기본 서류",
  "회의 기록",
  "가입·회원 서식",
  "재정",
  "대외 활동·정책",
  "교육·민간자격",
  "사업 계획"
];
async function libAll(c) {
  const v = await c.getJson("LIBRARY", []);
  const list = Array.isArray(v) ? v : [];
  // (11/10) 자료 한 건에 파일 여러 개: files 배열. 옛 자료(name/url/fileId 한 벌)는 읽을 때 files 한 칸으로 맞춤.
  for (const x of list) {
    if (!Array.isArray(x.files)) x.files = x.url ? [ { id: x.fileId || "", name: x.name || "", url: x.url, type: x.type || "" } ] : [];
    libSyncLegacy(x);
  }
  return list;
}
// files[0]을 옛 필드(name/url/fileId/type)에도 복사해 옛 화면과 호환
function libSyncLegacy(x) {
  const f = (x.files || [])[0];
  x.name = f ? f.name : ""; x.url = f ? f.url : ""; x.fileId = f ? f.id : ""; x.type = f ? f.type : "";
}
async function libFor(c, who) {
  // (11/9) 공개 범위 3단계: all(전체) / special(특별회원 이상) / officer(임원만)
  const officer = who.role === "admin" || who.role === "manager";
  const special = officer || !!(who.emp && String(who.emp.mtype || "") === "특별회원");
  return (await libAll(c)).filter((x)=>{
    const sc = String(x.scope || "all");
    return sc === "all" || (sc === "special" && special) || (sc === "officer" && officer);
  });
}
async function dataFor(c, who) {
  // 필요한 표를 동시에 미리 읽어 둠 (아래에서는 기억해 둔 값을 씀)
  await Promise.all([
    c.settings(),
    c.rows("emp"),
    c.rows("doc"),
    c.notices(),
    c.reads(),
    c.sigIndex(),
    who.role === "staff" ? c.pay() : Promise.resolve(null),
    who.role !== "staff" ? c.rows("exp") : Promise.resolve(null),
    who.role === "admin" ? c.pay() : Promise.resolve(null)
  ]);
  const cfg = await c.cfg();
  if (who.role === "admin") {
    await maintIfDue(c);
    const reads = await c.reads();
    const pins = await c.mgrPins();
    return {
      ok: true,
      expenses: await c.rows("exp"),
      docs: await c.rows("doc"),
      employees: await c.rows("emp"),
      empForms: {
        slots: FORM_SLOTS,
        files: await c.getJson("EMP_FORMS2", {})
      },
      pest: await c.getJson("PEST", {}),
      pestLast: await c.get("PEST_LAST") || "",
      role1: cfg.role1,
      role2: cfg.role2,
      apk: await apkInfo(c),
      role: "admin",
      name: "관리자",
      notices: (await c.notices()).map((n)=>({
          ...n,
          reads: reads.filter((r)=>r.noticeId === n.id).map((r)=>r.name)
        })),
      mgrSites: Object.keys(pins),
      siteDocs: await c.getJson("SITE_DOCS", null),
      mySigs: await mySigs(c, who),
      paySummary: await paySummary(c),
      library: await libFor(c, who)
    };
  }
  if (who.role === "manager") {
    const own = (x)=>String(x.site) === String(who.site) && String(x.createdRole) === "manager";
    // (11/18) 지출은 사무국(관리자)이 올린 것도 임원·감사가 보고 결재할 수 있게 함
    const ownExp = (x)=>String(x.site) === String(who.site) && (String(x.createdRole) === "manager" || String(x.createdRole) === "admin");
    return {
      ok: true,
      role: "manager",
      name: who.name,
      site: who.site,
      role1: cfg.role1,
      role2: cfg.role2,
      expenses: (await c.rows("exp")).filter(ownExp),
      docs: (await c.rows("doc")).filter(own),
      notices: await myNotices(c, who),
      roster: await rosterOf(c, who.site),
      memberTotal: await memberTotalOf(c, who.site),
      memberTypes: await memberTypesOf(c, who.site),
      supplyTemplate: await supplyTemplate(c, who.site),
      meId: who.emp ? who.id : "",
      meRole: who.emp ? String(who.emp.role || "") : "",
      apprKeys: myApprKeys(who),
      employees: who.emp ? (await c.rows("emp")).filter((x)=>String(x.referrer || "") === String(who.id) && String(x.status) !== "퇴사") : [],
      refStats: who.emp ? await refStatsOf(c) : [],
      myPosts: await mgrPosts(c, who),
      mySigs: await mySigs(c, who),
      approvers: await superiorsOf(c, sigKeyOf(who)),
      apprDocs: await apprDocs(c, who),
      library: await libFor(c, who)
    };
  }
  const me = who.emp;
  // (12/10) 차량 운영회원(외부 업체)에게는 협회 내부 자료를 내려주지 않는다: 조직도에 필요한 것만 보냄
  if (/운영회원/.test(String(me.mtype || ""))) return {
    ok: true,
    role: "staff",
    name: me.name,
    site: who.site,
    me: { id: me.id, name: me.name, role: "", team: "", work: "", phone: "", joinDate: "", status: me.status, leavePlan: "", site: who.site, resignDocs: [], oper: true },
    notices: [],
    roster: await rosterOf(c, who.site),
    memberTotal: await memberTotalOf(c, who.site),
    memberTypes: await memberTypesOf(c, who.site),
    payslips: [],
    mySigs: {},
    myDocs: [],
    approvers: [],
    apprDocs: [],
    library: []
  };
  return {
    ok: true,
    role: "staff",
    name: me.name,
    site: who.site,
    me: {
      id: me.id,
      name: me.name,
      role: me.role,
      team: me.team,
      work: me.work,
      phone: me.phone,
      joinDate: me.joinDate,
      status: me.status,
      leavePlan: me.leavePlan,
      site: who.site,
      resignDocs: (me.attachments || []).filter((a)=>/사직/.test(String(a.name || ""))).map((a)=>({
          name: a.name
        }))
    },
    notices: await myNotices(c, who),
    roster: await rosterOf(c, who.site),
    memberTotal: await memberTotalOf(c, who.site),
    memberTypes: await memberTypesOf(c, who.site),
    payslips: await myPayslips(c, me.id),
    mySigs: await mySigs(c, who),
    myDocs: (await c.rows("doc")).filter((x)=>String(x.createdKey) === "emp:" + me.id).sort((a, b)=>String(a.date) < String(b.date) ? 1 : -1),
    approvers: await superiorsOf(c, "emp:" + me.id),
    apprDocs: await apprDocs(c, who),
    library: await libFor(c, who)
  };
}
async function notifyFor(c, who) {
  if (who.role === "admin") {
    const items = [];
    (await c.rows("exp")).concat(await c.rows("doc")).forEach((x)=>{
      if (String(x.cur || "").indexOf("hq:") === 0) {
        items.push({
          id: "a:" + x.id + ":" + lineOf(x.line).length,
          title: "📝 기안 결재 요청",
          body: String(x.title || "기안서")
        });
        return;
      }
      if (!x.line && (String(x.createdRole) === "manager" || String(x.createdRole) === "staff") && !x.role1By && !x.role2By) {
        items.push({
          id: "m:" + x.id,
          title: String(x.createdRole) === "staff" ? "회원 기안 결재 요청" : "임원 결재 요청",
          body: String(x.title || x.items || x.doctype || "새 문서")
        });
      }
    });
    return items.slice(-20);
  }
  const its = (await myNotices(c, who)).filter((n)=>!n.read).map((n)=>({
      id: "n:" + n.id,
      title: "📢 " + n.title,
      body: String(n.body || "").slice(0, 80)
    }));
  const myk = sigKeyOf(who);
  const myks = myApprKeys(who);
  if (who.role === "manager" && who.emp) {
    const k = isAuditorRole(who.emp.role) ? 2 : 1;
    (await c.rows("exp")).forEach((x)=>{
      if (String(x.site) !== String(who.site) || (String(x.createdRole) !== "manager" && String(x.createdRole) !== "admin")) return;
      if (x["role" + k + "By"] || isExpAuthor(x, who)) return;
      its.push({
        id: "x:" + x.id + ":" + k,
        title: "💳 결재할 지출이 있습니다",
        body: String(x.title || x.items || x.vendor || "지출") + " " + (Number(x.amount) || 0).toLocaleString("ko-KR") + "원"
      });
    });
  }
  (await apprDocs(c, who)).forEach((d)=>{
    if (myks.indexOf(String(d.cur)) >= 0 && !(String(d.cur).indexOf("hq:") === 0 && String(d.createdKey || "") === myk)) its.push({
      id: "a:" + d.id + ":" + lineOf(d.line).length,
      title: "📝 결재할 기안서가 있습니다",
      body: String(d.title || "")
    });
  });
  (await c.rows("doc")).forEach((d)=>{
    if (String(d.createdKey) === myk && /결재 완료|반려/.test(String(d.status))) {
      its.push({
        id: "r:" + d.id + ":" + d.status,
        title: String(d.status) === "반려" ? "↩️ 기안서가 반려되었습니다" : "✅ 기안서 결재가 끝났습니다",
        body: String(d.title || "")
      });
    }
  });
  if (who.role === "staff") {
    (await myPayslips(c, who.id)).slice(0, 2).forEach((p)=>its.push({
        id: "p:" + p.month,
        title: "💰 " + Number(p.month.slice(5)) + "월 급여명세서가 도착했습니다",
        body: "회원 앱에서 확인해 주세요."
      }));
  }
  return its;
}
function statusOf(o) {
  return o.role1By && o.role2By ? "승인완료" : o.role1By || o.role2By ? "진행중" : "";
}
// ---------- (11/3) 영수증 사진 읽기 : 서버의 AI 키로 (화면에서 키를 넣을 필요 없음) ----------
// ---------- (11/5) 회원가입신청서 사진 읽기 : 손글씨 → 입력칸 (서버의 AI 키 사용) ----------
async function formRead(body) {
  const key = Deno.env.get("ANTHROPIC_API_KEY") || "";
  if (!key) return {
    ok: false,
    nokey: true,
    error: "서버에 AI 키(ANTHROPIC_API_KEY)가 아직 없어 글자를 자동으로 읽을 수 없어요. 직접 입력해 주세요."
  };
  const b64 = String(body.image || "").replace(/^data:[^,]*,/, "");
  if (!b64) return {
    ok: false,
    error: "사진이 없어요."
  };
  if (b64.length > 7000000) return {
    ok: false,
    error: "사진이 너무 커요 (5MB 이하)."
  };
  let mt = String(body.type || "image/jpeg");
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mt)) mt = "image/jpeg";
  const model = Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-5-5";
  const prompt = "이 사진은 한국반려동물이동장례협회 '회원가입신청서'를 손으로 작성한 것입니다. 손글씨와 체크 표시를 읽어 아래 JSON 하나만, 설명 없이 응답하세요.\n" + '{"name":"성명","birth":"생년월일 숫자 6자리(YYMMDD)","gender":"남|여|","phone":"010-0000-0000 형식","email":"이메일","addr":"주소","job":"직업·소속","pet":"없음|있음","petd":"반려동물 종류·마릿수","path":"가입 경로(회원 소개/공청회·행사/홈페이지/기타)","referrer":"소개자 이름","mtype":"일반회원|특별회원|임원(후보)","privacy":true,"rules":true,"notice":true,"date":"신청일 YYYY-MM-DD","unsure":["읽기 애매한 항목의 키"]}\n' + "규칙: 빈칸이거나 체크가 없으면 빈 문자열(체크 항목은 false). 연도는 '20 26'처럼 나뉘어 있어도 2026으로. 이메일·전화번호의 숫자와 영문은 한 글자씩 신중히 읽고, 애매하면 가장 그럴듯한 값을 넣되 그 키를 unsure에 넣으세요. 회원 구분은 ✓ 표시된 칸 하나.";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model,
        max_tokens: 800,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: mt,
                  data: b64
                }
              },
              {
                type: "text",
                text: prompt
              }
            ]
          }
        ]
      })
    });
    const j = await r.json();
    if (j.error) return {
      ok: false,
      error: "AI 오류: " + (j.error.message || "")
    };
    const text = (j.content || []).filter((x)=>x.type === "text").map((x)=>x.text).join("\n");
    const s0 = text.indexOf("{"), e0 = text.lastIndexOf("}");
    if (s0 < 0 || e0 < 0) return {
      ok: false,
      error: "신청서 글자를 읽지 못했어요. 직접 입력해 주세요."
    };
    const p = JSON.parse(text.slice(s0, e0 + 1));
    const str = (v)=>v == null ? "" : String(v).trim();
    const birth = str(p.birth).replace(/\D/g, "").slice(0, 6);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(p.date)) ? str(p.date) : "";
    return {
      ok: true,
      form: {
        name: str(p.name).replace(/\s+/g, ""),
        birth,
        gender: /^(남|여)$/.test(str(p.gender)) ? str(p.gender) : "",
        phone: str(p.phone),
        email: str(p.email).replace(/\s+/g, ""),
        addr: str(p.addr),
        job: str(p.job),
        pet: str(p.pet) === "있음" ? "있음" : str(p.pet) === "없음" ? "없음" : "",
        petd: str(p.petd),
        path: str(p.path),
        referrer: str(p.referrer),
        mtype: /^(일반회원|특별회원|임원\(후보\))$/.test(str(p.mtype)) ? str(p.mtype) : "",
        privacy: p.privacy === true,
        rules: p.rules === true,
        notice: p.notice === true,
        date,
        unsure: Array.isArray(p.unsure) ? p.unsure.map(String).slice(0, 20) : []
      }
    };
  } catch (e) {
    return {
      ok: false,
      error: "AI 연결 실패: " + String(e?.message || e)
    };
  }
}
async function receiptRead(body) {
  const key = Deno.env.get("ANTHROPIC_API_KEY") || "";
  if (!key) return {
    ok: false,
    error: "서버에 AI 키가 아직 없어요. 직접 입력해 주세요."
  };
  const b64 = String(body.image || "").replace(/^data:[^,]*,/, "");
  if (!b64) return {
    ok: false,
    error: "사진이 없어요."
  };
  if (b64.length > 7000000) return {
    ok: false,
    error: "사진이 너무 커요 (5MB 이하)."
  };
  let mt = String(body.type || "image/jpeg");
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mt)) mt = "image/jpeg";
  const model = Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-5-5";
  const prompt = "다음 영수증/구매내역 이미지에서 지출 정보를 추출하세요. 반드시 아래 JSON 형식으로만, 설명 없이 JSON 하나만 응답:\n" + '{"date":"YYYY-MM-DD","vendor":"구매처","items":"품목 요약","amount":정수금액,"supply":정수공급가액,"vat":정수부가세,"category":"소모품비|복리후생비|교육훈련비|미화용품비|회식비|수선비|기타","memo":""}\n' + "amount는 총결제금액. 영수증에 공급가액·부가세가 따로 있으면 그대로, 없으면 supply=amount/1.1 반올림, vat=amount-supply. date 못 찾으면 빈 문자열. 커피믹스·간식·쌀은 복리후생비, 청소·미화용품은 미화용품비, A4용지·문구는 소모품비, 수리·부품은 수선비.";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model,
        max_tokens: 600,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: mt,
                  data: b64
                }
              },
              {
                type: "text",
                text: prompt
              }
            ]
          }
        ]
      })
    });
    const j = await r.json();
    if (j.error) return {
      ok: false,
      error: "AI 오류: " + (j.error.message || "")
    };
    const text = (j.content || []).filter((x)=>x.type === "text").map((x)=>x.text).join("\n");
    const s0 = text.indexOf("{"), e0 = text.lastIndexOf("}");
    if (s0 < 0 || e0 < 0) return {
      ok: false,
      error: "영수증 내용을 읽지 못했어요. 직접 입력해 주세요."
    };
    const p = JSON.parse(text.slice(s0, e0 + 1));
    const n = (v)=>{
      const x = parseInt(String(v == null ? "" : v).replace(/[^0-9-]/g, ""), 10);
      return isNaN(x) ? 0 : x;
    };
    const amount = n(p.amount);
    let supply = n(p.supply), vat = n(p.vat);
    if (amount && (!supply || supply + vat !== amount)) {
      supply = Math.round(amount / 1.1);
      vat = amount - supply;
    }
    return {
      ok: true,
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || "")) ? p.date : "",
      vendor: String(p.vendor || ""),
      items: String(p.items || ""),
      amount,
      supply,
      vat,
      category: String(p.category || "기타"),
      memo: String(p.memo || "")
    };
  } catch (e) {
    return {
      ok: false,
      error: "AI 연결 실패: " + String(e?.message || e)
    };
  }
}
// ---------- GET ----------
async function handleGet(c, p) {
  if (p.get("f")) return await serveFile(c, String(p.get("f")), String(p.get("s") || ""), p.get("dl") === "1");
  const api = p.get("api") || "";
  const adminSet = async ()=>!!await c.get("ADMIN_PIN");
  if (api === "auth" || api === "boot") {
    const o = {
      ok: api === "auth",
      auth: true,
      adminSet: await adminSet(),
      testMode: await c.testMode()
    };
    if (api === "boot") {
      const who = await c.readTk(p.get("tk"));
      if (who) {
        o.lite = true;
        o.tk = String(p.get("tk") || "");
        o.role = who.role;
        o.name = who.name || (who.role === "admin" ? "관리자" : "");
        o.site = who.site || "";
      }
    }
    return json(o);
  }
  if (api === "data") {
    const who = await c.readTk(p.get("tk"));
    if (!who) return json({
      ok: false,
      auth: true,
      adminSet: await adminSet(),
      testMode: await c.testMode(),
      error: "로그인이 필요합니다"
    });
    return json(await dataFor(c, who));
  }
  if (api === "notify") {
    const who = await c.readTk(p.get("tk"));
    if (!who) return json({
      ok: false,
      auth: true
    });
    return json({
      ok: true,
      items: await notifyFor(c, who)
    });
  }
  if (api === "approve") {
    const cfg = await c.cfg();
    const role = String(p.get("role")) === "2" ? 2 : 1, siteName = String(p.get("site") || ""), token = String(p.get("t") || "");
    const valid = token === await c.tokenFor(String(role), siteName);
    if (!valid) return json({
      ok: false,
      valid: false,
      error: "유효하지 않은 결재 링크입니다. 링크를 다시 확인해 주세요."
    });
    const atts = (x)=>(x.attachments || []).map((a)=>({
          name: a.name,
          url: a.url
        }));
    const items = (await c.rows("exp")).filter((x)=>String(x.site) === siteName).map((x)=>({
        id: x.id,
        date: x.date,
        category: x.category,
        vendor: x.vendor,
        items: x.items,
        amount: x.amount,
        title: x.title,
        lines: x.lines || [],
        purpose: x.purpose,
        reference: x.reference,
        createdBy: x.createdBy,
        evidence: x.evidence,
        payment: x.payment,
        supply: x.supply,
        vat: x.vat,
        bizno: x.bizno,
        mineBy: role === 1 ? x.role1By : x.role2By,
        otherBy: role === 1 ? x.role2By : x.role1By,
        status: x.status,
        atts: atts(x)
      }));
    const docs = (await c.rows("doc")).filter((x)=>String(x.site) === siteName).map((x)=>({
        id: x.id,
        date: x.date,
        doctype: x.doctype,
        title: x.title,
        body: x.body,
        createdBy: x.createdBy,
        mineBy: role === 1 ? x.role1By : x.role2By,
        otherBy: role === 1 ? x.role2By : x.role1By,
        status: x.status,
        atts: atts(x)
      }));
    return json({
      ok: true,
      valid: true,
      role,
      site: siteName,
      roleName: role === 1 ? cfg.role1 : cfg.role2,
      otherName: role === 1 ? cfg.role2 : cfg.role1,
      items,
      docs
    });
  }
  if (api === "view") {
    const kind = p.get("kind") === "doc" ? "doc" : "exp";
    const o = await c.find(kind, p.get("id") || "");
    if (!o) return json({
      ok: false,
      error: "해당 결의서를 찾을 수 없습니다. 링크를 다시 확인해 주세요."
    });
    const cfg = await c.cfg();
    return json({
      ok: true,
      kind,
      role1: cfg.role1,
      role2: cfg.role2,
      item: o
    });
  }
  // (11/9) 홈페이지용 공개 통계: 회원 수만 (개인정보 없음)
  if (api === "stats") {
    const live = (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정");
    return json({
      ok: true,
      members: live.length,
      officers: live.filter((x)=>OFFICER_RE.test(String(x.role || ""))).length,
      at: today()
    });
  }
  if (api === "install") {
    const info = await apkInfo(c);
    if (!info || !info.id) return json({
      ok: true,
      apk: null
    });
    return json({
      ok: true,
      apk: {
        name: info.name,
        at: info.at,
        url: await fileUrl(c, String(info.id)) + "&dl=1"
      }
    });
  }
  if (api === "forms") return json({
    ok: true,
    slots: FORM_SLOTS,
    files: await c.getJson("EMP_FORMS2", {})
  });
  return json({
    ok: true,
    service: "kmpfa",
    time: new Date().toISOString()
  });
}
// ---------- POST ----------
async function handlePost(c, body) {
  const a = String(body.action || "");
  const who = await c.readTk(body.tk);
  if (!PUBLIC_ACTIONS[a]) {
    if (!who) return {
      ok: false,
      auth: true,
      error: "로그인이 필요합니다. 다시 로그인해 주세요."
    };
    if (who.role === "staff" && !STAFF_ACTIONS[a]) return {
      ok: false,
      error: "권한이 없습니다."
    };
    if (who.role === "manager" && !MANAGER_ACTIONS[a]) return {
      ok: false,
      error: "권한이 없습니다."
    };
  }
  const W = who;
  const isMgr = !!who && who.role === "manager";
  const mgrOwn = (row)=>String(row.site) === String(W.site) && String(row.createdRole) === "manager" && !row.role1By && !row.role2By;
  const TEST = await c.testMode();
  // (12/9) 이동장례 콜 연결
  if (CALL_PUBLIC[a] || CALL_MEMBER[a] || CALL_OFFICE[a]) return await handleCall(c, a, body, W);
  // (12/16) 펫동행 고정식 예약
  if (PDH_PUBLIC[a] || PDH_OFFICE[a]) return await handlePdh(c, a, body, W);
  // ============ (11/9) 홈페이지 일반회원 가입 신청 (로그인 없이) ============
  if (a === "join") {
    const f = body.form || {};
    const str = (v, n)=>String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
    if (str(f.website, 50)) return { ok: true, joined: true }; // 봇용 숨은 칸
    const ip = String(body._ip || "").replace(/[^0-9a-fA-F.:]/g, "").slice(0, 45) || "none";
    const jk = "join_" + ip;
    if (await failCheck(jk)) return {
      ok: false,
      error: "같은 곳에서 가입 신청이 너무 많습니다. 10분 뒤 다시 시도해 주세요."
    };
    // (11/9) 카카오 로그인 필수 — 본인 확인 없이 받은 가입은 거절
    const au = await authUserOf(body.sbtk);
    if (!au) return { ok: false, auth: true, error: "카카오 로그인이 확인되지 않았습니다. 다시 카카오로 로그인해 주세요." };
    const linked = (await c.rows("emp")).filter((x)=>String(x.authUid || "") === au.uid && String(x.status) !== "퇴사");
    if (linked.length) return { ok: true, joined: true, dup: true, name: linked[0].name };
    const name = (str(f.name, 20) || au.name).replace(/\s+/g, " "); // 실명은 본인 입력 우선(카카오 닉네임은 참고용)
    const digits = au.phone && au.phone.length >= 10 ? au.phone : String(f.phone || "").replace(/\D/g, "");
    const phone = digits.length === 11 ? digits.replace(/(\d{3})(\d{4})(\d{4})/, "$1-$2-$3") : digits.length === 10 ? digits.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3") : "";
    const email = au.email || str(f.email, 80);
    const consent = f.consent || {};
    if (name.length < 2) return { ok: false, error: "성명을 입력해 주세요." };
    if (!phone || !/^01/.test(digits)) return { ok: false, error: "휴대전화 번호를 숫자 10~11자리로 입력해 주세요." };
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "이메일 형식을 확인해 주세요." };
    if (consent.privacy !== true || consent.rules !== true) return { ok: false, error: "개인정보 수집·이용과 회칙 준수에 동의해야 가입할 수 있습니다." };
    await failAdd(jk);
    const same = (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && last4(x.phone) === last4(phone) && String(x.phone || "").replace(/\D/g, "") === digits);
    if (same.length) return { ok: true, joined: true, dup: true };
    const petv = str(f.pet, 10) === "있음" ? ("있음 " + str(f.petd, 60)).trim() : "없음";
    const d = today();
    const eid = Date.now().toString(36) + rid(5);
    const em = {
      id: eid, name, role: "회원", team: "", work: "", gender: /^(남|여)$/.test(str(f.gender, 2)) ? str(f.gender, 2) : "",
      phone, joinDate: d, leaveDate: "", status: "재직", certs: "", base: 0, allow: 0, ot: 0, paySum: 0, annual: 0, sev: 0, total: 0,
      memo: str(f.mtype, 10) === "특별회원" ? ("홈페이지에서 직접 가입 신청 · 특별회원 신청(연납 30만) · 입금 확인 대기" + (str(f.fee && f.fee.depositor, 20) ? " · 입금자 " + str(f.fee.depositor, 20) : "")) : f.oper === true ? "홈페이지에서 운영회원 가입 신청 (서류 제출 전)" : "홈페이지에서 직접 가입 신청", site: DEFAULT_SITE, birth: "", deps: "", attachments: [], leavePlan: "",
      email, addr: str(f.addr, 120), job: str(f.job, 60), pet: petv,
      mtype: /^(일반회원|특별회원)$/.test(str(f.mtype, 10)) ? str(f.mtype, 10) : "일반회원",
      fee: f.fee && typeof f.fee === "object" ? { plan: str(f.fee.plan, 10) || "연납", amount: Number(f.fee.amount) || 300000, depositor: str(f.fee.depositor, 20), paid: false, appliedAt: d } : null,
      consent: { privacy: true, rules: true, notice: consent.notice === true },
      referrer: "natural", refName: "자연 유입", applyDate: d, src: "web",
      authUid: au.uid, authProvider: "kakao", authEmail: au.email, authNick: au.nick,
      verified: { kakao: true, email: !!(au.email && au.emailVerified), phone: !!(au.phone && au.phone.length >= 10), name: false }
    };
    must(await sb.from("employees").insert({ id: eid, data: em }));
    return { ok: true, joined: true, name };
  }
  // ============ (11/9) 기존 회원이 카카오 계정을 처음 연결할 때: 카카오 로그인 + 이름 + 휴대폰 뒷 4자리 ============
  if (a === "linkKakao") {
    const au = await authUserOf(body.sbtk);
    if (!au) return { ok: false, auth: true, error: "카카오 로그인이 확인되지 않았습니다. 다시 카카오로 로그인해 주세요." };
    const lk = "link_" + au.uid;
    if (await failCheck(lk)) return { ok: false, error: "여러 번 틀려서 10분간 잠겼습니다. 잠시 후 다시 시도해 주세요." };
    const nm = normName(body.name), pw = String(body.pw || "").replace(/\D/g, "");
    if (!nm || pw.length !== 4) return { ok: false, error: "이름과 휴대폰 번호 뒷자리 4자리를 입력해 주세요." };
    const emps = await c.rows("emp");
    if (emps.some((x)=>String(x.authUid || "") === au.uid && String(x.status) !== "퇴사")) return { ok: false, error: "이 카카오 계정은 이미 다른 회원과 연결되어 있습니다." };
    const hit = emps.filter((x)=>normName(x.name) === nm && String(x.status) !== "퇴사" && last4(x.phone) === pw)[0];
    if (!hit) { await failAdd(lk); return { ok: false, error: "이름 또는 휴대폰 번호 뒷자리가 맞지 않습니다. 회원 명부에 등록된 이름과 번호여야 해요." }; }
    if (hit.authUid && String(hit.authUid) !== au.uid) return { ok: false, error: "이 회원은 이미 다른 카카오 계정과 연결되어 있습니다. 사무국에 문의해 주세요." };
    await failClear(lk);
    const upd = { ...hit, authUid: au.uid, authProvider: "kakao", authEmail: au.email, authNick: au.nick, authLinkedAt: today() };
    must(await sb.from("employees").update({ data: upd }).eq("id", hit.id));
    const role = OFFICER_RE.test(String(hit.role || "")) ? "manager" : "staff";
    return { ok: true, tk: await c.makeTk(role, hit.id), role, name: hit.name, site: String(hit.site || DEFAULT_SITE), linked: true };
  }
  // ============ 로그인 ============
  if (a === "login") {
    const mode = String(body.mode || "");
    // (11/9) 카카오 로그인: 연결된 회원이면 직책에 따라 임원/일반회원 토큰. 연결이 없으면 link:true 로 알려 연결 화면을 띄움.
    if (mode === "kakao") {
      const au = await authUserOf(body.sbtk);
      if (!au) return { ok: false, auth: true, error: "카카오 로그인이 확인되지 않았습니다. 다시 카카오로 로그인해 주세요." };
      const hit = (await c.rows("emp")).filter((x)=>String(x.authUid || "") === au.uid && String(x.status) !== "퇴사")[0];
      if (!hit) return { ok: false, link: true, error: "이 카카오 계정과 연결된 회원이 아직 없습니다.", nick: au.nick, name: au.name };
      const role = OFFICER_RE.test(String(hit.role || "")) ? "manager" : "staff";
      return { ok: true, tk: await c.makeTk(role, hit.id), role, name: hit.name, site: String(hit.site || DEFAULT_SITE) };
    }
    if (mode === "staff") {
      // (10/27) 비밀번호 = 직원 명부 휴대폰 번호 뒷자리 4자리 (pw). 예전 화면(birth)도 당분간 받아 줌.
      const nm = normName(body.name), bd = String(body.birth || "").replace(/\D/g, ""), pw = String(body.pw || "").replace(/\D/g, "");
      const fk = "staff_" + nm;
      if (await failCheck(fk)) return {
        ok: false,
        error: "여러 번 틀려서 10분간 잠겼습니다. 잠시 후 다시 시도해 주세요."
      };
      const same = (await c.rows("emp")).filter((x)=>normName(x.name) === nm && String(x.status) !== "퇴사");
      if (TEST && same.length) {
        const t0 = same.filter((x)=>pw && last4(x.phone) === pw)[0] || same[0];
        return {
          ok: true,
          tk: await c.makeTk("staff", t0.id),
          role: "staff",
          name: t0.name
        };
      }
      const hitE = pw ? same.filter((x)=>last4(x.phone).length === 4 && last4(x.phone) === pw)[0] : same.filter((x)=>bd && String(x.birth) === bd)[0];
      if (!hitE) {
        await failAdd(fk);
        return {
          ok: false,
          error: pw ? "이름 또는 휴대폰 번호 뒷자리가 맞지 않습니다. (회원 명부에 휴대폰 번호가 등록되어 있어야 해요)" : "이름 또는 생년월일이 맞지 않습니다."
        };
      }
      await failClear(fk);
      return {
        ok: true,
        tk: await c.makeTk("staff", hitE.id),
        role: "staff",
        name: hitE.name
      };
    }
    const pin = String(body.pin || "");
    if (TEST && mode === "admin") return {
      ok: true,
      tk: await c.makeTk("admin", "A"),
      role: "admin",
      name: "관리자"
    };
    if (mode === "manager" && normName(body.name)) {
      // (11/4) 임원 = 이름 + 휴대폰 번호 뒷자리 4자리. 회원 명부에서 직책이 임원(이사·감사·대표·사무국장 등)인 재직자만. 토큰에 본인 id를 담아 임원마다 자기 이름으로 활동.
      const mn = normName(body.name), mpw = String(body.pw || "").replace(/\D/g, ""), mk = "mgr_" + mn;
      if (await failCheck(mk)) return {
        ok: false,
        error: "여러 번 틀려서 10분간 잠겼습니다. 잠시 후 다시 시도해 주세요."
      };
      const ms = (await c.rows("emp")).filter((x)=>normName(x.name) === mn && String(x.status) !== "퇴사" && OFFICER_RE.test(String(x.role || "")));
      const hm = ms.filter((x)=>last4(x.phone).length === 4 && last4(x.phone) === mpw)[0] || (TEST ? ms[0] : null);
      if (!hm) {
        await failAdd(mk);
        return {
          ok: false,
          error: "이름 또는 휴대폰 번호 뒷자리가 맞지 않습니다. (회원 명부에 직책이 이사·감사 등 임원으로 등록되어 있어야 해요)"
        };
      }
      await failClear(mk);
      const msite = String(hm.site || DEFAULT_SITE);
      return {
        ok: true,
        tk: await c.makeTk("manager", hm.id),
        role: "manager",
        name: hm.name,
        site: msite
      };
    }
    if (TEST && mode === "manager") {
      const ts = String(body.site || "") || DEFAULT_SITE;
      return {
        ok: true,
        tk: await c.makeTk("manager", ts),
        role: "manager",
        name: await c.managerName(ts),
        site: ts
      };
    }
    if (mode === "admin") {
      if (await failCheck("admin")) return {
        ok: false,
        error: "여러 번 틀려서 10분간 잠겼습니다."
      };
      const ah = await c.get("ADMIN_PIN");
      if (!ah) return {
        ok: false,
        needSetup: true,
        error: "관리자 비밀번호를 먼저 정해 주세요."
      };
      if (await c.pinHash(pin) !== ah) {
        const n1 = await failAdd("admin");
        return {
          ok: false,
          error: "비밀번호가 틀렸습니다. (" + n1 + "/5)"
        };
      }
      await failClear("admin");
      return {
        ok: true,
        tk: await c.makeTk("admin", "A"),
        role: "admin",
        name: "관리자"
      };
    }
    if (mode === "manager") {
      if (await failCheck("mgr")) return {
        ok: false,
        error: "여러 번 틀려서 10분간 잠겼습니다."
      };
      const pins = await c.mgrPins(), ph = await c.pinHash(pin);
      let site = null;
      Object.keys(pins).forEach((k)=>{
        if (pins[k] === ph) site = k;
      });
      if (!site) {
        const n2 = await failAdd("mgr");
        return {
          ok: false,
          error: "비밀번호가 틀렸습니다. (" + n2 + "/5)"
        };
      }
      await failClear("mgr");
      return {
        ok: true,
        tk: await c.makeTk("manager", site),
        role: "manager",
        name: await c.managerName(site),
        site
      };
    }
    return {
      ok: false,
      error: "bad mode"
    };
  }
  if (a === "adminSetup") {
    if (await c.get("ADMIN_PIN")) return {
      ok: false,
      error: "이미 설정되어 있습니다."
    };
    const np = String(body.pin || "");
    if (!/^\d{4}$/.test(np)) return {
      ok: false,
      error: "숫자 4자리로 정해 주세요."
    };
    await c.set("ADMIN_PIN", await c.pinHash(np));
    return {
      ok: true,
      tk: await c.makeTk("admin", "A"),
      role: "admin",
      name: "관리자"
    };
  }
  if (a === "changeAdminPin") {
    const cp = String(body.pin || "");
    if (!/^\d{4}$/.test(cp)) return {
      ok: false,
      error: "숫자 4자리로 정해 주세요."
    };
    await c.set("ADMIN_PIN", await c.pinHash(cp));
    return {
      ok: true
    };
  }
  if (a === "setMgrPin") {
    const sp = String(body.pin || ""), ss = String(body.site || "");
    if (!ss) return {
      ok: false,
      error: "지부를 선택해 주세요."
    };
    const mp = await c.mgrPins();
    if (sp === "") {
      delete mp[ss];
    } else {
      if (!/^\d{4}$/.test(sp)) return {
        ok: false,
        error: "숫자 4자리로 정해 주세요."
      };
      const hh = await c.pinHash(sp);
      if (hh === await c.get("ADMIN_PIN")) return {
        ok: false,
        error: "관리자 비밀번호와 다르게 정해 주세요."
      };
      for (const k of Object.keys(mp)){
        if (k !== ss && mp[k] === hh) return {
          ok: false,
          error: "다른 지부 임원 비밀번호와 겹칩니다."
        };
      }
      mp[ss] = hh;
    }
    await c.set("MGR_PINS", JSON.stringify(mp));
    return {
      ok: true,
      sites: Object.keys(mp)
    };
  }
  if (a === "logoutAll") {
    const ep = Number(await c.get("TK_EPOCH") || "1") + 1;
    await c.set("TK_EPOCH", String(ep));
    return {
      ok: true,
      tk: await c.makeTk("admin", "A")
    };
  }
  if (a === "setTestMode") {
    await c.set("TEST_MODE", body.on ? "1" : "0");
    return {
      ok: true,
      testMode: !!body.on
    };
  }
  // ============ 자료 옮기기 (관리자 전용 · 구글 시트 자료를 통째로 받아 넣음) ============
  if (a === "importAll") {
    if (W.role !== "admin") return {
      ok: false,
      error: "권한이 없습니다."
    };
    const cnt = {};
    if (body.wipe === true) {
      for (const t of [
        "expenses",
        "docs",
        "employees",
        "notices",
        "signatures",
        "payslips"
      ])must(await sb.from(t).delete().neq("id", ""));
      must(await sb.from("notice_reads").delete().neq("notice_id", ""));
      must(await sb.from("login_fails").delete().neq("key", ""));
    }
    const chunk = async (table, rows)=>{
      for(let i = 0; i < rows.length; i += 200)must(await sb.from(table).upsert(rows.slice(i, i + 200)));
    };
    for (const [key, table] of [
      [
        "expenses",
        "expenses"
      ],
      [
        "docs",
        "docs"
      ],
      [
        "employees",
        "employees"
      ],
      [
        "notices",
        "notices"
      ]
    ]){
      const arr = body[key] || [];
      await chunk(table, arr.filter((x)=>x && x.id).map((x)=>({
          id: String(x.id),
          data: x
        })));
      cnt[key] = arr.length;
    }
    const sigs = body.signatures || [];
    await chunk("signatures", sigs.filter((x)=>x && x.id && x.data).map((x)=>({
        id: String(x.id),
        key: String(x.key || "legacy:" + x.id),
        name: String(x.name || ""),
        data: String(x.data)
      })));
    cnt.signatures = sigs.length;
    const pays = body.payslips || [];
    await chunk("payslips", pays.filter((x)=>x && x.month && x.empId).map((x)=>({
        id: String(x.id || "p" + Date.now().toString(36) + rid(6)),
        month: String(x.month),
        emp_id: String(x.empId),
        name: String(x.name || ""),
        data: x.data || {},
        open_date: String(x.openDate || ""),
        published_at: String(x.publishedAt || "")
      })));
    cnt.payslips = pays.length;
    const st = body.settings || {};
    for (const k of [
      "ROLE1",
      "ROLE2",
      "PEST",
      "PEST_LAST",
      "EMP_FORMS2",
      "SITE_DOCS"
    ]){
      if (st[k] != null && st[k] !== "") {
        await c.set(k, typeof st[k] === "string" ? st[k] : JSON.stringify(st[k]));
        cnt["set:" + k] = 1;
      }
    }
    return {
      ok: true,
      counts: cnt
    };
  }
  // ============ 공지 ============
  if (a === "noticeAdd") {
    const nr = body.record || {};
    if (isMgr) {
      nr.site = W.site;
      nr.author = "임원 " + (W.name || "");
      if (!/^(staff|all|team:.+)$/.test(String(nr.target || ""))) nr.target = "staff";
      if (String(nr.target) === "all") nr.target = "staff";
    }
    const nlinks = await saveAtts(c, "공지/" + (nr.site || DEFAULT_SITE), body.attachments || []);
    const nid = "n" + Date.now().toString(36) + rid(3);
    const nm2 = {
      id: nid,
      date: today(),
      title: String(nr.title || ""),
      body: String(nr.body || ""),
      target: String(nr.target || "all"),
      site: String(nr.site || ""),
      author: String(nr.author || "관리자"),
      createdAt: new Date().toISOString(),
      attachments: nlinks,
      authorKey: W.role === "manager" ? "mgr:" + W.site : sigKeyOf(W)
    };
    must(await sb.from("notices").insert({
      id: nid,
      data: nm2
    }));
    return {
      ok: true,
      id: nid
    };
  }
  if (a === "noticeDelete") {
    const r = must(await sb.from("notices").select("id,data").eq("id", String(body.id)).maybeSingle());
    if (r && isMgr && String((r.data || {}).authorKey) !== "mgr:" + W.site) return {
      ok: false,
      error: "내가 쓴 공지만 지울 수 있습니다."
    };
    if (r) {
      must(await sb.from("notices").delete().eq("id", r.id));
      await sb.from("notice_reads").delete().eq("notice_id", r.id);
    }
    return {
      ok: true
    };
  }
  if (a === "noticeRead") {
    await sb.from("notice_reads").upsert({
      notice_id: String(body.id),
      who: whoKey(W),
      name: W.name || "",
      at: new Date().toISOString()
    }, {
      onConflict: "notice_id,who",
      ignoreDuplicates: true
    });
    return {
      ok: true
    };
  }
  // ============ 기안 결재선: 승인 / 상급자에게 넘기기 / 반려 ============
  if (a === "lineAct") {
    const d = await c.find("doc", body.id);
    if (!d) return {
      ok: false,
      error: "문서를 찾을 수 없습니다."
    };
    const line = lineOf(d.line);
    let cur = String(d.cur || "");
    if (!cur || myApprKeys(W).indexOf(cur) < 0) return {
      ok: false,
      error: "지금 결재할 차례가 아닙니다."
    };
    let ent = null;
    for(let li = line.length - 1; li >= 0; li--){
      if (line[li].key === cur && line[li].st === "wait") {
        ent = line[li];
        break;
      }
    }
    if (!ent) return {
      ok: false,
      error: "결재 정보가 올바르지 않습니다."
    };
    if (W.role === "manager" && String(ent.key).indexOf("hq:") === 0) {
      if (String(d.createdKey || "") === sigKeyOf(W)) return {
        ok: false,
        error: "본인이 올린 기안서는 결재할 수 없습니다."
      };
      if (line.some((x)=>x.st === "ok" && String(x.name || "") === String(W.name || ""))) return {
        ok: false,
        error: "같은 기안서를 두 번 결재할 수 없습니다."
      };
    }
    ent.at = today();
    ent.name = W.role === "admin" ? String(body.name || ent.pos || "") : String(W.name || "");
    let nstat;
    if (String(body.act) === "reject") {
      ent.st = "no";
      ent.comment = String(body.comment || "");
      cur = "";
      nstat = "반려";
    } else {
      ent.st = "ok";
      ent.sig = await c.sigIdFor(W.role === "manager" ? sigKeyOf(W) : sigKeyForApprover(ent.key));
      ent.comment = String(body.comment || "");
      const nx = String(body.next || "");
      if (nx) {
        const used = {};
        line.forEach((x)=>used[x.key] = 1);
        const up = (await superiorsOf(c, ent.key)).filter((s)=>s && s.key === nx && !used[nx])[0];
        if (!up) return {
          ok: false,
          error: "넘길 상급자를 다시 선택해 주세요."
        };
        line.push({
          key: up.key,
          label: up.label,
          pos: up.pos,
          st: "wait"
        });
        cur = up.key;
        nstat = "결재 중";
      } else {
        cur = "";
        nstat = "결재 완료";
      }
    }
    await c.put("doc", {
      ...d,
      line: JSON.stringify(line),
      cur,
      status: nstat
    });
    return {
      ok: true,
      line,
      cur,
      status: nstat
    };
  }
  // ============ 영수증 읽기 (관리자·관리소장) ============
  if (a === "receiptRead") return await receiptRead(body);
  if (a === "formRead") return await formRead(body); // 관리자·임원 (11/6 임원도 자기 회원 등록 때 사용)
  // ============ 시설 자료 · 서명 ============
  if (a === "sigSet") {
    const sd = String(body.data || "");
    if (!/^data:image\/(png|jpeg);base64,/.test(sd)) return {
      ok: false,
      error: "서명 이미지가 올바르지 않습니다."
    };
    if (sd.length > 49000) return {
      ok: false,
      error: "서명 이미지가 너무 큽니다. 다시 찍어 주세요."
    };
    let sk = sigKeyOf(W);
    if (W.role === "admin" && /^(admin|role1|role2)$/.test(String(body.key || ""))) sk = String(body.key);
    const sid = "s" + Date.now().toString(36) + rid(4);
    must(await sb.from("signatures").insert({
      id: sid,
      key: sk,
      name: String(W.name || ""),
      data: sd
    }));
    return {
      ok: true,
      id: sid,
      key: sk
    };
  }
  if (a === "sigGet") {
    const ids = (body.ids || []).slice(0, 40).map(String);
    const out = {};
    if (ids.length) must(await sb.from("signatures").select("id,data").in("id", ids)).forEach((r)=>out[String(r.id)] = String(r.data));
    return {
      ok: true,
      sigs: out
    };
  }
  // ============ 급여명세서 (관리자) ============
  if (a === "payslipUpload") {
    const pm = String(body.month || "");
    if (!/^\d{4}-\d{2}$/.test(pm)) return {
      ok: false,
      error: "귀속 연월이 올바르지 않습니다."
    };
    let pod = String(body.openDate || "");
    if (pod && !/^\d{4}-\d{2}-\d{2}$/.test(pod)) pod = "";
    const byName = {};
    (await c.rows("emp")).forEach((x)=>{
      const k = normName(x.name);
      if (!byName[k] || String(byName[k].status) === "퇴사") byName[k] = x;
    });
    const saved = [], unmatched = [], nowIso = new Date().toISOString(), newRows = [];
    (body.items || []).forEach((it)=>{
      const e = byName[normName(it.name)];
      if (!e) {
        unmatched.push(String(it.name || ""));
        return;
      }
      saved.push(e.name);
      newRows.push({
        id: "p" + Date.now().toString(36) + rid(6),
        month: pm,
        emp_id: String(e.id),
        name: e.name,
        data: it,
        open_date: pod,
        published_at: nowIso
      });
    });
    if (newRows.length) {
      must(await sb.from("payslips").delete().eq("month", pm).in("emp_id", newRows.map((r)=>r.emp_id)));
      must(await sb.from("payslips").insert(newRows));
    }
    return {
      ok: true,
      saved: saved.length,
      unmatched
    };
  }
  if (a === "payslipPdf") {
    if (W.role !== "admin") return {
      ok: false,
      error: "권한이 없습니다."
    };
    const pm = String(body.month || "");
    if (!/^\d{4}-\d{2}$/.test(pm)) return {
      ok: false,
      error: "귀속 연월이 올바르지 않습니다."
    };
    let pod = String(body.openDate || "");
    if (pod && !/^\d{4}-\d{2}-\d{2}$/.test(pod)) pod = "";
    const e = (await c.rows("emp")).filter((x)=>String(x.id) === String(body.empId || ""))[0];
    if (!e) return {
      ok: false,
      error: "회원을 찾을 수 없습니다."
    };
    const b64 = String(body.b64 || "");
    if (b64.indexOf("JVBER") !== 0) return {
      ok: false,
      error: "PDF 파일이 아닙니다."
    };
    if (b64.length > 14000000) return {
      ok: false,
      error: "파일이 너무 큽니다. 10MB 이하로 올려 주세요."
    };
    const old = must(await sb.from("payslips").select("id,data").eq("month", pm).eq("emp_id", String(e.id)));
    for (const o of old){
      const od = o.data || {};
      if (od.pdf && od.pdf.id) await removeFile(od.pdf.id);
    }
    const fl = await saveAtts(c, "급여명세서/" + pm, [
      {
        dataB64: b64,
        type: "application/pdf",
        name: e.name + "_" + pm + "_급여명세서.pdf"
      }
    ]);
    if (!fl.length) return {
      ok: false,
      error: "파일 저장에 실패했습니다."
    };
    if (old.length) must(await sb.from("payslips").delete().eq("month", pm).eq("emp_id", String(e.id)));
    must(await sb.from("payslips").insert({
      id: "p" + Date.now().toString(36) + rid(6),
      month: pm,
      emp_id: String(e.id),
      name: e.name,
      data: {
        name: e.name,
        position: e.role || "",
        pdf: fl[0]
      },
      open_date: pod,
      published_at: new Date().toISOString()
    }));
    return {
      ok: true,
      name: e.name
    };
  }
  if (a === "payslipDelete") {
    const del = must(await sb.from("payslips").delete().eq("month", String(body.month || "")).select("id,data"));
    for (const d of del){
      const dd = d.data || {};
      if (dd.pdf && dd.pdf.id) await removeFile(dd.pdf.id);
    }
    return {
      ok: true,
      removed: del.length
    };
  }
  // ============ 직원: 사직서 제출 ============
  if (a === "resignSubmit") {
    const e = await c.find("emp", W.id);
    if (!e) return {
      ok: false,
      error: "회원 정보를 찾을 수 없습니다."
    };
    const natts = (body.attachments || []).map((x, i)=>({
        ...x,
        name: W.name + "_사직서_" + (i + 1) + "_" + (x.name || "file")
      }));
    const rl = await saveAtts(c, "회원서류/" + (W.site || DEFAULT_SITE), natts);
    const cur = Array.isArray(e.attachments) ? e.attachments : [];
    const o = {
      ...e,
      attachments: cur.concat(rl)
    };
    const lp = String(body.leavePlan || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(lp)) o.leavePlan = lp;
    await c.put("emp", o);
    return {
      ok: true,
      count: rl.length
    };
  }
  // ============ 지출 ============
  if (a === "add") {
    const rec = body.record || {};
    if (isMgr) {
      rec.site = W.site;
      rec.createdBy = W.name || rec.createdBy;
    }
    const links = await saveAtts(c, "지출/" + (rec.site || ""), body.attachments || []);
    const id = String(rec.id || Date.now().toString(36) + rid(5));
    const m = {
      id,
      date: rec.date || "",
      category: rec.category || "",
      vendor: rec.vendor || "",
      items: rec.items || "",
      amount: Number(rec.amount) || 0,
      memo: rec.memo || "",
      attachments: links,
      approvedBy: "",
      approvedAt: "",
      site: rec.site || "",
      createdBy: rec.createdBy || "",
      createdAt: today(),
      role1By: "",
      role1At: "",
      role2By: "",
      role2At: "",
      status: "",
      title: rec.title || "",
      lines: Array.isArray(rec.lines) ? rec.lines : [],
      purpose: rec.purpose || "",
      reference: rec.reference || "",
      evidence: rec.evidence || "",
      payment: rec.payment || "",
      supply: Number(rec.supply) || 0,
      vat: Number(rec.vat) || 0,
      bizno: rec.bizno || "",
      createdRole: isMgr ? "manager" : "admin",
      createdEmp: isMgr && W.emp ? String(W.id) : "",
      sig0: await c.sigIdFor(sigKeyOf(W)),
      sig1: "",
      sig2: ""
    };
    must(await sb.from("expenses").insert({
      id,
      data: m
    }));
    return {
      ok: true,
      id,
      attachments: links
    };
  }
  if (a === "update") {
    const urec = body.record || {};
    const u = await c.find("exp", body.id);
    if (!u) return {
      ok: false,
      error: "not found"
    };
    if (isMgr) {
      if (!mgrOwn(u)) return {
        ok: false,
        error: "이미 결재가 진행된 건은 수정할 수 없습니다."
      };
      urec.site = W.site;
    }
    let ulinks = (body.keepAttachments || []).slice();
    ulinks = ulinks.concat(await saveAtts(c, "지출/" + (urec.site || ""), body.attachments || []));
    await c.put("exp", {
      ...u,
      date: urec.date || "",
      category: urec.category || "",
      vendor: urec.vendor || "",
      items: urec.items || "",
      amount: Number(urec.amount) || 0,
      attachments: ulinks,
      site: urec.site || "",
      title: urec.title || "",
      lines: Array.isArray(urec.lines) ? urec.lines : [],
      purpose: urec.purpose || "",
      reference: urec.reference || "",
      evidence: urec.evidence || "",
      payment: urec.payment || "",
      supply: Number(urec.supply) || 0,
      vat: Number(urec.vat) || 0,
      bizno: urec.bizno || "",
      role1By: "",
      role1At: "",
      role2By: "",
      role2At: "",
      status: "",
      sig1: "",
      sig2: ""
    });
    return {
      ok: true,
      attachments: ulinks
    };
  }
  // ============ (11/14) 임원·감사가 회원앱에서 바로 지출 결재 ============
  if (a === "officerApprove") {
    if (!isMgr || !W.emp) return {
      ok: false,
      error: "임원만 결재할 수 있습니다."
    };
    const h = await c.find("exp", body.id);
    if (!h || String(h.site) !== String(W.site)) return {
      ok: false,
      error: "항목을 찾을 수 없습니다."
    };
    const role = String(body.role) === "2" ? 2 : 1;
    const aud = isAuditorRole(W.emp.role);
    if (role === 2 && !aud) return {
      ok: false,
      error: "감사 승인은 감사만 할 수 있습니다."
    };
    if (role === 1 && aud) return {
      ok: false,
      error: "감사는 감사 승인만 합니다."
    };
    if (isExpAuthor(h, W)) return {
      ok: false,
      error: "본인이 작성한 지출은 결재할 수 없습니다."
    };
    const o = {
      ...h
    };
    const by = String(o["role" + role + "By"] || "");
    if (body.undo) {
      if (by !== String(W.name || "")) return {
        ok: false,
        error: "본인이 한 승인만 취소할 수 있습니다."
      };
      o["role" + role + "By"] = "";
      o["role" + role + "At"] = "";
      o["sig" + role] = "";
    } else {
      if (by) return {
        ok: false,
        error: "이미 " + by + " 님이 승인했습니다."
      };
      o["role" + role + "By"] = String(W.name || "");
      o["role" + role + "At"] = today();
      o["sig" + role] = await c.sigIdFor(sigKeyOf(W));
    }
    o.status = statusOf(o);
    await c.put("exp", o);
    return {
      ok: true,
      status: o.status,
      by: o["role" + role + "By"],
      at: o["role" + role + "At"],
      sig: o["sig" + role] || ""
    };
  }
  // ============ 결재 (지출/문서 공용) ============
  if (a === "approveRole" || a === "unapproveRole") {
    const kind = body.kind === "doc" ? "doc" : "exp";
    const role = String(body.role) === "2" ? 2 : 1;
    const h = await c.find(kind, body.id);
    if (!h) return {
      ok: false,
      error: "not found"
    };
    const o = {
      ...h
    };
    if (a === "approveRole") {
      o["role" + role + "By"] = body.name || "";
      o["role" + role + "At"] = body.at || today();
      o["sig" + role] = await c.sigIdFor("role" + role);
    } else {
      o["role" + role + "By"] = "";
      o["role" + role + "At"] = "";
      o["sig" + role] = "";
    }
    o.status = statusOf(o);
    await c.put(kind, o);
    return a === "approveRole" ? {
      ok: true,
      status: o.status,
      sig: o["sig" + role]
    } : {
      ok: true
    };
  }
  if (a === "delete") {
    const kind = body.kind === "doc" ? "doc" : body.kind === "emp" ? "emp" : "exp";
    const h = await c.find(kind, body.id);
    if (h && isMgr && (kind === "emp" ? !(W.emp && String(h.referrer || "") === String(W.id)) : !mgrOwn(h))) return {
      ok: false,
      error: "삭제할 수 없는 항목입니다."
    };
    if (h) {
      await c.remove(kind, body.id);
      return {
        ok: true
      };
    }
    return {
      ok: false,
      error: "not found"
    };
  }
  // ============ 문서 ============
  if (a === "docAdd") {
    const drec = body.record || {};
    if (isMgr) {
      drec.site = W.site;
      drec.createdBy = W.name || drec.createdBy;
    }
    const isStf = W.role === "staff";
    if (isStf) {
      drec.site = W.site;
      drec.createdBy = W.name;
      drec.doctype = "기안서";
    }
    const dm = {
      date: drec.date || today(),
      doctype: drec.doctype || "기타",
      title: drec.title || "",
      body: drec.body || "",
      attachments: [],
      site: drec.site || "",
      createdBy: drec.createdBy || "",
      createdAt: today(),
      role1By: "",
      role1At: "",
      role2By: "",
      role2At: "",
      status: "",
      createdRole: isMgr ? "manager" : isStf ? "staff" : "admin",
      sig0: await c.sigIdFor(sigKeyOf(W)),
      sig1: "",
      sig2: "",
      createdKey: sigKeyOf(W),
      line: "",
      cur: ""
    };
    if (body.approver && W.role !== "admin") {
      const okA = (await superiorsOf(c, sigKeyOf(W))).filter((s)=>s && s.key === String(body.approver))[0];
      if (!okA) return {
        ok: false,
        error: "결재자를 다시 선택해 주세요."
      };
      dm.line = JSON.stringify([
        {
          key: okA.key,
          label: okA.label,
          pos: okA.pos,
          st: "wait"
        }
      ]);
      dm.cur = okA.key;
      dm.status = "결재 대기";
    } else if (isStf) {
      return {
        ok: false,
        error: "결재자(상급자)를 선택해 주세요."
      };
    }
    const dlinks = await saveAtts(c, "문서/" + (drec.site || ""), body.attachments || []);
    const did = Date.now().toString(36) + rid(5);
    dm.id = did;
    dm.attachments = dlinks;
    must(await sb.from("docs").insert({
      id: did,
      data: dm
    }));
    return {
      ok: true,
      id: did,
      attachments: dlinks,
      sig0: dm.sig0
    };
  }
  if (a === "docUpdate") {
    const direc = body.record || {};
    const d = await c.find("doc", body.id);
    if (!d) return {
      ok: false,
      error: "not found"
    };
    if (isMgr) {
      if (!mgrOwn(d)) return {
        ok: false,
        error: "이미 결재가 진행된 문서는 수정할 수 없습니다."
      };
      direc.site = W.site;
    }
    let dulinks = (body.keepAttachments || []).slice();
    dulinks = dulinks.concat(await saveAtts(c, "문서/" + (direc.site || ""), body.attachments || []));
    await c.put("doc", {
      ...d,
      date: direc.date || "",
      doctype: direc.doctype || "기타",
      title: direc.title || "",
      body: direc.body || "",
      attachments: dulinks,
      site: direc.site || "",
      role1By: "",
      role1At: "",
      role2By: "",
      role2At: "",
      status: "",
      sig1: "",
      sig2: ""
    });
    return {
      ok: true,
      attachments: dulinks
    };
  }
  // ============ 직원 ============
  if (a === "empAdd" || a === "empUpdate") {
    const er = body.record || {};
    // (11/6) 임원은 자기가 소개한 일반회원만 등록·수정 (소개 임원·소속·상태는 서버가 정함)
    if (isMgr) {
      if (!W.emp) return {
        ok: false,
        error: "임원 본인 이름으로 로그인해야 회원을 등록할 수 있습니다."
      };
      if (a === "empUpdate") {
        const mine = await c.find("emp", body.id);
        if (!mine || String(mine.referrer || "") !== String(W.id)) return {
          ok: false,
          error: "내가 등록한 회원만 수정할 수 있습니다."
        };
      }
      Object.assign(er, {
        role: "회원",
        team: "",
        work: "",
        status: "재직",
        certs: "",
        leaveDate: "",
        leavePlan: "",
        deps: "",
        base: 0,
        allow: 0,
        ot: 0,
        annual: 0,
        sev: 0,
        paySum: 0,
        total: 0,
        referrer: W.id,
        refName: W.name || "",
        site: W.site
      });
    }
    [
      "base",
      "allow",
      "ot",
      "annual",
      "sev"
    ].forEach((k)=>er[k] = Number(er[k]) || 0);
    er.paySum = Number(er.paySum) || 0 || er.base + er.allow + er.ot;
    er.total = Number(er.total) || 0 || er.paySum + er.annual + er.sev;
    const ekeep = (body.keepAttachments || []).slice();
    let eatts = ekeep.concat(await saveAtts(c, "회원서류/" + (er.site || ""), body.attachments || []));
    if (a === "empAdd") {
      const eid = Date.now().toString(36) + rid(5);
      const em = {
        id: eid,
        name: er.name || "",
        role: er.role || "",
        team: er.team || "",
        work: er.work || "",
        gender: er.gender || "",
        phone: er.phone || "",
        joinDate: er.joinDate || "",
        leaveDate: er.leaveDate || "",
        status: er.status || "재직",
        certs: er.certs || "",
        base: er.base,
        allow: er.allow,
        ot: er.ot,
        paySum: er.paySum,
        annual: er.annual,
        sev: er.sev,
        total: er.total,
        memo: er.memo || "",
        site: er.site || "",
        birth: er.birth ? String(er.birth).replace(/\D/g, "") : "",
        deps: er.deps || "",
        attachments: eatts,
        leavePlan: er.leavePlan || "",
        email: er.email || "",
        addr: er.addr || "",
        job: er.job || "",
        pet: er.pet || "",
        mtype: er.mtype || "",
        consent: er.consent || null,
        referrer: er.referrer || "",
        refName: er.refName || "",
        applyDate: er.applyDate || ""
      };
      must(await sb.from("employees").insert({
        id: eid,
        data: em
      }));
      return {
        ok: true,
        id: eid,
        attachments: eatts
      };
    }
    const e = await c.find("emp", body.id);
    if (!e) return {
      ok: false,
      error: "not found"
    };
    const o = {
      ...e
    };
    if (er.birth !== undefined) o.birth = String(er.birth || "").replace(/\D/g, "");
    if (er.deps !== undefined) o.deps = er.deps || "";
    [
      "name",
      "role",
      "team",
      "work",
      "gender",
      "phone",
      "joinDate",
      "leaveDate",
      "status",
      "certs",
      "memo",
      "site",
      "leavePlan"
    ].forEach((k)=>o[k] = er[k] !== undefined ? er[k] : "");
    [
      "base",
      "allow",
      "ot",
      "paySum",
      "annual",
      "sev",
      "total"
    ].forEach((k)=>o[k] = Number(er[k]) || 0);
    [
      "email",
      "addr",
      "job",
      "pet",
      "mtype",
      "consent",
      "referrer",
      "refName",
      "applyDate"
    ].forEach((k)=>{
      if (er[k] !== undefined) o[k] = er[k];
    });
    // 첨부 정보를 보내온 경우에만 첨부란 갱신 (안 보내면 기존 첨부 유지)
    if (body.keepAttachments !== undefined || body.attachments && body.attachments.length) o.attachments = eatts;
    else eatts = Array.isArray(e.attachments) ? e.attachments : [];
    await c.put("emp", o);
    return {
      ok: true,
      attachments: eatts
    };
  }
  if (a === "empSeed") return {
    ok: false,
    error: "새 서버에서는 기본 명단 불러오기를 쓰지 않습니다. 회원을 직접 추가해 주세요."
  };
  // ============ 입사 서류 양식 ============
  if (a === "formSet" || a === "formClear") {
    const key = String(body.key || "");
    const fm = await c.getJson("EMP_FORMS2", {});
    if (a === "formSet") {
      const fl = await saveAtts(c, "입사서류양식", body.attachments || []);
      if (!fl.length) return {
        ok: false,
        error: "파일이 없습니다"
      };
      if (fm[key] && fm[key].id) await removeFile(fm[key].id);
      fm[key] = fl[0];
    } else {
      if (fm[key] && fm[key].id) await removeFile(fm[key].id);
      delete fm[key];
    }
    await c.set("EMP_FORMS2", JSON.stringify(fm));
    return {
      ok: true,
      files: fm
    };
  }
  // ============ 정기 방역 알림 ============
  if (a === "pestSet") {
    const pc = body.cfg || {};
    const saved = {
      enabled: pc.enabled === true,
      email: String(pc.email || "").trim(),
      cc: String(pc.cc || "").trim(),
      day: Math.max(1, Math.min(28, Number(pc.day) || 1)),
      anchor: String(pc.anchor || "").slice(0, 7),
      subject: String(pc.subject || ""),
      body: String(pc.body || "")
    };
    await c.set("PEST", JSON.stringify(saved));
    return {
      ok: true,
      cfg: saved
    };
  }
  if (a === "pestSendNow" || a === "pestTest") return {
    ok: false,
    error: "메일 발송은 새 서버에 아직 연결되지 않았습니다."
  };
  // ============ 앱 설치 파일 ============
  if (a === "apkSet") {
    const fl = await saveAtts(c, "앱설치파일", body.attachments || []);
    if (!fl.length) return {
      ok: false,
      error: "파일이 없습니다"
    };
    const old = await apkInfo(c);
    if (old && old.id) await removeFile(old.id);
    const info = {
      id: fl[0].id,
      name: fl[0].name,
      at: today()
    };
    await c.set("APK_FILE", JSON.stringify(info));
    return {
      ok: true,
      apk: info
    };
  }
  // ============ 기타 ============
  if (a === "approveLink") {
    const cfg = await c.cfg();
    const roleL = String(body.role) === "2" ? 2 : 1, siteName = String(body.site || "");
    return {
      ok: true,
      role: roleL,
      site: siteName,
      t: await c.tokenFor(String(roleL), siteName),
      roleName: roleL === 1 ? cfg.role1 : cfg.role2
    };
  }
  if (a === "renameBuilding") {
    const from = String(body.from || ""), to = String(body.to || "");
    if (!from || !to) return {
      ok: false,
      error: "bad names"
    };
    let n = 0;
    for (const x of (await c.rows("exp"))){
      if (String(x.site) === from) {
        await c.put("exp", {
          ...x,
          site: to
        });
        n++;
      }
    }
    return {
      ok: true,
      changed: n
    };
  }
  if (a === "setRoles") {
    if (body.role1) await c.set("ROLE1", String(body.role1));
    if (body.role2) await c.set("ROLE2", String(body.role2));
    return {
      ok: true
    };
  }
  // ============ 로그인 없이 쓰는 것: 결재 링크 승인 · 입사 서류 제출 ============
  if (a === "apApprove") {
    const kind = body.kind === "doc" ? "doc" : "exp";
    const h = await c.find(kind, body.id);
    if (!h) return {
      ok: false,
      error: "항목을 찾을 수 없습니다."
    };
    const role = String(body.role) === "2" ? 2 : 1;
    if (String(body.token || "") !== await c.tokenFor(String(role), String(h.site || ""))) return {
      ok: false,
      error: "권한이 없습니다."
    };
    if (!body.name) return {
      ok: false,
      error: "이름을 입력하세요."
    };
    const o = {
      ...h
    };
    o["role" + role + "By"] = String(body.name);
    o["role" + role + "At"] = today();
    o["sig" + role] = await c.sigIdFor("role" + role);
    o.status = statusOf(o);
    await c.put(kind, o);
    return {
      ok: true
    };
  }
  if (a === "hireUpload") {
    const nm = String(body.name || "").trim();
    if (!nm) return {
      ok: false,
      error: "이름을 입력하세요."
    };
    if (!body.b64) return {
      ok: false,
      error: "파일이 비어 있습니다."
    };
    if (String(body.b64).length > 14000000) return {
      ok: false,
      error: "파일이 너무 큽니다. 10MB 이하로 올려 주세요."
    };
    await saveAtts(c, "입사서류제출/" + nm, [
      {
        dataB64: body.b64,
        type: body.ftype,
        name: nm + "_" + String(body.title || "서류") + "_" + String(body.fname || "file_" + Date.now())
      }
    ]);
    return {
      ok: true
    };
  }
  // ============ (11/5) 공용 자료실 : 관리자만 올리기·고치기·지우기 ============
  if (a === "libAdd") {
    const cat = LIB_CATS.indexOf(String(body.cat)) >= 0 ? String(body.cat) : LIB_CATS[0];
    const scope = /^(officer|special)$/.test(String(body.scope)) ? String(body.scope) : "all";
    const atts = body.attachments || [];
    if (!atts.length) return {
      ok: false,
      error: "파일을 선택해 주세요."
    };
    if (atts.some((x)=>String(x.dataB64 || "").length > 14000000)) return {
      ok: false,
      error: "파일이 너무 큽니다. 10MB 이하로 올려 주세요."
    };
    const saved = await saveAtts(c, "자료실/" + cat, atts);
    const list = await libAll(c);
    const toFile = (f)=>({ id: f.id, name: f.name, url: f.url, type: f.type });
    const t = String(body.title || "").trim();
    if (body.group && saved.length > 1) {
      // (11/10) 여러 파일을 자료 한 건으로 묶기 (예: 같은 문서의 docx + pdf)
      const x = { id: "L" + Date.now().toString(36) + rid(4), cat, title: t || String(saved[0].name).replace(/\.[^.]+$/, ""), files: saved.map(toFile), scope, at: today() };
      libSyncLegacy(x); list.push(x);
    } else {
      saved.forEach((f, i)=>{
        const x = {
          id: "L" + Date.now().toString(36) + rid(4),
          cat,
          title: t ? saved.length > 1 ? t + " (" + (i + 1) + ")" : t : String(f.name).replace(/\.[^.]+$/, ""),
          files: [ toFile(f) ],
          scope,
          at: today()
        };
        libSyncLegacy(x); list.push(x);
      });
    }
    await c.set("LIBRARY", JSON.stringify(list));
    return {
      ok: true,
      library: await libFor(c, W)
    };
  }
  if (a === "libUpdate") {
    const list = await libAll(c);
    const x = list.filter((r)=>String(r.id) === String(body.id))[0];
    if (!x) return {
      ok: false,
      error: "자료를 찾을 수 없습니다."
    };
    if (body.title !== undefined && String(body.title).trim()) x.title = String(body.title).trim();
    if (body.cat !== undefined && LIB_CATS.indexOf(String(body.cat)) >= 0) x.cat = String(body.cat);
    if (body.scope !== undefined) x.scope = /^(officer|special)$/.test(String(body.scope)) ? String(body.scope) : "all";
    // (11/10) 파일 묶음 편집: removeFiles(파일 id 목록)는 지우고, attachments는 뒤에 덧붙임. 제목·분류·범위는 그대로.
    const rm = (Array.isArray(body.removeFiles) ? body.removeFiles : []).map((z)=>String(z || ""));
    let changed = false;
    if (rm.length) {
      const keep = [], drop = [];
      for (const f of x.files || []) (rm.indexOf(String(f.id || "")) >= 0 ? drop : keep).push(f);
      for (const f of drop) if (f.id) await removeFile(f.id);
      x.files = keep; changed = changed || drop.length > 0;
    }
    const adds = (body.attachments || []).filter((z)=>z && z.dataB64);
    if (adds.length) {
      if (adds.some((z)=>String(z.dataB64).length > 14000000)) return { ok: false, error: "파일이 너무 큽니다. 10MB 이하로 올려 주세요." };
      if ((x.files || []).length + adds.length > 10) return { ok: false, error: "자료 한 건에는 파일을 10개까지 넣을 수 있습니다." };
      const saved = await saveAtts(c, "자료실/" + x.cat, adds);
      x.files = (x.files || []).concat(saved.map((f)=>({ id: f.id, name: f.name, url: f.url, type: f.type })));
      changed = changed || saved.length > 0;
    }
    if (!(x.files || []).length) return { ok: false, error: "파일이 하나도 남지 않습니다. 자료를 지우려면 삭제를 쓰세요." };
    if (changed) x.at = today();
    libSyncLegacy(x);
    await c.set("LIBRARY", JSON.stringify(list));
    return {
      ok: true,
      library: await libFor(c, W)
    };
  }
  if (a === "libDelete") {
    const list = await libAll(c);
    const x = list.filter((r)=>String(r.id) === String(body.id))[0];
    if (!x) return {
      ok: false,
      error: "자료를 찾을 수 없습니다."
    };
    for (const f of x.files || []) if (f.id) await removeFile(f.id);
    await c.set("LIBRARY", JSON.stringify(list.filter((r)=>String(r.id) !== String(body.id))));
    return {
      ok: true,
      library: await libFor(c, W)
    };
  }
  return {
    ok: false,
    error: "unknown action"
  };
}
// ============ (12/9) 이동장례 콜 연결: 보호자 요청 → 가까운 회원 차량에 콜 → 수락 · 진행 ============
// 자료는 settings 표의 CALLS 한 칸에 JSON으로 둔다 (이사 시험 운영용). 정식 운영 전에 전용 표로 옮길 것.
const CALL_PUBLIC = { callNew: 1, callTrack: 1, callCancel: 1, callSupply: 1 };
const CALL_MEMBER = { callMe: 1, callOn: 1, callAccept: 1, callDecline: 1, callStep: 1, callPos: 1, callVeh: 1, callApply: 1, callApplyDel: 1, callBook: 1, callBookAdd: 1, callBookDel: 1 };
const CALL_OFFICE = { callBoard: 1, callOffice: 1, callAssign: 1, callRecall: 1, callCancelO: 1, callPhone: 1, callCfg: 1, callVehOk: 1, callGrant: 1, callReject: 1, callForms: 1, callFormDel: 1, callBookAll: 1 };
Object.assign(PUBLIC_ACTIONS, CALL_PUBLIC);
Object.assign(STAFF_ACTIONS, CALL_MEMBER);
Object.assign(MANAGER_ACTIONS, CALL_MEMBER, CALL_OFFICE);
const CALL_ACTIVE = ["assigned", "enroute", "arrived", "service"];
const CALL_NEXT = { assigned: "enroute", enroute: "arrived", arrived: "service", service: "done" };
const CALL_STEP_TXT = { enroute: "출발", arrived: "도착", service: "장례 시작", done: "장례 마침" };
const CALL_ETC = "그 밖의 지역";
// 시·군·구청 대략 위치 (위도, 경도). 거리 순서를 정하는 데만 쓴다.
const CALL_AREAS = {
  "서울 종로구": [37.573, 126.979], "서울 중구": [37.564, 126.997], "서울 용산구": [37.532, 126.990], "서울 성동구": [37.563, 127.037],
  "서울 광진구": [37.538, 127.082], "서울 동대문구": [37.574, 127.040], "서울 중랑구": [37.606, 127.093], "서울 성북구": [37.589, 127.017],
  "서울 강북구": [37.640, 127.025], "서울 도봉구": [37.669, 127.047], "서울 노원구": [37.654, 127.056], "서울 은평구": [37.603, 126.929],
  "서울 서대문구": [37.579, 126.937], "서울 마포구": [37.566, 126.902], "서울 양천구": [37.517, 126.867], "서울 강서구": [37.551, 126.850],
  "서울 구로구": [37.495, 126.888], "서울 금천구": [37.457, 126.895], "서울 영등포구": [37.526, 126.896], "서울 동작구": [37.512, 126.940],
  "서울 관악구": [37.478, 126.951], "서울 서초구": [37.484, 127.033], "서울 강남구": [37.517, 127.047], "서울 송파구": [37.515, 127.106],
  "서울 강동구": [37.530, 127.124],
  "인천 중구": [37.474, 126.622], "인천 동구": [37.474, 126.643], "인천 미추홀구": [37.464, 126.650], "인천 연수구": [37.410, 126.678],
  "인천 남동구": [37.447, 126.731], "인천 부평구": [37.507, 126.722], "인천 계양구": [37.537, 126.738], "인천 서구": [37.545, 126.676],
  "인천 강화군": [37.747, 126.488], "인천 옹진군": [37.447, 126.637],
  "경기 수원시": [37.263, 127.029], "경기 성남시": [37.420, 127.127], "경기 의정부시": [37.738, 127.034], "경기 안양시": [37.394, 126.957],
  "경기 부천시": [37.503, 126.766], "경기 광명시": [37.479, 126.865], "경기 평택시": [36.992, 127.113], "경기 동두천시": [37.904, 127.061],
  "경기 안산시": [37.322, 126.831], "경기 고양시": [37.658, 126.832], "경기 과천시": [37.429, 126.988], "경기 구리시": [37.594, 127.130],
  "경기 남양주시": [37.636, 127.217], "경기 오산시": [37.150, 127.077], "경기 시흥시": [37.380, 126.803], "경기 군포시": [37.362, 126.935],
  "경기 의왕시": [37.345, 126.968], "경기 하남시": [37.539, 127.215], "경기 용인시": [37.241, 127.178], "경기 파주시": [37.760, 126.780],
  "경기 이천시": [37.272, 127.435], "경기 안성시": [37.008, 127.280], "경기 김포시": [37.615, 126.716], "경기 화성시": [37.200, 126.831],
  "경기 광주시": [37.429, 127.255], "경기 양주시": [37.785, 127.046], "경기 포천시": [37.895, 127.200], "경기 여주시": [37.298, 127.637],
  "경기 연천군": [38.096, 127.075], "경기 가평군": [37.831, 127.510], "경기 양평군": [37.492, 127.488]
};
function callKm(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180, dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3 * 10) / 10; // 도로 사정을 감안해 직선거리의 1.3배
}
function callEta(km) {
  return km == null ? null : Math.max(10, Math.round((km * 2.5 + 8) / 5) * 5);
}
function callPos(o) {
  if (!o) return null;
  const la = Number(o.lat), ln = Number(o.lng);
  if (la > 33 && la < 39.5 && ln > 124 && ln < 132) return [la, ln];
  return CALL_AREAS[o.area] || null;
}
function callIsImm(r) {
  return r.when !== "reserve";
}
function callJobTime(r) {
  return callIsImm(r) ? Number(r.created) : Date.parse(r.date + "T" + r.time + ":00+09:00");
}
function callConflict(st, empId, r) {
  const t = callJobTime(r), gap = (Number(st.cfg.gapH) || 3) * 3600000;
  return st.reqs.some((o)=>o.id !== r.id && o.assignedTo === empId && CALL_ACTIVE.includes(o.status) && (callIsImm(o) && callIsImm(r) || Math.abs(callJobTime(o) - t) < gap));
}
function callCands(st, r, names) {
  const rp = callPos(r), maxKm = Number(st.cfg.maxKm) || 80;
  if (!rp) return []; // 위치를 알 수 없는 요청(그 밖의 지역)은 사무국이 직접 배정
  return Object.keys(st.on).filter((id)=>st.on[id] && st.on[id].on && names[id] && !r.offered.includes(id) && !callConflict(st, id, r)).map((id)=>({
      id,
      km: callKm(callPos(st.on[id]), rp)
    })).filter((x)=>x.km != null && x.km <= maxKm).sort((a, b)=>a.km - b.km);
}
function callLog(st, r, text, now) {
  st.log.unshift({ t: now, id: r.id, text });
  if (st.log.length > 120) st.log.length = 120;
  if (!r.hist.length || r.hist[r.hist.length - 1].st !== r.status) r.hist.push({ t: now, st: r.status });
}
function callNextOffer(st, r, names, now) {
  const cs = callCands(st, r, names);
  if (!cs.length) {
    r.status = "unassigned";
    r.offerTo = "";
    r.offerEnds = 0;
    callLog(st, r, "받을 수 있는 차량이 없습니다. 사무국 확인이 필요합니다.", now);
    return;
  }
  const m = cs[0];
  r.offered.push(m.id);
  r.offerTo = m.id;
  r.offerEnds = now + (Number(st.cfg.offerMin) || 3) * 60000;
  r.status = "searching";
  callLog(st, r, names[m.id] + " 회원에게 콜을 보냈습니다" + (m.km == null ? "" : " (약 " + m.km + "km)"), now);
}
function callSweep(st, names, now) {
  let ch = false;
  st.reqs.forEach((r)=>{
    if (r.status === "searching" && r.offerEnds <= now) {
      callLog(st, r, (names[r.offerTo] || "회원") + " 회원이 시간 안에 수락하지 않았습니다", now);
      callNextOffer(st, r, names, now);
      ch = true;
    }
  });
  return ch;
}
async function callState() {
  // CALLS = 요청·차량 상태, CALLPOS = 차량이 10초쯤마다 보내는 현재 위치(따로 두어 요청 자료를 덮어쓰지 않게 함)
  const rows = must(await sb.from("settings").select("key,value").in("key", [ "CALLS", "CALLPOS" ]));
  let st = null, pos = null;
  (rows || []).forEach((row)=>{
    try {
      if (row.key === "CALLS") st = row.value ? JSON.parse(row.value) : null;
      if (row.key === "CALLPOS") pos = row.value ? JSON.parse(row.value) : null;
    } catch (_e) {}
  });
  if (!st || typeof st !== "object") st = {};
  st.seq = Number(st.seq) || 0;
  if (!Array.isArray(st.reqs)) st.reqs = [];
  if (!st.on || typeof st.on !== "object") st.on = {};
  if (!Array.isArray(st.log)) st.log = [];
  st.cfg = Object.assign({ offerMin: 3, gapH: 3, maxKm: 80, test: true }, st.cfg || {});
  if (!st.veh || typeof st.veh !== "object") st.veh = {}; // 회원별 등록 차량 {plate, model, ok(사무국 승인), at}
  if (!st.apps || typeof st.apps !== "object") st.apps = {}; // 운영회원 신청 {status: pending|approved|rejected, files:[{id,name,url}], note, at, reason}
  if (!Array.isArray(st.forms)) st.forms = []; // 사무국이 올려 둔 운영회원 가입 양식 [{id,name,url}]
  st._pos = pos && typeof pos === "object" ? pos : {};
  Object.keys(st.on).forEach((id)=>{
    const o = st.on[id], q = st._pos[id];
    if (!o) return;
    o.pat = Number(o.lat) ? Number(o.at) || 0 : 0; // 위치를 받은 시각
    if (q && Number(q.lat) && Number(q.at) >= (Number(o.at) || 0)) {
      o.lat = Number(q.lat);
      o.lng = Number(q.lng);
      o.pat = Number(q.at);
    }
  });
  return st;
}
async function callSave(st) {
  // 끝난 요청(마침·취소)은 최근 150건만 남긴다
  if (st.log.length > 120) st.log.length = 120;
  let closed = 0;
  st.reqs = st.reqs.filter((r)=>r.status !== "done" && r.status !== "cancelled" || ++closed <= 150);
  must(await sb.from("settings").upsert({ key: "CALLS", value: JSON.stringify(st, (k, v)=>k === "_pos" ? undefined : v) }));
}
// (12/10) 운영회원 장부: 콜 수입과 지출을 운영회원이 직접 적고, 달마다 결산한다. 사무국도 회원별 결산을 본다.
// 자료는 settings 표의 CALLBOOK 한 칸 (시험 운영용). 정식 운영 전에 전용 표로 옮길 것.
const CALL_BOOK_METHODS = [ "현금", "계좌이체", "카드", "기타" ];
const CALL_BOOK_CATS = [ "유류비", "차량 정비", "소모품", "통행료·주차", "기타" ];
async function callBookLoad() {
  const row = must(await sb.from("settings").select("key,value").eq("key", "CALLBOOK").maybeSingle());
  let bk = null;
  try {
    bk = row && row.value ? JSON.parse(row.value) : null;
  } catch (_e) {}
  if (!bk || typeof bk !== "object") bk = {};
  bk.seq = Number(bk.seq) || 0;
  if (!Array.isArray(bk.items)) bk.items = [];
  return bk;
}
async function callBookSave(bk) {
  must(await sb.from("settings").upsert({ key: "CALLBOOK", value: JSON.stringify(bk) }));
}
function callBookSum(items) {
  const s = { inN: 0, inAmt: 0, outN: 0, outAmt: 0, net: 0, byMethod: {}, byCat: {} };
  items.forEach((x)=>{
    const amt = Number(x.amount) || 0;
    if (x.kind === "in") {
      s.inN++;
      s.inAmt += amt;
      s.byMethod[x.method] = (s.byMethod[x.method] || 0) + amt;
    } else {
      s.outN++;
      s.outAmt += amt;
      s.byCat[x.cat] = (s.byCat[x.cat] || 0) + amt;
    }
  });
  s.net = s.inAmt - s.outAmt;
  return s;
}
async function handleCall(c, a, body, W) {
  const now = Date.now();
  const str = (v, n)=>String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
  const live = (await c.rows("emp")).filter((x)=>String(x.status) !== "퇴사" && String(x.status) !== "입사예정");
  const canDrive = (x)=>!!x && (OFFICER_RE.test(String(x.role || "")) || /운영회원/.test(String(x.mtype || "")));
  const names = {};
  live.filter(canDrive).forEach((x)=>names[String(x.id)] = String(x.name || "회원"));
  const allNames = {};
  live.forEach((x)=>allNames[String(x.id)] = String(x.name || "회원"));
  const appOf = (st, id)=>st.apps[id] || { status: "none", files: [], note: "", at: 0, reason: "" };
  const fileOk = (f)=>{
    if (!f || !f.dataB64) return "파일을 골라 주세요.";
    if (String(f.dataB64).length > 8 * 1024 * 1024) return "파일이 너무 큽니다. 6MB 이하로 올려 주세요.";
    return "";
  };
  const isOfficerEmp = (x)=>!!x && OFFICER_RE.test(String(x.role || ""));
  const me = W && W.emp && (W.role === "staff" || W.role === "manager") ? W.emp : null;
  const myId = me ? String(me.id) : "";
  const isOffice = !!W && (W.role === "admin" || W.role === "manager" && !!W.emp && /사무국장|회장|대표/.test(String(W.emp.role || "")));
  const stateOf = (st, id)=>{
    // 맡은 일이 진행 중이면 콜 받기를 꺼 두었어도 「진행 중」
    if (st.reqs.some((o)=>o.assignedTo === id && CALL_ACTIVE.includes(o.status) && (callIsImm(o) || o.status !== "assigned"))) return "진행 중";
    return st.on[id] && st.on[id].on ? "대기" : "꺼짐";
  };
  // 임원은 시험용으로 차량 등록 없이, 운영회원은 차량을 등록하고 사무국 승인을 받아야 콜을 받는다
  const vehOk = (st, x)=>isOfficerEmp(x) || !!(st.veh[String(x.id)] && st.veh[String(x.id)].ok);
  const plateOf = (st, id)=>st.veh[id] && st.veh[id].plate || "";
  const turnOff = (st, id, why)=>{
    if (st.on[id]) st.on[id].on = false;
    st.reqs.forEach((r)=>{
      if (r.status === "searching" && r.offerTo === id) {
        callLog(st, r, (names[id] || "회원") + " 회원" + why, now);
        callNextOffer(st, r, names, now);
      }
    });
  };
  const offerView = (st, r, id)=>{
    const km = callKm(callPos(st.on[id]), callPos(r));
    return { id: r.id, area: r.area, pet: r.pet, size: r.size, when: r.when, date: r.date || "", time: r.time || "", km, eta: callEta(km), offerEnds: r.offerEnds };
  };
  const fullView = (st, r)=>{
    const km = r.assignedTo ? callKm(callPos(st.on[r.assignedTo]), callPos(r)) : null;
    return {
      id: r.id, created: r.created, via: r.via, phone: r.phone, area: r.area, addr: r.addr, pet: r.pet, size: r.size,
      when: r.when, date: r.date || "", time: r.time || "", memo: r.memo || "", status: r.status, office: r.office || {}, hist: r.hist,
      offerTo: r.offerTo || "", offerToName: r.offerTo ? names[r.offerTo] || "회원" : "", offerEnds: r.offerEnds || 0, offeredN: r.offered.length,
      assignedTo: r.assignedTo || "", assignedName: r.assignedTo ? names[r.assignedTo] || r.assignedName || "회원" : "", km, eta: callEta(km),
      plate: r.assignedTo ? plateOf(st, r.assignedTo) : "", pos: callPos(r), exact: !!Number(r.lat)
    };
  };
  const trackView = (st, r)=>{
    const o = r.assignedTo ? st.on[r.assignedTo] : null;
    const km = r.assignedTo ? callKm(callPos(o), callPos(r)) : null;
    const moving = r.status === "enroute";
    const dp = moving ? callPos(r) : null;
    return {
      id: r.id, created: r.created, status: r.status, hist: r.hist, area: r.area, addr: r.addr, pet: r.pet, size: r.size,
      when: r.when, date: r.date || "", time: r.time || "", assignedName: r.assignedTo ? names[r.assignedTo] || r.assignedName || "회원" : "", km, eta: callEta(km),
      plate: r.assignedTo ? plateOf(st, r.assignedTo) : "",
      // 차량 위치는 출발한 뒤 도착 전까지만, 이 요청을 맡은 차량 것만 보인다
      veh: moving && o && Number(o.lat) ? { lat: Number(o.lat), lng: Number(o.lng), at: Number(o.pat) || 0 } : null,
      dest: dp ? { lat: dp[0], lng: dp[1], exact: !!Number(r.lat) } : null
    };
  };
  const mePayload = (st)=>({
      ok: true, now: Date.now(), office: isOffice, cfg: { offerMin: st.cfg.offerMin, test: !!st.cfg.test },
      me: me ? { id: myId, name: String(me.name || ""), can: canDrive(me), on: !!(st.on[myId] && st.on[myId].on), area: st.on[myId] && st.on[myId].area || "", gps: !!(st.on[myId] && Number(st.on[myId].lat)), pat: st.on[myId] && Number(st.on[myId].pat) || 0, state: stateOf(st, myId), officer: isOfficerEmp(me), veh: st.veh[myId] ? { plate: st.veh[myId].plate, model: st.veh[myId].model, ok: !!st.veh[myId].ok } : null } : null,
      offers: me ? st.reqs.filter((r)=>r.status === "searching" && r.offerTo === myId).map((r)=>offerView(st, r, myId)) : [],
      jobs: me ? st.reqs.filter((r)=>r.assignedTo === myId && CALL_ACTIVE.includes(r.status)).map((r)=>fullView(st, r)) : [],
      doneN: me ? st.reqs.filter((r)=>r.assignedTo === myId && r.status === "done").length : 0,
      // 운영회원 신청 (서류 제출 → 사무국 확인 → 운영 권한)
      app: me ? (()=>{ const p = appOf(st, myId); return { status: p.status, files: p.files, note: p.note || "", at: p.at || 0, reason: p.reason || "", revoked: !!p.revoked }; })() : null,
      forms: st.forms
    });
  const boardPayload = (st)=>({
      ok: true, now: Date.now(), cfg: st.cfg,
      reqs: st.reqs.map((r)=>fullView(st, r)),
      vehicles: live.filter(canDrive).map((x)=>{
        const id = String(x.id), o = st.on[id] || {};
        const state = stateOf(st, id);
        // 꺼 둔 차량의 위치는 내려주지 않는다
        const v = st.veh[id] || null;
        return { id, name: String(x.name || ""), role: String(x.role || x.mtype || ""), state, area: o.area || "", gps: !!Number(o.lat), at: o.at || 0, pos: state === "꺼짐" ? null : callPos(o), pat: Number(o.pat) || 0,
          officer: isOfficerEmp(x), plate: v ? v.plate : "", model: v ? v.model : "", vehOk: !!(v && v.ok) };
      }).sort((p, q)=>(p.state === "꺼짐" ? 1 : 0) - (q.state === "꺼짐" ? 1 : 0) || String(p.name).localeCompare(String(q.name), "ko")),
      apps: Object.keys(st.apps).map((id)=>{
        const x = live.filter((e)=>String(e.id) === id)[0], p = st.apps[id];
        if (!x || !p || p.status === "none") return null;
        return { id, name: String(x.name || ""), phone: String(x.phone || ""), mtype: String(x.mtype || ""), status: p.status, files: p.files || [], note: p.note || "", at: p.at || 0, reason: p.reason || "", revoked: !!p.revoked };
      }).filter(Boolean).sort((p, q)=>(p.status === "pending" ? 0 : 1) - (q.status === "pending" ? 0 : 1) || q.at - p.at),
      forms: st.forms,
      log: st.log.slice(0, 40)
    });
  const formOf = (f, needConsent)=>{
    f = f || {};
    const digits = String(f.phone || "").replace(/\D/g, "");
    if (digits.length < 9 || digits.length > 11) return { err: "연락처를 숫자 9~11자리로 적어 주세요." };
    const phone = /^02/.test(digits) ? digits.replace(/^(02)(\d{3,4})(\d{4})$/, "$1-$2-$3") : digits.length === 11 ? digits.replace(/(\d{3})(\d{4})(\d{4})/, "$1-$2-$3") : digits.length === 10 ? digits.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3") : digits;
    const area = str(f.area, 20);
    if (!CALL_AREAS[area] && area !== CALL_ETC) return { err: "계신 지역을 골라 주세요." };
    const addr = str(f.addr, 100);
    if (!addr) return { err: "나머지 주소를 적어 주세요." };
    const pet = str(f.pet, 10), size = str(f.size, 10), when = str(f.when, 10);
    if (![ "강아지", "고양이", "그 밖" ].includes(pet)) return { err: "반려동물 종류를 골라 주세요." };
    if (![ "소형", "중형", "대형" ].includes(size)) return { err: "크기를 골라 주세요." };
    if (![ "now", "today", "reserve" ].includes(when)) return { err: "희망 시간을 골라 주세요." };
    let date = "", time = "";
    if (when === "reserve") {
      date = str(f.date, 10);
      time = str(f.time, 5);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return { err: "예약 날짜와 시각을 골라 주세요." };
      const t = Date.parse(date + "T" + time + ":00+09:00");
      if (!(t > now)) return { err: "예약 시각이 이미 지났습니다. 다시 골라 주세요." };
      if (t > now + 60 * 86400000) return { err: "예약은 60일 안의 날짜로 골라 주세요." };
    }
    if (needConsent && f.consent !== true) return { err: "연락처와 주소 전달에 동의해 주셔야 요청할 수 있습니다." };
    const la = Number(f.lat), ln = Number(f.lng), gps = la > 33 && la < 39.5 && ln > 124 && ln < 132;
    return { val: { phone, area, addr, pet, size, when, date, time, memo: str(f.memo, 300), lat: gps ? la : 0, lng: gps ? ln : 0 } };
  };
  const create = (st, v, via)=>{
    st.seq++;
    const r = {
      id: "C-" + String(st.seq).padStart(4, "0"), key: b64url(crypto.getRandomValues(new Uint8Array(12))), created: now, via,
      ...v, status: "searching", offered: [], offerTo: "", offerEnds: 0, assignedTo: "", assignedName: "", office: {}, hist: [], test: !!st.cfg.test
    };
    st.reqs.unshift(r);
    callLog(st, r, via === "web" ? "보호자 화면에서 요청이 들어왔습니다" : "전화 요청을 사무국이 입력했습니다", now);
    callNextOffer(st, r, names, now);
    return r;
  };
  const find = (st, id)=>st.reqs.filter((r)=>r.id === String(id || ""))[0] || null;

  // ----- 보호자 (로그인 없음) -----
  if (a === "callSupply") {
    const f = body.form || {}, when = [ "now", "today", "reserve" ].includes(String(f.when)) ? String(f.when) : "now";
    const probe = { id: "", created: now, when, date: str(f.date, 10), time: str(f.time, 5), area: str(f.area, 20), lat: f.lat, lng: f.lng, offered: [] };
    if (when === "reserve" && !(Date.parse(probe.date + "T" + probe.time + ":00+09:00") > now)) return { ok: true, n: 0, eta: null, need: true };
    const st = await callState();
    const cs = callCands(st, probe, names);
    return { ok: true, n: cs.length, eta: cs.length ? callEta(cs[0].km) : null, test: !!st.cfg.test };
  }
  if (a === "callNew") {
    const ip = String(body._ip || "").replace(/[^0-9a-fA-F.:]/g, "").slice(0, 45) || "none";
    const jk = "call_" + ip;
    if (await failCount(jk) >= 10) return { ok: false, error: "같은 곳에서 요청이 너무 많습니다. 10분 뒤 다시 시도하시거나 사무국으로 전화해 주세요." };
    const f = formOf(body.form, true);
    if (f.err) return { ok: false, error: f.err };
    await failAdd(jk);
    const st = await callState();
    callSweep(st, names, now);
    const r = create(st, f.val, "web");
    await callSave(st);
    return { ok: true, id: r.id, key: r.key, track: trackView(st, r), now: Date.now() };
  }
  if (a === "callTrack" || a === "callCancel") {
    const st = await callState();
    const r = find(st, body.id);
    if (!r || !body.key || r.key !== String(body.key)) return { ok: false, gone: true, error: "요청을 찾을 수 없습니다." };
    let ch = callSweep(st, names, now);
    if (a === "callCancel") {
      if (![ "searching", "unassigned", "assigned" ].includes(r.status)) return { ok: false, error: "차량이 출발한 뒤에는 담당 회원이나 사무국에 전화로 알려 주세요.", track: trackView(st, r) };
      r.status = "cancelled";
      r.offerTo = "";
      callLog(st, r, "보호자가 요청을 취소했습니다", now);
      ch = true;
    }
    if (ch) await callSave(st);
    return { ok: true, track: trackView(st, r), now: Date.now() };
  }

  // ----- 회원 (로그인) -----
  if (a === "callPos") {
    if (!me || !canDrive(me)) return { ok: false, error: "콜은 운영회원과 임원만 받을 수 있습니다." };
    const la = Number(body.lat), ln = Number(body.lng);
    if (!(la > 33 && la < 39.5 && ln > 124 && ln < 132)) return { ok: false, error: "위치 값이 올바르지 않습니다." };
    const st = await callState();
    const moving = st.reqs.some((r)=>r.assignedTo === myId && r.status === "enroute");
    if (!(st.on[myId] && st.on[myId].on) && !moving) return { ok: true, saved: false, now: Date.now() };
    const pos = st._pos;
    Object.keys(pos).forEach((id)=>{
      if (!pos[id] || now - Number(pos[id].at) > 86400000) delete pos[id]; // 하루 지난 위치는 지움
    });
    pos[myId] = { lat: Math.round(la * 1e5) / 1e5, lng: Math.round(ln * 1e5) / 1e5, at: now };
    must(await sb.from("settings").upsert({ key: "CALLPOS", value: JSON.stringify(pos) }));
    return { ok: true, saved: true, now: Date.now() };
  }
  if (a === "callBook" || a === "callBookAdd" || a === "callBookDel" || a === "callBookAll") {
    const kToday = new Date(now + 9 * 3600000).toISOString().slice(0, 10); // 한국 날짜
    const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(body.ym || "")) && String(body.ym) <= kToday.slice(0, 7) ? String(body.ym) : kToday.slice(0, 7);
    const view = (x)=>({ id: x.id, kind: x.kind, date: x.date, amount: x.amount, method: x.method || "", cat: x.cat || "", memo: x.memo || "", req: x.req || "", reqText: x.reqText || "", file: x.file || null, at: x.at });
    const order = (p, q)=>(p.date < q.date ? 1 : p.date > q.date ? -1 : q.at - p.at);
    if (a === "callBookAll") {
      if (!isOffice) return { ok: false, error: "사무국만 볼 수 있습니다." };
      const bk = await callBookLoad();
      const inMonth = bk.items.filter((x)=>String(x.date).slice(0, 7) === ym);
      const ids = [];
      inMonth.forEach((x)=>{ if (!ids.includes(x.emp)) ids.push(x.emp); });
      const rows = ids.map((id)=>({ id, name: allNames[id] || "(명부에 없음)", ...callBookSum(inMonth.filter((x)=>x.emp === id)) })).sort((p, q)=>String(p.name).localeCompare(String(q.name), "ko"));
      const emp = String(body.emp || "");
      return { ok: true, now: Date.now(), ym, rows, total: callBookSum(inMonth), emp, items: emp ? inMonth.filter((x)=>x.emp === emp).sort(order).map(view) : null };
    }
    if (!me || !canDrive(me)) return { ok: false, error: "운영회원만 쓸 수 있습니다." };
    const st = await callState();
    const payload = (bk, extra)=>{
      const mine = bk.items.filter((x)=>x.emp === myId);
      const used = {};
      mine.forEach((x)=>{ if (x.req) used[x.req] = 1; });
      const inMonth = mine.filter((x)=>String(x.date).slice(0, 7) === ym).sort(order);
      // 마친 콜 가운데 아직 수입을 적지 않은 것
      const todo = st.reqs.filter((r)=>r.assignedTo === myId && r.status === "done" && !used[r.id]).map((r)=>({ id: r.id, area: r.area, pet: r.pet, size: r.size, doneAt: r.hist.length ? Number(r.hist[r.hist.length - 1].t) || 0 : 0 }));
      return { ok: true, now: Date.now(), today: kToday, ym, items: inMonth.map(view), sum: callBookSum(inMonth), todo, methods: CALL_BOOK_METHODS, cats: CALL_BOOK_CATS, ...(extra || {}) };
    };
    if (a === "callBook") return payload(await callBookLoad());
    if (a === "callBookDel") {
      const bk = await callBookLoad();
      const i = bk.items.findIndex((x)=>x.id === String(body.id || "") && x.emp === myId);
      if (i < 0) return payload(bk, { ok: false, error: "이미 지워진 내역입니다." });
      const gone = bk.items.splice(i, 1)[0];
      await callBookSave(bk);
      if (gone.file && gone.file.id) await removeFile(gone.file.id);
      return payload(bk);
    }
    // callBookAdd
    const kind = String(body.kind || "");
    if (kind !== "in" && kind !== "out") return { ok: false, error: "수입인지 지출인지 골라 주세요." };
    const date = String(body.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + "T00:00:00+09:00")) || new Date(Date.parse(date + "T00:00:00Z")).toISOString().slice(0, 10) !== date) return { ok: false, error: "날짜를 골라 주세요." };
    if (date > kToday) return { ok: false, error: "오늘보다 뒤의 날짜는 적을 수 없습니다." };
    if (date < "2026-01-01") return { ok: false, error: "2026년 1월 1일부터 적을 수 있습니다." };
    const amount = Number(String(body.amount == null ? "" : body.amount).replace(/[,\s원]/g, ""));
    if (!Number.isInteger(amount) || amount < 1 || amount > 99999999) return { ok: false, error: "금액을 숫자로 적어 주세요." };
    const item = { id: "", emp: myId, kind, date, amount, memo: str(body.memo, 100), at: now };
    if (kind === "in") {
      item.method = String(body.method || "");
      if (!CALL_BOOK_METHODS.includes(item.method)) return { ok: false, error: "결제 방법을 골라 주세요." };
      const rid2 = String(body.req || "");
      if (rid2) {
        const r = st.reqs.filter((x)=>x.id === rid2 && x.assignedTo === myId && x.status === "done")[0];
        if (!r) return { ok: false, error: "내가 마친 콜만 고를 수 있습니다." };
        item.req = r.id;
        item.reqText = [ r.area, r.pet, r.size ].filter(Boolean).join(" · ");
      }
    } else {
      item.cat = String(body.cat || "");
      if (!CALL_BOOK_CATS.includes(item.cat)) return { ok: false, error: "지출 항목을 골라 주세요." };
      if (body.file) {
        const bad = fileOk(body.file);
        if (bad) return { ok: false, error: bad };
        const type = String(body.file.type || "");
        if (!/^image\/(jpeg|png|webp|gif)$|^application\/pdf$/.test(type)) return { ok: false, error: "영수증은 사진(JPG·PNG)이나 PDF 파일만 올릴 수 있습니다." };
        // 파일 저장을 먼저 끝낸 뒤에 장부를 읽고 고친다
        const saved = await saveAtts(c, "운영회원장부/" + (str(me.name, 20) || myId), [ { name: str(body.file.name, 80) || "영수증", type, dataB64: body.file.dataB64 } ]);
        if (saved[0]) item.file = { id: saved[0].id, name: saved[0].name, url: saved[0].url };
      }
    }
    const bk = await callBookLoad();
    const fail = async (msg)=>{
      if (item.file) await removeFile(item.file.id);
      return payload(bk, { ok: false, error: msg });
    };
    if (bk.items.filter((x)=>x.emp === myId).length >= 1500) return await fail("내역이 너무 많습니다. 사무국에 문의해 주세요.");
    if (item.req && bk.items.some((x)=>x.emp === myId && x.req === item.req)) return await fail("이 콜의 수입은 이미 적었습니다.");
    bk.seq++;
    item.id = "B" + bk.seq;
    bk.items.push(item);
    await callBookSave(bk);
    return payload(bk, { saved: item.id });
  }
  if (a === "callApply" || a === "callApplyDel") {
    if (!me) return { ok: false, error: "회원으로 로그인해 주세요." };
    let saved = [];
    if (a === "callApply" && body.file) {
      const bad = fileOk(body.file);
      if (bad) return { ok: false, error: bad };
      const type = String(body.file.type || "");
      if (!/^image\/(jpeg|png|webp|gif)$|^application\/pdf$/.test(type)) return { ok: false, error: "사진(JPG·PNG)이나 PDF 파일만 올릴 수 있습니다." };
      // 파일 저장을 먼저 끝낸 뒤에 상태를 읽고 고친다 (저장하는 동안 다른 변경을 덮어쓰지 않게)
      saved = await saveAtts(c, "운영회원신청/" + (str(me.name, 20) || myId), [ { name: str(body.file.name, 80) || "서류", type, dataB64: body.file.dataB64 } ]);
    }
    const st = await callState();
    const app = appOf(st, myId);
    if (a === "callApply") {
      if (saved.length) {
        if (app.files.length >= 12) {
          for (const x of saved) await removeFile(x.id);
          return { ...mePayload(st), ok: false, error: "서류는 12개까지 올릴 수 있습니다. 필요 없는 파일을 지우고 다시 올려 주세요." };
        }
        app.files = app.files.concat(saved.map((x)=>({ id: x.id, name: x.name, url: x.url })));
      }
      if (body.note !== undefined) app.note = str(body.note, 300);
      if (body.submit === true) {
        if (!app.files.length) return { ...mePayload(st), ok: false, error: "서류를 한 개 이상 올려 주세요." };
        if (app.status !== "approved") {
          app.status = "pending";
          app.reason = "";
          app.revoked = false;
        }
        app.at = now;
        st.log.unshift({ t: now, id: "신청", text: allNames[myId] + " 님이 운영회원 서류를 제출했습니다 (" + app.files.length + "개)" });
      }
    } else {
      const fid = String(body.fileId || "");
      if (!app.files.some((x)=>x.id === fid)) return { ...mePayload(st), ok: false, error: "파일을 찾을 수 없습니다." };
      await removeFile(fid);
      app.files = app.files.filter((x)=>x.id !== fid);
    }
    st.apps[myId] = app;
    await callSave(st);
    return mePayload(st);
  }
  if (CALL_MEMBER[a]) {
    const st = await callState();
    let ch = callSweep(st, names, now);
    if (a !== "callMe") {
      if (!me || !canDrive(me)) return { ok: false, error: "콜은 운영회원과 임원만 받을 수 있습니다." };
      if (a === "callVeh") {
        const plate = str(body.plate, 14).replace(/\s+/g, ""), model = str(body.model, 30);
        if (!/^([가-힣]{2})?\d{2,3}[가-힣]\d{4}$/.test(plate)) return { ok: false, error: "차량 번호를 정확히 적어 주세요. 예) 12가3456" };
        if (!model) return { ok: false, error: "차종을 적어 주세요. 예) 스타리아" };
        const old = st.veh[myId];
        const keep = !!(old && old.ok && old.plate === plate); // 번호가 그대로면 승인 유지
        st.veh[myId] = { plate, model, ok: keep, at: now };
        if (!keep) {
          st.log.unshift({ t: now, id: "차량", text: names[myId] + " 회원이 차량 " + plate + "을(를) 등록했습니다. 승인을 기다립니다." });
          if (!isOfficerEmp(me) && st.on[myId] && st.on[myId].on) turnOff(st, myId, "의 차량 정보가 바뀌어 콜 받기가 꺼졌습니다");
        }
        ch = true;
      } else if (a === "callOn") {
        const area = str(body.area, 20);
        if (body.on && !vehOk(st, me)) return { ...mePayload(st), ok: false, error: "차량을 등록하고 사무국 승인을 받은 뒤에 콜을 받을 수 있습니다." };
        if (body.on && !CALL_AREAS[area]) return { ok: false, error: "차량이 있는 지역을 골라 주세요." };
        const la = Number(body.lat), ln = Number(body.lng), gps = la > 33 && la < 39.5 && ln > 124 && ln < 132;
        const old = st.on[myId] || {};
        st.on[myId] = { on: !!body.on, area: CALL_AREAS[area] ? area : old.area || "", lat: gps ? la : 0, lng: gps ? ln : 0, at: now };
        if (!body.on) st.reqs.forEach((r)=>{
          if (r.status === "searching" && r.offerTo === myId) {
            callLog(st, r, names[myId] + " 회원이 콜 받기를 껐습니다", now);
            callNextOffer(st, r, names, now);
          }
        });
        ch = true;
      } else {
        const r = find(st, body.id);
        if (!r) return { ok: false, error: "요청을 찾을 수 없습니다." };
        if (a === "callAccept" || a === "callDecline") {
          if (r.status !== "searching" || r.offerTo !== myId) {
            if (ch) await callSave(st);
            return { ...mePayload(st), ok: false, error: "이미 지나간 콜입니다." };
          }
          if (a === "callAccept") {
            r.assignedTo = myId;
            r.assignedName = names[myId] || "";
            r.offerTo = "";
            r.status = "assigned";
            callLog(st, r, names[myId] + " 회원이 수락했습니다", now);
          } else {
            callLog(st, r, names[myId] + " 회원이 거절했습니다", now);
            callNextOffer(st, r, names, now);
          }
        }
        if (a === "callStep") {
          if (r.assignedTo !== myId || !CALL_NEXT[r.status]) return { ok: false, error: "진행할 수 없는 상태입니다." };
          r.status = CALL_NEXT[r.status];
          callLog(st, r, names[myId] + " 회원: " + CALL_STEP_TXT[r.status], now);
        }
        ch = true;
      }
    }
    if (ch) await callSave(st);
    return mePayload(st);
  }

  // ----- 사무국 (관리자, 사무국장·회장·대표) -----
  if (CALL_OFFICE[a]) {
    if (!isOffice) return { ok: false, error: "사무국만 볼 수 있습니다." };
    const st = await callState();
    let ch = callSweep(st, names, now);
    if (a === "callPhone") {
      const f = formOf(body.form, false);
      if (f.err) return { ok: false, error: f.err };
      create(st, f.val, "phone");
      ch = true;
    } else if (a === "callCfg") {
      if ([ 1, 3, 5, 10 ].includes(Number(body.offerMin))) st.cfg.offerMin = Number(body.offerMin);
      if (typeof body.test === "boolean") st.cfg.test = body.test;
      ch = true;
    } else if (a === "callGrant" || a === "callReject") {
      const id = String(body.emp || "");
      const row = live.filter((x)=>String(x.id) === id)[0];
      if (!row) return { ok: false, error: "회원을 찾을 수 없습니다." };
      const app = appOf(st, id);
      if (a === "callGrant") {
        const kind = String(body.kind || "");
        if (![ "일반운영회원", "특별운영회원" ].includes(kind)) return { ok: false, error: "회원 구분을 골라 주세요." };
        const e = await c.find("emp", id);
        if (!e) return { ok: false, error: "회원을 찾을 수 없습니다." };
        e.mtype = kind;
        await c.put("emp", e);
        row.mtype = kind;
        names[id] = String(row.name || "회원");
        app.status = "approved";
        app.reason = "";
        app.revoked = false;
        st.log.unshift({ t: now, id: "신청", text: allNames[id] + " 님에게 운영 권한을 주었습니다 (" + kind + ")" });
      } else {
        const wasOper = /운영회원/.test(String(row.mtype || ""));
        if (wasOper) {
          const e = await c.find("emp", id);
          if (e) {
            e.mtype = "일반회원";
            await c.put("emp", e);
          }
          row.mtype = "일반회원";
          if (!isOfficerEmp(row)) {
            turnOff(st, id, "의 운영 권한이 회수되어 콜 받기가 꺼졌습니다");
            if (st.veh[id]) st.veh[id].ok = false;
          }
        }
        app.status = "rejected";
        app.revoked = wasOper;
        app.reason = wasOper ? "" : str(body.reason, 200);
        st.log.unshift({ t: now, id: "신청", text: allNames[id] + " 님 " + (wasOper ? "운영 권한 회수" : "서류 보완 요청") + (app.reason ? ": " + app.reason : "") });
      }
      st.apps[id] = app;
      ch = true;
    } else if (a === "callForms") {
      const bad = fileOk(body.file);
      if (bad) return { ok: false, error: bad };
      if (st.forms.length >= 10) return { ok: false, error: "양식은 10개까지 올릴 수 있습니다." };
      const saved = await saveAtts(c, "운영회원양식", [ { name: str(body.file.name, 80) || "양식", type: String(body.file.type || "application/octet-stream"), dataB64: body.file.dataB64 } ]);
      const st2 = await callState(); // 저장하는 동안 바뀐 내용을 다시 읽는다
      st2.forms = st2.forms.concat(saved.map((x)=>({ id: x.id, name: x.name, url: x.url })));
      await callSave(st2);
      return boardPayload(st2);
    } else if (a === "callFormDel") {
      const fid = String(body.id || "");
      if (!st.forms.some((x)=>x.id === fid)) return { ok: false, error: "양식을 찾을 수 없습니다." };
      await removeFile(fid);
      st.forms = st.forms.filter((x)=>x.id !== fid);
      ch = true;
    } else if (a === "callVehOk") {
      const id = String(body.emp || "");
      if (!st.veh[id] || !names[id]) return { ok: false, error: "등록된 차량이 없습니다." };
      st.veh[id].ok = body.ok === true;
      st.log.unshift({ t: now, id: "차량", text: names[id] + " 회원 차량 " + st.veh[id].plate + (st.veh[id].ok ? " 승인" : " 승인 취소") });
      const emp = live.filter((x)=>String(x.id) === id)[0];
      if (!st.veh[id].ok && !isOfficerEmp(emp) && st.on[id] && st.on[id].on) turnOff(st, id, "의 차량 승인이 취소되어 콜 받기가 꺼졌습니다");
      ch = true;
    } else if (a !== "callBoard") {
      const r = find(st, body.id);
      if (!r) return { ok: false, error: "요청을 찾을 수 없습니다." };
      const open = r.status !== "done" && r.status !== "cancelled";
      if (a === "callOffice") {
        const o = body.office || {};
        r.office = { death: str(o.death, 40), keep: str(o.keep, 20), park: str(o.park, 20), reg: str(o.reg, 20), note: str(o.note, 300) };
        callLog(st, r, "사무국이 확인 내용을 입력했습니다", now);
      }
      if (a === "callAssign") {
        const id = String(body.emp || "");
        if (!names[id]) return { ok: false, error: "배정할 회원을 골라 주세요." };
        if (r.status !== "searching" && r.status !== "unassigned") return { ok: false, error: "이미 배정되었거나 끝난 요청입니다." };
        r.assignedTo = id;
        r.assignedName = names[id];
        r.offerTo = "";
        r.status = "assigned";
        callLog(st, r, "사무국이 " + names[id] + " 회원에게 직접 배정했습니다", now);
      }
      if (a === "callRecall") {
        if (r.status !== "unassigned") return { ok: false, error: "미배정 요청만 다시 보낼 수 있습니다." };
        r.offered = [];
        callLog(st, r, "사무국이 콜을 다시 보냈습니다", now);
        callNextOffer(st, r, names, now);
      }
      if (a === "callCancelO") {
        if (!open) return { ok: false, error: "이미 끝난 요청입니다." };
        r.status = "cancelled";
        r.offerTo = "";
        callLog(st, r, "사무국이 요청을 취소했습니다", now);
      }
      ch = true;
    }
    if (ch) await callSave(st);
    return boardPayload(st);
  }
  return { ok: false, error: "unknown action" };
}
// ============ 콜 연결 끝 ============
// ============ 펫동행 예약 ============
// (12/16) 펫동행 고정식 장례식장 예약: 입점 신청·로그인, 요금표·시간 설정, 보호자 예약·결제(시험), 업체 확정·거절·이용 완료,
// 미확정 2시간 뒤 자동 취소, 사무국 입점 승인. 자료는 settings 표의 PDH 한 칸 (시험 운영용). 정식 운영 전에 전용 표로 옮길 것.
// 결제는 아직 결제대행(PG) 계약 전이라 시험 결제로만 처리한다 (돈이 오가지 않음, test:true 표시).
// (12/17) 업체 종류 kind: fixed(고정식 장례식장) / mobile(이동식 화장차량). 이동식은 cover(서비스 시·군·구)에 든 지역 보호자에게만 보이고, 방문 주소를 받는다.
const PDH_PUBLIC = { pdhJoin: 1, pdhLogin: 1, pdhList: 1, pdhBookNew: 1, pdhBookTrack: 1, pdhBookCancel: 1, pdhMe: 1, pdhSave: 1, pdhConfirm: 1, pdhReject: 1, pdhDone: 1 };
const PDH_OFFICE = { pdhBoard: 1, pdhApprove: 1, pdhStop: 1 };
Object.assign(PUBLIC_ACTIONS, PDH_PUBLIC);
Object.assign(MANAGER_ACTIONS, PDH_OFFICE);
const PDH_PETS = [ "강아지", "고양이", "그 밖" ];
const PDH_SIZES = [ "소형", "중형", "대형" ];
const PDH_CONFIRM_MS = 2 * 3600000; // 업체가 이 시간 안에 확정하지 않으면 자동 취소·환불
const PDH_LEAD_MS = 60 * 60000; // 지금부터 1시간 뒤 시간부터 예약 가능
const PDH_FEE = 0.2; // 플랫폼 몫 20% (소비자 5% + 업체 15%)
const PDH_KST = 9 * 3600000;
function pdhYmd(t) {
  return new Date(t + PDH_KST).toISOString().slice(0, 10);
}
function pdhAt(date, time) {
  return Date.parse(date + "T" + time + ":00+09:00");
}
function pdhMoney(v) {
  const n = Math.round(Number(v));
  return n >= 0 && n <= 5000000 ? n : -1;
}
async function pdhState() {
  const row = must(await sb.from("settings").select("key,value").eq("key", "PDH").maybeSingle());
  let st = null;
  try {
    st = row && row.value ? JSON.parse(row.value) : null;
  } catch (_e) {}
  if (!st || typeof st !== "object") st = {};
  st.seq = Number(st.seq) || 0;
  st.pseq = Number(st.pseq) || 0;
  if (!st.partners || typeof st.partners !== "object") st.partners = {};
  if (!Array.isArray(st.books)) st.books = [];
  if (!Array.isArray(st.log)) st.log = [];
  return st;
}
async function pdhSave(st) {
  if (st.log.length > 200) st.log.length = 200;
  // 끝난 예약은 최근 500건만 남긴다 (정산 대상인 이용 완료 건은 정산 전까지 남긴다)
  let closed = 0;
  st.books = st.books.filter((b)=>![ "cancelled", "rejected", "expired" ].includes(b.status) || ++closed <= 500);
  must(await sb.from("settings").upsert({ key: "PDH", value: JSON.stringify(st) }));
}
function pdhLog(st, b, text, now) {
  st.log.unshift({ t: now, id: b ? b.id : "", text });
  if (b) b.hist.push({ t: now, st: b.status });
}
function pdhSweep(st, now) {
  let ch = false;
  st.books.forEach((b)=>{
    if (b.status === "pending" && b.deadline <= now) {
      b.status = "expired";
      b.refund = { at: now, amount: b.total, why: "장례식장이 2시간 안에 확정하지 않아 자동 취소" };
      pdhLog(st, b, b.biz + " 예약이 확정되지 않아 자동 취소·전액 환불했습니다", now);
      ch = true;
    }
  });
  return ch;
}
function pdhTaken(st, pid) {
  const s = {};
  st.books.forEach((b)=>{
    if (b.pid === pid && (b.status === "pending" || b.status === "confirmed")) s[b.date + " " + b.time] = 1;
  });
  return s;
}
function pdhAvail(st, p, now) {
  const sl = p.slots || {}, days = Math.min(14, Math.max(1, Number(sl.days) || 3));
  const from = Math.min(23, Math.max(0, Number(sl.from) || 0)), to = Math.min(24, Math.max(from + 1, Number(sl.to) || 24));
  const step = Math.min(240, Math.max(30, Number(sl.step) || 60));
  const taken = pdhTaken(st, p.id), blocks = {};
  (p.blocks || []).forEach((k)=>blocks[k] = 1);
  const out = [];
  for(let d = 0; d < days; d++){
    const date = pdhYmd(now + d * 86400000), times = [];
    for(let m = from * 60; m < to * 60; m += step){
      const t = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      const k = date + " " + t;
      times.push({ t, ok: pdhAt(date, t) > now + PDH_LEAD_MS && !taken[k] && !blocks[k] });
    }
    out.push({ date, times });
  }
  return out;
}
function pdhSlotOk(st, p, date, time, now) {
  return pdhAvail(st, p, now).some((d)=>d.date === date && d.times.some((x)=>x.t === time && x.ok));
}
function pdhPriceOf(p, pet, size) {
  const n = p.base && p.base[pet] ? Number(p.base[pet][size]) : 0;
  return n > 0 ? n : 0;
}
function pdhPublicPartner(st, p, now, pet, size) {
  return { id: p.id, kind: p.kind || "fixed", cover: p.cover || [], biz: p.biz, area: p.area, addr: p.addr, tel: p.tel, hours: p.hours, svc: p.svc, note: p.note,
    price: pdhPriceOf(p, pet, size), opts: p.opts || [], pickup: Number(p.pickup) || 0, avail: pdhAvail(st, p, now) };
}
function pdhBookView(b) {
  return { id: b.id, pid: b.pid, kind: b.kind || "fixed", varea: b.varea || "", biz: b.biz, area: b.area, addr: b.paddr, tel: b.ptel, pet: b.pet, size: b.size, date: b.date, time: b.time,
    items: b.items, total: b.total, pickup: b.pickup, addr2: b.addr, method: b.method, status: b.status, created: b.created, paidAt: b.paidAt,
    deadline: b.deadline, confirmedAt: b.confirmedAt || 0, reason: b.reason || "", refund: b.refund || null, test: !!b.test, hist: b.hist };
}
function pdhPartnerView(p) {
  const o = Object.assign({}, p);
  delete o.pw;
  delete o.salt;
  return o;
}
async function handlePdh(c, a, body, W) {
  const now = Date.now();
  const str = (v, n)=>String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
  const digits = (v)=>String(v || "").replace(/\D/g, "").slice(0, 11);
  const ip = String(body._ip || "").replace(/[^0-9a-fA-F.:]/g, "").slice(0, 45) || "none";
  const st = await pdhState();
  let ch = pdhSweep(st, now);
  const done = async (out)=>{
    if (ch) await pdhSave(st);
    return out;
  };
  // ----- 업체 로그인 확인 -----
  const pkPartner = async ()=>{
    const pk = String(body.pk || ""), i = pk.lastIndexOf(".");
    if (i < 0 || pk.indexOf("pdh~") !== 0) return null;
    const p = pk.slice(0, i);
    if (await c.sign(p) !== pk.slice(i + 1)) return null;
    const x = st.partners[p.slice(4)];
    return x && x.status !== "deleted" ? x : null;
  };
  // ===== 보호자 =====
  if (a === "pdhList") {
    const pet = PDH_PETS.includes(body.pet) ? body.pet : "강아지", size = PDH_SIZES.includes(body.size) ? body.size : "소형";
    const kind = body.kind === "mobile" ? "mobile" : "fixed", area = str(body.area, 20);
    const list = Object.values(st.partners).filter((p)=>p.status === "approved" && (p.kind || "fixed") === kind && pdhPriceOf(p, pet, size) > 0 &&
      (kind !== "mobile" || (p.cover || []).includes(area))).map((p)=>pdhPublicPartner(st, p, now, pet, size));
    return await done({ ok: true, partners: list, now });
  }
  if (a === "pdhBookNew") {
    const jk = "pdhbook_" + ip;
    if (await failCount(jk) >= 10) return await done({ ok: false, error: "같은 곳에서 예약이 너무 많습니다. 10분 뒤 다시 시도해 주세요." });
    const f = body.form || {};
    const p = st.partners[str(f.pid, 20)];
    if (!p || p.status !== "approved") return await done({ ok: false, error: "예약할 수 없는 장례식장입니다. 목록에서 다시 골라 주세요." });
    const pet = str(f.pet, 10), size = str(f.size, 10);
    if (!PDH_PETS.includes(pet) || !PDH_SIZES.includes(size)) return await done({ ok: false, error: "반려동물과 크기를 골라 주세요." });
    const base = pdhPriceOf(p, pet, size);
    if (!base) return await done({ ok: false, error: "이 장례식장은 고르신 반려동물을 받지 않습니다." });
    const date = str(f.date, 10), time = str(f.time, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return await done({ ok: false, error: "예약 날짜와 시간을 골라 주세요." });
    if (!pdhSlotOk(st, p, date, time, now)) return await done({ ok: false, taken: true, error: "그 시간은 방금 예약이 찼습니다. 다른 시간을 골라 주세요." });
    const phone = digits(f.phone);
    if (phone.length < 9) return await done({ ok: false, error: "연락처를 숫자 9~11자리로 적어 주세요." });
    const mobile = p.kind === "mobile", varea = str(f.area, 20);
    const pick = !mobile && !!f.pickup && Number(p.pickup) > 0, addr = str(f.addr, 100);
    if (mobile && !(p.cover || []).includes(varea)) return await done({ ok: false, error: "이 업체는 계신 지역에 가지 않습니다. 목록에서 다시 골라 주세요." });
    if (mobile && !addr) return await done({ ok: false, error: "차량이 찾아갈 주소를 적어 주세요." });
    if (pick && !addr) return await done({ ok: false, error: "운구를 고르셨으면 모시러 갈 주소를 적어 주세요." });
    if (f.consent !== true) return await done({ ok: false, error: "예약 내용 전달에 동의해 주셔야 예약할 수 있습니다." });
    const method = [ "card", "kakao", "naver", "toss", "bank" ].includes(f.method) ? f.method : "card";
    const want = Array.isArray(f.opts) ? f.opts.map(String) : [];
    const items = [ { n: (mobile ? "이동식 개별 화장 (" : "기본 개별 화장 (") + pet + " " + size + ")", v: base } ];
    (p.opts || []).forEach((o)=>{
      if (want.includes(String(o.id))) items.push({ n: o.name, v: Number(o.price) || 0 });
    });
    if (pick) items.push({ n: "운구 (집 → 장례식장)", v: Number(p.pickup) });
    const total = items.reduce((s, x)=>s + x.v, 0);
    if (Number(f.total) !== total) return await done({ ok: false, error: "요금이 바뀌었습니다. 예약 화면을 다시 열어 확인해 주세요." });
    // 결제: PG 계약 전이라 시험 결제로 처리 (실제 결제는 여기서 PG 승인 확인 뒤 예약을 만든다)
    st.seq++;
    const b = { id: "R-" + String(st.seq).padStart(4, "0"), key: rid(10) + rid(10), pid: p.id, biz: p.biz, area: p.area, paddr: p.addr, ptel: p.tel,
      pet, size, date, time, items, total, pickup: pick, addr: pick || mobile ? addr : "", kind: mobile ? "mobile" : "fixed", varea: mobile ? varea : "", phone, memo: str(f.memo, 300), method,
      status: "pending", created: now, paidAt: now, deadline: now + PDH_CONFIRM_MS, test: true, hist: [] };
    st.books.unshift(b);
    pdhLog(st, b, p.biz + " 예약 " + date + " " + time + " (" + total.toLocaleString("ko-KR") + "원 시험 결제)", now);
    await failAdd(jk);
    ch = true;
    return await done({ ok: true, id: b.id, key: b.key, book: pdhBookView(b) });
  }
  if (a === "pdhBookTrack" || a === "pdhBookCancel") {
    const b = st.books.find((x)=>x.id === str(body.id, 12) && x.key === String(body.key || ""));
    if (!b) return await done({ ok: false, gone: true, error: "예약을 찾을 수 없습니다." });
    if (a === "pdhBookCancel") {
      if (b.status !== "pending" && b.status !== "confirmed") return await done({ ok: false, error: "이미 끝났거나 취소된 예약입니다.", book: pdhBookView(b) });
      if (b.status === "confirmed" && pdhAt(b.date, b.time) - now < 24 * 3600000) return await done({ ok: false, error: "예약 24시간 전부터는 앱에서 취소할 수 없습니다. 장례식장에 전화로 문의해 주세요.", book: pdhBookView(b) });
      b.status = "cancelled";
      b.refund = { at: now, amount: b.total, why: "보호자 취소" };
      pdhLog(st, b, b.biz + " 예약을 보호자가 취소했습니다 (전액 환불)", now);
      ch = true;
    }
    return await done({ ok: true, book: pdhBookView(b), now });
  }
  // ===== 장례식장 (입점 업체) =====
  if (a === "pdhJoin") {
    const jk = "pdhjoin_" + ip;
    if (await failCount(jk) >= 5) return await done({ ok: false, error: "같은 곳에서 신청이 너무 많습니다. 10분 뒤 다시 시도해 주세요." });
    const f = body.form || {};
    const biz = str(f.biz, 40), owner = str(f.owner, 20), phone = digits(f.phone), pw = String(f.pw || "");
    if (!biz) return await done({ ok: false, error: "상호를 적어 주세요." });
    if (!owner) return await done({ ok: false, error: "대표자 이름을 적어 주세요." });
    if (phone.length < 10) return await done({ ok: false, error: "대표자 휴대폰 번호를 적어 주세요. 로그인할 때 씁니다." });
    if (pw.length < 6 || pw.length > 40) return await done({ ok: false, error: "비밀번호는 6자 이상으로 정해 주세요." });
    const area = str(f.area, 20);
    if (!CALL_AREAS[area]) return await done({ ok: false, error: "장례식장이 있는 지역을 골라 주세요." });
    const addr = str(f.addr, 100);
    if (!addr) return await done({ ok: false, error: "장례식장 주소를 적어 주세요." });
    const reg = str(f.reg, 30);
    if (!reg) return await done({ ok: false, error: "동물장묘업 등록번호를 적어 주세요." });
    const kind = f.kind === "mobile" ? "mobile" : "fixed";
    const cover = kind === "mobile" ? (Array.isArray(f.cover) ? f.cover : []).map((x)=>str(x, 20)).filter((x, i, a)=>CALL_AREAS[x] && a.indexOf(x) === i).slice(0, 40) : [];
    if (kind === "mobile" && !cover.length) return await done({ ok: false, error: "차량이 가는 지역(시·군·구)을 하나 이상 골라 주세요." });
    if (f.consent !== true) return await done({ ok: false, error: "입점 조건과 플랫폼 몫(결제액의 20%)에 동의해 주셔야 신청할 수 있습니다." });
    if (Object.values(st.partners).some((p)=>p.phone === phone && p.status !== "deleted")) return await done({ ok: false, error: "이미 이 번호로 신청한 업체가 있습니다. 로그인해 주세요." });
    st.pseq++;
    const id = "P" + String(st.pseq).padStart(3, "0"), salt = rid(10) + rid(10);
    st.partners[id] = { id, kind, cover, biz, owner, phone, reg, area, addr, tel: str(f.tel, 20), hours: str(f.hours, 40), svc: str(f.svc, 30) || "화장", note: "",
      status: "pending", salt, pw: await sha(salt + "|" + pw), base: {}, opts: [], pickup: 0, slots: { days: 3, from: 9, to: 18, step: 60 }, blocks: [], at: now };
    st.log.unshift({ t: now, id, text: biz + (kind === "mobile" ? " (이동식)" : "") + " 입점 신청이 들어왔습니다" });
    await failAdd(jk);
    ch = true;
    return await done({ ok: true, joined: true });
  }
  if (a === "pdhLogin") {
    const phone = digits(body.phone), jk = "pdhlogin_" + phone;
    if (await failCount(jk) >= 8) return await done({ ok: false, error: "비밀번호를 여러 번 틀렸습니다. 10분 뒤 다시 시도해 주세요." });
    const p = Object.values(st.partners).find((x)=>x.phone === phone && x.status !== "deleted");
    if (!p || await sha(p.salt + "|" + String(body.pw || "")) !== p.pw) {
      await failAdd(jk);
      return await done({ ok: false, error: "휴대폰 번호나 비밀번호가 맞지 않습니다." });
    }
    const pl = "pdh~" + p.id;
    return await done({ ok: true, pk: pl + "." + await c.sign(pl), name: p.biz });
  }
  if (a === "pdhMe" || a === "pdhSave" || a === "pdhConfirm" || a === "pdhReject" || a === "pdhDone") {
    const p = await pkPartner();
    if (!p) return await done({ ok: false, auth: true, error: "다시 로그인해 주세요." });
    if (a === "pdhSave") {
      const f = body.form || {};
      p.tel = str(f.tel, 20);
      p.hours = str(f.hours, 40);
      p.svc = str(f.svc, 30) || p.svc;
      p.note = str(f.note, 80);
      const addr = str(f.addr, 100);
      if (addr) p.addr = addr;
      const base = {};
      for (const pet of PDH_PETS){
        base[pet] = {};
        for (const size of PDH_SIZES){
          const v = pdhMoney(f.base && f.base[pet] ? f.base[pet][size] : 0);
          if (v < 0) return await done({ ok: false, error: pet + " " + size + " 요금을 0~500만 원 사이 숫자로 적어 주세요." });
          base[pet][size] = v;
        }
      }
      const opts = [];
      (Array.isArray(f.opts) ? f.opts : []).slice(0, 8).forEach((o, i)=>{
        const name = str(o && o.name, 30), price = pdhMoney(o && o.price);
        if (name && price >= 0) opts.push({ id: "o" + (i + 1), name, price });
      });
      const pickup = p.kind === "mobile" ? 0 : pdhMoney(f.pickup);
      if (p.kind === "mobile") {
        const cover = (Array.isArray(f.cover) ? f.cover : []).map((x)=>str(x, 20)).filter((x, i, a)=>CALL_AREAS[x] && a.indexOf(x) === i).slice(0, 40);
        if (!cover.length) return await done({ ok: false, error: "차량이 가는 지역을 하나 이상 골라 주세요." });
        p.cover = cover;
      }
      if (pickup < 0) return await done({ ok: false, error: "운구 요금을 숫자로 적어 주세요. 운구를 하지 않으면 0을 적어 주세요." });
      const sl = f.slots || {}, from = Number(sl.from), to = Number(sl.to), step = Number(sl.step), days = Number(sl.days);
      if (!(from >= 0 && from <= 23 && to > from && to <= 24)) return await done({ ok: false, error: "예약 받는 시간을 다시 골라 주세요." });
      if (![ 30, 60, 90, 120, 180 ].includes(step)) return await done({ ok: false, error: "예약 간격을 골라 주세요." });
      if (!(days >= 1 && days <= 14)) return await done({ ok: false, error: "예약 받는 날 수를 골라 주세요." });
      p.base = base;
      p.opts = opts;
      p.pickup = pickup;
      p.slots = { days, from, to, step };
      p.blocks = (Array.isArray(f.blocks) ? f.blocks : []).map((k)=>str(k, 16)).filter((k)=>/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(k) && pdhAt(k.slice(0, 10), k.slice(11)) > now - 86400000).slice(0, 300);
      ch = true;
    }
    if (a === "pdhConfirm" || a === "pdhReject" || a === "pdhDone") {
      const b = st.books.find((x)=>x.id === str(body.id, 12) && x.pid === p.id);
      if (!b) return await done({ ok: false, error: "예약을 찾을 수 없습니다." });
      if (a === "pdhConfirm") {
        if (b.status !== "pending") return await done({ ok: false, error: b.status === "expired" ? "확정 시간이 지나 자동 취소된 예약입니다." : "이미 처리된 예약입니다." });
        b.status = "confirmed";
        b.confirmedAt = now;
        pdhLog(st, b, p.biz + "에서 예약을 확정했습니다", now);
      } else if (a === "pdhReject") {
        if (b.status !== "pending" && b.status !== "confirmed") return await done({ ok: false, error: "이미 처리된 예약입니다." });
        b.status = "rejected";
        b.reason = str(body.reason, 100) || "장례식장 사정";
        b.refund = { at: now, amount: b.total, why: "장례식장 거절: " + b.reason };
        pdhLog(st, b, p.biz + "에서 예약을 받지 못한다고 알렸습니다 (전액 환불)", now);
      } else {
        if (b.status !== "confirmed") return await done({ ok: false, error: "확정된 예약만 이용 완료로 바꿀 수 있습니다." });
        if (pdhAt(b.date, b.time) > now + 3600000) return await done({ ok: false, error: "예약 시간이 지난 뒤에 이용 완료를 눌러 주세요." });
        b.status = "done";
        b.doneAt = now;
        b.settle = { fee: Math.round(b.total * PDH_FEE), payout: b.total - Math.round(b.total * PDH_FEE), paid: false };
        pdhLog(st, b, p.biz + " 장례를 마쳤습니다 (정산 대상)", now);
      }
      ch = true;
    }
    const mine = st.books.filter((b)=>b.pid === p.id).slice(0, 200).map((b)=>Object.assign(pdhBookView(b), { phone: b.phone, memo: b.memo, settle: b.settle || null }));
    return await done({ ok: true, me: pdhPartnerView(p), books: mine, avail: pdhAvail(st, p, now), now });
  }
  // ===== 사무국 =====
  if (PDH_OFFICE[a]) {
    if (!W || (W.role !== "manager" && W.role !== "admin")) return await done({ ok: false, error: "권한이 없습니다." });
    if (a === "pdhApprove" || a === "pdhStop") {
      const p = st.partners[str(body.pid, 20)];
      if (!p) return await done({ ok: false, error: "업체를 찾을 수 없습니다." });
      if (a === "pdhApprove") {
        p.status = "approved";
        st.log.unshift({ t: now, id: p.id, text: p.biz + " 입점을 승인했습니다" });
      } else {
        p.status = body.stop ? "stopped" : "approved";
        st.log.unshift({ t: now, id: p.id, text: p.biz + (body.stop ? " 예약 받기를 중지했습니다" : " 예약 받기를 다시 열었습니다") });
      }
      ch = true;
    }
    return await done({ ok: true, partners: Object.values(st.partners).map(pdhPartnerView), books: st.books.slice(0, 300).map((b)=>Object.assign(pdhBookView(b), { settle: b.settle || null })), log: st.log.slice(0, 60), now });
  }
  return await done({ ok: false, error: "unknown action" });
}
// ============ 펫동행 예약 끝 ============
Deno.serve(async (req)=>{
  if (req.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: CORS
  });
  const c = new Ctx();
  try {
    const u = new URL(req.url);
    if (req.method === "GET") return await handleGet(c, u.searchParams);
    if (req.method === "POST") {
      let body;
      try {
        body = JSON.parse(await req.text());
      } catch (_e) {
        return json({
          ok: false,
          error: "요청 형식이 올바르지 않습니다."
        });
      }
      body = body || {};
      body._ip = String(req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
      return json(await handlePost(c, body));
    }
    return json({
      ok: false,
      error: "method"
    }, 405);
  } catch (err) {
    return json({
      ok: false,
      error: String(err?.message || err)
    });
  }
});
// (11/6) GitHub Actions 자동 배포 시험
