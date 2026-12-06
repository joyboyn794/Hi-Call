import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Link2, Play, Pause, Users, Send, Film, LogIn, Plus } from "lucide-react";
import { randomCode } from "./api.js";
import Call from "./Call.jsx";

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (window.__hiCallYouTubeApiPromise) return window.__hiCallYouTubeApiPromise;
  window.__hiCallYouTubeApiPromise = new Promise(resolve => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === "function") previous();
      resolve(window.YT);
    };
    const script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!script) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
  });
  return window.__hiCallYouTubeApiPromise;
}

function youtubeVideoId(embed) {
  try { return new URL(embed).pathname.split("/").filter(Boolean).pop() || ""; }
  catch { return ""; }
}

function embedUrl(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();

    if (host === "youtu.be") {
      const id = u.pathname.split("/").filter(Boolean)[0];
      return id
        ? "https://www.youtube-nocookie.com/embed/" + id +
          "?enablejsapi=1&origin=" + encodeURIComponent(location.origin)
        : "";
    }

    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      const parts = u.pathname.split("/").filter(Boolean);
      const id = u.searchParams.get("v") ||
        (parts[0] === "embed" || parts[0] === "shorts" ? parts[1] : "");

      return id
        ? "https://www.youtube-nocookie.com/embed/" + id +
          "?enablejsapi=1&origin=" + encodeURIComponent(location.origin)
        : "";
    }

    if (host === "aparat.com" || host.endsWith(".aparat.com")) {
      const parts = u.pathname.split("/").filter(Boolean);
      const index = parts.indexOf("v");
      const id = index >= 0 ? parts[index + 1] : parts[parts.length - 1];

      return id
        ? "https://www.aparat.com/video/video/embed/videohash/" + id + "/vt/frame"
        : "";
    }

    return "";
  } catch {
    return "";
  }
}

