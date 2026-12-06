import React, { useEffect, useState } from "react";
import { getToken } from "./api.js";
import {
  Settings, UserRound, Palette, Bell, Mic, ShieldCheck, Info, X,
  Save, LogOut, Volume2, Play, Check, Monitor, Smartphone, SlidersHorizontal, Camera
} from "lucide-react";

const PREF_KEY = "hicall_settings_v1";
const accents = [
  { id: "violet", label: "بنفش", color: "#9b82f6" },
  { id: "blue", label: "آبی", color: "#4387f5" },
  { id: "cyan", label: "فیروزه‌ای", color: "#35b9c9" },
  { id: "rose", label: "صورتی", color: "#e879a8" },
];

const sections = [
  { id: "account", label: "حساب کاربری", icon: UserRound },
  { id: "appearance", label: "ظاهر برنامه", icon: Palette },
  { id: "notifications", label: "اعلان‌ها", icon: Bell },
  { id: "devices", label: "صدا و دستگاه‌ها", icon: Volume2 },
  { id: "chat", label: "تجربه گفتگو", icon: SlidersHorizontal },
  { id: "privacy", label: "حریم خصوصی", icon: ShieldCheck },
  { id: "about", label: "درباره Hi-Call", icon: Info },
];

function readPrefs() {
  const defaults = { accent: "violet", compact: false, reducedMotion: false, messageNotifications: true, callSound: true, fontScale: "normal", sendOnEnter: true, showTimestamps: true, autoScroll: true };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(PREF_KEY) || "{}") }; }
  catch { return defaults; }
}

