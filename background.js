// Background service worker: bấm icon hoặc Alt+P để bật/tắt PiP trên tab hiện tại.
//
// Trình duyệt chỉ cho mở PiP khi có thao tác của người dùng, và quyền đó rất dễ mất: chỉ lời gọi
// executeScript đồng bộ ngay trong onClicked/onCommand mới mang quyền. Vì vậy phải dùng tab có
// sẵn từ sự kiện và KHÔNG await gì trước probeFrames(). Lời gọi đó cấp quyền cho mọi frame trong
// vài giây, đủ để bước mở PiP phía sau dùng.

const PIP_MESSAGES = {
  NO_VIDEO: "Không tìm thấy video. Hãy bấm phát video trước rồi thử lại.",
  PIP_FAILED: "Không thể bật Picture-in-Picture cho video này.",
  RESTRICTED: "Không thể chạy PiP Pro trên trang này."
};

// Đóng Document PiP đang mở (nếu có). Trả về true nếu đã đóng.
async function closeOpenPiP() {
  const { pipTabId } = await chrome.storage.session.get("pipTabId");
  if (pipTabId === undefined) return false;
  try {
    // Document PiP chỉ mở được từ frame chính (frameId 0)
    const res = await chrome.tabs.sendMessage(pipTabId, { type: "CLOSE_PIP" }, { frameId: 0 });
    return !!res?.closed;
  } catch (_) {
    return false; // Tab đã đóng hoặc đã chuyển trang
  }
}

// Hỏi mọi frame: content script đã sẵn sàng chưa và có video nào không
async function probeFrames(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => ({
      ready: !!window.__PIP_PRO__,
      hasVideo: !!document.querySelector("video"),
      info: window.__PIP_PRO__?.getFrameInfo() ?? null
    })
  });
  return results.filter((r) => r.result).map((r) => ({ frameId: r.frameId, ...r.result }));
}

// Để nhẹ máy, content script không chạy sẵn trong iframe mà chỉ nạp khi người dùng bật PiP.
// Trả về danh sách frame mới.
async function injectFrames(tabId, frames) {
  if (!frames.length) return probeFrames(tabId);
  await Promise.allSettled(
    frames.map((f) =>
      chrome.scripting.executeScript({
        target: { tabId, frameIds: [f.frameId] },
        files: ["content.js"]
      })
    )
  );
  return probeFrames(tabId);
}

// Ưu tiên frame đang mở PiP (để đóng lại), rồi video đang phát, rồi diện tích lớn nhất
function pickFrame(frames) {
  return frames
    .filter((f) => f.info)
    .sort(
      (a, b) =>
        b.info.hasPip - a.info.hasPip ||
        b.info.playing - a.info.playing ||
        b.info.area - a.info.area
    )[0];
}

// Trả về { ok: true } hoặc { ok: false, message, tabId }
async function togglePiPOnActiveTab(tab) {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const fail = (reason) => ({
    ok: false,
    message: PIP_MESSAGES[reason] || PIP_MESSAGES.PIP_FAILED,
    tabId: tab?.id
  });
  if (!tab?.id) return fail("RESTRICTED");

  let frames = [];
  try {
    frames = await probeFrames(tab.id);
  } catch (_) {} // Trang bị chặn, hoặc là cửa sổ PiP

  if (!frames.some((f) => f.frameId === 0 && f.ready)) {
    // Khi cửa sổ PiP đang được focus, tab "active" chính là cửa sổ PiP (không có content script)
    if (await closeOpenPiP()) return { ok: true };
    if (!frames.some((f) => f.frameId === 0)) return fail("RESTRICTED");
  }

  // Frame chính có thể chưa có content script nếu tab mở trước khi cài extension
  const missing = frames.filter((f) => !f.ready);
  const likely = missing.filter((f) => f.frameId === 0 || f.hasVideo);
  if (likely.length) frames = await injectFrames(tab.id, likely);
  let best = pickFrame(frames);
  if (!best && missing.length > likely.length) {
    // Video có thể nằm trong Shadow DOM của iframe
    frames = await injectFrames(tab.id, frames.filter((f) => !f.ready));
    best = pickFrame(frames);
  }
  if (!best) return fail("NO_VIDEO");

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [best.frameId] },
      func: () => window.__PIP_PRO__.togglePiP()
    });
    return result?.ok ? { ok: true } : fail(result?.reason);
  } catch (e) {
    console.warn("[PiP Pro] Lỗi khi bật/tắt PiP:", e);
    return fail("PIP_FAILED");
  }
}

// Báo lỗi: hiện thông báo trên trang, nếu không được thì dùng badge trên icon
async function showFailure({ message, tabId }) {
  if (tabId === undefined) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "SHOW_TOAST", message }, { frameId: 0 });
  } catch (_) {
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#ef4444" });
      await chrome.action.setBadgeText({ tabId, text: "!" });
      setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}), 3000);
    } catch (_) {} // Tab đã đóng
  }
}

async function handleToggle(tab) {
  const result = await togglePiPOnActiveTab(tab);
  if (!result.ok) await showFailure(result);
}

chrome.action.onClicked.addListener((tab) => {
  handleToggle(tab);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-pip") handleToggle(tab);
});

// Đổi cỡ cửa sổ Document PiP. Trang không biết id cửa sổ nên tìm theo vị trí: PiP là cửa sổ
// luôn nằm trên cùng (alwaysOnTop).
async function fitPipWindow({ current, target }) {
  const distance = (w) =>
    ["left", "top", "width", "height"].reduce((sum, k) => sum + Math.abs(w[k] - current[k]), 0);
  const [win] = (await chrome.windows.getAll())
    .filter((w) => w.alwaysOnTop)
    .sort((a, b) => distance(a) - distance(b));
  if (win) await chrome.windows.update(win.id, target);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === "FIT_PIP" && sender.tab) {
    fitPipWindow(msg).catch((e) => console.warn("[PiP Pro] Không đổi được cỡ cửa sổ PiP:", e));
  }
  // Ghi nhớ tab đang mở Document PiP
  if (msg.type === "PIP_STATE" && sender.tab) {
    const tabId = sender.tab.id;
    if (msg.open) {
      chrome.storage.session.set({ pipTabId: tabId });
    } else {
      chrome.storage.session.get("pipTabId").then(({ pipTabId }) => {
        if (pipTabId === tabId) chrome.storage.session.remove("pipTabId");
      });
    }
  }
});
