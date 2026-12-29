(() => {
  if (window.__PIP_PRO_LOADED__) return;
  window.__PIP_PRO_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    pipMode: "document",
    autoPip: true,
    autoSkipAds: true,
    fastForwardAds: true,
    autoCrop: true,
    autoNext: true,
    playbackRate: 1 // Tốc độ người dùng chọn lần cuối trong cửa sổ PiP
  };

  let settings = { ...DEFAULT_SETTINGS };
  let activePipWindow = null;
  let restoredVideoInfo = null; // { video, parent, nextSibling, placeholder, width, area }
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
      if (isYouTube) checkAds();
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
    // Trang chủ còn có trình phát xem trước, nên ưu tiên đúng trình phát của video đang PiP
    const player =
      restoredVideoInfo?.parent?.closest?.(".html5-video-player") ||
      document.querySelector(".html5-video-player");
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
    // Bấm xong vẫn tua tiếp bên dưới: nút có thể chưa dùng được (đang đếm ngược)
    if (skipBtn && (manual || (settings.autoSkipAds && isYouTubeAdPlaying()))) {
      skipBtn.click();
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
          adState.startedAt = Date.now();
        }
        video.muted = true;
        if (video.playbackRate < 16) {
          try {
            video.playbackRate = 16;
          } catch (_) {}
        }
        // YouTube báo có quảng cáo trước khi đổi nguồn phát: chờ một chút để không tua nhầm
        // video chính
        const swapping =
          !manual &&
          video.currentSrc === adState.contentSrc && Date.now() - adState.startedAt < 700;
        if (
          !swapping &&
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
      if (!adPlaying && video) adState.contentSrc = video.currentSrc;
    }

    return false;
  }

  // Không quét liên tục: YouTube đổi class của trình phát khi có quảng cáo, nên chỉ cần theo dõi
  // class đó. Bộ hẹn giờ chỉ chạy trong lúc đang có quảng cáo.
  let adTimer = null;
  let adCheckPending = null;
  let onAdChange = null; // Cửa sổ PiP đăng ký để cập nhật nút "Bỏ qua QC"
  const watchedPlayers = new WeakSet();
  const scheduleAdCheck = () => {
    adCheckPending ??= setTimeout(checkAds, 100);
  };
  const playerObserver = new MutationObserver(scheduleAdCheck);

  function checkAds() {
    clearTimeout(adCheckPending);
    adCheckPending = null;
    if (settings.autoSkipAds || settings.fastForwardAds) {
      trySkipYouTubeAd(false);
    } else {
      restoreAfterAd(); // Người dùng tắt cả hai tuỳ chọn giữa lúc có quảng cáo
    }
    onAdChange?.();

    const active = isYouTubeAdPlaying() || adState.inAd;
    if (active && !adTimer) {
      adTimer = setInterval(checkAds, 350);
    } else if (!active && adTimer) {
      clearInterval(adTimer);
      adTimer = null;
    }
  }

  function watchYouTubePlayer(video) {
    const player = video.closest?.(".html5-video-player");
    if (!player || watchedPlayers.has(player)) return;
    watchedPlayers.add(player);
    playerObserver.observe(player, { attributes: true, attributeFilter: ["class"] });
    checkAds();
  }

  if (isYouTube) {
    document.querySelectorAll("video").forEach(watchYouTubePlayer);
    // Quảng cáo kế tiếp vừa tải xong -> xử lý ngay
    document.addEventListener("loadedmetadata", scheduleAdCheck, true);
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
      placeholder,
      width: video.offsetWidth,
      area: video.offsetWidth * video.offsetHeight
    };
    video.after(placeholder);
  }

  // Trang có thể căn video bằng transform, flex... -> dời ô thông báo về đúng chỗ video từng đứng.
  // Phải gọi SAU khi chuyển video đi.
  function alignPlaceholder(target) {
    const { placeholder } = restoredVideoInfo;
    const now = placeholder.getBoundingClientRect();
    const dx = target.left - now.left;
    const dy = target.top - now.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      placeholder.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }

  // Trả video về vị trí gốc trên trang
  function returnVideo() {
    // Không khôi phục style cũ: cửa sổ PiP chỉ dùng CSS riêng, còn style trên thẻ là do trang đặt và
    // có thể vừa được cập nhật (YouTube chuyển sang trình phát thu nhỏ thì đổi kích thước video)
    const { video, parent, nextSibling, placeholder } = restoredVideoInfo;
    // TikTok ẩn thẻ video và vẽ hình qua canvas, nhưng lớp vẽ đó ngừng chạy sau khi video rời trang
    // (chỉ còn nền đen) -> hiện thẳng video lên trên. Trang muốn vẽ lại thì tự đặt opacity như cũ.
    if (video.style.opacity === "0") {
      video.style.opacity = "1";
      video.style.zIndex = "1";
    }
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
    window.dispatchEvent(new Event("resize")); // Để trình phát tính lại kích thước video
  }

  function restoreVideoFromDocPiP() {
    if (!restoredVideoInfo) return;
    returnVideo();
    onPagePlaying = null;
    onAdChange = null;
    activePipWindow = null;
    autoOpened = false;
    notifyPipState(false);
  }

  // Trang dạng lướt (TikTok, Facebook...): mỗi video một thẻ riêng. Khi người dùng lướt sang
  // video khác thì cửa sổ PiP đi theo.
  let onPagePlaying = null; // Cửa sổ PiP đăng ký để biết trang vừa phát video khác

  function isMostlyVisible(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 && w * h >= 0.5 * Math.min(r.width * r.height, innerWidth * innerHeight);
  }

  // Bỏ qua video xem trước / quảng cáo nhỏ hơn hẳn video đang xem
  // (bảng tin có thể xen video ngang với video dọc: cùng bề rộng nhưng diện tích khác nhau)
  const isSimilarSize = (v) =>
    v.offsetWidth * v.offsetHeight >= 0.5 * restoredVideoInfo.area ||
    (v.offsetHeight > 0 && v.offsetWidth >= 0.8 * restoredVideoInfo.width);

  // navigating: người dùng vừa bấm/lăn chuột chuyển video trong cửa sổ PiP
  function shouldFollow(next, navigating) {
    const { video, placeholder } = restoredVideoInfo;
    if (next === video || next.paused || next.ended || !next.isConnected) return false;
    if (!isSimilarSize(next)) return false;
    if (navigating) return true;
    // Chỉ đi theo khi người dùng đã lướt khỏi chỗ của video cũ
    return isMostlyVisible(next) && !(placeholder.isConnected && isMostlyVisible(placeholder));
  }

  // Nút chuyển video có sẵn của trang. feed: trang dạng lướt, cho phép lăn chuột để chuyển.
  const FEED_HOST = /(^|\.)(facebook|instagram)\.com$/.test(location.hostname);
  const SITE_NAV = [
    {
      feed: true, // Facebook Reels
      prev: '[aria-label="Previous card" i], [aria-label="Thẻ trước đó" i]',
      next: '[aria-label="Next card" i], [aria-label="Thẻ tiếp theo" i]'
    },
    { feed: true, prev: '[data-e2e="feed-navigation-prev"]', next: '[data-e2e="feed-navigation-next"]' },
    { feed: true, prev: '[data-e2e="arrow-left"]', next: '[data-e2e="arrow-right"]' },
    { feed: true, prev: "#navigation-button-up button", next: "#navigation-button-down button" },
    { feed: false, prev: ".ytp-prev-button", next: ".ytp-next-button" }
  ];
  const isUsable = (el, feed) =>
    !!el &&
    !el.disabled &&
    el.getAttribute("aria-disabled") !== "true" &&
    // YouTube có thể giấu nút dù vẫn dùng được, và chỉ báo qua aria-disabled
    (!feed || el.offsetWidth > 0);

  // Video liền trước/sau trên trang, tính từ chỗ của video đang xem
  function findSibling(direction) {
    const { placeholder } = restoredVideoInfo;
    const position = placeholder.isConnected ? Node.DOCUMENT_POSITION_FOLLOWING : 0;
    const list = [...document.querySelectorAll("video")].filter(isSimilarSize);
    if (!position) return direction > 0 ? list[0] : undefined;
    const after = (v) => !!(placeholder.compareDocumentPosition(v) & position);
    return direction > 0 ? list.find(after) : list.filter((v) => !after(v)).pop();
  }

  // Trả về { feed, reels, prev, next }, trong đó prev/next là hàm chuyển video hoặc null.
  // reels: đang ở trình xem video ngắn, cho phép tự sang video kế khi hết video.
  function getNavigation() {
    for (const site of SITE_NAV) {
      const prev = document.querySelector(site.prev);
      const next = document.querySelector(site.next);
      const canPrev = isUsable(prev, site.feed);
      const canNext = isUsable(next, site.feed);
      if (!canPrev && !canNext) continue;
      return {
        feed: site.feed,
        reels: site.feed,
        prev: canPrev ? () => prev.click() : null,
        next: canNext ? () => next.click() : null
      };
    }
    if (isYouTube) return { feed: false, prev: null, next: null };
    const scrollTo = (v) => v && (() => v.scrollIntoView({ block: "center" }));
    const { video } = restoredVideoInfo;
    // Bảng tin chỉ tải bài gần màn hình: chưa có video kế tiếp thì cuộn xuống để trang tải thêm
    const loadMore = FEED_HOST && !location.pathname.startsWith("/reel") && (() => window.scrollBy({ top: innerHeight * 0.9 }));
    return {
      reels: FEED_HOST && location.pathname.startsWith("/reel"),
      feed: FEED_HOST || video.videoHeight > video.videoWidth,
      prev: scrollTo(findSibling(-1)) || null,
      next: scrollTo(findSibling(1)) || loadMore || null
    };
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
    let samples = 0;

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
        samples = 0;
      },
      // Đã kết luận xong, không cần lấy mẫu nữa
      get done() {
        return locked || (samples > 20 && !crop.x && !crop.y);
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

        samples++;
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

  // TikTok: giữ một khung dọc cố định như điện thoại, lướt video nào cũng không đổi cỡ
  const FIXED_RATIO = /(^|\.)tiktok\.com$/.test(location.hostname) ? 9 / 16 : 0;

  // Icon nét mảnh cho thanh điều khiển (khung 24x24)
  const SPEAKER = '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/>';
  const TEN = '<text x="12.2" y="15.4" text-anchor="middle">10</text>';
  const ICONS = {
    play: '<path d="M7.5 5v14l11-7z"/>',
    pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
    prev: '<path d="M18.5 5.5v13L8.5 12zM5.5 5.5v13"/>',
    next: '<path d="M5.5 5.5v13l10-6.5zM18.5 5.5v13"/>',
    back10: `<path d="M4.2 12a8 8 0 1 0 2.4-5.7L4.2 8.6M4.2 4.2v4.4h4.4"/>${TEN}`,
    fwd10: `<path d="M19.8 12a8 8 0 1 1-2.4-5.7l2.4 2.3M19.8 4.2v4.4h-4.4"/>${TEN}`,
    volume: `${SPEAKER}<path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/>`,
    muted: `${SPEAKER}<path d="M16 9.7l4.6 4.6M20.6 9.7L16 14.3"/>`,
    return: '<path d="M9 14.5l-5-5 5-5M4 9.5h10.5a5 5 0 0 1 0 10H11"/>'
  };
  const svgIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  // Vị trí đang xem của từng video trên trang dạng lướt, để lỡ lướt đi rồi quay lại thì xem tiếp.
  // Tra theo thẻ video hoặc địa chỉ (/reel/...), và phải khớp thời lượng vì trang hay dùng lại thẻ.
  const REMEMBER_POSITION = FEED_HOST || FIXED_RATIO > 0;
  const positionByElement = new WeakMap();
  const positionByPath = new Map();

  function savePosition(video) {
    const { currentTime: time, duration } = video;
    if (!Number.isFinite(duration)) return;
    // Gần hết thì coi như đã xem xong, lần sau phát từ đầu
    const entry = { time: time > duration - 3 ? 0 : time, duration };
    positionByElement.set(video, entry);
    if (/\d{6,}/.test(location.pathname)) {
      positionByPath.delete(location.pathname);
      positionByPath.set(location.pathname, entry);
      if (positionByPath.size > 50) positionByPath.delete(positionByPath.keys().next().value);
    }
  }

  function getSavedPosition(video) {
    const entry = [positionByElement.get(video), positionByPath.get(location.pathname)].find(
      (e) => e && Math.abs(e.duration - video.duration) < 0.1
    );
    return entry && entry.time > 3 ? entry.time : 0;
  }

  async function openDocumentPiP(video) {
    // Mở đúng tỉ lệ khung hình (kể cả video dọc) để không bị viền đen
    const ratio = FIXED_RATIO ? FIXED_RATIO : video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const pipWin = await window.documentPictureInPicture.requestWindow({
      width: ratio >= 1 ? 480 : Math.max(270, Math.round(480 * ratio)),
      height: ratio >= 1 ? Math.round(480 / ratio) : 480
    });
    activePipWindow = pipWin;

    // Nhiều trang tự tạm dừng khi thấy video rời khỏi trang -> phát tiếp trong giây đầu
    let keepPlayingUntil = video.paused ? 0 : Date.now() + 2500;
    const videoRect = video.getBoundingClientRect();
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
        z-index: auto !important; /* Không để video đè lên các nút */
        display: block !important;
        object-view-box: var(--view-box, none) !important;
        /* TikTok ẩn video (opacity: 0) cho tới khi tự nó cho hiện */
        opacity: 1 !important; visibility: visible !important; filter: none !important;
        transition: none !important; animation: none !important;
      }
      /* Cửa sổ lệch hẳn tỉ lệ (chạm giới hạn kích thước, hoặc video ngang trên TikTok): hiện đủ hình thay vì cắt mất nhiều */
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
      /* Thanh trượt mảnh: đường 2px, vùng bấm vẫn cao 16px. --p là phần đã chạy */
      input[type="range"] {
        appearance: none; height: 16px; background: transparent; cursor: pointer;
      }
      input[type="range"]::-webkit-slider-runnable-track {
        height: 2px; border-radius: 1px;
        background: linear-gradient(to right, #fff var(--p, 0%), rgba(255,255,255,0.3) var(--p, 0%));
      }
      input[type="range"]::-webkit-slider-thumb {
        appearance: none; width: 10px; height: 10px; margin-top: -4px;
        border-radius: 50%; background: #fff; transition: transform 0.15s;
      }
      input[type="range"]:hover::-webkit-slider-thumb { transform: scale(1.25); }
      .seek { flex: 1; min-width: 0; }
      .time { color: #e2e8f0; font-size: 11px; font-variant-numeric: tabular-nums; min-width: 72px; text-align: right; }
      .btn-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .left, .right { display: flex; align-items: center; gap: 2px; }
      button, select {
        background: transparent; color: #fff; border: none; height: 30px;
        border-radius: 8px; padding: 0 6px; font: 500 12px/1 inherit; font-family: inherit;
        cursor: pointer; transition: background 0.15s;
      }
      .controls button {
        width: 30px; padding: 0; flex: none;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .controls button[hidden] { display: none; }
      button:hover, select:hover { background: rgba(255,255,255,0.18); }
      button:focus-visible, select:focus-visible, input:focus-visible {
        outline: 2px solid #60a5fa; outline-offset: 1px;
      }
      svg {
        width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6;
        stroke-linecap: round; stroke-linejoin: round; pointer-events: none;
      }
      svg text { fill: currentColor; stroke: none; font-size: 7.5px; font-weight: 600; }
      select option { background: #0f172a; color: #fff; }
      .skip-ad-btn {
        position: absolute; top: 10px; right: 10px;
        background: #ef4444; color: #fff; font-weight: 600;
        padding: 0 12px; border-radius: 8px; display: none;
        box-shadow: 0 2px 10px rgba(0,0,0,0.5);
      }
      .skip-ad-btn.show { display: block; }
      .skip-ad-btn:hover { background: #dc2626; }
      .vol { width: 56px; margin-left: 2px; }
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
    alignPlaceholder(videoRect);

    const skipAdBtn = doc.createElement("button");
    skipAdBtn.className = "skip-ad-btn";
    skipAdBtn.textContent = "Bỏ qua QC";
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
          <button class="play-btn" title="Phát / Tạm dừng (Space)">${svgIcon("play")}</button>
          <button class="back-btn" title="Lùi 10s">${svgIcon("back10")}</button>
          <button class="fwd-btn" title="Tới 10s">${svgIcon("fwd10")}</button>
          <button class="prev-btn" title="Video trước (Page Up)" hidden>${svgIcon("prev")}</button>
          <button class="next-btn" title="Video tiếp theo (Page Down)" hidden>${svgIcon("next")}</button>
          <button class="mute-btn" title="Tắt / Bật tiếng (M)">${svgIcon("volume")}</button>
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
          <button class="return-btn" title="Quay lại tab gốc">${svgIcon("return")}</button>
        </div>
      </div>
    `;
    stage.appendChild(controls);
    doc.body.appendChild(stage);

    const seekEl = controls.querySelector(".seek");
    const timeEl = controls.querySelector(".time");
    for (const el of controls.querySelectorAll("[title]")) el.setAttribute("aria-label", el.title);
    const setIcon = (button, name) => {
      if (button.dataset.icon === name) return;
      button.dataset.icon = name;
      button.innerHTML = svgIcon(name);
    };

    const playBtn = controls.querySelector(".play-btn");
    const backBtn = controls.querySelector(".back-btn");
    const fwdBtn = controls.querySelector(".fwd-btn");
    const prevBtn = controls.querySelector(".prev-btn");
    const nextBtn = controls.querySelector(".next-btn");
    const muteBtn = controls.querySelector(".mute-btn");
    const volEl = controls.querySelector(".vol");
    const rateSel = controls.querySelector(".rate-sel");
    const returnBtn = controls.querySelector(".return-btn");

    // Tốc độ hiển thị: trong lúc tua quảng cáo (16x) vẫn hiện tốc độ người dùng đã chọn
    const customRateOpt = doc.createElement("option");
    let wantRate = (adState.inAd ? adState.prevRate : video.playbackRate) || 1; // Tốc độ người dùng muốn, giữ qua các lần tua và đổi video
    let rateRetries = 0; // Chặn vòng lặp vô tận nếu trang cứ đổi lại
    const syncRate = () => {
      const rate = adState.inAd ? adState.prevRate : video.playbackRate || wantRate;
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

    const paintSlider = (el) => el.style.setProperty("--p", `${(100 * el.value) / el.max}%`);

    const syncUI = () => {
      syncRate();
      setIcon(playBtn, video.paused ? "play" : "pause");
      setIcon(muteBtn, video.muted || video.volume === 0 ? "muted" : "volume");
      volEl.value = video.muted ? 0 : video.volume;
      paintSlider(volEl);
      // Thanh tua đang ẩn thì khỏi vẽ lại
      if (!scrubbing && stage.matches(":hover") && Number.isFinite(video.duration) && video.duration > 0) {
        seekEl.max = video.duration;
        seekEl.value = video.currentTime;
        paintSlider(seekEl);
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
    backBtn.addEventListener("click", () => skipBy(-10));
    fwdBtn.addEventListener("click", () => skipBy(10));
    // Chuyển video ngay trong cửa sổ PiP: nút ⏮ ⏭, Page Up/Down, hoặc lăn chuột ở trang dạng lướt
    let navigatingUntil = 0;
    const navigate = (direction) => {
      const go = getNavigation()[direction > 0 ? "next" : "prev"];
      if (!go) return;
      navigatingUntil = Date.now() + 3000;
      soundGuardUntil = navigatingUntil; // Trang có thể tắt tiếng video cũ trước khi chuyển
      // Tab nền: trình duyệt ngừng vẽ nên trang thường không tự phát video kế tiếp -> tự phát hộ
      const fallback = findSibling(direction);
      const before = video;
      const source = video.currentSrc;
      go();
      setTimeout(() => {
        if (activePipWindow !== pipWin || video !== before || video.currentSrc !== source) return;
        if (!fallback?.isConnected || isYouTube) return;
        followVideo(fallback);
        video.play().catch(() => {});
      }, 1200);
    };
    const syncNavigation = () => {
      const nav = getNavigation();
      prevBtn.hidden = !nav.prev;
      nextBtn.hidden = !nav.next;
    };
    prevBtn.addEventListener("click", () => navigate(-1));
    nextBtn.addEventListener("click", () => navigate(1));

    // Hết video ngắn thì tự sang video kế. Các trang này cho video lặp lại: có trang dùng sự kiện
    // "ended" rồi tự phát lại, có trang dùng thuộc tính loop (chỉ thấy thời gian nhảy về đầu).
    let lastTime = 0;
    const onVideoEnd = () => {
      if (!settings.autoNext || Date.now() < navigatingUntil) return;
      const nav = getNavigation();
      if (!nav.reels || !nav.next) return;
      // Chờ trang xử lý xong lúc hết video (thường là phát lại từ đầu) rồi mới chuyển, nếu không
      // TikTok ở tab nền sẽ coi video mới là đang tạm dừng
      const ended = video;
      setTimeout(() => {
        if (activePipWindow !== pipWin || video !== ended || Date.now() < navigatingUntil) return;
        navigate(1);
      }, 400);
    };
    stage.addEventListener("ended", onVideoEnd, true);
    stage.addEventListener("timeupdate", () => {
      const margin = 0.4 * Math.max(1, video.playbackRate);
      const looped =
        video.duration > 2 * margin && lastTime > video.duration - margin && video.currentTime < margin;
      lastTime = video.currentTime;
      if (looped) onVideoEnd();
    }, true);

    let wheelLockedUntil = 0;
    stage.addEventListener(
      "wheel",
      (e) => {
        const now = Date.now();
        const locked = now < wheelLockedUntil;
        // Bàn di chuột còn trôi quán tính -> kéo dài khoá để một lần vuốt chỉ chuyển một video
        if (locked) wheelLockedUntil = Math.max(wheelLockedUntil, now + 150);
        if (locked || Math.abs(e.deltaY) < 20 || !getNavigation().feed) return;
        wheelLockedUntil = now + 700;
        navigate(Math.sign(e.deltaY));
      },
      { passive: true }
    );
    // Âm thanh: nhớ lựa chọn của người dùng và giữ nguyên qua các video sau. Nhiều trang
    // (Facebook) tạo video mới ở chế độ tắt tiếng, hoặc tự tắt lại ngay khi phát.
    let wantMuted = adState.inAd ? adState.prevMuted : video.muted;
    let wantVolume = video.volume;
    let soundGuardUntil = 0; // Vừa đổi video: mọi lần tắt tiếng đều là do trang
    let soundRetries = 0; // Chặn vòng lặp vô tận nếu trang cứ tắt lại
    let soundBlocked = false; // Trình duyệt không cho phát có tiếng khi chưa có thao tác nào

    const setSound = (muted, volume = video.volume) => {
      wantMuted = muted;
      wantVolume = volume;
      soundRetries = 0;
      soundBlocked = false;
      video.volume = volume;
      if (adState.inAd) adState.prevMuted = muted; // Áp dụng khi hết quảng cáo
      else video.muted = muted;
    };
    const keepSound = () => {
      if (soundBlocked || soundRetries >= 20) return;
      if (adState.inAd || isYouTubeAdPlaying()) return;
      if (video.muted === wantMuted && (wantMuted || video.volume === wantVolume)) return;
      if (
        !wantMuted &&
        !navigator.userActivation?.hasBeenActive &&
        !pipWin.navigator.userActivation?.hasBeenActive
      ) {
        return;
      }
      soundRetries++;
      video.volume = wantVolume;
      video.muted = wantMuted;
    };
    const guardSound = () => {
      soundGuardUntil = Date.now() + 3000;
      soundRetries = 0;
      keepSound();
    };
    stage.addEventListener(
      "volumechange",
      () => {
        if (adState.inAd || isYouTubeAdPlaying()) return;
        // Ngoài lúc đổi video, nếu người dùng vừa thao tác trên trang thì đó là họ tự chỉnh
        const switching = Date.now() < soundGuardUntil;
        if (video.muted && !wantMuted && !switching && Date.now() - lastPageClick < 1000) {
          // Người dùng bấm tắt tiếng trên trang, hoặc bấm chuyển video và trang tắt tiếng video
          // cũ: chờ xem video này có còn phát tiếp không
          const muted = video;
          setTimeout(() => {
            if (video !== muted || Date.now() < soundGuardUntil) return;
            if (video.muted && !video.paused) wantMuted = true;
            else keepSound();
          }, 800);
        } else if (switching || (video.muted && !wantMuted)) {
          keepSound();
        } else {
          wantMuted = video.muted;
          if (!video.muted) wantVolume = video.volume;
        }
      },
      true
    );
    stage.addEventListener("playing", keepSound, true);
    let lastPageClick = 0;
    let lastPageInput = 0; // Tính cả phím, ví dụ Shift + > của YouTube
    const onPageInput = (e) => {
      if (!e.isTrusted) return;
      lastPageInput = Date.now();
      if (e.type === "pointerdown") lastPageClick = lastPageInput;
    };
    document.addEventListener("pointerdown", onPageInput, true);
    document.addEventListener("keydown", onPageInput, true);

    muteBtn.addEventListener("click", () => setSound(!video.muted));
    volEl.addEventListener("input", () => setSound(false, parseFloat(volEl.value)));
    // Tua xong mà trang không tải đoạn mới (video đứng mãi ở trạng thái "đang tua") -> tua lại
    let seekCheck = null;
    const seekTo = (time) => {
      const target = Math.max(0, Math.min(video.duration || Infinity, time));
      const current = video;
      lastTime = 0; // Người dùng tự tua về đầu, không phải video lặp lại
      video.currentTime = target;
      resumeUntil = 0; // Người dùng đã tự chọn vị trí
      rateRetries = 0;
      clearTimeout(seekCheck);
      const check = (tries) => {
        seekCheck = setTimeout(() => {
          if (video !== current || !video.seeking || video.readyState >= 2) return;
          video.currentTime = target + (tries % 2 ? 0 : 0.1);
          if (tries > 1) check(tries - 1);
        }, 1500);
      };
      check(4);
    };
    // Vừa đổi video: trong 2 giây đầu tìm vị trí đã xem dở (trang có thể đổi địa chỉ hoặc kéo video
    // về đầu hơi trễ), và chưa ghi đè vị trí cũ
    let resumeUntil = 0;
    const resumePosition = () => {
      if (!REMEMBER_POSITION) return;
      resumeUntil = Date.now() + 2000;
      const current = video;
      for (const delay of [0, 300, 800, 1500]) {
        setTimeout(() => {
          if (activePipWindow !== pipWin || video !== current || Date.now() > resumeUntil) return;
          const saved = getSavedPosition(video);
          if (saved && video.currentTime < Math.min(saved - 1, 3)) seekTo(saved);
        }, delay);
      }
    };
    if (REMEMBER_POSITION) {
      stage.addEventListener("timeupdate", () => {
        if (Date.now() > resumeUntil && !video.seeking) savePosition(video);
      }, true);
      // Trang tự kéo video đang xem về đầu (không phải do hết video hay người dùng bấm) -> trả lại
      stage.addEventListener("seeking", () => {
        const before = lastTime;
        if (video.currentTime > 1 || before < 3 || before > video.duration - 1.5) return;
        if (Date.now() - lastPageInput > 1500) seekTo(before);
      }, true);
    }
    const skipBy = (seconds) => seekTo(video.currentTime + seconds);

    // Facebook đặt tốc độ về 0 trong lúc tải đoạn mới, nhưng đôi khi không trả lại khi video
    // nằm trong cửa sổ PiP: hình đứng dù vẫn báo đang phát. Dữ liệu đã sẵn sàng -> trả lại tốc độ.
    let zeroRateTimer = null;
    stage.addEventListener("ratechange", () => {
      clearInterval(zeroRateTimer);
      zeroRateTimer = null;
      if (adState.inAd || isYouTubeAdPlaying()) return;
      if (video.playbackRate !== 0) {
        // Trang tự kéo về 1x (Facebook làm vậy sau mỗi lần tua) -> giữ tốc độ người dùng chọn.
        // Nếu họ vừa thao tác trên trang thì đó là họ tự đổi.
        const byPage = video.playbackRate === 1 && Date.now() - lastPageInput > 1500;
        if (byPage && wantRate !== 1 && video.duration !== Infinity && rateRetries < 20) {
          rateRetries++;
          video.playbackRate = wantRate;
        } else {
          wantRate = video.playbackRate;
        }
        return;
      }
      zeroRateTimer = setInterval(() => {
        const ready = video.readyState >= 3 && !video.seeking;
        if (video.playbackRate === 0 && !ready) return;
        clearInterval(zeroRateTimer);
        zeroRateTimer = null;
        if (video.playbackRate === 0) video.playbackRate = wantRate;
      }, 400);
    }, true);

    // Đang kéo thì chỉ hiện trước thời gian, thả tay mới tua: gửi dồn dập nhiều lệnh tua làm
    // trình phát của Facebook tải nhầm đoạn và đứng hình
    let scrubbing = false;
    seekEl.addEventListener("input", () => {
      scrubbing = true;
      paintSlider(seekEl);
      timeEl.textContent = `${formatTime(parseFloat(seekEl.value))} / ${formatTime(video.duration)}`;
    });
    seekEl.addEventListener("change", () => {
      scrubbing = false;
      seekTo(parseFloat(seekEl.value));
    });
    rateSel.addEventListener("change", () => {
      const rate = parseFloat(rateSel.value);
      // Đang tua quảng cáo -> lưu lại để áp dụng khi hết quảng cáo
      wantRate = rate;
      rateRetries = 0;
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
    const changeVolume = (delta) =>
      setSound(false, Math.min(1, Math.max(0, video.volume + delta)));
    pipWin.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code.startsWith("Arrow")) e.preventDefault(); // Không để thanh trượt/ô chọn xử lý trùng
      if (e.code === "Escape") {
        pipWin.close();
      } else if (e.code === "PageDown" || e.code === "PageUp") {
        e.preventDefault();
        navigate(e.code === "PageDown" ? 1 : -1);
      } else if (e.code === "ArrowUp") {
        changeVolume(0.05);
      } else if (e.code === "ArrowDown") {
        changeVolume(-0.05);
      } else if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        skipBy(-5);
      } else if (e.code === "ArrowRight") {
        skipBy(5);
      } else if (e.key === "m" || e.key === "M") {
        setSound(!video.muted);
      }
    });

    // Sự kiện media không nổi bọt nhưng bắt được ở pha capture, nên gắn một lần cho mọi video
    let ratePending = false;
    let forcedResumes = 0;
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
        // Trang ở tab nền cứ dừng lại nhiều lần: TikTok nghĩ video đang tạm dừng -> bấm nút Phát
        // của chính trang để hai bên khớp nhau
        if (document.visibilityState === "hidden" && ++forcedResumes % 3 === 0 && forcedResumes <= 30) {
          keepPlayingUntil = Date.now() + 2500;
          const button = [...document.querySelectorAll('[data-e2e="anchoring-playback-control-play"]')]
            .find(isMostlyVisible);
          if (button) {
            button.click();
            ensurePlaying();
            return;
          }
        }
        video.play().catch((err) => {
          if (err.name !== "NotAllowedError" || video.muted) return;
          soundBlocked = true; // Không được phát có tiếng -> phát tắt tiếng còn hơn dừng
          video.muted = true;
          video.play().catch(() => {});
        });
      }
    }, true);

    // Có trang dừng video mà không phát sự kiện "pause" trong cửa sổ PiP -> kiểm tra thêm
    const ensurePlaying = () => {
      for (const delay of [300, 900, 1800]) {
        setTimeout(() => {
          if (activePipWindow !== pipWin || Date.now() >= keepPlayingUntil) return;
          if (video.paused && !video.ended) video.play().catch(() => {});
        }, delay);
      }
    };
    ensurePlaying();

    const followVideo = (next) => {
      navigatingUntil = 0;
      returnVideo();
      video.pause();

      const rect = next.getBoundingClientRect();
      rememberVideo(next);
      keepPlayingUntil = Date.now() + 2500;
      video = next;
      lastTime = 0;
      forcedResumes = 0;
      stage.prepend(next);
      alignPlaceholder(rect);
      guardSound();
      ensurePlaying();
      resumePosition();
      applySavedRate(next);
      registerMediaSession(next);
      doc.title = document.title || "PiP Pro";
      resetFrame();
      syncUI();
      syncNavigation();
    };

    // Khung tự bo theo video, bỏ cả viền đen nằm sẵn trong hình
    const bars = createBarDetector();
    let crop = { x: 0, y: 0 };
    const getVideoRatio = () =>
      video.videoWidth && video.videoHeight
        ? (video.videoWidth * (1 - 2 * crop.x)) / (video.videoHeight * (1 - 2 * crop.y))
        : 0;
    const getRatio = () => FIXED_RATIO || getVideoRatio();
    const fitter = createWindowFitter(pipWin, getRatio);
    let shownRatio = 0;
    let barTimer = null;
    const syncFrame = () => {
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
      const mismatch = pipWin.innerWidth / pipWin.innerHeight / (getVideoRatio() || ratio);
      stage.classList.toggle("letterbox", mismatch > 1.25 || mismatch < 0.8);
    };
    // Dò viền đen mỗi giây một khung hình thu nhỏ, chỉ khi đang phát và chưa kết luận xong
    const stopBarTimer = () => {
      clearInterval(barTimer);
      barTimer = null;
    };
    const startBarTimer = () => {
      if (barTimer || FIXED_RATIO || !settings.autoCrop || video.paused || bars.done) return;
      barTimer = setInterval(() => {
        crop = bars.sample(video);
        syncFrame();
        if (bars.done) stopBarTimer();
      }, 1000);
    };
    const resetFrame = () => {
      stopBarTimer();
      bars.reset();
      crop = { x: 0, y: 0 };
      syncFrame();
      startBarTimer();
    };

    // Giao diện cập nhật theo sự kiện của video, không dùng bộ hẹn giờ: tạm dừng thì không tốn CPU
    for (const type of ["timeupdate", "play", "pause", "volumechange", "ratechange", "durationchange", "seeked"]) {
      stage.addEventListener(type, syncUI, true);
    }
    stage.addEventListener("mouseenter", () => {
      syncUI();
      syncNavigation();
    });
    stage.addEventListener("loadedmetadata", () => {
      resetFrame();
      guardSound();
      rateRetries = 0;
      forcedResumes = 0;
      resumePosition();
      // TikTok ở tab nền thay nội dung vào chính thẻ video cũ nhưng không phát
      if (Date.now() < navigatingUntil) {
        keepPlayingUntil = Date.now() + 2500;
        ensurePlaying();
      }
      if (isYouTube) scheduleAdCheck();
    }, true);
    stage.addEventListener("resize", syncFrame, true); // Video đổi độ phân giải
    stage.addEventListener("playing", startBarTimer, true);
    stage.addEventListener("pause", stopBarTimer, true);
    pipWin.addEventListener("resize", syncFrame);
    onAdChange = syncUI;

    // Đi theo video mới: kiểm tra vài lần sau khi trang phát video khác (chờ cuộn xong) và khi cuộn
    let candidate = null;
    const tryFollow = () => {
      if (!candidate || activePipWindow !== pipWin) return;
      if (!shouldFollow(candidate, Date.now() < navigatingUntil)) return;
      const next = candidate;
      candidate = null;
      followVideo(next);
    };
    onPagePlaying = (next) => {
      candidate = next;
      for (const delay of [0, 300, 800, 1500]) setTimeout(tryFollow, delay);
    };
    let scrollTimer = null;
    const onScroll = () => {
      if (!candidate) return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(tryFollow, 200);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });

    // Một số trang (TikTok) tự dừng video khi người dùng rời tab, trong khi PiP vẫn đang được xem
    const onPageHidden = () => {
      if (document.visibilityState === "hidden" && !video.paused) {
        keepPlayingUntil = Date.now() + 1500;
      }
    };
    document.addEventListener("visibilitychange", onPageHidden, true);

    applySavedRate(video);
    syncUI();
    syncNavigation();
    resetFrame();

    pipWin.addEventListener("pagehide", () => {
      stopBarTimer();
      clearInterval(zeroRateTimer);
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("visibilitychange", onPageHidden, true);
      document.removeEventListener("pointerdown", onPageInput, true);
      document.removeEventListener("keydown", onPageInput, true);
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

  function updateAutoPip(playingVideo) {
    if (window !== window.top || !("mediaSession" in navigator)) return;
    // Bỏ qua video call (luồng trực tiếp từ camera) để không phá điều khiển của trang họp
    const videos = playingVideo ? [playingVideo] : [...document.querySelectorAll("video")];
    const wanted = settings.autoPip && videos.some((v) => !v.paused && !v.srcObject);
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
      if (!(e.target instanceof HTMLVideoElement)) return;
      updateAutoPip(e.target);
      if (isYouTube) watchYouTubePlayer(e.target);
      onPagePlaying?.(e.target);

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
  // 7. YOUTUBE: GIỮ PIP CHẠY KHI RỜI TRANG XEM
  // =========================================================================
  // Rời /watch thì YouTube gỡ hẳn video, trừ khi đang ở trình phát thu nhỏ. Nên khi người dùng bấm
  // sang trang khác (trang chủ, kênh, tìm kiếm...) thì bật trình phát thu nhỏ trước (phím "i").
  let leavingWatch = false;

  async function leaveWatchPage(event, go) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (leavingWatch) return;
    leavingWatch = true;
    try {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "i", code: "KeyI", keyCode: 73, which: 73, bubbles: true, cancelable: true, composed: true
        })
      );
      for (let i = 0; i < 20 && location.pathname === "/watch"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      go();
    } finally {
      leavingWatch = false;
    }
  }

  if (isYouTube && window === window.top) {
    const shouldKeep = (e) =>
      e.isTrusted && isDocPiPOpen() && !!restoredVideoInfo && location.pathname === "/watch";
    const SEARCH_BUTTON = "#search-icon-legacy, .ytSearchboxComponentSearchButton";

    document.addEventListener(
      "click",
      (e) => {
        if (!shouldKeep(e) || e.button || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
        const search = e.target.closest?.(SEARCH_BUTTON);
        if (search) {
          leaveWatchPage(e, () => search.click());
          return;
        }
        const link = e.target.closest?.("a[href]");
        if (!link || (link.target && link.target !== "_self")) return;
        const url = new URL(link.href, location.href);
        if (url.origin !== location.origin || url.pathname === "/watch") return;
        leaveWatchPage(e, () => {
          if (location.pathname + location.search !== url.pathname + url.search) link.click();
        });
      },
      true
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter" || e.isComposing || !shouldKeep(e)) return;
        if (!e.target.matches?.('input[name="search_query"]') || !e.target.value.trim()) return;
        const button = document.querySelector(SEARCH_BUTTON);
        if (button) leaveWatchPage(e, () => button.click());
      },
      true
    );
  }

  // =========================================================================
  // 8. THÔNG BÁO TRÊN TRANG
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
