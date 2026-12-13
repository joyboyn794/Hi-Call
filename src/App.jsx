import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  Search, Plus, MessageCircle, Users, Video, Film, Settings, Bell, Phone,
  Video as VideoIcon, Paperclip, Smile, Send, MoreHorizontal, Image as ImageIcon,
  ChevronDown, Headphones, ShieldCheck, Copy, X, Menu, CircleHelp, LogOut, FileText, PhoneOff, Check
} from "lucide-react";
import { api, getToken, setToken, Socket, fileUrl, apiAssetUrl, API_BASE_URL, randomCode, meetLink, getDeviceId } from "./api.js";
import Auth from "./Auth.jsx";
import OfflineHome from "./OfflineHome.jsx";
import Call from "./Call.jsx";
import WatchParty from "./WatchParty.jsx";
import VideoGallery from "./VideoGallery.jsx";
import SettingsPanel from "./SettingsPanel.jsx";
import AdminPanel from "./AdminPanel.jsx";
import "./settings.css";

const COLORS = ["mint", "purple", "orange", "blue"];
const EMOJIS = ["😀", "😂", "🤣", "😊", "😍", "😎", "🥳", "😢", "😡", "🤔", "👍", "👏", "🙌", "🙏", "💪", "🔥", "❤️", "💔", "🎉", "✨", "🎮", "☕", "🍕", "🌹"];
const fa = n => Number(n).toLocaleString("fa-IR");
const fmtTime = ms => new Date(ms).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit", hour12: false });
function dayLabel(ms) {
  const d = new Date(ms), t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "امروز";
  if (d.toDateString() === y.toDateString()) return "دیروز";
  return d.toLocaleDateString("fa-IR", { day: "numeric", month: "long" });
}
const lastSeenText = ms => ms ? `آخرین بازدید ${dayLabel(ms)} ${fmtTime(ms)}` : "آخرین بازدید اخیراً";
const sizeText = b => b > 1048576 ? fa((b / 1048576).toFixed(1)) + " مگابایت" : fa(Math.max(1, Math.round(b / 1024))) + " کیلوبایت";
const isImg = m => /^image\/(png|jpe?g|gif|webp)$/.test(m || "");

const renderMessageText = (value) => {
  const text = String(value || "");
  const parts = text.split(/(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi);

  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part) && !/^www\./i.test(part)) {
      return part;
    }

    const clean = part.replace(/[.,!?;:،؛؟)\]}»]+$/g, "");
    const trailing = part.slice(clean.length);
    let href = clean.startsWith("www.") ? `https://${clean}` : clean;

    try {
      const parsed = new URL(href);
      if (!["http:", "https:"].includes(parsed.protocol)) return part;
      return (
        <React.Fragment key={index}>
          <a className="message-link" href={parsed.href} target="_blank" rel="noopener noreferrer">
            {clean}
          </a>
          {trailing}
        </React.Fragment>
      );
    } catch {
      return part;
    }
  });
};

const activity = c => (c.lastMessage ? c.lastMessage.createdAt : c.createdAt);
const preview = c => !c.lastMessage ? "گفتگو را شروع کنید" : c.lastMessage.file && !c.lastMessage.text ? "📎 " + c.lastMessage.file.name : c.lastMessage.text;

function Avatar({ person, small = false, hideDot = false }) {
  const src = person.avatarUrl ? apiAssetUrl(person.avatarUrl) + "?t=" + encodeURIComponent(getToken()) + "&d=" + encodeURIComponent(getDeviceId()) : "";
  return <div className={`avatar ${person.color || "blue"} ${small ? "small" : ""} ${src ? "has-photo" : ""}`}>{src ? <img src={src} alt="" /> : person.avatar}{!hideDot && <i className={person.online ? "online" : ""} />}</div>;
}

function useRing(active) {
  useEffect(() => {
    if (!active) return;
    let ctx; try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    const beep = (t, f) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = 0.04; o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); };
    const ring = () => { beep(0, 880); beep(0.28, 660); };
    ring(); const id = setInterval(ring, 2200);
    return () => { clearInterval(id); ctx.close().catch(() => {}); };
  }, [active]);
}

function ChatApp() {
  // Android keeps its current local-only login unless a hosted API URL is configured at build time.
  const nativeOffline = Capacitor.isNativePlatform() && !API_BASE_URL;
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (nativeOffline) {
      try {
        const saved = localStorage.getItem("hicall_offline_session");
        if (saved) setUser(JSON.parse(saved));
      } catch { localStorage.removeItem("hicall_offline_session"); }
      setReady(true);
      return;
    }
    if (!getToken()) { setReady(true); return; }
    api("/me").then(d => setUser(d.user)).catch(e => { if (e.status === 401) setToken(""); }).finally(() => setReady(true));
  }, []);
  if (!ready) return <div className="boot" />;
  if (nativeOffline) {
    if (!user) return <Auth offline onAuth={setUser} />;
    return <OfflineHome user={user} onLogout={() => { localStorage.removeItem("hicall_offline_session"); setUser(null); }} />;
  }
  if (!user) return <Auth onAuth={setUser} />;
  return <Main user={user} setUser={setUser} onLogout={() => { setToken(""); setUser(null); }} />;
}

