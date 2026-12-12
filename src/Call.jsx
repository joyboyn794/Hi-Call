import React, { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Video, VideoOff, MonitorUp, PhoneOff, Copy, Users, Volume2, VolumeX, Maximize2, Minimize2 , Send } from "lucide-react";
import { meetLink, api, getToken, getDeviceId, API_BASE_URL } from "./api.js";

const colors = ["mint", "purple", "orange", "blue"];

function Tile({ stream, name, muted, video, label, mirror, id, isScreen, speakerEnabled = true }) {
  const ref = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  function toggleFullscreen() {
    setIsFullscreen(value => !value);
  }

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = event => {
      if (event.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  const audioRef = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== (stream || null)) {
      el.srcObject = stream || null;
      el.play && el.play().catch(() => {});
    }
    const audio = audioRef.current;
    if (audio && audio.srcObject !== (stream || null)) {
      audio.srcObject = stream || null;
      audio.play && audio.play().catch(() => {});
    }
  }, [stream]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = !!muted || !speakerEnabled;
  }, [muted, speakerEnabled]);
  return <div className={`tile${isFullscreen ? " screen-tile-fullscreen" : ""}`}>
    <video ref={ref} autoPlay playsInline muted className={(mirror ? "mirror " : "") + (video ? "" : "hidden")} />
    {isScreen && video && <button className="screen-fullscreen-button" onClick={toggleFullscreen} title={isFullscreen ? "خروج از تمام‌صفحه" : "نمایش تمام‌صفحه"}>{isFullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>}
    <audio ref={audioRef} autoPlay playsInline muted={!!muted || !speakerEnabled} />
    {!video && <div className="tile-avatar"><div className={`avatar ${colors[(id || 0) % 4]}`}>{(name || "؟").slice(0, 1)}</div></div>}
    <div className="tile-name">{name}{label}</div>
  </div>;
}


function RemoteAudio({ stream, muted }) {
  const audioRef = useRef(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.srcObject !== (stream || null)) audio.srcObject = stream || null;
    audio.muted = !!muted;
    audio.play && audio.play().catch(() => {});
  }, [stream, muted]);

  return <audio ref={audioRef} autoPlay playsInline muted={!!muted} />;
}

