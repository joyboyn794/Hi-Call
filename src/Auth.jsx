import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api, setToken } from "./api.js";
import { registerOfflineAccount, loginOfflineAccount } from "./offlineAuth.js";

export default function Auth({ onAuth, offline = false }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", name: "", password: "", licenseKey: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      if (offline) {
        const user = mode === "login" ? await loginOfflineAccount(form) : await registerOfflineAccount(form);
        onAuth(user);
      } else {
        const data = await api(mode === "login" ? "/login" : "/register", { method: "POST", body: form });
        setToken(data.token);
        onAuth(data.user);
      }
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  return <div className="auth-wrap">
    <form className="auth-card" onSubmit={submit}>
      <div className="brand auth-brand"><div className="brand-mark">H</div><div><b>Hi call</b><span>{offline ? "حساب محلی روی همین گوشی" : "ارتباط بدون مرز"}</span></div></div>
      <h2>{mode === "login" ? "ورود به حساب" : "ساخت حساب جدید"}</h2>
      {offline && <div className="modal-note" style={{ marginBottom: 16 }}>حالت آفلاین: حساب فقط روی همین گوشی ذخیره می‌شود.</div>}
      <label>نام کاربری<input dir="ltr" autoComplete="username" autoCapitalize="none" value={form.username} onChange={set("username")} placeholder="arman_12" required /></label>
      {mode === "register" && <><label>نام نمایشی<input value={form.name} onChange={set("name")} placeholder="آرمان" maxLength={30} required /></label><label>کلید لایسنس<input dir="ltr" autoComplete="off" value={form.licenseKey} onChange={set("licenseKey")} placeholder="HC-..." required /></label></>}
      <label>رمز عبور<span className="password-input-wrap"><input dir="ltr" type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={form.password} onChange={set("password")} placeholder="حداقل ۶ کاراکتر" required /><button className="password-visibility" type="button" aria-label={showPassword ? "پنهان‌کردن رمز عبور" : "نمایش رمز عبور"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
      {error && <div className="form-error">{error}</div>}
      <button className="primary-btn full" disabled={busy}>{busy ? "..." : mode === "login" ? "ورود" : "ثبت‌نام"}</button>
      <div className="auth-switch">
        {mode === "login" ? "حساب نداری؟" : "قبلاً ثبت‌نام کردی؟"}{" "}
        <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setShowPassword(false); setError(""); }}>{mode === "login" ? "ثبت‌نام" : "ورود"}</button>
      </div>
    </form>
  </div>;
}