function Main({ user, setUser, onLogout, offline = false }) {
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [ice, setIce] = useState([{ urls: "stun:stun.l.google.com:19302" }]);
  const [convs, setConvs] = useState([]);
  const [loadedConvs, setLoadedConvs] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [msgs, setMsgs] = useState({});
  const [typing, setTyping] = useState({});
  const [files, setFiles] = useState([]);
  const [tab, setTab] = useState("messages");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [modal, setModal] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [call, setCall] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [meetingCode, setMeetingCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState([]);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupSel, setGroupSel] = useState([]);
  const [nameDraft, setNameDraft] = useState(user.name);
  const [chatBackground, setChatBackground] = useState("");
  const [messageSearchOpen, setMessageSearchOpen] = useState(false);
  const [messageSearch, setMessageSearch] = useState("");
  const [messageSearchResults, setMessageSearchResults] = useState([]);
  const [messageSearchBusy, setMessageSearchBusy] = useState(false);
  const [messageSearchError, setMessageSearchError] = useState("");
  const [busy, setBusy] = useState(false);

  const messagesRef = useRef(null), searchRef = useRef(null), fileRef = useRef(null), avatarRef = useRef(null), chatBgRef = useRef(null);
  const prevHeight = useRef(null), lastTyping = useRef(0);
  const live = useRef({});
  live.current = { activeId, tab, call, convs };

  const showToast = t => { setToast(t); clearTimeout(showToast.t); showToast.t = setTimeout(() => setToast(""), 3500); };

  /* ----- derived ----- */
  const viewOf = c => {
    if (!c) return null;
    if (c.type === "dm") {
      const o = c.members.find(m => m.id !== user.id) || c.members[0];
      return { name: o.name, handle: "@" + o.username, color: COLORS[o.id % 4], avatar: o.name.slice(0, 1), avatarUrl: o.avatarUrl, online: o.online, lastSeen: o.lastSeen, group: false };
    }
    return { name: c.title, handle: fa(c.members.length) + " عضو", color: COLORS[c.id % 4], avatar: c.title.slice(0, 1), online: false, group: true };
  };
  const sorted = useMemo(() => [...convs].sort((a, b) => activity(b) - activity(a)), [convs]);
  const q = query.trim().toLowerCase();
  const filtered = sorted.filter(c => { const v = viewOf(c); return !q || v.name.toLowerCase().includes(q) || v.handle.toLowerCase().includes(q); });
  const active = convs.find(c => c.id === activeId) || null;
  const sel = viewOf(active);
  const thread = (activeId && msgs[activeId]) || { list: [], hasMore: false, loaded: false };
  const callConversation = call?.convId ? convs.find(c => c.id === call.convId) : null;
  const totalUnread = convs.reduce((n, c) => n + c.unread, 0);
  const typingNow = active ? Object.entries(typing[active.id] || {}).filter(([, t]) => Date.now() - t < 4000).map(([id]) => active.members.find(m => m.id === Number(id))).filter(Boolean) : [];
  const groups = sorted.filter(c => c.type === "group");

  useEffect(() => {
    if (!activeId) { setChatBackground(""); return; }
    try { setChatBackground(localStorage.getItem(`hicall_chat_bg_${user.id}_${activeId}`) || ""); }
    catch { setChatBackground(""); }
  }, [activeId, user.id]);

  /* ----- socket + initial load ----- */
  useEffect(() => {
    if (offline) return;
    const s = new Socket(getToken());
    setSocket(s);
    const loadConvs = () => api("/conversations").then(d => { setConvs(d.conversations); setLoadedConvs(true); }).catch(() => {});
    loadConvs();
    api("/config").then(d => setIce(d.iceServers)).catch(() => {});
    const off = s.on(ev => {
      const L = live.current;
      switch (ev.t) {
        case "_open": setConnected(true); loadConvs(); break;
        case "_close": setConnected(false); break;
        case "_unauthorized": onLogout(); break;
        case "conv": setConvs(l => l.some(c => c.id === ev.conversation.id) ? l.map(c => c.id === ev.conversation.id ? ev.conversation : c) : [...l, ev.conversation]); break;
        case "message": {
          const m = ev.message, mine = m.senderId === user.id;
          const viewing = L.activeId === m.convId && L.tab === "messages" && !document.hidden;
          setMsgs(all => { const t = all[m.convId]; return t && t.loaded && !t.list.some(x => x.id === m.id) ? { ...all, [m.convId]: { ...t, list: [...t.list, m] } } : all; });
          setConvs(l => l.map(c => c.id !== m.convId ? c : { ...c, lastMessage: m, unread: mine || viewing ? c.unread : c.unread + 1 }));
          setTyping(t => t[m.convId] ? { ...t, [m.convId]: { ...t[m.convId], [m.senderId]: 0 } } : t);
          if (!mine && viewing) s.send({ t: "read", convId: m.convId });
          if (!mine && document.hidden && "Notification" in window && Notification.permission === "granted") {
            const c = L.convs.find(x => x.id === m.convId), who = c && c.members.find(x => x.id === m.senderId);
            try { new Notification(who ? who.name : "Hi call", { body: m.text || "📎 " + (m.file && m.file.name) }); } catch { /* notifications unsupported */ }
          }
          break;
        }
        case "read": setConvs(l => l.map(c => c.id !== ev.convId ? c : { ...c, members: c.members.map(m => m.id === ev.userId ? { ...m, lastRead: ev.messageId } : m) })); break;
        case "presence": setConvs(l => l.map(c => ({ ...c, members: c.members.map(m => m.id === ev.userId ? { ...m, online: ev.online, lastSeen: ev.lastSeen } : m) }))); break;
        case "typing": setTyping(t => ({ ...t, [ev.convId]: { ...(t[ev.convId] || {}), [ev.userId]: Date.now() } })); break;
        case "call-invite": if (L.call) s.send({ t: "call-decline", convId: ev.convId, code: ev.code }); else setIncoming(ev); break;
        case "call-cancel": setIncoming(i => i && i.code === ev.code ? null : i); break;
        case "call-declined": {
          const c = L.convs.find(x => x.type === "dm" && x.members.some(m => m.id === ev.userId)) || L.convs.find(x => x.members.some(m => m.id === ev.userId));
          const who = c && c.members.find(m => m.id === ev.userId);
          showToast(`${who ? who.name : "کاربر"} تماس را رد کرد.`); break;
        }
        case "call-ringing": if (ev.count === 0) showToast("کسی از اعضا الان آنلاین نیست."); break;
        default:
      }
    });
    return () => { off(); s.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  useEffect(() => { if (loadedConvs && live.current.activeId == null && sorted.length) setActiveId(sorted[0].id); }, [loadedConvs]); // eslint-disable-line

  /* join a meeting from a link: #/meet/<code> */
  useEffect(() => {
    const check = () => { const m = location.hash.match(/^#\/meet\/([a-z0-9]{6,32})$/); if (m && !live.current.call) setCall({ code: m[1], video: true, title: "جلسه" }); };
    check(); window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);

  /* load messages of the open conversation */
  useEffect(() => {
    if (!activeId || (msgs[activeId] && msgs[activeId].loaded)) return;
    api(`/conversations/${activeId}/messages`).then(d => setMsgs(all => ({ ...all, [activeId]: { list: d.messages, hasMore: d.hasMore, loaded: true } }))).catch(e => showToast(e.message));
  }, [activeId]); // eslint-disable-line

  useEffect(() => {
    setMessageSearch(""); setMessageSearchResults([]); setMessageSearchError("");
  }, [activeId]);
  useEffect(() => {
    if (!messageSearchOpen || offline || !activeId) return;
    const term = messageSearch.trim();
    if (term.length < 2) { setMessageSearchResults([]); setMessageSearchError(term ? "برای جست‌وجو حداقل ۲ نویسه وارد کن." : ""); return; }
    let cancelled = false;
    setMessageSearchBusy(true); setMessageSearchError("");
    const timer = setTimeout(() => api(`/conversations/${activeId}/search`, { query: { q: term } })
      .then(data => { if (!cancelled) setMessageSearchResults(data.messages); })
      .catch(error => { if (!cancelled) setMessageSearchError(error.message); })
      .finally(() => { if (!cancelled) setMessageSearchBusy(false); }), 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [messageSearch, messageSearchOpen, activeId, offline]);

  useEffect(() => {
    if (!activeId) return;
    api(`/conversations/${activeId}/files`).then(d => setFiles(d.files)).catch(() => {});
  }, [activeId, thread.list.filter(m => m.file).length]); // eslint-disable-line

  /* mark as read while looking at a conversation */
  useEffect(() => {
    const mark = () => {
      const c = live.current.convs.find(x => x.id === live.current.activeId);
      if (c && c.unread > 0 && live.current.tab === "messages" && !document.hidden && socket && socket.send({ t: "read", convId: c.id }))
        setConvs(l => l.map(x => x.id === c.id ? { ...x, unread: 0 } : x));
    };
    mark(); document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [activeId, tab, active ? active.unread : 0, socket, connected]); // eslint-disable-line

  /* scrolling */
  const lastId = thread.list.length ? thread.list[thread.list.length - 1].id : 0;
  useEffect(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight; }, [lastId, activeId, tab, thread.loaded]);
  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (el && prevHeight.current != null) { el.scrollTop = el.scrollHeight - prevHeight.current; prevHeight.current = null; }
  }, [thread.list.length]);

  useEffect(() => { document.title = (totalUnread ? `(${fa(totalUnread)}) ` : "") + "Hi call"; }, [totalUnread]);
  useEffect(() => { const id = setInterval(() => setTyping(t => ({ ...t })), 1500); return () => clearInterval(id); }, []);
  useEffect(() => {
    const k = e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current && searchRef.current.focus(); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    if (offline || (modal !== "newchat" && modal !== "newgroup")) return;
    if (!userQuery.trim()) { setUserResults([]); return; }
    const id = setTimeout(() => api("/users", { query: { q: userQuery } }).then(d => setUserResults(d.users)).catch(() => {}), 250);
    return () => clearTimeout(id);
  }, [userQuery, modal]);
  useRing(!!incoming);

  /* ringing timeout for the caller */
  useEffect(() => {
    if (!call || !call.convId || !call.caller || !socket) return;
    const id = setTimeout(() => socket.send({ t: "call-cancel", convId: call.convId, code: call.code }), 45000);
    return () => clearTimeout(id);
  }, [call && call.code]); // eslint-disable-line

  /* ----- actions ----- */
  function openModal(m) { setModal(m); setUserQuery(""); setUserResults([]); setGroupTitle(""); setGroupSel([]); setEmojiOpen(false); }
  function openConv(id) { setActiveId(id); setTab("messages"); setMobileNav(false); }

  function sendMessage(e) {
    e.preventDefault();
    const text = message.trim();
    if (!text || !active) return;
    if (!socket || !socket.send({ t: "send", convId: active.id, text })) return showToast("اتصال برقرار نیست؛ چند لحظه صبر کن.");
    setMessage(""); setEmojiOpen(false);
  }
  function onType(e) {
    setMessage(e.target.value);
    if (active && Date.now() - lastTyping.current > 2000) { lastTyping.current = Date.now(); socket && socket.send({ t: "typing", convId: active.id }); }
  }
  async function loadOlder() {
    const first = thread.list[0]; if (!first) return;
    prevHeight.current = messagesRef.current ? messagesRef.current.scrollHeight : 0;
    try {
      const d = await api(`/conversations/${activeId}/messages`, { query: { before: first.id } });
      setMsgs(all => ({ ...all, [activeId]: { list: [...d.messages, ...all[activeId].list], hasMore: d.hasMore, loaded: true } }));
    } catch (err) { prevHeight.current = null; showToast(err.message); }
  }
  async function upload(e) {
    const f = e.target.files[0]; e.target.value = "";
    if (!f || !active) return;
    if (f.size > 15 * 1024 * 1024) return showToast("حجم فایل نباید بیشتر از ۱۵ مگابایت باشد.");
    try { await api(`/conversations/${active.id}/upload`, { method: "POST", raw: true, body: f, query: { name: f.name, mime: f.type } }); }
    catch (err) { showToast(err.message); }
  }
  async function startDm(u) {
    setBusy(true);
    try { const d = await api("/conversations", { method: "POST", body: { type: "dm", userId: u.id } }); setConvs(l => l.some(c => c.id === d.conversation.id) ? l : [...l, d.conversation]); openConv(d.conversation.id); setModal(""); }
    catch (err) { showToast(err.message); }
    setBusy(false);
  }
  async function createGroup() {
    setBusy(true);
    try { const d = await api("/conversations", { method: "POST", body: { type: "group", title: groupTitle, memberIds: groupSel.map(u => u.id) } }); setConvs(l => l.some(c => c.id === d.conversation.id) ? l : [...l, d.conversation]); openConv(d.conversation.id); setModal(""); }
    catch (err) { showToast(err.message); }
    setBusy(false);
  }
  async function saveName() {
    try { const d = await api("/me", { method: "PATCH", body: { name: nameDraft } }); setUser(d.user); showToast("ذخیره شد."); }
    catch (err) { showToast(err.message); }
  }
  async function uploadAvatar(e) {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return showToast("فرمت عکس باید JPG، PNG، WEBP یا GIF باشد.");
    if (f.size > 5 * 1024 * 1024) return showToast("حجم عکس پروفایل حداکثر ۵ مگابایت است.");
    try {
      const d = await api("/me/avatar", { method: "POST", raw: true, body: f, query: { mime: f.type } });
      setUser(d.user);
      const refreshed = await api("/conversations");
      setConvs(refreshed.conversations);
      showToast("عکس پروفایل ذخیره شد.");
    } catch (err) { showToast(err.message); }
  }
  async function removeAvatar() {
    try {
      const d = await api("/me/avatar", { method: "DELETE" });
      setUser(d.user);
      const refreshed = await api("/conversations");
      setConvs(refreshed.conversations);
      showToast("عکس پروفایل حذف شد.");
    } catch (err) { showToast(err.message); }
  }
  function chooseChatBackground(e) {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return showToast("یک عکس JPG، PNG، WEBP یا GIF انتخاب کن.");
    if (f.size > 4 * 1024 * 1024) return showToast("حجم پس‌زمینه حداکثر ۴ مگابایت است.");
    const reader = new FileReader();
    reader.onload = () => {
      try {
        localStorage.setItem(`hicall_chat_bg_${user.id}_${activeId}`, reader.result);
        setChatBackground(reader.result);
        showToast("پس‌زمینه این گفتگو تغییر کرد.");
      } catch { showToast("فضای ذخیره مرورگر کافی نیست؛ عکس کوچک‌تری انتخاب کن."); }
    };
    reader.readAsDataURL(f);
  }
  function resetChatBackground() {
    try { localStorage.removeItem(`hicall_chat_bg_${user.id}_${activeId}`); } catch {}
    setChatBackground("");
    showToast("پس‌زمینه به حالت پیش‌فرض برگشت.");
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); }
    setCopied(true); setTimeout(() => setCopied(false), 1800);
  }

  function startCall(video) {
    if (!active || call) return;
    if (!navigator.mediaDevices) return showToast("برای تماس، سایت باید با HTTPS باز شود.");
    const code = randomCode();
    setCall({ code, convId: active.id, video, title: sel.name, caller: true, group: active.type === "group" && !video });
    socket && socket.send({ t: "call-invite", convId: active.id, code, video });
  }
  function createMeeting() { setMeetingCode(randomCode()); openModal("meeting"); }
  function joinMeeting() { setCall({ code: meetingCode, video: true, title: "جلسه جدید" }); setModal(""); }
  function leaveCall({ alone }) {
    if (call.caller && alone && socket) socket.send({ t: "call-cancel", convId: call.convId, code: call.code });
    setCall(null);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  }
  function acceptCall() {
    if (!navigator.mediaDevices) { showToast("برای تماس، سایت باید با HTTPS باز شود."); return declineCall(); }
    const conv = convs.find(c => c.id === incoming.convId);
    setCall({ code: incoming.code, convId: incoming.convId, video: incoming.video, title: incoming.from.name, group: conv?.type === "group" && !incoming.video }); setIncoming(null);
  }
  function declineCall() { socket && socket.send({ t: "call-decline", convId: incoming.convId, code: incoming.code }); setIncoming(null); }

  const soon = { workspace: "فضای کاری", info: "اطلاعات گفتگو", more: "گزینه‌ها" };
  const me = { avatar: user.name.slice(0, 1) };
  let prevDay = "";

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "show" : ""}`} onClick={e => { if (e.target.closest("button")) setMobileNav(false); }}>
      <div className="brand"><div className="brand-mark">H</div><div><b>Hi call</b><span>ارتباط بدون مرز</span></div><button className="icon-btn mobile-close" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      <button className={`workspace ${tab === "workspace" ? "workspace-active" : ""}`} onClick={() => { setTab("workspace"); setMobileNav(false); }}><span className="workspace-icon">✦</span><span><b>فضای دوستان</b><small>فضای شخصی شما</small></span><ChevronDown size={16} /></button>
      <div className="side-label">منو</div>
      <nav className="main-nav">
        <button className={tab === "messages" ? "selected" : ""} onClick={() => setTab("messages")}><MessageCircle /> پیام‌ها {totalUnread > 0 && <span className="nav-count">{fa(totalUnread)}</span>}</button>
        <button className={tab === "groups" ? "selected" : ""} onClick={() => setTab("groups")}><Users /> گروه‌ها</button>
        <button onClick={createMeeting}><Video /> ویس کال</button>
      </nav>
      <div className="section-head"><span>پیام‌ها</span><button className="tiny-btn" onClick={() => openModal("newchat")}><Plus size={16} /></button></div>
      <div className="people-list">
        {filtered.map(c => { const v = viewOf(c); return <button key={c.id} className={`person-row ${activeId === c.id ? "active" : ""}`} onClick={() => openConv(c.id)}>
          <Avatar person={v} hideDot={v.group} /><span className="person-info"><b>{v.name}</b><small>{preview(c)}</small></span><span className="person-meta"><small>{c.lastMessage ? fmtTime(c.lastMessage.createdAt) : ""}</small>{c.unread > 0 && <i>{fa(c.unread)}</i>}</span>
        </button>; })}
        {loadedConvs && !convs.length && <div className="side-empty">هنوز گفتگویی نداری.<br />با «+» یک دوست پیدا کن.</div>}
      </div>
      <div className="sidebar-bottom">
        <div className="user-card"><Avatar person={{ ...me, color: "me", avatarUrl: user.avatarUrl, online: connected }} /><span><b>{user.name}</b><small>{connected ? "آنلاین" : "در حال اتصال…"}</small></span><button className="icon-btn" onClick={() => openModal("more")}><MoreHorizontal size={19} /></button></div>
        <div className="bottom-links"><button onClick={() => { setNameDraft(user.name); openModal("settings"); }}><Settings size={16} /> تنظیمات</button><button onClick={() => openModal("help")}><CircleHelp size={16} /> راهنما</button></div>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar">
        <div className="top-left"><button className="icon-btn menu-toggle" onClick={() => setMobileNav(true)}><Menu /></button><div className="breadcrumb">فضای دوستان <span>/</span> <b>{tab === "workspace" ? "فضای دوستان" : tab === "groups" ? "گروه‌ها" : tab === "watch" ? "تماشای گروهی" : tab === "videos" ? "گالری ویدیو" : "پیام‌ها"}</b></div></div>
        <div className="top-actions"><div className="searchbox"><Search size={17} /><input ref={searchRef} placeholder="جست‌وجو..." value={query} onChange={e => setQuery(e.target.value)} /><kbd>⌘ K</kbd></div><button className="icon-btn notification" onClick={() => openModal("notifications")}><Bell size={19} />{totalUnread > 0 && <i />}</button><div className="top-avatar" onClick={() => { setNameDraft(user.name); openModal("settings"); }}>{user.avatarUrl ? <img src={apiAssetUrl(user.avatarUrl) + "?t=" + encodeURIComponent(getToken())} alt="" /> : me.avatar}</div></div>
      </header>
      {!connected && <div className="conn-banner">اتصال قطع شد؛ در حال تلاش مجدد…</div>}

      {tab === "workspace" ? <section className="friends-space">
        <div className="friends-space-hero">
          <div className="friends-space-copy">
            <span className="friends-space-kicker">HI-CALL · FRIENDS SPACE</span>
            <h1>فضای دوستانه</h1>
            <p>اینجا کنار دوستات فیلم ببین و لحظه‌های خوبی بساز.</p>
          </div>
          <div className="friends-space-symbol"><Users size={42} /></div>
        </div>
        <div className="friends-space-section-title"><div><h2>با دوستات وقت بگذرون</h2><p>یک فضا انتخاب کن و شروع کن.</p></div></div>
        <div className="friends-space-cards">
          <button className="friends-space-card watch-card" onClick={() => setTab("watch")}>
            <span className="friends-card-icon"><Film size={25} /></span>
            <span className="friends-card-content"><b>تماشای گروهی</b><small>اتاق بساز، ویدیو پخش کن و هم‌زمان با دوستات چت کن.</small></span>
            <span className="friends-card-action">ورود به تماشا <span>←</span></span>
          </button>
          <button className="friends-space-card videos-card" onClick={() => setTab("videos")}>
            <span className="friends-card-icon"><VideoIcon size={25} /></span>
            <span className="friends-card-content"><b>گالری ویدیو</b><small>همه ویدیو آپلود کنن و ویدیوهای همدیگه رو ببینن.</small></span>
            <span className="friends-card-action">ورود به گالری <span>←</span></span>
          </button>
        </div>
      </section> : tab === "videos" ? <VideoGallery user={user} notify={showToast} /> : tab === "watch" ? <WatchParty socket={socket} user={user} notify={showToast} ice={ice} /> : tab === "groups" ? (groups.length
        ? <section className="groups-page"><div className="groups-head"><h2>گروه‌ها</h2><button className="primary-btn" onClick={() => openModal("newgroup")}><Plus size={17} /> ساخت گروه جدید</button></div>
            <div className="people-list">{groups.map(c => { const v = viewOf(c); return <button key={c.id} className="person-row" onClick={() => openConv(c.id)}><Avatar person={v} hideDot /><span className="person-info"><b>{v.name}</b><small>{v.handle} · {preview(c)}</small></span><span className="person-meta">{c.unread > 0 && <i>{fa(c.unread)}</i>}</span></button>; })}</div></section>
        : <section className="empty-groups"><div className="empty-icon"><Users size={30} /></div><h2>گروه‌ها</h2><p>برای شروع، یک گروه جدید بساز و دوستانت رو دعوت کن.</p><button className="primary-btn" onClick={() => openModal("newgroup")}><Plus size={17} /> ساخت گروه جدید</button></section>)
      : !active ? <section className="empty-groups"><div className="empty-icon"><MessageCircle size={30} /></div><h2>{!loadedConvs ? "…" : convs.length ? "یک گفتگو را انتخاب کن" : "هنوز گفتگویی نداری"}</h2><p>{convs.length ? "از فهرست کنار، گفتگویی را باز کن." : "یک دوست را با نام کاربری‌اش پیدا کن و گفتگو را شروع کن."}</p><button className="primary-btn" onClick={() => openModal("newchat")}><Plus size={17} /> شروع گفتگوی جدید</button></section>
      : <div className="chat-layout">
        <section className="chat-panel">
          <div className="chat-header">
            <div className="chat-person"><Avatar person={sel} hideDot={sel.group} /><div><h2>{sel.name}</h2><span>{typingNow.length ? <>در حال نوشتن…</> : sel.group ? sel.handle : <><i className={sel.online ? "status-dot" : ""} />{sel.online ? "آنلاین" : lastSeenText(sel.lastSeen)}</>}</span></div></div>
            <div className="chat-tools"><button className="tool-btn" title="جست‌وجو در پیام‌ها" aria-label="جست‌وجو در پیام‌ها" aria-pressed={messageSearchOpen} onClick={() => setMessageSearchOpen(open => !open)}><Search size={18} /></button><button className="tool-btn" title="تغییر پس‌زمینه گفتگو" onClick={() => chatBgRef.current?.click()}><ImageIcon size={18} /></button>{chatBackground && <button className="tool-btn" title="حذف پس‌زمینه سفارشی" onClick={resetChatBackground}><X size={17} /></button>}<input ref={chatBgRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={chooseChatBackground} /><button className="tool-btn" title="تماس صوتی" onClick={() => startCall(false)}><Phone size={18} /></button><button className="tool-btn" title="تماس تصویری" onClick={() => startCall(true)}><VideoIcon size={19} /></button><button className="tool-btn" title="اطلاعات" onClick={() => openModal("info")}><MoreHorizontal size={20} /></button></div>
          </div>
          {messageSearchOpen && <section className="message-search-panel" aria-label="جست‌وجو در پیام‌ها"><div className="message-search-input"><Search size={16} /><input autoFocus value={messageSearch} onChange={event => setMessageSearch(event.target.value)} placeholder="عبارت موردنظر را بنویس…" aria-label="عبارت جست‌وجو" /><button type="button" className="tiny-btn" aria-label="بستن جست‌وجو" onClick={() => setMessageSearchOpen(false)}><X size={16} /></button></div>{messageSearchError ? <div className="message-search-state">{messageSearchError}</div> : messageSearchBusy ? <div className="message-search-state">در حال جست‌وجو…</div> : messageSearch.trim().length >= 2 && !messageSearchResults.length ? <div className="message-search-state">نتیجه‌ای پیدا نشد.</div> : messageSearchResults.length > 0 && <div className="message-search-results">{messageSearchResults.map(result => { const sender = active.members.find(member => member.id === result.senderId); return <article className="message-search-result" key={result.id}><span>{sender ? sender.name : "کاربر"} · {fmtTime(result.createdAt)}</span><p>{result.text}</p></article>; })}</div>}</section>}
          
          <div className={`messages ${chatBackground ? "has-chat-background" : ""}`} ref={messagesRef} style={chatBackground ? { backgroundImage: `linear-gradient(rgba(7,12,22,.72),rgba(7,12,22,.78)),url("${chatBackground}")` } : undefined}>
            {thread.hasMore && <button className="load-older" onClick={loadOlder}>پیام‌های قبلی</button>}
            {!thread.loaded && <div className="msg-empty">…</div>}
            {thread.loaded && !thread.list.length && <div className="msg-empty">هنوز پیامی نیست. سلام کن 👋</div>}
            {thread.list.map(m => {
              const mine = m.senderId === user.id, sender = active.members.find(x => x.id === m.senderId) || { id: 0, name: "؟" };
              const day = new Date(m.createdAt).toDateString(), showDay = day !== prevDay; prevDay = day;
              const seen = mine && active.members.filter(x => x.id !== user.id).every(x => x.lastRead >= m.id);
              return <React.Fragment key={m.id}>
                {showDay && <div className="date-divider"><span>{dayLabel(m.createdAt)}</span></div>}
                <div className={`message-line ${mine ? "mine" : ""}`}>
                  {!mine && <Avatar person={{ color: COLORS[sender.id % 4], avatar: sender.name.slice(0, 1), avatarUrl: sender.avatarUrl }} small />}
                  <div className="bubble-wrap">
                    <div className="bubble">
                      {!mine && sel.group && <div className="sender-name">{sender.name}</div>}
                      {m.file && (isImg(m.file.mime)
                        ? <a href={fileUrl(m.file.id)} target="_blank" rel="noreferrer"><img className="msg-img" src={fileUrl(m.file.id)} alt={m.file.name} /></a>
                        : <a className="file-chip" href={fileUrl(m.file.id)} target="_blank" rel="noreferrer"><FileText size={20} /><span><b>{m.file.name}</b><small>{sizeText(m.file.size)}</small></span></a>)}
                      {renderMessageText(m.text)}
                    </div>
                    <span className="message-time">{fmtTime(m.createdAt)} {mine ? (seen ? "✓✓" : "✓") : ""}</span>
                  </div>
                </div>
              </React.Fragment>;
            })}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            <input type="file" ref={fileRef} hidden onChange={upload} />
            <button type="button" className="attach-btn" onClick={() => fileRef.current.click()}><Plus size={21} /></button>
            <input value={message} onChange={onType} placeholder={`برای ${sel.name} پیام بنویس...`} />
            <div className="emoji-wrap"><button type="button" className="composer-icon" onClick={() => setEmojiOpen(o => !o)}><Smile size={19} /></button>
              {emojiOpen && <div className="emoji-pop">{EMOJIS.map(e => <button type="button" key={e} onClick={() => setMessage(m => m + e)}>{e}</button>)}</div>}</div>
            <button type="button" className="composer-icon" onClick={() => fileRef.current.click()}><Paperclip size={18} /></button>
            <button className="send-btn" type="submit"><Send size={18} /></button>
          </form>
          <div className="composer-hint">Enter برای ارسال پیام <span>•</span> ارتباطت امن و خصوصی می‌مونه</div>

        </section>
        <aside className="details-panel">
          <div className="detail-top"><span>اطلاعات گفتگو</span><button className="icon-btn" onClick={() => openModal("more")}><MoreHorizontal size={18} /></button></div>
          <div className="profile-block"><Avatar person={sel} hideDot={sel.group} /><h3>{sel.name}</h3><span>{sel.handle}</span><div className="profile-actions"><button onClick={() => startCall(false)}><Phone size={16} /></button><button onClick={() => startCall(true)}><Video size={16} /></button><button onClick={() => searchRef.current && searchRef.current.focus()}><Search size={16} /></button></div></div>
          {sel.group
            ? <div className="detail-section"><div className="detail-title">اعضا <span>{fa(active.members.length)}</span></div><div className="member-list">{active.members.map(m => <div key={m.id} className="member-row"><Avatar person={{ color: COLORS[m.id % 4], avatar: m.name.slice(0, 1), avatarUrl: m.avatarUrl, online: m.online }} small /><span><b>{m.name}{m.id === user.id ? " (تو)" : ""}</b><small>@{m.username}</small></span>{m.online && <i className="status-dot" />}</div>)}</div></div>
            : <div className="detail-section"><div className="detail-title">وضعیت</div><div className="status-card"><span className="green-pulse" /><div><b>{sel.online ? "آنلاین" : "آفلاین"}</b><small>{sel.online ? "در دسترس برای گفتگو" : "بعداً دوباره سر بزن"}</small></div></div></div>}
          <div className="detail-section"><div className="detail-title">فایل‌های اشتراک‌گذاری‌شده <span>{fa(files.length)}</span></div>
            {files.length ? <div className="file-list">{files.slice(0, 6).map(f => <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer"><FileText size={15} /><span>{f.name}</span></a>)}</div> : <div className="files-empty">هنوز فایلی ارسال نشده</div>}</div>
          <div className="secure-note"><ShieldCheck size={17} /><span>گفتگوی شما فقط برای اعضای این گفتگو قابل مشاهده است.</span></div>
        </aside>
      </div>}
    </main>

    {toast && <div className="toast">{toast}</div>}

    {incoming && <div className="modal-backdrop"><div className="modal">
      <div className="modal-symbol ringing">{incoming.video ? <Video size={25} /> : <Headphones size={25} />}</div>
      <h2>{incoming.from.name}</h2><p>{incoming.video ? "تماس تصویری" : "تماس صوتی"} ورودی…</p>
      <div className="call-actions"><button className="danger-btn" onClick={declineCall}><PhoneOff size={17} /> رد</button><button className="primary-btn" onClick={acceptCall}><Phone size={17} /> پاسخ</button></div>
    </div></div>}

    {modal && modal !== "settings" && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setModal(""); }}>
      <div className="modal">
        <button className="modal-close icon-btn" onClick={() => setModal("")}><X size={19} /></button>
        {modal === "meeting" && <><div className="modal-symbol"><Video size={25} /></div><h2>جلسه جدید آماده‌ست!</h2><p>این لینک رو برای دوستات بفرست تا به جلسه ملحق بشن.</p><div className="link-field"><span>{meetLink(meetingCode)}</span><button onClick={() => copy(meetLink(meetingCode))}><Copy size={16} />{copied ? "کپی شد" : "کپی لینک"}</button></div><div className="modal-note"><ShieldCheck size={16} /> هر کسی که لینک را دارد و وارد حساب خودش شده باشد می‌تواند به جلسه بیاید (حداکثر ۸ نفر).</div><button className="primary-btn full" onClick={joinMeeting}>ورود به جلسه</button></>}
        {(modal === "newchat" || modal === "newgroup") && <><div className="modal-symbol"><Users size={25} /></div><h2>{modal === "newchat" ? "شروع گفتگوی جدید" : "ساخت گروه جدید"}</h2>
          {modal === "newgroup" && <input className="field" value={groupTitle} onChange={e => setGroupTitle(e.target.value)} placeholder="اسم گروه" maxLength={40} />}
          {modal === "newgroup" && groupSel.length > 0 && <div className="chips">{groupSel.map(u => <button key={u.id} onClick={() => setGroupSel(s => s.filter(x => x.id !== u.id))}>{u.name} <X size={12} /></button>)}</div>}
          <input className="field" dir="ltr" value={userQuery} onChange={e => setUserQuery(e.target.value)} placeholder="جست‌وجوی نام کاربری یا نام…" autoFocus />
          <div className="user-results">{userResults.map(u => { const picked = groupSel.some(x => x.id === u.id); return <button key={u.id} disabled={busy} onClick={() => modal === "newchat" ? startDm(u) : setGroupSel(s => picked ? s.filter(x => x.id !== u.id) : [...s, u])}>
            <Avatar person={{ color: COLORS[u.id % 4], avatar: u.name.slice(0, 1) }} small /><span><b>{u.name}</b><small>@{u.username}</small></span>{picked && <Check size={16} />}</button>; })}
            {userQuery.trim() && !userResults.length && <div className="files-empty">کاربری پیدا نشد</div>}</div>
          {modal === "newgroup" && <button className="primary-btn full" disabled={busy || !groupTitle.trim() || !groupSel.length} onClick={createGroup}>ساخت گروه</button>}</>}

        {modal === "help" && <><div className="modal-symbol"><CircleHelp size={25} /></div><h2>راهنما</h2><p>با «+» کنار «پیام‌ها» یک دوست را با نام کاربری‌اش پیدا کن. دکمه‌های تلفن و دوربین بالای گفتگو تماس صوتی و تصویری را شروع می‌کنند. از «ویس کال» لینک جلسه بساز و برای دوستانت بفرست. برای تماس باید به میکروفون و دوربین اجازه بدهی.</p><button className="primary-btn full" onClick={() => setModal("")}>باشه</button></>}
        {modal === "notifications" && <><div className="modal-symbol"><Bell size={25} /></div><h2>اعلان‌ها</h2>
          <p>{!("Notification" in window) ? "مرورگر شما از اعلان پشتیبانی نمی‌کند." : Notification.permission === "granted" ? "اعلان پیام‌ها وقتی صفحه در پس‌زمینه است فعال است." : Notification.permission === "denied" ? "اعلان‌ها در مرورگر بسته شده‌اند؛ از تنظیمات سایت در مرورگر باز کن." : "برای دیدن پیام‌های جدید وقتی در تب دیگری هستی، اعلان را فعال کن."}</p>
          {"Notification" in window && Notification.permission === "default" && <button className="primary-btn full" onClick={() => Notification.requestPermission().then(() => setModal(""))}>فعال‌سازی اعلان</button>}</>}
        {soon[modal] && <><div className="modal-symbol"><Settings size={25} /></div><h2>{soon[modal]}</h2><p>این گزینه به‌زودی اضافه می‌شود.</p><button className="primary-btn full" onClick={() => setModal("")}>متوجه شدم</button></>}
      </div>
    </div>}

    {modal === "settings" && <SettingsPanel user={user} nameDraft={nameDraft} setNameDraft={setNameDraft} onSaveName={saveName} onLogout={onLogout} onClose={() => setModal("")} avatarRef={avatarRef} onUploadAvatar={uploadAvatar} onRemoveAvatar={removeAvatar} />}

    {call && <Call socket={socket} user={user} code={call.code} wantVideo={call.video} title={call.title} ice={ice} onLeave={leaveCall} members={callConversation?.members || []} />}
  </div>;
}


export default function App() {
  return window.location.pathname.startsWith("/admin") ? <AdminPanel /> : <ChatApp />;
}