export default function Call({ socket, user, code, wantVideo, title, ice, onLeave, embedded = false, members = [] }) {
  const [peers, setPeers] = useState({});          // peerId -> {user, stream, state}
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState("");
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(false);
  const [screen, setScreen] = useState(false);
  const [screenAudioEnabled, setScreenAudioEnabled] = useState(true);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [localStream, setLocalStream] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [secs, setSecs] = useState(0);
  const [media, setMedia] = useState(null);
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaSync, setMediaSync] = useState(null);
  const mediaInputRef = useRef(null);
  const mediaPlayerRef = useRef(null);
  const R = useRef({ pcs: {}, mic: null, cam: null, screen: null, screenAudio: null, audioContext: null, audioDestination: null, queued: {}, myId: null, joined: false, hadPeer: false, left: false, generation: 0, micEnabled: true, micRecovery: null, micResumeTimer: null });
  const iceRef = useRef(ice);
  iceRef.current = ice;

  useEffect(() => {
    if (!media?.id) {
      setMediaUrl("");
      return;
    }

    const controller = new AbortController();
    let objectUrl = "";

    setMediaUrl("");

    (async () => {
      try {
        const response = await fetch(
          `${API_BASE_URL}/api/call-media/${media.id}/file`,
          {
            headers: {
              Authorization: "Bearer " + getToken(),
              "X-Device-ID": getDeviceId()
            },
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error("دریافت فایل از سرور ناموفق بود.");
        }

        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);

        if (!controller.signal.aborted) {
          setMediaUrl(objectUrl);
        }
      } catch (e) {
        if (e.name !== "AbortError") {
          setError(e.message || "فایل دریافت نشد.");
        }
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [media?.id]);

  useEffect(() => {
    if (!mediaSync || !mediaUrl) return;

    const player = mediaPlayerRef.current;
    if (!player) return;

    if (mediaSync.action === "seek") {
      try {
        player.currentTime = Number(mediaSync.seconds) || 0;
      } catch {}
    }

    if (mediaSync.action === "pause") {
      player.pause();
    }

    if (mediaSync.action === "play") {
      player.play().catch(() => {});
    }

    setMediaSync(null);
  }, [mediaSync, mediaUrl]);

  const stateNow = () => {
    const r = R.current;
    return { video: !!(r.screen || r.cam), audio: !!(r.mic && r.mic.enabled), screen: !!r.screen };
  };
  const videoTrack = () => R.current.screen || R.current.cam || null;
  const outgoingAudioTrack = () =>
    R.current.audioDestination?.stream.getAudioTracks()[0] || R.current.mic || null;

  async function refreshOutgoingAudio(prewarmedContext = null) {
    const r = R.current;
    const oldContext = r.audioContext;
    let nextContext = null;
    let nextDestination = null;
    let track = r.mic?.readyState === "live" ? r.mic : null;

    if (r.screenAudio?.readyState === "live") {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        let ctx = prewarmedContext;
        try {
          if (!ctx) ctx = new AC();
          const destination = ctx.createMediaStreamDestination();

          for (const sourceTrack of [r.mic, r.screenAudio]) {
            if (sourceTrack?.readyState === "live") {
              const source = ctx.createMediaStreamSource(
                new MediaStream([sourceTrack])
              );
              source.connect(destination);
            }
          }

          try { await ctx.resume(); } catch {}
          const mixedTrack = destination.stream.getAudioTracks()[0];

          if (ctx.state === "running" && mixedTrack?.readyState === "live") {
            nextContext = ctx;
            nextDestination = destination;
            track = mixedTrack;
          } else {
            try { await ctx.close(); } catch {}
            setError("ترکیب صدای صفحه فعال نشد؛ ارسال صدای میکروفون ادامه دارد.");
          }
        } catch (error) {
          if (ctx && ctx !== oldContext) {
            try { await ctx.close(); } catch {}
          }
          setError("ترکیب صدای صفحه ممکن نشد؛ ارسال صدای میکروفون ادامه دارد.");
        }
      } else {
        setError("مرورگر امکان ترکیب صدای سیستم و میکروفون را ندارد.");
      }
    } else if (prewarmedContext && prewarmedContext !== oldContext) {
      try { await prewarmedContext.close(); } catch {}
    }

    r.audioContext = nextContext;
    r.audioDestination = nextDestination;

    const audioTransceivers = Object.values(r.pcs).flatMap(pc =>
      pc.getTransceivers().filter(t => t.receiver.track.kind === "audio")
    );

    const results = await Promise.all(audioTransceivers.map(async t => {
      try {
        await t.sender.replaceTrack(track);
        return true;
      } catch (error) {
        console.warn("Audio track replacement failed:", error);
        return false;
      }
    }));

    if (oldContext && oldContext !== r.audioContext) {
      if (results.every(Boolean)) {
        try { await oldContext.close(); } catch {}
      } else {
        r.retiredAudioContexts ||= [];
        r.retiredAudioContexts.push(oldContext);
      }
    }

    if (results.length && results.every(Boolean) && r.retiredAudioContexts?.length) {
      const retired = r.retiredAudioContexts.splice(0);
      await Promise.all(retired.map(ctx => ctx.close().catch(() => {})));
    }
  }

  function endScreenShare() {
    const r = R.current;
    const video = r.screen;
    const audio = r.screenAudio;
    if (!video && !audio) return;

    r.screen = null;
    r.screenAudio = null;

    if (video) {
      video.onended = null;
      if (video.readyState === "live") video.stop();
    }
    if (audio && audio.readyState === "live") audio.stop();

    setScreen(false);
    setScreenAudioEnabled(true);
    refreshOutgoingAudio();
    replaceVideoEverywhere();
  }
  const sendSignal = (to, data) => {
    if (R.current.left) return false;
    return socket.send({ t: "signal", to, data });
  };
  const broadcastState = () => Object.keys(R.current.pcs).forEach(id => sendSignal(id, { type: "state", state: stateNow() }));
  const rebuildLocal = () => {
    const r = R.current;
    const tracks = [r.mic, r.screen || r.cam].filter(Boolean);
    setLocalStream(tracks.length ? new MediaStream(tracks) : null);
  };
  const setPeer = (id, patch) => setPeers(p => ({ ...p, [id]: { user: {}, stream: null, state: { video: false, audio: true }, ...p[id], ...patch } }));

  function attachLocal(pc) {
    pc.getTransceivers().forEach(t => {
      const kind = t.receiver.track.kind;
      const track = kind === "audio" ? outgoingAudioTrack() : videoTrack();
      t.direction = "sendrecv";
      t.sender.replaceTrack(track).catch(() => {});
    });
  }

  function makePc(peerId, initiator) {
    const r = R.current;
    const pc = new RTCPeerConnection({ iceServers: iceRef.current });
    r.pcs[peerId] = pc; r.queued[peerId] = [];
    if (initiator) { pc.addTransceiver("audio", { direction: "sendrecv" }); pc.addTransceiver("video", { direction: "sendrecv" }); attachLocal(pc); }
    const stream = new MediaStream();
    pc.ontrack = e => { stream.addTrack(e.track); setPeer(peerId, { stream }); };
    pc.onicecandidate = e => e.candidate && sendSignal(peerId, { type: "candidate", candidate: e.candidate });
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") pc.restartIce && pc.restartIce(); };
    return pc;
  }

  async function flushQueue(peerId) {
    const pc = R.current.pcs[peerId]; const q = R.current.queued[peerId] || [];
    R.current.queued[peerId] = [];
    for (const c of q) { try { await pc.addIceCandidate(c); } catch { /* stale candidate */ } }
  }

  function dropPeer(peerId) {
    const r = R.current;
    r.pcs[peerId] && r.pcs[peerId].close();
    delete r.pcs[peerId]; delete r.queued[peerId];
    setPeers(p => { const n = { ...p }; delete n[peerId]; return n; });
  }

  async function onSignal(from, d) {
    const r = R.current;
    if (d.type === "state") return setPeer(from, { state: d.state });
    if (d.type === "offer") {
      const pc = r.pcs[from] || makePc(from, false);
      await pc.setRemoteDescription(d.sdp);
      attachLocal(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      sendSignal(from, { type: "answer", sdp: pc.localDescription });
      flushQueue(from); sendSignal(from, { type: "state", state: stateNow() });
    } else if (d.type === "answer") {
      const pc = r.pcs[from]; if (!pc) return;
      await pc.setRemoteDescription(d.sdp);
      flushQueue(from); sendSignal(from, { type: "state", state: stateNow() });
    } else if (d.type === "candidate") {
      const pc = r.pcs[from]; if (!pc) return;
      if (pc.remoteDescription) { try { await pc.addIceCandidate(d.candidate); } catch { /* ignore */ } }
      else (r.queued[from] ||= []).push(d.candidate);
    }
  }

  async function call(peerId) {
    const r = R.current;
    if (r.left || r.pcs[peerId]) return;
    const pc = makePc(peerId, true);
    await pc.setLocalDescription(await pc.createOffer());
    sendSignal(peerId, { type: "offer", sdp: pc.localDescription });
  }

  function closeAll() {
    const r = R.current;
    Object.keys(r.pcs).forEach(id => r.pcs[id].close());
    r.pcs = {}; r.queued = {};
    setPeers({});
  }

  useEffect(() => {
    const r = R.current;
    const handleResume = () => {
      if (document.visibilityState !== "visible" || r.left) return;

      // رویدادهای pageshow و visibilitychange ممکن است پشت سر هم اجرا شوند.
      clearTimeout(r.micResumeTimer);
      r.micResumeTimer = setTimeout(() => {
        if (!r.left && document.visibilityState === "visible") {
          recoverMicrophone(true);
        }
      }, 1200);
    };

    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("pageshow", handleResume);

    const generation = ++r.generation;
    r.left = false;
    let off;
    (async () => {
      // 1) local media (mic first; camera only when requested). Failing is OK: you can still listen.
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (r.left || generation !== r.generation) { s.getTracks().forEach(t => t.stop()); return; }
        r.mic = s.getAudioTracks()[0];
        r.micEnabled = true;
        watchMicrophoneTrack(r.mic);
      } catch { setError("دسترسی به میکروفون ممکن نشد؛ فقط می‌توانی بشنوی."); setMic(false); }
      if (wantVideo) await startCam(true);
      if (r.left || generation !== r.generation) { [r.mic, r.cam].forEach(t => t && t.stop()); return; }
      rebuildLocal();
      // 2) signalling
      off = socket.on(async ev => {
        if (ev.t === "_open" && r.joined && !r.left) { closeAll(); socket.send({ t: "room-join", code }); }
        if (ev.t === "room-peers" && ev.code === code) {
          r.myId = ev.you;
          ev.peers.forEach(p => setPeer(p.peerId, { user: p.user }));
          if (ev.peers.length) r.hadPeer = true;
          for (const p of ev.peers) await call(p.peerId);
        }
        if (ev.t === "room-peer-joined" && ev.code === code) { r.hadPeer = true; setPeer(ev.peerId, { user: ev.user }); }
        if (ev.t === "room-peer-left" && ev.code === code) dropPeer(ev.peerId);
        if (ev.t === "call-chat-state" && ev.code === code) setMessages(Array.isArray(ev.messages) ? ev.messages : []);
        if (ev.t === "call-chat" && ev.code === code && ev.message) setMessages(old => [...old, ev.message].slice(-100));

        if (ev.t === "call-media" && ev.code === code) {
          if (ev.action === "load" || ev.action === "state") {
            setMedia(ev.media || null);
            setMediaOpen(true);
            setMediaSync(null);
          } else if (ev.action === "stop") {
            setMedia(null);
            setMediaUrl("");
            setMediaSync(null);
          } else if (["play", "pause", "seek"].includes(ev.action)) {
            setMediaSync({
              action: ev.action,
              seconds: ev.seconds
            });
          }
        }

        if (ev.t === "room-full") { setError("ظرفیت این جلسه پر است (حداکثر ۸ نفر)."); }
        if (ev.t === "signal") { try { await onSignal(ev.from, ev.data); } catch (e) { console.warn("signal", e); } }
      });
      r.joined = true;
      socket.send({ t: "room-join", code });
    })();
    const timer = setInterval(() => setSecs(s => s + 1), 1000);
    return () => {
      clearInterval(timer);
      off && off();

      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("pageshow", handleResume);
      clearTimeout(r.micResumeTimer);
      r.micResumeTimer = null;

      if (generation === r.generation) {
        r.left = true; r.joined = false; r.generation++;
        socket.send({ t: "room-leave" });
        closeAll();
        [r.mic, r.cam, r.screen, r.screenAudio].forEach(t => t && t.stop());
        if (r.audioContext) r.audioContext.close().catch(() => {});
        (r.retiredAudioContexts || []).forEach(ctx => ctx.close().catch(() => {}));
        r.retiredAudioContexts = [];
        r.audioContext = null;
        r.audioDestination = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function replaceVideoEverywhere() {
    const track = videoTrack();
    Object.values(R.current.pcs).forEach(pc => pc.getTransceivers().forEach(t => t.receiver.track.kind === "video" && t.sender.replaceTrack(track).catch(() => {})));
    rebuildLocal(); broadcastState();
  }

  async function startCam(initial) {
    const r = R.current;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      r.cam = s.getVideoTracks()[0]; setCam(true);
      if (!initial) replaceVideoEverywhere();
    } catch { setError("دسترسی به دوربین ممکن نشد."); setCam(false); }
  }
  function stopCam() { const r = R.current; r.cam && r.cam.stop(); r.cam = null; setCam(false); replaceVideoEverywhere(); }
  const toggleCam = () => (R.current.cam ? stopCam() : startCam(false));

  function watchMicrophoneTrack(track) {
    const r = R.current;
    if (!track) return;

    track.onended = () => {
      if (!r.left && document.visibilityState === "visible") {
        recoverMicrophone();
      }
    };

    track.onmute = () => {
      if (r.mic !== track || r.left) return;
      if (document.visibilityState === "visible") {
        setTimeout(() => {
          if (r.mic === track && track.muted && !r.left) {
            recoverMicrophone(true);
          }
        }, 1200);
      }
    };

    track.onunmute = () => {
      if (r.mic === track && !r.left) broadcastState();
    };
  }

  async function recoverMicrophone(force = false) {
    const r = R.current;

    if (r.left || document.visibilityState === "hidden") return;
    if (r.micRecovery) return r.micRecovery;

    r.micRecovery = (async () => {
      // به مرورگر فرصت می‌دهیم ترک قبلی را بعد از برگشت از پس‌زمینه بازیابی کند.
      await new Promise(resolve => setTimeout(resolve, 900));

      if (r.left || document.visibilityState === "hidden") return;

      const current = r.mic;
      if (!force && current && current.readyState === "live" && !current.muted) return;

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true }
        });
      } catch (error) {
        if (!r.left) {
          setError("بازیابی میکروفون ممکن نشد؛ دسترسی میکروفون مرورگر را بررسی کن.");
        }
        return;
      }

      const nextTrack = stream.getAudioTracks()[0];
      if (!nextTrack || r.left || document.visibilityState === "hidden") {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      // وضعیت قبلی mute حفظ می‌شود.
      nextTrack.enabled = r.micEnabled !== false;
      r.mic = nextTrack;
      watchMicrophoneTrack(nextTrack);

      try {
        await refreshOutgoingAudio();
        rebuildLocal();
        broadcastState();
        setMic(nextTrack.enabled);
        setError("");
      } catch (error) {
        console.warn("Microphone recovery:", error);
      }

      if (current && current !== nextTrack) {
        current.onended = null;
        current.stop();
      }
    })().catch(error => {
      console.warn("Microphone recovery failed:", error);
    }).finally(() => {
      r.micRecovery = null;
    });

    return r.micRecovery;
  }

  function toggleMic() {
    const r = R.current;
    r.micEnabled = !r.micEnabled;

    if (!r.mic || r.mic.readyState !== "live") {
      setMic(false);
      recoverMicrophone();
      return;
    }

    r.mic.enabled = r.micEnabled;
    setMic(r.micEnabled);
    broadcastState();
  }

  async function toggleScreen() {
    const r = R.current;
    if (r.screen) { endScreenShare(); return; }

    let prewarmedContext = null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      try {
        prewarmedContext = new AC();
        prewarmedContext.resume().catch(() => {});
      } catch {}
    }

    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: true
      });

      r.screen = s.getVideoTracks()[0] || null;
      r.screenAudio = s.getAudioTracks()[0] || null;

      if (!r.screen) {
        s.getTracks().forEach(t => t.stop());
        if (prewarmedContext) await prewarmedContext.close().catch(() => {});
        return;
      }

      if (r.screenAudio) r.screenAudio.enabled = true;

      setScreen(true);
      setScreenAudioEnabled(true);
      r.screen.onended = endScreenShare;

      await refreshOutgoingAudio(prewarmedContext);
      prewarmedContext = null;
      replaceVideoEverywhere();

      if (!r.screenAudio) {
        setError("تصویر به اشتراک گذاشته شد؛ مرورگر برای این انتخاب صدای سیستم ارائه نکرد.");
      }
    } catch (e) {
      if (prewarmedContext && prewarmedContext !== r.audioContext) {
        try { await prewarmedContext.close(); } catch {}
      }
      if (e?.name !== "NotAllowedError" && e?.name !== "AbortError") {
        setError("اشتراک‌گذاری صفحه یا صدای آن شروع نشد.");
      }
    }
  }

  function toggleScreenAudio() {
    const track = R.current.screenAudio;
    if (!track || track.readyState !== "live") return;
    track.enabled = !track.enabled;
    setScreenAudioEnabled(track.enabled);
  }

  async function copy() {
    const link = meetLink(code);
    try { await navigator.clipboard.writeText(link); }
    catch { const t = document.createElement("textarea"); t.value = link; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); }
    setCopied(true); setTimeout(() => setCopied(false), 1800);
  }

  const ids = Object.keys(peers);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0"), ss = String(secs % 60).padStart(2, "0");
  const canScreen = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  const n = ids.length + 1;
  const screenShareId = screen ? null : ids.find(id => peers[id].state.screen);
  const screenShareActive = screen || !!screenShareId;
  const isMediaOwner = !!media && media.ownerPeerId === R.current.myId;

  async function uploadCallMedia(file) {
    if (!file) return;

    if (!R.current.myId) {
      setError("اتصال به اتاق هنوز آماده نیست؛ چند لحظه صبر کن.");
      return;
    }

    const extension = file.name.split(".").pop().toLowerCase();
    const mimeTypes = {
      mp3: "audio/mpeg",
      wav: "audio/wav",
      ogg: "audio/ogg",
      aac: "audio/aac",
      m4a: "audio/x-m4a",
      flac: "audio/flac",
      mp4: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
      mkv: "video/x-matroska",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp"
    };

    const mime = file.type || mimeTypes[extension] || "";

    if (!mime) {
      setError("فرمت این فایل پشتیبانی نمی‌شود.");
      return;
    }

    setMediaBusy(true);
    setError("");

    try {
      const result = await api(`/call-media/${encodeURIComponent(code)}/upload`, {
        method: "POST",
        raw: file,
        query: {
          peerId: R.current.myId,
          name: file.name,
          mime
        }
      });

      setMedia(result.media);
      setMediaOpen(true);

      socket.send({
        t: "call-media",
        action: "load",
        mediaId: result.media.id
      });
    } catch (e) {
      setError(e.message || "بارگذاری فایل انجام نشد.");
    } finally {
      setMediaBusy(false);
      if (mediaInputRef.current) mediaInputRef.current.value = "";
    }
  }

  function sendMediaControl(action, seconds) {
    if (!isMediaOwner) return;

    const message = {
      t: "call-media",
      action
    };

    if (action === "seek") {
      message.seconds = seconds;
    }

    socket.send(message);
  }

  function stopCallMedia() {
    if (!isMediaOwner) return;

    socket.send({
      t: "call-media",
      action: "stop"
    });

    setMedia(null);
    setMediaUrl("");
  }

  function sendRoomChat(e) {
    e.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    if (!socket || !socket.send({ t: "call-chat", text })) {
      setError("اتصال برقرار نیست؛ دوباره تلاش کن.");
      return;
    }
    setChatText("");
  }

  return <div className={`call-overlay${embedded ? " call-embedded" : ""}`}>
    <div className="call-top">
      <div><b>{title}</b><span><Users size={14} /> {(n).toLocaleString("fa-IR")} نفر · {mm}:{ss}</span></div>
      {!embedded && <button className="call-copy" onClick={copy}><Copy size={15} /> {copied ? "کپی شد" : "کپی لینک جلسه"}</button>}
    </div>
    {error && <div className="call-error">{error}</div>}

    {!embedded && mediaOpen && <section className="call-media-panel">
      <div className="call-media-heading">
        <div>
          <b>پخش فایل صوتی و تصویری</b>
          <span>{media ? media.name : "فایلی در حال پخش نیست"}</span>
        </div>

        <div className="call-media-actions">
          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            disabled={mediaBusy}
          >
            {mediaBusy ? "در حال بارگذاری…" : "انتخاب فایل"}
          </button>

          {isMediaOwner && (
            <button type="button" className="call-media-stop" onClick={stopCallMedia}>
              توقف پخش
            </button>
          )}

          <button
            type="button"
            className="call-media-close"
            onClick={() => setMediaOpen(false)}
          >
            ×
          </button>
        </div>
      </div>

      <input
        ref={mediaInputRef}
        type="file"
        accept="audio/*,video/*,image/jpeg,image/png,image/gif,image/webp"
        hidden
        onChange={e => uploadCallMedia(e.target.files?.[0])}
      />

      {!media && (
        <div className="call-media-empty">
          یک فایل صوتی، ویدیویی یا عکس انتخاب کن تا برای اعضای تماس نمایش داده شود.
        </div>
      )}

      {media && !mediaUrl && (
        <div className="call-media-empty">در حال دریافت فایل…</div>
      )}

      {media && mediaUrl && media.mime.startsWith("image/") && (
        <img className="call-media-image" src={mediaUrl} alt={media.name} />
      )}

      {media && mediaUrl && media.mime.startsWith("audio/") && (
        <div className="call-media-player">
          <div className="call-media-file-icon">♫</div>
          <audio
            ref={mediaPlayerRef}
            src={mediaUrl}
            controls={isMediaOwner}
            onPlay={() => sendMediaControl("play")}
            onPause={() => sendMediaControl("pause")}
            onSeeked={e => sendMediaControl("seek", e.currentTarget.currentTime)}
          />
        </div>
      )}

      {media && mediaUrl && media.mime.startsWith("video/") && (
        <video
          ref={mediaPlayerRef}
          className="call-media-video"
          src={mediaUrl}
          controls={isMediaOwner}
          playsInline
          onPlay={() => sendMediaControl("play")}
          onPause={() => sendMediaControl("pause")}
          onSeeked={e => sendMediaControl("seek", e.currentTarget.currentTime)}
        />
      )}

      {media && !isMediaOwner && media.mime.startsWith("audio/") && (
        <button
          type="button"
          className="call-media-local-play"
          onClick={() => mediaPlayerRef.current?.play().catch(() => {})}
        >
          پخش در دستگاه من
        </button>
      )}

      {media && !isMediaOwner && (
        <div className="call-media-note">
          کنترل پخش و توقف در اختیار {media.ownerName || "بارگذار فایل"} است.
        </div>
      )}
    </section>}

    <div className={`call-grid n${Math.min(n, 9)} has-call-chat${screenShareActive ? " has-screen-share" : ""}`}>
      {screenShareActive && <div
        className="call-audio-preserve"
        aria-hidden="true"
        style={{
          position: "fixed",
          left: "-10000px",
          top: 0,
          width: 1,
          height: 1,
          overflow: "hidden",
          opacity: 0,
          pointerEvents: "none"
        }}
      >
        {ids.filter(id => id !== screenShareId).map(id => (
          <RemoteAudio
            key={id}
            stream={peers[id].stream}
            muted={!speakerEnabled}
          />
        ))}
      </div>}
      {screenShareActive ? <>
        <div className="call-share-stage">
          <div className="call-share-owner">
            {screen
              ? <Tile stream={null} video={false} name={user.name || "…"} label=" · اشتراک‌گذار" id={user.id} />
              : <Tile stream={null} video={false} name={peers[screenShareId]?.user.name || "…"} label=" · اشتراک‌گذار" id={peers[screenShareId]?.user.id || 0} />}
          </div>
          <div className="call-share-screen">
            {screen && <Tile stream={localStream} speakerEnabled={speakerEnabled} muted mirror={false} video={!!localStream && localStream.getVideoTracks().length > 0} isScreen name={user.name} label=" (اشتراک صفحه)" id={user.id} />}
            {screenShareId && <Tile key={screenShareId} speakerEnabled={speakerEnabled} stream={peers[screenShareId].stream} video={true} isScreen name={peers[screenShareId].user.name || "…"} label=" (اشتراک صفحه)" id={peers[screenShareId].user.id} />}
          </div>
        </div>
      </> : <>
        <div className="call-normal-stage">
          <Tile stream={localStream} speakerEnabled={speakerEnabled} muted mirror={!screen} video={!!localStream && localStream.getVideoTracks().length > 0} isScreen={screen} name={user.name} label=" (تو)" id={user.id} />
          {ids.map(id => <Tile key={id} speakerEnabled={speakerEnabled} stream={peers[id].stream} video={peers[id].state.video} isScreen={!!peers[id].state.screen} name={peers[id].user.name || "…"} label={peers[id].state.audio ? "" : " 🔇"} id={peers[id].user.id} />)}
        </div>
      </>}
      <section className="call-share-chat">
        <div className="call-share-chat-header">
          <b>گفتگوی تماس</b>
          <span>{messages.length.toLocaleString("fa-IR")} پیام</span>
        </div>
        <div className="call-share-chat-list">
          {messages.map((m, i) => {
            const sender = m.senderId === user.id
              ? user.name
              : (members.find(member => member.id === m.senderId)?.name || m.name || "کاربر");
            return <div className="watch-chat-message" key={m.id || i}>
              <b>{sender}</b>
              <span>{m.text}</span>
            </div>;
          })}
          {!messages.length && <div className="call-room-chat-empty">هنوز پیامی ارسال نشده است.</div>}
        </div>
        <form onSubmit={sendRoomChat} className="watch-chat-form">
          <input value={chatText} onChange={e => setChatText(e.target.value)} placeholder="پیام بنویس..." />
          <button type="submit" aria-label="ارسال"><Send size={17}/></button>
        </form>
      </section>
    </div>
    {!ids.length && <div className="call-wait">منتظر پیوستن بقیه…</div>}
    {embedded && <section className="call-room-details">
      <div className="call-room-members">
        <div className="call-room-section-title">
          <b>اعضای اتاق</b>
          <span>{members.length.toLocaleString("fa-IR")} آنلاین</span>
        </div>
        <div className="call-room-member-list">
          {members.map(m => <div className="call-room-member" key={m.id}>
            <span className="call-room-member-dot" />
            <span>{m.name}</span>
            <small>آنلاین</small>
          </div>)}
        </div>
      </div>

      <div className="call-room-chat">
        <div className="call-room-section-title">
          <b>گفتگوی اتاق</b>
          <span>{messages.length.toLocaleString("fa-IR")} پیام</span>
        </div>
        <div className="call-room-chat-list">
          {messages.map((m, i) => <div className="watch-chat-message" key={m.id || i}>
            <b>{m.name}</b>
            <span>{m.text}</span>
          </div>)}
          {!messages.length && <div className="call-room-chat-empty">هنوز پیامی ارسال نشده است.</div>}
        </div>
        <form onSubmit={sendRoomChat} className="watch-chat-form">
          <input value={chatText} onChange={e => setChatText(e.target.value)} placeholder="پیام به دوستان..." />
          <button type="submit" aria-label="ارسال"><Send size={17}/></button>
        </form>
      </div>
    </section>}

    <div className="call-bar">
      {!embedded && (
        <button
          className={mediaOpen ? "on" : ""}
          onClick={() => setMediaOpen(v => !v)}
          title="پخش فایل صوتی و تصویری"
        >
          ♫
        </button>
      )}
      <button className={mic ? "" : "off"} onClick={toggleMic} title="میکروفون">{mic ? <Mic size={21} /> : <MicOff size={21} />}</button>
      <button className={speakerEnabled ? "" : "off"} onClick={() => setSpeakerEnabled(v => !v)} title={speakerEnabled ? "قطع صدای بلندگو" : "وصل صدای بلندگو"}>{speakerEnabled ? <Volume2 size={21} /> : <VolumeX size={21} />}</button>
      {!embedded && <button className={cam ? "" : "off"} onClick={toggleCam} title="دوربین">{cam ? <Video size={21} /> : <VideoOff size={21} />}</button>}
      {canScreen && <button className={screen ? "on" : ""} onClick={toggleScreen} title="اشتراک صفحه"><MonitorUp size={21} /></button>}
      {screen && R.current.screenAudio && <button
        className={screenAudioEnabled ? "on" : "off"}
        onClick={toggleScreenAudio}
        title={screenAudioEnabled ? "قطع صدای اشتراک صفحه" : "پخش صدای اشتراک صفحه"}
      >
        {screenAudioEnabled ? <Volume2 size={21} /> : <VolumeX size={21} />}
      </button>}
      <button className="hang" onClick={() => onLeave({ alone: !R.current.hadPeer })} title="پایان"><PhoneOff size={21} /></button>
    </div>
  </div>;
}
