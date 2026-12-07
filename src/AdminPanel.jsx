import React, { useEffect, useState } from "react";
import { API_BASE_URL } from "./api.js";
import { Shield, LayoutDashboard, Users, KeyRound, ScrollText, LogOut, Search, Ban, CheckCircle2, Plus, RefreshCw, Server, Activity } from "lucide-react";
import "./admin.css";

const TOKEN_KEY = "hicall_admin_token";
const endpoint = path => (API_BASE_URL || "") + "/api/admin" + path;
async function request(path, token, options = {}) {
  const res = await fetch(endpoint(path), { ...options, headers: {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: "Bearer " + token } : {}), ...(options.headers || {})
  }});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "خطا در ارتباط با سرور");
  return data;
}
const number = n => Number(n || 0).toLocaleString("fa-IR");
const date = n => n ? new Date(n).toLocaleString("fa-IR") : "بدون تاریخ انقضا";
const bytes = n => n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + " GB" : (n / 1024 ** 2).toFixed(0) + " MB";

export default function AdminPanel() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [admin, setAdmin] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [section, setSection] = useState("dashboard");
  const [dashboard, setDashboard] = useState(null);
  const [users, setUsers] = useState([]);
  const [licenses, setLicenses] = useState([]);
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState("");
  const [label, setLabel] = useState("");
  const [maxDevices, setMaxDevices] = useState("1");
  const [expires, setExpires] = useState("");
  const [newKey, setNewKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async (target = section, authToken = token) => {
    setBusy(true); setError("");
    try {
      if (target === "dashboard") setDashboard(await request("/dashboard", authToken));
      if (target === "users") setUsers((await request("/users?q=" + encodeURIComponent(search), authToken)).users);
      if (target === "licenses") setLicenses((await request("/licenses", authToken)).licenses);
      if (target === "logs") setLogs((await request("/logs", authToken)).logs);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (!token) return;
    request("/me", token).then(d => setAdmin(d.admin.username)).catch(() => { localStorage.removeItem(TOKEN_KEY); setToken(""); });
  }, [token]);
  useEffect(() => { if (token) load(section); }, [token, section]);
  const login = async e => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const d = await request("/login", "", { method: "POST", body: JSON.stringify({ username, password }) });
      localStorage.setItem(TOKEN_KEY, d.token); setAdmin(d.admin.username); setToken(d.token); setPassword("");
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const logout = () => { localStorage.removeItem(TOKEN_KEY); setToken(""); setAdmin(""); setDashboard(null); };
  const block = async (id, blocked) => {
    try { await request("/users/" + id + "/block", token, { method: "PATCH", body: JSON.stringify({ blocked }) }); await load("users"); }
    catch (e) { setError(e.message); }
  };
  const createLicense = async e => {
    e.preventDefault();
    try {
      const expiresAt = expires ? new Date(expires + "T23:59:59").getTime() : null;
      const d = await request("/licenses", token, { method: "POST", body: JSON.stringify({ label, maxDevices: Number(maxDevices), expiresAt }) });
      setNewKey(d.license.key); setLabel(""); setExpires(""); await load("licenses");
    } catch (e) { setError(e.message); }
  };
  const revoke = async id => {
    if (!window.confirm("این مجوز لغو شود؟")) return;
    try { await request("/licenses/" + id + "/revoke", token, { method: "POST" }); await load("licenses"); }
    catch (e) { setError(e.message); }
  };

  if (!token || !admin) return <div className="admin-login" dir="rtl">
    <form className="admin-login-card" onSubmit={login}>
      <div className="admin-brand-icon"><Shield size={30}/></div>
      <span className="admin-eyebrow">HI-CALL · CONTROL CENTER</span>
      <h1>ورود مدیر سیستم</h1><p>این بخش فقط برای مدیر ارشد سامانه است.</p>
      {error && <div className="admin-error">{error}</div>}
      <label>نام کاربری مدیر<input dir="ltr" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required /></label>
      <label>رمز عبور<input dir="ltr" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required /></label>
      <button className="admin-primary" disabled={busy}>{busy ? "در حال ورود…" : "ورود امن به پنل"}</button>
      <small>اطلاعات ورود از تنظیمات امن سرور دریافت می‌شود.</small>
    </form>
  </div>;

  const menu = [
    ["dashboard","نمای کلی",LayoutDashboard],["users","مدیریت کاربران",Users],
    ["licenses","مدیریت لایسنس‌ها",KeyRound],["logs","گزارش فعالیت‌ها",ScrollText]
  ];
  const counts = dashboard?.counts;
  return <div className="admin-shell" dir="rtl">
    <aside className="admin-sidebar">
      <div className="admin-logo"><div><Shield/></div><span><b>HI-CALL</b><small>ADMIN CONSOLE</small></span></div>
      <div className="admin-side-caption">مدیریت سامانه</div>
      {menu.map(([id,title,Icon])=><button key={id} className={section===id?"active":""} onClick={()=>setSection(id)}><Icon size={18}/>{title}</button>)}
      <div className="admin-side-bottom"><span className="admin-online-dot"/> سرور متصل <button onClick={logout}><LogOut size={16}/> خروج از پنل</button></div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><div><span>مرکز کنترل</span><b>{menu.find(x=>x[0]===section)?.[1]}</b></div><div className="admin-profile"><span className="admin-avatar"><Shield size={17}/></span><span><b>{admin}</b><small>مدیر ارشد</small></span><button title="خروج" onClick={logout}><LogOut size={17}/></button></div></header>
      <div className="admin-content">
        {error && <div className="admin-error admin-notice">{error}<button onClick={()=>setError("")}>×</button></div>}
        <div className="admin-page-heading"><div><h1>{menu.find(x=>x[0]===section)?.[1]}</h1><p>مدیریت و پایش سامانه Hi-Call</p></div><button className="admin-refresh" onClick={()=>load()}><RefreshCw size={16}/> بروزرسانی</button></div>
        {section==="dashboard" && <>{counts ? <>
          <div className="admin-stat-grid">
            {[[ "کل کاربران",counts.users,Users],["کاربران آنلاین",dashboard.onlineUsers,Activity],["تماس‌های فعال",dashboard.activeCalls,Activity],["گفتگوها",counts.conversations,LayoutDashboard],["کل پیام‌ها",counts.messages,ScrollText],["لایسنس فعال",counts.activeLicenses,KeyRound]] .map(([t,v,I])=><div className="admin-stat" key={t}><span><I size={19}/></span><small>{t}</small><strong>{number(v)}</strong></div>)}
          </div>
          <div className="admin-panels">
            <section className="admin-card"><h3><Server size={18}/> وضعیت سرور</h3><div className="admin-metric"><span>وضعیت پردازش</span><b className="admin-good">فعال</b></div><div className="admin-metric"><span>مدت فعالیت</span><b>{number(Math.floor(dashboard.server.uptime/3600))} ساعت</b></div><div className="admin-metric"><span>مصرف حافظه فرایند</span><b>{bytes(dashboard.server.memoryUsed)}</b></div><div className="admin-metric"><span>حافظه کل سیستم</span><b>{bytes(dashboard.server.memoryTotal)}</b></div><div className="admin-metric"><span>هسته پردازنده</span><b>{number(dashboard.server.cpuCores)}</b></div>{dashboard.server.disk&&<div className="admin-metric"><span>فضای دیسک آزاد</span><b>{bytes(dashboard.server.disk.free)} / {bytes(dashboard.server.disk.total)}</b></div>}</section>
            <section className="admin-card"><h3><Activity size={18}/> آمار محتوا</h3><div className="admin-metric"><span>فایل‌های ارسال‌شده</span><b>{number(counts.files)}</b></div><div className="admin-metric"><span>ویدیوهای گالری</span><b>{number(counts.videos)}</b></div><div className="admin-metric"><span>کاربران مسدود</span><b>{number(counts.blockedUsers)}</b></div><div className="admin-note">آمار مستقیماً از پایگاه داده و وضعیت زنده سرور خوانده می‌شود.</div></section>
          </div>
        </>:<div className="admin-card">در حال دریافت آمار…</div>}</>}
        {section==="users" && <section className="admin-card"><div className="admin-table-head"><h3>کاربران ثبت‌نام‌شده</h3><div className="admin-search"><Search size={16}/><input placeholder="جست‌وجوی نام یا نام کاربری" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>e.key==="Enter"&&load("users")}/><button onClick={()=>load("users")}>جست‌وجو</button></div></div><div className="admin-table-wrap"><table><thead><tr><th>شناسه</th><th>کاربر</th><th>تاریخ ثبت‌نام</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td>#{number(u.id)}</td><td><b>{u.name}</b><small dir="ltr">@{u.username}</small></td><td>{date(u.created_at)}</td><td><span className={u.is_blocked?"admin-status blocked":"admin-status"}>{u.is_blocked?"مسدود":"فعال"}</span></td><td><button className={u.is_blocked?"admin-action":"admin-action danger"} onClick={()=>block(u.id,!u.is_blocked)}>{u.is_blocked?<><CheckCircle2 size={15}/> رفع مسدودی</>:<><Ban size={15}/> مسدود کردن</>}</button></td></tr>)}</tbody></table>{!users.length&&<div className="admin-empty">کاربری پیدا نشد.</div>}</div></section>}
        {section==="licenses" && <><section className="admin-card"><h3><Plus size={18}/> صدور لایسنس دستی</h3><form className="admin-license-form" onSubmit={createLicense}><label>عنوان یا نام مشتری<input value={label} onChange={e=>setLabel(e.target.value)} placeholder="مثلاً شرکت نمونه" required/></label><label>تعداد دستگاه مجاز<input type="number" min="1" max="50" value={maxDevices} onChange={e=>setMaxDevices(e.target.value)}/></label><label>تاریخ انقضا (اختیاری)<input type="date" value={expires} onChange={e=>setExpires(e.target.value)}/></label><button className="admin-primary"><Plus size={16}/> صدور لایسنس</button></form>{newKey&&<div className="admin-key-result"><b>کلید جدید؛ فقط همین یک‌بار نمایش داده می‌شود:</b><code dir="ltr">{newKey}</code><button onClick={()=>navigator.clipboard?.writeText(newKey)}>کپی کلید</button></div>}</section><section className="admin-card"><h3>لایسنس‌های صادرشده</h3><div className="admin-table-wrap"><table><thead><tr><th>عنوان</th><th>دستگاه‌ها</th><th>انقضا</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{licenses.map(l=><tr key={l.id}><td>{l.label}</td><td>{number(l.devices)} / {number(l.max_devices)}</td><td>{date(l.expires_at)}</td><td><span className={l.status==="active"?"admin-status":"admin-status blocked"}>{l.status==="active"?"فعال":"لغوشده"}</span></td><td>{l.status==="active"&&<button className="admin-action danger" onClick={()=>revoke(l.id)}>لغو مجوز</button>}</td></tr>)}</tbody></table>{!licenses.length&&<div className="admin-empty">هنوز لایسنسی صادر نشده است.</div>}</div></section></>}
        {section==="logs" && <section className="admin-card"><h3>آخرین رویدادهای مدیریتی</h3><div className="admin-table-wrap"><table><thead><tr><th>مدیر</th><th>رویداد</th><th>جزئیات</th><th>IP</th><th>زمان</th></tr></thead><tbody>{logs.map(l=><tr key={l.id}><td>{l.username||"سیستم"}</td><td dir="ltr">{l.action}</td><td dir="ltr">{l.details||"—"}</td><td dir="ltr">{l.ip}</td><td>{date(l.created_at)}</td></tr>)}</tbody></table>{!logs.length&&<div className="admin-empty">گزارشی ثبت نشده است.</div>}</div></section>}
      </div>
    </main>
  </div>;
}