export default function SettingsPanel({ user, nameDraft, setNameDraft, onSaveName, onLogout, onClose, avatarRef, onUploadAvatar, onRemoveAvatar }) {
  const [section, setSection] = useState("account");
  const [prefs, setPrefs] = useState(readPrefs);
  const [permission, setPermission] = useState(() => ("Notification" in window ? Notification.permission : "unsupported"));
  const [deviceStatus, setDeviceStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const accent = accents.find(x => x.id === prefs.accent) || accents[0];
    document.documentElement.style.setProperty("--hc-blue", accent.color);
    document.documentElement.style.setProperty("--hc-blue-bright", accent.color);
    document.documentElement.style.setProperty("--settings-accent", accent.color);
    document.documentElement.dataset.hcCompact = String(!!prefs.compact);
    document.documentElement.dataset.hcReducedMotion = String(!!prefs.reducedMotion);
    document.documentElement.dataset.hcFontScale = prefs.fontScale || "normal";
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
    window.dispatchEvent(new Event("hicall-settings-changed"));
  }, [prefs]);

  function updatePref(key, value) {
    setPrefs(p => ({ ...p, [key]: value }));
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  }

  async function enableNotifications() {
    if (!("Notification" in window)) return setPermission("unsupported");
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
    } catch { setPermission(Notification.permission); }
  }

  async function testMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) return setDeviceStatus("مرورگر از دسترسی به میکروفون پشتیبانی نمی‌کند.");
    setBusy(true); setDeviceStatus("در حال بررسی دسترسی میکروفون…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tracks = stream.getTracks();
      tracks.forEach(track => track.stop());
      setDeviceStatus("میکروفون در دسترس است و مجوز آن فعال است.");
    } catch {
      setDeviceStatus("دسترسی به میکروفون داده نشد. مجوز سایت را در مرورگر بررسی کن.");
    } finally { setBusy(false); }
  }

  async function testSpeaker() {
    let ctx;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error("unsupported");
      ctx = new AudioCtx();
      if (ctx.state === "suspended") await ctx.resume();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 660;
      gain.gain.value = 0.07;
      oscillator.connect(gain); gain.connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.35);
      oscillator.onended = () => ctx.close();
      setDeviceStatus("صدای آزمایشی پخش شد. اگر چیزی نشنیدی خروجی صدای ویندوز را بررسی کن.");
    } catch {
      if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
      setDeviceStatus("امکان پخش صدای آزمایشی وجود ندارد.");
    }
  }

  const permissionLabel = permission === "granted" ? "فعال" : permission === "denied" ? "مسدود شده در مرورگر" : permission === "unsupported" ? "پشتیبانی نمی‌شود" : "هنوز فعال نشده";

  return <div className="settings-backdrop" role="dialog" aria-modal="true" aria-label="تنظیمات Hi-Call" dir="rtl">
    <section className="settings-window">
      <header className="settings-header">
        <div className="settings-heading">
          <div className="settings-logo"><Settings size={21} /></div>
          <div><h1>تنظیمات</h1><p>مدیریت حساب و تجربه Hi-Call</p></div>
        </div>
        <button className="settings-close" onClick={onClose} aria-label="بستن تنظیمات"><X size={20} /></button>
      </header>

      <div className="settings-body">
        <aside className="settings-nav">
          <div className="settings-nav-caption">تنظیمات حساب و برنامه</div>
          {sections.map(item => {
            const Icon = item.icon;
            return <button key={item.id} className={section === item.id ? "active" : ""} onClick={() => setSection(item.id)}>
              <Icon size={17} /><span>{item.label}</span>
            </button>;
          })}
          <div className="settings-nav-foot"><ShieldCheck size={15} /> تنظیمات روی همین مرورگر ذخیره می‌شوند.</div>
        </aside>

        <main className="settings-content">
          {section === "account" && <>
            <div className="settings-title-row"><div><h2>حساب کاربری</h2><p>اطلاعات نمایشی حساب خود را مدیریت کن.</p></div><UserRound size={22} /></div>
            <div className="settings-card account-card">
              <div className="settings-avatar">{user.avatarUrl ? <img src={user.avatarUrl + "?t=" + encodeURIComponent(getToken())} alt="" /> : (user.name || "?").slice(0, 1)}</div>
              <div><b>{user.name}</b><span dir="ltr">@{user.username}</span><small>حساب فعال Hi-Call</small></div>
            </div>
            <div className="settings-card settings-profile-photo">
              <input ref={avatarRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={onUploadAvatar} />
              <div className="settings-profile-photo-copy"><Camera size={18} /><div><b>عکس پروفایل</b><span>عکس دلخواهت را انتخاب کن تا برای دوستانت نمایش داده شود. حداکثر ۵ مگابایت.</span></div></div>
              <div className="settings-profile-photo-actions">
                <button type="button" onClick={() => avatarRef?.current?.click()}>انتخاب عکس</button>
                {user.avatarUrl && <button type="button" className="remove-photo" onClick={onRemoveAvatar}>حذف عکس</button>}
              </div>
            </div>
            <div className="settings-field-group">
              <label htmlFor="settings-display-name">نام نمایشی</label>
              <input id="settings-display-name" className="settings-input" value={nameDraft} onChange={e => setNameDraft(e.target.value)} maxLength={30} placeholder="نام نمایشی خود را وارد کن" />
              <small>این نام برای دوستانت در گفتگوها نمایش داده می‌شود.</small>
            </div>
            <button className="settings-primary" disabled={!nameDraft.trim() || nameDraft.trim() === user.name} onClick={onSaveName}><Save size={16} /> ذخیره تغییرات</button>
          </>}

          {section === "appearance" && <>
            <div className="settings-title-row"><div><h2>ظاهر برنامه</h2><p>رنگ تأکیدی رابط کاربری را انتخاب کن.</p></div><Palette size={22} /></div>
            <div className="settings-card">
              <h3>رنگ رابط کاربری</h3><p>این انتخاب ذخیره می‌شود و رنگ بخش‌های برجسته را تغییر می‌دهد.</p>
              <div className="settings-accent-list">{accents.map(a => <button key={a.id} className={prefs.accent === a.id ? "selected" : ""} onClick={() => updatePref("accent", a.id)}><i style={{ background: a.color }} />{a.label}{prefs.accent === a.id && <Check size={15} />}</button>)}</div>
            </div>
            <div className="settings-card settings-preview">
              <div><Monitor size={18} /><span>پیش‌نمایش رابط کاربری</span></div>
              <div className="preview-strip"><i /><i /><i /></div>
              <small>حالت تیره برای نسخه فعلی Hi-Call فعال است.</small>
            </div>
          </>}

          {section === "notifications" && <>
            <div className="settings-title-row"><div><h2>اعلان‌ها</h2><p>وضعیت مجوز اعلان‌های مرورگر را بررسی کن.</p></div><Bell size={22} /></div>
            <div className="settings-card settings-status-card"><div className="settings-status-icon"><Bell size={19} /></div><div><b>اعلان‌های مرورگر</b><span>وضعیت: {permissionLabel}</span></div><i className={permission === "granted" ? "status-ok" : ""} /></div>
            {permission === "default" && <button className="settings-primary" onClick={enableNotifications}>فعال‌سازی اعلان‌ها</button>}
            {permission === "denied" && <p className="settings-note">اعلان‌ها از تنظیمات مجوز سایت در مرورگر مسدود شده‌اند. از آیکون کنار آدرس سایت، دسترسی Notifications را تغییر بده.</p>}
            {permission === "granted" && <p className="settings-note success">مجوز اعلان فعال است؛ پیام‌های جدید در پس‌زمینه می‌توانند اعلان ایجاد کنند.</p>}
            {permission === "unsupported" && <p className="settings-note">این مرورگر از اعلان‌های دسکتاپ پشتیبانی نمی‌کند.</p>}
          </>}

          {section === "devices" && <>
            <div className="settings-title-row"><div><h2>صدا و دستگاه‌ها</h2><p>پیش از شروع تماس، ورودی و خروجی صدا را بررسی کن.</p></div><Volume2 size={22} /></div>
            <div className="settings-card device-card"><div className="settings-device-icon"><Mic size={19} /></div><div><b>میکروفون</b><span>بررسی دسترسی ورودی صدا</span></div><button onClick={testMicrophone} disabled={busy}>{busy ? "در حال بررسی…" : "تست میکروفون"}</button></div>
            <div className="settings-card device-card"><div className="settings-device-icon"><Volume2 size={19} /></div><div><b>بلندگو / هدفون</b><span>پخش صدای آزمایشی کوتاه</span></div><button onClick={testSpeaker}><Play size={14} /> تست صدا</button></div>
            {deviceStatus && <div className="settings-note" role="status">{deviceStatus}</div>}
            <p className="settings-hint"><Smartphone size={15} /> تماس‌ها از دستگاه‌های پیش‌فرض انتخاب‌شده در تنظیمات مرورگر و سیستم استفاده می‌کنند.</p>
          </>}


          {section === "chat" && <>
            <div className="settings-title-row"><div><h2>تجربه گفتگو</h2><p>رفتار اعلان‌ها و چیدمان محیط گفتگو را مطابق سلیقه‌ات تنظیم کن.</p></div><SlidersHorizontal size={22} /></div>
            <div className="settings-card settings-preference">
              <div><b>اعلان پیام‌های جدید</b><span>وقتی پیام تازه‌ای دریافت می‌کنی، اعلان دسکتاپ نمایش داده شود.</span></div>
              <button type="button" role="switch" aria-checked={!!prefs.messageNotifications} className={prefs.messageNotifications ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("messageNotifications", !prefs.messageNotifications)}><i /></button>
            </div>
            <div className="settings-card settings-preference">
              <div><b>صدای تماس ورودی</b><span>هنگام دریافت تماس، زنگ هشدار پخش شود.</span></div>
              <button type="button" role="switch" aria-checked={!!prefs.callSound} className={prefs.callSound ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("callSound", !prefs.callSound)}><i /></button>
            </div>
            <div className="settings-card settings-preference">
              <div><b>چیدمان فشرده</b><span>فاصله ردیف‌ها و بخش‌های گفتگو کمتر می‌شود.</span></div>
              <button type="button" role="switch" aria-checked={!!prefs.compact} className={prefs.compact ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("compact", !prefs.compact)}><i /></button>
            </div>
            <div className="settings-card settings-preference">
              <div><b>کاهش انیمیشن‌ها</b><span>حرکت‌ها و جلوه‌های متحرک رابط کاربری محدود می‌شوند.</span></div>
              <button type="button" role="switch" aria-checked={!!prefs.reducedMotion} className={prefs.reducedMotion ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("reducedMotion", !prefs.reducedMotion)}><i /></button>
            </div>
            <div className="settings-card">
              <h3>اندازه نوشته‌ها</h3><p>خوانایی متن‌ها را در رابط کاربری تغییر بده.</p>
              <div className="settings-accent-list">
                {[{id:"small",label:"کوچک"},{id:"normal",label:"معمولی"},{id:"large",label:"بزرگ"}].map(x => <button key={x.id} className={(prefs.fontScale || "normal") === x.id ? "selected" : ""} onClick={() => updatePref("fontScale", x.id)}>{x.label}{(prefs.fontScale || "normal") === x.id && <Check size={15} />}</button>)}
              </div>
            </div>
            <div className="settings-card settings-preference">
              <div><b>ارسال با کلید Enter</b><span>با خاموش‌کردن این گزینه، Enter پیام را ارسال نمی‌کند.</span></div>
              <button type="button" role="switch" aria-label="ارسال با کلید Enter" aria-checked={!!prefs.sendOnEnter} className={prefs.sendOnEnter ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("sendOnEnter", !prefs.sendOnEnter)}><i /></button>
            </div>
            <div className="settings-card settings-preference">
              <div><b>نمایش زمان پیام‌ها</b><span>زمان ارسال را زیر هر پیام نشان بده.</span></div>
              <button type="button" role="switch" aria-label="نمایش زمان پیام‌ها" aria-checked={!!prefs.showTimestamps} className={prefs.showTimestamps ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("showTimestamps", !prefs.showTimestamps)}><i /></button>
            </div>
            <div className="settings-card settings-preference">
              <div><b>پایین‌رفتن خودکار گفتگو</b><span>با رسیدن پیام جدید، آخرین پیام نمایش داده شود.</span></div>
              <button type="button" role="switch" aria-label="پایین‌رفتن خودکار گفتگو" aria-checked={!!prefs.autoScroll} className={prefs.autoScroll ? "settings-switch on" : "settings-switch"} onClick={() => updatePref("autoScroll", !prefs.autoScroll)}><i /></button>
            </div>
            <div className="settings-note">میانبر جست‌وجو در برنامه: <b dir="ltr">Ctrl + K</b></div>
          </>}

          {section === "privacy" && <>
            <div className="settings-title-row"><div><h2>حریم خصوصی و امنیت</h2><p>اطلاعات حساب و نشست خود را مدیریت کن.</p></div><ShieldCheck size={22} /></div>
            <div className="settings-card privacy-row"><ShieldCheck size={20} /><div><b>نشست ورود</b><span>توکن ورود برای حفظ وضعیت حساب در مرورگر نگهداری می‌شود.</span></div></div>
            <div className="settings-card privacy-row"><Monitor size={20} /><div><b>اطلاعات گفتگوها</b><span>پیام‌ها و فایل‌های گفتگو در سرور Hi-Call ذخیره می‌شوند.</span></div></div>
            <div className="settings-note">برای پایان دادن به نشست فعلی، از گزینه خروج از حساب استفاده کن. خروج از حساب، پیام‌های ذخیره‌شده روی سرور را حذف نمی‌کند.</div>
            <button className="settings-danger" onClick={onLogout}><LogOut size={16} /> خروج از حساب</button>
          </>}

          {section === "about" && <>
            <div className="settings-title-row"><div><h2>درباره Hi-Call</h2><p>اطلاعات نسخه و فناوری‌های برنامه.</p></div><Info size={22} /></div>
            <div className="settings-about-brand"><div className="settings-logo large">H</div><h3>Hi-Call</h3><span>ارتباط بدون مرز</span><b>نسخه 1.0.0</b></div>
            <div className="settings-card settings-tech"><span>رابط کاربری</span><b>React + Vite</b><span>ارتباط زنده</span><b>WebSocket + WebRTC</b><span>ذخیره‌سازی</span><b>SQLite</b></div>
          </>}
        </main>
      </div>
      <footer className="settings-footer"><span>{saved ? <><Check size={14} /> تغییرات ظاهری ذخیره شد</> : "Hi-Call · Professional Settings"}</span><button onClick={onClose}>بستن تنظیمات</button></footer>
    </section>
  </div>;
}
