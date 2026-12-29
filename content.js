(() => {
  if (window.__PIP_PRO_LOADED__) return;
  window.__PIP_PRO_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    pipMode: "document",
    autoPip: true,
    autoSkipAds: true,
    fastForwardAds: true
  };

  let settings = { ...DEFAULT_SETTINGS };
  let activePipWindow = null;
  let restoredVideoInfo = null; // { video, parent, nextSibling, originalStyle }
  let autoOpened = false; // PiP được mở tự động do chuyển tab

  // Load & sync settings
  if (chrome?.storage?.sync) {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (res) => {
      settings = { ...DEFAULT_SETTINGS, ...res };
      updateAutoPip();
    });
    chrome.storage.onChanged.addListener((changes) => {
      for (const key of Object.keys(changes)) {
        if (key in settings) settings[key] = changes[key].newValue;
      }
      updateAutoPip();
    });
  }

  // =========================================================================
  // 1. TÌM VIDEO TỐT NHẤT TRÊN TRANG (Hỗ trợ cả Shadow DOM)
  // =========================================================================
  function collectVideos(root = document, result = []) {
    const videos = root.querySelectorAll("video");
    videos.forEach((v) => result.push(v));

    const all = root.querySelectorAll("*");
    for (const el of all) {
      if (el.shadowRoot) {
        collectVideos(el.shadowRoot, result);
      }
    }
    return result;
  }

  function findBestVideo() {
    const videos = collectVideos().filter((v) => {
      if (v.readyState === 0) return false;
      const rect = v.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    if (videos.length === 0) return null;

    // Ưu tiên video đang phát và có diện tích lớn nhất
    videos.sort((a, b) => {
      const aPlaying = !a.paused && !a.ended ? 1 : 0;
      const bPlaying = !b.paused && !b.ended ? 1 : 0;
      if (aPlaying !== bPlaying) return bPlaying - aPlaying;

      const aRect = a.getBoundingClientRect();
      const bRect = b.getBoundingClientRect();
      return bRect.width * bRect.height - aRect.width * aRect.height;
    });

    return videos[0];
  }

  // =========================================================================
  // 2. YOUTUBE AD SKIPPER (Chạy nền ổn định kể cả khi đang bật PiP)
  // =========================================================================
  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);
  let adState = {
    inAd: false,
    prevMuted: false,
    prevRate: 1
  };

  function isYouTubeAdPlaying() {
    if (!isYouTube) return false;
    const player = document.querySelector(".html5-video-player");
    return !!(
      player &&
      (player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting"))
    );
  }

  // Khi đang Document PiP, video nằm ở cửa sổ khác nên không tìm được bằng document.querySelector
  function getYouTubeVideo() {
    if (restoredVideoInfo?.parent?.closest?.(".html5-video-player")) {
      return restoredVideoInfo.video;
    }
    return document.querySelector(".html5-video-player video");
  }

  // Khôi phục âm lượng & tốc độ gốc sau khi tua quảng cáo
  function restoreAfterAd() {
    const video = getYouTubeVideo();
    if (!adState.inAd || !video) return;
    video.muted = adState.prevMuted;
    try {
      video.playbackRate = adState.prevRate || 1;
    } catch (_) {}
    adState.inAd = false;
  }

  function trySkipYouTubeAd(manual = false) {
    if (!isYouTube) return false;

    // 1. Đóng banner quảng cáo overlay
    const closeBanner = document.querySelector(
      ".ytp-ad-overlay-close-button, .ytp-ad-overlay-close-container button"
    );
    if (closeBanner) closeBanner.click();

    // 2. Bấm nút Skip Ad nếu có
    const skipBtn = document.querySelector(
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot button"
    );
    if (skipBtn && (manual || settings.autoSkipAds)) {
      skipBtn.click();
      return true;
    }

    // 3. Xử lý quảng cáo không có nút skip (tua nhanh + tắt tiếng)
    const adPlaying = isYouTubeAdPlaying();
    const video = getYouTubeVideo();

    if (adPlaying && video) {
      if (manual || settings.fastForwardAds) {
        if (!adState.inAd) {
          adState.inAd = true;
          adState.prevMuted = video.muted;
          adState.prevRate = video.playbackRate || 1;
        }
        video.muted = true;
        if (video.playbackRate < 16) {
          try {
            video.playbackRate = 16;
          } catch (_) {}
        }
        if (
          Number.isFinite(video.duration) &&
          video.duration > 0 &&
          video.currentTime < video.duration - 0.2
        ) {
          try {
            video.currentTime = video.duration - 0.1;
          } catch (_) {}
        }
        return true;
      }
    } else {
      restoreAfterAd();
    }

    return false;
  }

  if (isYouTube) {
    setInterval(() => {
      if (settings.autoSkipAds || settings.fastForwardAds) {
        trySkipYouTubeAd(false);
      } else {
        // Người dùng tắt cả hai tuỳ chọn giữa lúc có quảng cáo
        restoreAfterAd();
      }
    }, 350);
  }

  // =========================================================================
  // 3. MEDIA SESSION HANDLERS (Hỗ trợ nút điều khiển cho Native PiP)
  // =========================================================================
  function registerMediaSession(video) {
    if (!("mediaSession" in navigator)) return;
    const safeSet = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (_) {}
    };

    safeSet("seekbackward", (details) => {
      const offset = details?.seekOffset || 10;
      video.currentTime = Math.max(0, video.currentTime - offset);
    });
    safeSet("seekforward", (details) => {
      const offset = details?.seekOffset || 10;
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + offset);
    });
    safeSet("skipad", () => {
      trySkipYouTubeAd(true);
    });
  }

  // =========================================================================
  // 4. DOCUMENT PICTURE-IN-PICTURE (Giao diện nổi có thanh tua, tốc độ, Skip Ad)
  // =========================================================================
  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  // Báo cho background biết tab nào đang mở Document PiP
  function notifyPipState(open) {
    try {
      chrome.runtime.sendMessage({ type: "PIP_STATE", open }).catch(() => {});
    } catch (_) {}
  }

  function restoreVideoFromDocPiP() {
    if (!restoredVideoInfo) return;
    const { video, parent, nextSibling, originalStyle } = restoredVideoInfo;
    video.setAttribute("style", originalStyle);
    if (parent) {
      if (nextSibling && nextSibling.parentNode === parent) {
        parent.insertBefore(video, nextSibling);
      } else {
        parent.appendChild(video);
      }
    }
    restoredVideoInfo = null;
    activePipWindow = null;
    autoOpened = false;
    notifyPipState(false);
  }

  async function openDocumentPiP(video) {
    // Mở đúng tỉ lệ khung hình (kể cả video dọc) để không bị viền đen
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const pipWin = await window.documentPictureInPicture.requestWindow({
      width: ratio >= 1 ? 480 : Math.max(270, Math.round(480 * ratio)),
      height: ratio >= 1 ? Math.round(480 / ratio) : 480
    });
    activePipWindow = pipWin;

    // Lưu vị trí gốc để khôi phục khi đóng cửa sổ PiP
    restoredVideoInfo = {
      video,
      parent: video.parentNode,
      nextSibling: video.nextSibling,
      originalStyle: video.getAttribute("style") || ""
    };

    const doc = pipWin.document;
    doc.title = document.title || "PiP Pro";

    const style = doc.createElement("style");
    style.textContent = `
      * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
      html, body {
        width: 100%; height: 100%; overflow: hidden;
        background: #000; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .stage {
        position: relative; width: 100%; height: 100%;
        display: flex; align-items: center; justify-content: center;
      }
      video {
        width: 100% !important; height: 100% !important;
        object-fit: contain !important;
        position: static !important;
        display: block !important;
      }
      .controls {
        position: absolute; left: 0; right: 0; bottom: 0;
        padding: 24px 12px 10px;
        background: linear-gradient(transparent, rgba(0,0,0,0.85));
        opacity: 0; transition: opacity 0.2s ease;
        display: flex; flex-direction: column; gap: 6px;
      }
      .stage:hover .controls, .controls.visible { opacity: 1; }
      .seek-row { display: flex; align-items: center; gap: 8px; }
      .seek {
        flex: 1; accent-color: #3b82f6; cursor: pointer; height: 4px;
      }
      .time { color: #e2e8f0; font-size: 11px; font-variant-numeric: tabular-nums; min-width: 72px; text-align: right; }
      .btn-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .left, .right { display: flex; align-items: center; gap: 6px; }
      button, select {
        background: rgba(255,255,255,0.14); color: #fff; border: none;
        border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer;
        transition: background 0.15s;
      }
      button:hover, select:hover { background: rgba(255,255,255,0.28); }
      select option { background: #0f172a; color: #fff; }
      .skip-ad-btn {
        position: absolute; top: 10px; right: 10px;
        background: #ef4444; color: #fff; font-weight: 600;
        padding: 6px 12px; border-radius: 6px; display: none;
        box-shadow: 0 2px 10px rgba(0,0,0,0.5);
      }
      .skip-ad-btn.show { display: block; }
      .skip-ad-btn:hover { background: #dc2626; }
      .vol { width: 64px; accent-color: #3b82f6; cursor: pointer; }
      .caption {
        position: absolute; left: 5%; right: 5%; bottom: 12px;
        text-align: center; white-space: pre-line; pointer-events: none;
        color: #fff; font-size: clamp(13px, 4vw, 28px); line-height: 1.35;
        text-shadow: 0 0 4px #000, 0 1px 3px #000; transition: bottom 0.2s ease;
      }
      .stage:hover .caption { bottom: 76px; }
      /* Cửa sổ hẹp: ẩn bớt nút phụ để không bị tràn */
      @media (max-width: 400px) { .vol { display: none; } }
      @media (max-width: 340px) { .back-btn, .fwd-btn { display: none; } }
    `;
    doc.head.appendChild(style);

    const stage = doc.createElement("div");
    stage.className = "stage";
    stage.appendChild(video);

    const skipAdBtn = doc.createElement("button");
    skipAdBtn.className = "skip-ad-btn";
    skipAdBtn.textContent = "⏭ Bỏ qua QC";
    stage.appendChild(skipAdBtn);

    const captionEl = doc.createElement("div");
    captionEl.className = "caption";
    stage.appendChild(captionEl);

    const controls = doc.createElement("div");
    controls.className = "controls";
    controls.innerHTML = `
      <div class="seek-row">
        <input type="range" class="seek" min="0" max="100" step="0.1" value="0" />
        <span class="time">0:00 / 0:00</span>
      </div>
      <div class="btn-row">
        <div class="left">
          <button class="play-btn" title="Phát / Tạm dừng">⏯</button>
          <button class="back-btn" title="Lùi 10s">-10s</button>
          <button class="fwd-btn" title="Tới 10s">+10s</button>
          <button class="next-btn" title="Video tiếp theo" hidden>⏭</button>
          <button class="mute-btn" title="Tắt / Bật tiếng (M)">🔊</button>
          <input type="range" class="vol" min="0" max="1" step="0.05" value="${video.volume}" />
        </div>
        <div class="right">
          <select class="rate-sel" title="Tốc độ phát">
            <option value="0.75">0.75x</option>
            <option value="1" selected>1x</option>
            <option value="1.25">1.25x</option>
            <option value="1.5">1.5x</option>
            <option value="2">2x</option>
          </select>
          <button class="return-btn" title="Quay lại tab gốc">↩</button>
        </div>
      </div>
    `;
    stage.appendChild(controls);
    doc.body.appendChild(stage);

    const seekEl = controls.querySelector(".seek");
    const timeEl = controls.querySelector(".time");
    const playBtn = controls.querySelector(".play-btn");
    const backBtn = controls.querySelector(".back-btn");
    const fwdBtn = controls.querySelector(".fwd-btn");
    const nextBtn = controls.querySelector(".next-btn");
    const muteBtn = controls.querySelector(".mute-btn");
    const volEl = controls.querySelector(".vol");
    const rateSel = controls.querySelector(".rate-sel");
    const returnBtn = controls.querySelector(".return-btn");

    // Tốc độ hiển thị: trong lúc tua quảng cáo (16x) vẫn hiện tốc độ người dùng đã chọn
    const customRateOpt = doc.createElement("option");
    const syncRate = () => {
      const rate = adState.inAd ? adState.prevRate : video.playbackRate;
      if (parseFloat(rateSel.value) === rate) return;
      const preset = [...rateSel.options].find((o) => o !== customRateOpt && parseFloat(o.value) === rate);
      if (preset) {
        customRateOpt.remove();
      } else {
        // Tốc độ không có sẵn trong danh sách (ví dụ 1.75x)
        customRateOpt.value = String(rate);
        customRateOpt.textContent = `${+rate.toFixed(2)}x`;
        rateSel.appendChild(customRateOpt);
      }
      rateSel.value = String(rate);
    };

    const syncUI = () => {
      syncRate();
      playBtn.textContent = video.paused ? "▶" : "⏸";
      muteBtn.textContent = video.muted || video.volume === 0 ? "🔇" : "🔊";
      volEl.value = video.muted ? 0 : video.volume;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        seekEl.max = video.duration;
        seekEl.value = video.currentTime;
        timeEl.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
      }
      if (isYouTube) {
        skipAdBtn.classList.toggle("show", isYouTubeAdPlaying());
        // Phụ đề YouTube vẽ trên trang gốc nên phải chép chữ sang cửa sổ PiP
        const caption = [...document.querySelectorAll(".html5-video-player .caption-visual-line")]
          .map((line) => line.textContent)
          .join("\n");
        if (captionEl.textContent !== caption) captionEl.textContent = caption;
      }
    };

    playBtn.addEventListener("click", () => (video.paused ? video.play() : video.pause()));
    // Gắn vào stage (bị huỷ cùng cửa sổ PiP) thay vì vào video, để không sót listener khi
    // trả video về trang. Chặn ở pha capture để listener click của trang không chạy chồng.
    stage.addEventListener(
      "click",
      (e) => {
        if (e.target !== video) return;
        e.stopImmediatePropagation();
        video.paused ? video.play() : video.pause();
      },
      true
    );
    backBtn.addEventListener("click", () => (video.currentTime = Math.max(0, video.currentTime - 10)));
    fwdBtn.addEventListener("click", () => (video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10)));
    if (isYouTube) {
      nextBtn.hidden = false;
      nextBtn.addEventListener("click", () => document.querySelector(".ytp-next-button")?.click());
    }
    muteBtn.addEventListener("click", () => (video.muted = !video.muted));
    volEl.addEventListener("input", () => {
      video.muted = false;
      video.volume = parseFloat(volEl.value);
    });
    seekEl.addEventListener("input", () => {
      video.currentTime = parseFloat(seekEl.value);
    });
    rateSel.addEventListener("change", () => {
      const rate = parseFloat(rateSel.value);
      // Đang tua quảng cáo -> lưu lại để áp dụng khi hết quảng cáo
      if (adState.inAd) adState.prevRate = rate;
      else video.playbackRate = rate;
    });
    skipAdBtn.addEventListener("click", () => trySkipYouTubeAd(true));
    returnBtn.addEventListener("click", () => {
      window.focus(); // Phải gọi trước khi đóng, lúc cửa sổ PiP còn quyền chuyển focus
      pipWin.close();
    });

    // Phím tắt ngay trong cửa sổ PiP
    const changeVolume = (delta) => {
      video.muted = false;
      video.volume = Math.min(1, Math.max(0, video.volume + delta));
    };
    pipWin.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code.startsWith("Arrow")) e.preventDefault(); // Không để thanh trượt/ô chọn xử lý trùng
      if (e.code === "Escape") {
        pipWin.close();
      } else if (e.code === "ArrowUp") {
        changeVolume(0.05);
      } else if (e.code === "ArrowDown") {
        changeVolume(-0.05);
      } else if (e.code === "Space") {
        e.preventDefault();
        video.paused ? video.play() : video.pause();
      } else if (e.code === "ArrowLeft") {
        video.currentTime = Math.max(0, video.currentTime - 5);
      } else if (e.code === "ArrowRight") {
        video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 5);
      } else if (e.key === "m" || e.key === "M") {
        video.muted = !video.muted;
      }
    });

    const uiTimer = setInterval(syncUI, 250);
    syncUI();

    pipWin.addEventListener("pagehide", () => {
      clearInterval(uiTimer);
      restoreVideoFromDocPiP();
    });

    notifyPipState(true);
  }

  // =========================================================================
  // 5. TOGGLE PIP CHÍNH
  // =========================================================================
  const isDocPiPOpen = () => !!activePipWindow && !activePipWindow.closed;

  // Đóng PiP đang mở (cả hai loại). Trả về true nếu có gì để đóng.
  async function closePiP() {
    if (isDocPiPOpen()) {
      activePipWindow.close();
      restoreVideoFromDocPiP();
      return true;
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return true;
    }
    return false;
  }

  async function togglePiP() {
    if (await closePiP()) return { ok: true };
    autoOpened = false;
    const video = findBestVideo();
    return video ? openPiP(video) : { ok: false, reason: "NO_VIDEO" };
  }

  // Trả về { ok: true } hoặc { ok: false, reason }
  async function openPiP(video) {

    // Bỏ khóa chặn PiP nếu website cố tình đặt
    video.removeAttribute("disablePictureInPicture");
    registerMediaSession(video);

    // Ưu tiên Document PiP nếu người dùng chọn và trình duyệt hỗ trợ
    // (trình duyệt chỉ cho mở Document PiP từ frame chính, trong iframe phải dùng Native PiP)
    if (
      settings.pipMode === "document" &&
      window === window.top &&
      "documentPictureInPicture" in window
    ) {
      try {
        await openDocumentPiP(video);
        return { ok: true };
      } catch (err) {
        console.warn("[PiP Pro] Document PiP lỗi, chuyển sang Native PiP:", err);
      }
    }

    // Fallback sang Native PiP
    try {
      await video.requestPictureInPicture();
      return { ok: true };
    } catch (err) {
      console.error("[PiP Pro] Không thể bật Native PiP:", err);
      return { ok: false, reason: "PIP_FAILED" };
    }
  }

  // Thông tin video của frame này, để background.js chọn frame phù hợp. null nếu không có video.
  function getFrameInfo() {
    const hasPip = isDocPiPOpen() || !!document.pictureInPictureElement;
    const video = findBestVideo();
    if (!hasPip && !video) return null;
    const rect = video?.getBoundingClientRect();
    return {
      hasPip,
      playing: !!video && !video.paused && !video.ended,
      area: rect ? rect.width * rect.height : 0
    };
  }

  // =========================================================================
  // 6. TỰ BẬT PIP KHI CHUYỂN TAB, TỰ ĐÓNG KHI QUAY LẠI
  // =========================================================================
  // Trình duyệt gọi handler "enterpictureinpicture" khi người dùng rời tab đang phát video có
  // tiếng, và cho mở PiP lúc đó mà không cần click. Chỉ hoạt động ở frame chính.
  let autoPipRegistered = false;

  function updateAutoPip() {
    if (window !== window.top || !("mediaSession" in navigator)) return;
    // Bỏ qua video call (luồng trực tiếp từ camera) để không phá điều khiển của trang họp
    const wanted =
      settings.autoPip && collectVideos().some((v) => !v.paused && !v.srcObject);
    try {
      if (wanted) {
        navigator.mediaSession.setActionHandler("enterpictureinpicture", autoOpenPiP);
        autoPipRegistered = true;
      } else if (autoPipRegistered && !settings.autoPip) {
        navigator.mediaSession.setActionHandler("enterpictureinpicture", null);
        autoPipRegistered = false;
      }
    } catch (_) {} // Trình duyệt chưa hỗ trợ
  }

  async function autoOpenPiP() {
    if (isDocPiPOpen() || document.pictureInPictureElement) return;
    const video = findBestVideo();
    if (!video || video.paused || video.srcObject) return;
    const result = await openPiP(video);
    autoOpened = result.ok;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && autoOpened) {
      autoOpened = false;
      closePiP();
    }
  });

  document.addEventListener(
    "playing",
    (e) => {
      updateAutoPip();

      // Native PiP: trang chuyển sang video khác (lướt video ngắn, danh sách phát) -> đi theo
      const current = document.pictureInPictureElement;
      const next = e.target;
      if (
        current instanceof HTMLVideoElement &&
        next instanceof HTMLVideoElement &&
        next !== current &&
        (current.paused || current.ended) &&
        findBestVideo() === next
      ) {
        next.removeAttribute("disablePictureInPicture");
        next.requestPictureInPicture().catch(() => {});
      }
    },
    true
  );

  // =========================================================================
  // 7. THÔNG BÁO TRÊN TRANG
  // =========================================================================
  let toastHost = null;
  let toastTimer = null;

  function showToast(message) {
    clearTimeout(toastTimer);
    toastHost?.remove();

    // Dùng Shadow DOM để CSS của trang không ảnh hưởng
    toastHost = document.createElement("div");
    toastHost.style.cssText =
      "all: initial; position: fixed; top: 20px; right: 20px; z-index: 2147483647; pointer-events: none;";
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    box.textContent = message;
    box.style.cssText =
      "max-width: 320px; padding: 10px 14px; border-radius: 8px; background: #0f172a; color: #f8fafc;" +
      "border: 1px solid #334155; box-shadow: 0 4px 16px rgba(0,0,0,0.4);" +
      'font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;';
    toastHost.attachShadow({ mode: "open" }).appendChild(box);
    (document.fullscreenElement || document.documentElement).appendChild(toastHost);

    toastTimer = setTimeout(() => toastHost.remove(), 3500);
  }

  // Được background.js gọi qua chrome.scripting.executeScript
  window.__PIP_PRO__ = { togglePiP, getFrameInfo };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "SHOW_TOAST") {
      showToast(msg.message);
      sendResponse({ ok: true });
    }
    if (msg.type === "CLOSE_PIP") {
      const isOpen = isDocPiPOpen();
      if (isOpen) closePiP();
      sendResponse({ closed: isOpen });
    }
  });
})();