export default function WatchParty({ socket, user, notify, ice }) {
  const playerRef = useRef(null);
  const playerHostRef = useRef(null);
  const pendingCommandsRef = useRef([]);
  const [playerReady, setPlayerReady] = useState(false);
  const [room, setRoom] = useState(() => {
    const match = location.hash.match(/^#\/watch\/([a-z0-9]{6,32})$/);
    return match ? match[1] : "";
  });
  const [roomInput, setRoomInput] = useState("");
  const [url, setUrl] = useState("");
  const [draftUrl, setDraftUrl] = useState("");
  const [members, setMembers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState("");
  const [connected, setConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const embed = useMemo(() => embedUrl(url), [url]);
  const supportsYoutubeControls = embed.includes("youtube-nocookie.com");

  useEffect(() => {
    setPlayerReady(false);
    playerRef.current = null;
    pendingCommandsRef.current = [];
    if (!supportsYoutubeControls || !embed || !playerHostRef.current) return;
    let cancelled = false;
    let instance = null;
    loadYouTubeApi().then(YT => {
      if (cancelled || !playerHostRef.current) return;
      instance = new YT.Player(playerHostRef.current, {
        host: "https://www.youtube-nocookie.com",
        videoId: youtubeVideoId(embed),
        playerVars: { enablejsapi: 1, origin: location.origin, playsinline: 1, rel: 0 },
        events: {
          onReady: () => {
            if (cancelled) return;
            playerRef.current = instance;
            setPlayerReady(true);
            pendingCommandsRef.current.splice(0).forEach(({ action, value }) => applyPlayerCommand(instance, action, value));
          }
        }
      });
    }).catch(() => {});
    return () => {
      cancelled = true;
      setPlayerReady(false);
      if (playerRef.current === instance) playerRef.current = null;
      try { instance?.destroy(); } catch {}
    };
  }, [embed, supportsYoutubeControls]);

  function applyPlayerCommand(player, action, value) {
    if (!player) return;
    try {
      if (action === "play") player.playVideo();
      else if (action === "pause") player.pauseVideo();
      else if (action === "speed") player.setPlaybackRate(Number(value));
      else if (action === "quality") player.setPlaybackQuality(value);
      else if (action === "seek") player.seekTo(Number(value) || 0, true);
    } catch {}
  }

  function runPlayerCommand(action, value) {
    if (playerRef.current && playerReady) applyPlayerCommand(playerRef.current, action, value);
    else pendingCommandsRef.current.push({ action, value });
  }

  useEffect(() => {
    if (!socket) return;
    const join = () => { if (room) socket.send({ t: "watch-join", room }); };
    const off = socket.on(ev => {
      if (ev.t === "_open") { setConnected(true); join(); }
      if (ev.t === "_close") setConnected(false);
      if (ev.t === "watch-state" && ev.room === room) {
        setMembers(ev.members || []);
        if (ev.url) { setUrl(ev.url); setDraftUrl(ev.url); }
        setMessages(ev.messages || []);
      }
      if (ev.t === "watch-member" && ev.room === room) setMembers(ev.members || []);
      if (ev.t === "watch-sync" && ev.room === room && ev.by !== user.id) {
        if (ev.url) { setUrl(ev.url); setDraftUrl(ev.url); }
        if (["play", "pause", "seek", "speed", "quality"].includes(ev.action)) runPlayerCommand(ev.action, ev.action === "seek" ? ev.seconds : ev.value);
      }
      if (ev.t === "watch-chat" && ev.room === room) setMessages(list => [...list.slice(-79), ev.message]);
      if (ev.t === "watch-error" && ev.room === room) notify(ev.message || "ورود به اتاق ممکن نشد.");
    });
    if (socket.open) join();
    return () => { off(); if (room) socket.send({ t: "watch-leave", room }); };
  }, [socket, room, user.id]);

  function createRoom() {
    const code = randomCode();
    history.replaceState(null, "", location.pathname + location.search + "#/watch/" + code);
    setRoom(code);
  }
  function joinRoom(e) {
    e.preventDefault();
    const code = roomInput.trim().toLowerCase();
    if (!/^[a-z0-9]{6,32}$/.test(code)) return notify("کد اتاق معتبر نیست.");
    history.replaceState(null, "", location.pathname + location.search + "#/watch/" + code);
    setMembers([]); setMessages([]); setUrl(""); setRoom(code);
  }
  function shareLink() {
    const link = location.origin + location.pathname + "#/watch/" + room;
    navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => notify("کپی خودکار ممکن نشد؛ لینک اتاق را از نوار آدرس کپی کن."));
  }
  function setVideo(e) {
    e.preventDefault();
    const next = draftUrl.trim();
    if (!embedUrl(next)) return notify("فعلاً فقط لینک ویدیوی یوتیوب یا آپارات پشتیبانی می‌شود.");
    setUrl(next);
    socket?.send({ t: "watch-sync", room, action: "load", url: next });
  }
  function command(action, value) { runPlayerCommand(action, value); socket?.send({ t: "watch-sync", room, action, seconds: action === "seek" ? value : undefined, value }); }
  function sendChat(e) {
    e.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    socket?.send({ t: "watch-chat", room, text });
    setChatText("");
  }

  return <section className="watch-page">
    <div className="watch-heading"><div><div className="watch-eyebrow"><Film size={15}/> HI-CALL CINEMA</div><h1>ببین و برین</h1><p>فیلم را با دوستانت در یک اتاق مشترک تماشا کن.</p></div>
      {room && <button className="watch-share" onClick={shareLink}><Copy size={16}/>{copied ? "کپی شد" : "دعوت دوستان"}</button>}
    </div>
    {!room ? <div className="watch-entry">
      <div className="watch-entry-icon"><Film size={30}/></div><h2>یک سینمای خصوصی بساز</h2><p>اتاق بساز و لینک آن را برای دوستانت بفرست، یا با کد وارد اتاق شو.</p>
      <button className="primary-btn" onClick={createRoom}><Plus size={17}/> ساخت اتاق جدید</button>
      <form onSubmit={joinRoom} className="watch-join"><input value={roomInput} onChange={e=>setRoomInput(e.target.value)} placeholder="کد اتاق دوستانت" maxLength={32}/><button className="primary-btn"><LogIn size={16}/> ورود</button></form>
    </div> : <div className="watch-layout">
      <div className="watch-main">
        <div className="watch-roombar"><span><i className={connected ? "watch-online" : ""}/>{connected ? "متصل به اتاق" : "در حال اتصال"}</span><span><Users size={15}/> {members.length} نفر</span><b>کد اتاق: {room}</b></div>
        <div className="watch-player">{embed ? (supportsYoutubeControls ? <div ref={playerHostRef} key={embed} className="watch-youtube-host"/> : <iframe key={embed} src={embed} title="پخش گروهی Hi-Call" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>) : <div className="watch-placeholder"><Film size={42}/><b>سالن آماده است</b><span>لینک ویدیوی یوتیوب یا آپارات را وارد کن.</span></div>}</div>
        <form className="watch-url-form" onSubmit={setVideo}><Link2 size={18}/><input value={draftUrl} onChange={e=>setDraftUrl(e.target.value)} placeholder="لینک ویدیوی YouTube یا Aparat"/><button className="primary-btn"><Play size={15}/> پخش برای همه</button></form>
        <div className="watch-controls"><button disabled={!supportsYoutubeControls || !playerReady} onClick={()=>command("play")}><Play size={15}/> پخش</button><button disabled={!supportsYoutubeControls || !playerReady} onClick={()=>command("pause")}><Pause size={15}/> توقف</button><label className="watch-select-label">سرعت <select disabled={!supportsYoutubeControls || !playerReady} defaultValue="1" onChange={e=>command("speed",Number(e.target.value))}><option value="0.5">۰٫۵×</option><option value="0.75">۰٫۷۵×</option><option value="1">۱×</option><option value="1.25">۱٫۲۵×</option><option value="1.5">۱٫۵×</option><option value="2">۲×</option></select></label><label className="watch-select-label">کیفیت <select disabled={!supportsYoutubeControls || !playerReady} defaultValue="default" onChange={e=>command("quality",e.target.value)}><option value="default">خودکار</option><option value="hd1080">1080p</option><option value="hd720">720p</option><option value="large">480p</option><option value="medium">360p</option></select></label><span>برای کنترل گروهی، پلیر یوتیوب باید آماده شود. کیفیت نهایی را ممکن است خود یوتیوب به‌صورت خودکار تعیین کند.</span></div>
      </div>
      <aside className="watch-chat"><div className="watch-chat-head"><b>گفتگوی اتاق</b><span>{members.length} آنلاین</span></div><div className="watch-members">{members.map(m=><span key={m.id}>{m.name}</span>)}</div><div className="watch-chat-list">{messages.map((m,i)=><div className="watch-chat-message" key={m.id || i}><b>{m.name}</b><span>{m.text}</span></div>)}</div><form onSubmit={sendChat} className="watch-chat-form"><input value={chatText} onChange={e=>setChatText(e.target.value)} placeholder="پیام به دوستان..."/><button aria-label="ارسال"><Send size={17}/></button></form><div className="watch-voice-area">{voiceActive ? <Call socket={socket} user={user} code={room} wantVideo={false} title="گفتگوی صوتی ببین و برین" ice={ice} embedded onLeave={()=>setVoiceActive(false)} /> : <button className="watch-voice-join" onClick={()=>setVoiceActive(true)}><span>🎙️</span> ورود به گفتگوی صوتی</button>}</div></aside>
    </div>}
  </section>;
}
