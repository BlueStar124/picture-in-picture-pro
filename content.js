(() => {
  if (window.__PIP_PRO_LOADED__) return;
  window.__PIP_PRO_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    pipMode: "document",
    autoPip: true,
    autoSkipAds: true,
    fastForwardAds: true,
    autoCrop: true,
    playbackRate: 1 // Tốc độ người dùng chọn lần cuối trong cửa sổ PiP
  };

  let settings = { ...DEFAULT_SETTINGS };
  let activePipWindow = null;
  let restoredVideoInfo = null; // { video, parent, nextSibling, originalStyle, placeholder, area }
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
      const areaDiff = bRect.width * bRect.height - aRect.width * aRect.height;
      // Trang dạng lướt: các video bằng nhau -> lấy video đang nằm trên màn hình
      return areaDiff || isMostlyVisible(b) - isMostlyVisible(a);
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
    if (video === restoredVideoInfo?.video) applySavedRate(video);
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

  // Áp dụng tốc độ đã nhớ. Chỉ đổi khi video đang ở 1x, để không đè lên tốc độ chọn trên trang.
  function applySavedRate(video) {
    if (adState.inAd || isYouTubeAdPlaying()) return; // restoreAfterAd() sẽ gọi lại
    if (settings.playbackRate === 1 || video.playbackRate !== 1) return;
    if (video.duration === Infinity) return; // Phát trực tiếp
    video.playbackRate = settings.playbackRate;
  }

  function saveRate(rate) {
    settings.playbackRate = rate;
    try {
      chrome.storage.sync.set({ playbackRate: rate }).catch(() => {});
    } catch (_) {}
  }

  // Ô thông báo thế chỗ video trên trang gốc, giữ đúng kích thước để trang không bị xô lệch
  function createPlaceholder(video) {
    const css = getComputedStyle(video);
    const width = video.offsetWidth;
    const height = video.offsetHeight;
    const floating = css.position === "absolute" || css.position === "fixed";

    const host = document.createElement("div");
    host.style.cssText =
      `all: initial; box-sizing: border-box; width: ${width}px; height: ${height}px; max-width: 100%;` +
      (floating
        ? `position: ${css.position}; left: ${video.offsetLeft}px; top: ${video.offsetTop}px; z-index: 1;`
        : `position: relative; display: ${css.display === "inline" ? "inline-block" : "block"}; margin: ${css.margin};`);

    // Dùng Shadow DOM để CSS của trang không ảnh hưởng
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Đang phát ở cửa sổ nổi\nBấm để đưa về đây";
    button.style.cssText =
      "width: 100%; height: 100%; padding: 8px; border: 0; cursor: pointer; white-space: pre-line; overflow: hidden;" +
      "background: #0f172a; color: #f8fafc; text-align: center;" +
      'font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;';
    host.attachShadow({ mode: "open" }).appendChild(button);
    host.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePiP();
    });
    return host;
  }

  // Ghi nhớ vị trí gốc và đặt ô thông báo vào đó. Phải gọi TRƯỚC khi chuyển video đi.
  function rememberVideo(video) {
    const placeholder = createPlaceholder(video);
    restoredVideoInfo = {
      video,
      parent: video.parentNode,
      nextSibling: video.nextSibling,
      originalStyle: video.getAttribute("style"),
      placeholder,
      area: video.offsetWidth * video.offsetHeight
    };
    video.after(placeholder);
  }

  // Trả video về vị trí gốc trên trang
  function returnVideo() {
    const { video, parent, nextSibling, originalStyle, placeholder } = restoredVideoInfo;
    if (originalStyle === null) video.removeAttribute("style");
    else video.setAttribute("style", originalStyle);
    if (placeholder.parentNode) {
      placeholder.replaceWith(video);
    } else if (parent) {
      if (nextSibling && nextSibling.parentNode === parent) {
        parent.insertBefore(video, nextSibling);
      } else {
        parent.appendChild(video);
      }
    }
    restoredVideoInfo = null;
  }

  function restoreVideoFromDocPiP() {
    if (!restoredVideoInfo) return;
    returnVideo();
    followCandidate = null;
    activePipWindow = null;
    autoOpened = false;
    notifyPipState(false);
  }

  // Trang dạng lướt (TikTok, Facebook...): mỗi video một thẻ riêng. Khi người dùng lướt sang
  // video khác thì cửa sổ PiP đi theo.
  let followCandidate = null; // Video vừa bắt đầu phát trên trang trong lúc đang mở PiP

  function isMostlyVisible(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 && w * h >= 0.5 * Math.min(r.width * r.height, innerWidth * innerHeight);
  }

  function shouldFollow(next) {
    const { video, placeholder, area } = restoredVideoInfo;
    if (next === video || next.paused || next.ended || !next.isConnected) return false;
    // Bỏ qua video xem trước / quảng cáo nhỏ hơn hẳn video đang xem
    if (next.offsetWidth * next.offsetHeight < 0.5 * area) return false;
    // Chỉ đi theo khi người dùng đã lướt khỏi chỗ của video cũ
    return isMostlyVisible(next) && !(placeholder.isConnected && isMostlyVisible(placeholder));
  }

  // Tìm viền đen nằm sẵn trong hình (ví dụ video 4:3 đăng lên khung 16:9) để cắt bỏ.
  // Trả về object có sample(video) -> { x, y }: tỉ lệ cắt ở mỗi bên trái/phải và trên/dưới.
  function createBarDetector() {
    const W = 192;
    const BLACK = 24; // Độ sáng tối đa vẫn coi là đen (video nén hiếm khi đen tuyệt đối)
    const WINDOW = 6; // Số mẫu liên tiếp phải đồng ý trước khi cắt
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const NONE = { x: 0, y: 0 };
    let history = [];
    let crop = NONE;
    let locked = false;

    // Đếm số hàng/cột đen liên tiếp từ mép; edge = phần sáng của hàng ngay bên trong mép đó
    const measure = (count, litAt) => {
      let bar = 0;
      while (bar < count / 2 && litAt(bar) === 0) bar++;
      return { bar, edge: Math.max(litAt(bar), litAt(Math.min(count - 1, bar + 2))) };
    };

    return {
      reset() {
        history = [];
        crop = NONE;
        locked = false;
      },
      sample(video) {
        if (locked || video.paused || video.readyState < 2 || !video.videoWidth) return crop;
        const H = Math.max(2, Math.round((W * video.videoHeight) / video.videoWidth));
        if (canvas.width !== W || canvas.height !== H) Object.assign(canvas, { width: W, height: H });
        let px;
        try {
          ctx.drawImage(video, 0, 0, W, H);
          px = ctx.getImageData(0, 0, W, H).data;
        } catch (_) {
          locked = true; // Trang không cho đọc hình (khác nguồn)
          return crop;
        }
        const lit = (x, y) => {
          const i = (y * W + x) * 4;
          return Math.max(px[i], px[i + 1], px[i + 2]) > BLACK ? 1 : 0;
        };
        const col = (x) => {
          let n = 0;
          for (let y = 0; y < H; y++) n += lit(x, y);
          return n / H;
        };
        const row = (y) => {
          let n = 0;
          for (let x = 0; x < W; x++) n += lit(x, y);
          return n / W;
        };
        const sides = {
          x: [measure(W, col), measure(W, (i) => col(W - 1 - i)), W],
          y: [measure(H, row), measure(H, (i) => row(H - 1 - i)), H]
        };
        if (sides.x[0].bar >= W / 2 || sides.y[0].bar >= H / 2) return crop; // Khung hình đen hoàn toàn

        const result = {};
        for (const axis of ["x", "y"]) {
          const [a, b, size] = sides[axis];
          const bar = Math.min(a.bar, b.bar);
          result[axis] = {
            bar,
            size,
            // Viền thật: hai bên đều nhau và mép hình rõ ràng (không phải cảnh tối hay chữ giữa nền đen)
            clear: Math.abs(a.bar - b.bar) <= 2 && Math.max(a.edge, b.edge) > 0.4
          };
        }

        // Có hình/chữ xuất hiện trong phần đã cắt (ví dụ phụ đề) -> bỏ cắt hẳn cho video này,
        // tránh khung nhảy qua lại
        for (const axis of ["x", "y"]) {
          if (crop[axis] && result[axis].bar < crop[axis] * result[axis].size - 3) {
            crop = NONE;
            locked = true;
            return crop;
          }
        }

        history.push(result);
        if (history.length > WINDOW) history.shift();
        if (history.length === WINDOW) {
          const next = { ...crop };
          for (const axis of ["x", "y"]) {
            const all = history.map((h) => h[axis]);
            const bar = Math.min(...all.map((h) => h.bar));
            const agree = all.filter((h) => h.clear && h.bar - bar <= 1).length;
            const size = all[0].size;
            // Cắt lấn thêm 1 điểm mẫu để không sót vệt đen ở mép
            if (!crop[axis] && bar / size > 0.02 && agree >= WINDOW / 2) next[axis] = (bar + 1) / size;
          }
          if (next.x !== crop.x || next.y !== crop.y) crop = next;
        }
        return crop;
      }
    };
  }

  // Giữ cửa sổ PiP luôn đúng tỉ lệ video. Trang web không được tự đổi cỡ cửa sổ PiP nếu người
  // dùng chưa bấm vào, nhưng extension thì được (chrome.windows.update), nên nhờ background.
  function createWindowFitter(pipWin, getRatio) {
    const read = () => ({
      left: pipWin.screenX,
      top: pipWin.screenY,
      width: pipWin.outerWidth,
      height: pipWin.outerHeight,
      innerWidth: pipWin.innerWidth,
      innerHeight: pipWin.innerHeight
    });
    let last = null; // Kích thước sau lần chỉnh gần nhất
    let lastRequest = "";
    let timer = null;

    const fit = () => {
      const now = read();
      const ratio = getRatio();
      if (!ratio || !now.innerWidth || !now.innerHeight) return;
      if (Math.abs(now.innerWidth - now.innerHeight * ratio) <= 2 * Math.max(1, ratio)) {
        last = now;
        return;
      }

      const dw = last ? Math.abs(now.innerWidth - last.innerWidth) / last.innerWidth : 0;
      const dh = last ? Math.abs(now.innerHeight - last.innerHeight) / last.innerHeight : 0;
      const dragged = dw > 0.01 || dh > 0.01;
      let width;
      if (!dragged) width = Math.sqrt(now.innerWidth * now.innerHeight * ratio); // Giữ diện tích
      else if (dw >= dh) width = now.innerWidth; // Người dùng kéo ngang
      else width = now.innerHeight * ratio; // Người dùng kéo dọc

      const { availWidth, availHeight, availLeft = 0, availTop = 0 } = pipWin.screen;
      width = Math.max(width, 240, 135 * ratio);
      width = Math.min(width, availWidth * 0.75, availHeight * 0.75 * ratio);
      const outerW = Math.round(width + now.width - now.innerWidth);
      const outerH = Math.round(width / ratio + now.height - now.innerHeight);

      // Giữ nguyên mép mà người dùng không kéo; nếu không kéo thì giữ mép gần cạnh màn hình hơn
      const keepRight =
        dragged && dw > 0.01
          ? now.left !== last.left
          : now.left + now.width / 2 > availLeft + availWidth / 2;
      const keepBottom =
        dragged && dh > 0.01
          ? now.top !== last.top
          : now.top + now.height / 2 > availTop + availHeight / 2;
      const target = {
        left: Math.round(keepRight ? now.left + now.width - outerW : now.left),
        top: Math.round(keepBottom ? now.top + now.height - outerH : now.top),
        width: outerW,
        height: outerH
      };

      // Chrome giới hạn kích thước cửa sổ -> không lặp lại một yêu cầu không thực hiện được
      const request = JSON.stringify([target, now.width, now.height]);
      if (request === lastRequest) return;
      lastRequest = request;
      last = null;
      try {
        chrome.runtime.sendMessage({ type: "FIT_PIP", current: now, target }).catch(() => {});
      } catch (_) {}
    };

    const schedule = (delay) => {
      clearTimeout(timer);
      timer = setTimeout(fit, delay);
    };
    pipWin.addEventListener("resize", () => schedule(200)); // Chờ người dùng kéo xong
    return { schedule };
  }

  async function openDocumentPiP(video) {
    // Mở đúng tỉ lệ khung hình (kể cả video dọc) để không bị viền đen
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const pipWin = await window.documentPictureInPicture.requestWindow({
      width: ratio >= 1 ? 480 : Math.max(270, Math.round(480 * ratio)),
      height: ratio >= 1 ? Math.round(480 / ratio) : 480
    });
    activePipWindow = pipWin;

    // Nhiều trang tự tạm dừng khi thấy video rời khỏi trang -> phát tiếp trong giây đầu
    let keepPlayingUntil = video.paused ? 0 : Date.now() + 1000;
    rememberVideo(video);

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
        max-width: none !important; max-height: none !important;
        margin: 0 !important; border-radius: 0 !important; transform: none !important;
        object-fit: cover !important;
        position: static !important;
        display: block !important;
        object-view-box: var(--view-box, none) !important;
      }
      /* Cửa sổ lệch hẳn tỉ lệ (chạm giới hạn kích thước): hiện đủ hình thay vì cắt mất nhiều */
      .stage.letterbox video { object-fit: contain !important; }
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

    const togglePlay = () => {
      keepPlayingUntil = 0;
      video.paused ? video.play() : video.pause();
    };
    playBtn.addEventListener("click", togglePlay);
    // Gắn vào stage (bị huỷ cùng cửa sổ PiP) thay vì vào video, để không sót listener khi
    // trả video về trang. Chặn ở pha capture để listener click của trang không chạy chồng.
    stage.addEventListener(
      "click",
      (e) => {
        if (e.target !== video) return;
        e.stopImmediatePropagation();
        togglePlay();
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
      saveRate(rate);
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
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        video.currentTime = Math.max(0, video.currentTime - 5);
      } else if (e.code === "ArrowRight") {
        video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 5);
      } else if (e.key === "m" || e.key === "M") {
        video.muted = !video.muted;
      }
    });

    // Sự kiện media không nổi bọt nhưng bắt được ở pha capture, nên gắn một lần cho mọi video
    let ratePending = false;
    stage.addEventListener("loadedmetadata", () => {
      ratePending = true; // Tải video mới làm tốc độ về 1x
      applySavedRate(video);
    }, true);
    stage.addEventListener("playing", () => {
      if (!ratePending) return;
      ratePending = false;
      applySavedRate(video);
    }, true);
    stage.addEventListener("pause", (e) => {
      if (e.target === video && !video.ended && Date.now() < keepPlayingUntil) {
        video.play().catch(() => {});
      }
    }, true);

    const followVideo = (next) => {
      const { muted, volume } = video;
      followCandidate = null;
      returnVideo();
      video.pause();

      rememberVideo(next);
      keepPlayingUntil = Date.now() + 1000;
      video = next;
      stage.prepend(next);
      // Giữ âm lượng đang nghe (trang thường tự phát video mới ở chế độ tắt tiếng)
      if (!muted && next.muted && navigator.userActivation?.hasBeenActive) {
        next.muted = false;
        next.volume = volume;
      }
      applySavedRate(next);
      registerMediaSession(next);
      doc.title = document.title || "PiP Pro";
    };

    // Khung tự bo theo video, bỏ cả viền đen nằm sẵn trong hình
    const bars = createBarDetector();
    let crop = { x: 0, y: 0 };
    const getRatio = () =>
      video.videoWidth && video.videoHeight
        ? (video.videoWidth * (1 - 2 * crop.x)) / (video.videoHeight * (1 - 2 * crop.y))
        : 0;
    const fitter = createWindowFitter(pipWin, getRatio);
    let shownRatio = 0;
    let tick = 0;
    const syncFrame = () => {
      if (!settings.autoCrop || isYouTubeAdPlaying()) crop = { x: 0, y: 0 };
      else if (tick++ % 4 === 0) crop = bars.sample(video);

      const pct = (n) => `${(n * 100).toFixed(2)}%`;
      const viewBox = crop.x || crop.y ? `inset(${pct(crop.y)} ${pct(crop.x)})` : "none";
      if (stage.style.getPropertyValue("--view-box") !== viewBox) {
        stage.style.setProperty("--view-box", viewBox);
      }

      const ratio = getRatio();
      if (!ratio) return;
      if (Math.abs(ratio - shownRatio) > 0.005) {
        shownRatio = ratio;
        fitter.schedule(0);
      }
      const mismatch = (pipWin.innerWidth / pipWin.innerHeight) / ratio;
      stage.classList.toggle("letterbox", mismatch > 1.25 || mismatch < 0.8);
    };
    stage.addEventListener("loadedmetadata", () => bars.reset(), true);

    applySavedRate(video);
    const uiTimer = setInterval(() => {
      if (followCandidate && restoredVideoInfo && shouldFollow(followCandidate)) {
        followVideo(followCandidate);
        bars.reset();
      }
      syncUI();
      syncFrame();
    }, 250);
    syncUI();
    syncFrame();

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
      if (isDocPiPOpen() && e.target instanceof HTMLVideoElement) followCandidate = e.target;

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
