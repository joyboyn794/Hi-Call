import React, { useState } from "react";
import { api, setToken } from "./api.js";

export default function Auth({ onAuth }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", name: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const data = await api(mode === "login" ? "/login" : "/register", { method: "POST", body: form });
      setToken(data.token);
      onAuth(data.user);
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  return <div className="auth-wrap">
    <form className="auth-card" onSubmit={submit}>
      <div className="brand auth-brand"><div className="brand-mark">H</div><div><b>Hi call</b><span>ارتباط بدون مرز</span></div></div>
      <h2>{mode === "login" ? "ورود به حساب" : "ساخت حساب جدید"}</h2>
      <label>نام کاربری<input dir="ltr" autoComplete="username" autoCapitalize="none" value={form.username} onChange={set("username")} placeholder="arman_12" required /></label>
      {mode === "register" && <label>نام نمایشی<input value={form.name} onChange={set("name")} placeholder="آرمان" maxLength={30} required /></label>}
      <label>رمز عبور<input dir="ltr" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={form.password} onChange={set("password")} placeholder="حداقل ۶ کاراکتر" required /></label>
      {error && <div className="form-error">{error}</div>}
      <button className="primary-btn full" disabled={busy}>{busy ? "..." : mode === "login" ? "ورود" : "ثبت‌نام"}</button>
      <div className="auth-switch">
        {mode === "login" ? "حساب نداری؟" : "قبلاً ثبت‌نام کردی؟"}{" "}
        <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>{mode === "login" ? "ثبت‌نام" : "ورود"}</button>
      </div>
    </form>
  </div>;
}
