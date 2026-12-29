module.exports = ({ check, sleep }) => {
  const FEED = "https://www.facebook.com/feed";
  const YT = "https://www.youtube.com/watch";
  const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

  return [
    { name: "Alt+P mở và đóng khi chưa bấm vào trang", run: async (t) => {
      await t.open("https://wide.test/");
      for (let i = 0; i < 2; i++) {
        await t.openPip();
        check(await t.run(`!document.querySelector("video") && !!document.body.querySelector("div")`), "Thiếu ô thông báo chỗ trống");
        await t.altP();
        await t.until("video về trang", () => t.run(`!!document.querySelector("video") && !documentPictureInPicture.window`));
      }
    } },
    { name: "Trang vẽ hình qua canvas (TikTok): đóng PiP không bị đen", run: async (t) => {
      await t.open("https://wide.test/");
      await t.run(`v.style.opacity = "0"`);
      await t.openPip();
      check(await t.pip(`w.getComputedStyle(v).opacity === "1"`), "Đen hình trong cửa sổ PiP");
      await t.altP();
      await t.until("video hiện lại trên trang", () => t.run(`!!window.v && v.ownerDocument === document && getComputedStyle(v).opacity === "1"`));
      await sleep(400);
      await t.openPip(); // Mở lại: video không được đè lên các nút
      await (await t.pipPage()).locator(".play-btn").click({ timeout: 2000 });
      await t.until("nút tạm dừng hoạt động", () => t.pip("v.paused"), 2000);
    } },
    { name: "Không có video thì báo trên trang", run: async (t) => {
      await t.open("https://empty.test/", "document.body");
      await t.altP();
      await t.until("thông báo", () => t.run(`[...document.documentElement.children].some((e) => e.shadowRoot?.textContent.includes("Không tìm thấy video"))`));
    } },
    { name: "Video trong iframe dùng PiP gốc", run: async (t) => {
      await t.open("https://host.test/");
      const frame = t.page.frames().find((f) => f.url().includes("wide.test"));
      await t.until("video trong iframe", () => frame.evaluate(() => !!window.ready), 20000);
      await sleep(300);
      await t.altP();
      await t.until("PiP gốc", () => frame.evaluate(() => !!document.pictureInPictureElement));
      await t.altP();
      await t.until("đóng PiP gốc", () => frame.evaluate(() => !document.pictureInPictureElement));
    } },
    { name: "Khung bo theo video, kể cả khi kéo giãn", run: async (t) => {
      await t.open("https://tall.test/");
      await t.openPip();
      const fits = () => t.pip("Math.abs(w.innerWidth / w.innerHeight / (v.videoWidth / v.videoHeight) - 1) < 0.03");
      await t.until("khung đúng tỉ lệ", fits);
      await t.sw.evaluate(async () => {
        const w = (await chrome.windows.getAll()).find((x) => x.alwaysOnTop);
        await chrome.windows.update(w.id, { width: w.width + 150 });
      });
      await sleep(100);
      await t.until("khung bo lại sau khi kéo", fits);
    } },
    { name: "Cắt viền đen nằm sẵn trong hình", run: async (t) => {
      await t.open("https://bars.test/");
      await t.openPip();
      await t.until("khung về 4:3", () => t.pip("Math.abs(w.innerWidth / w.innerHeight - 4 / 3) < 0.06"), 12000);
    } },
    { name: "YouTube: quảng cáo giữa lúc đang PiP", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.run(`p.classList.add("ad-showing")`);
      await t.until("tắt tiếng và nhảy tới cuối", () => t.pip("v.muted && v.currentTime > 55"));
      await t.run(`p.classList.remove("ad-showing")`);
      await t.until("trả lại tiếng và tốc độ", () => t.pip("!v.muted && v.playbackRate === 1"));
    } },
    { name: "YouTube: có nút Skip vẫn nhảy tới cuối", run: async (t) => {
      await t.open(YT);
      await t.run(`p.insertAdjacentHTML("beforeend", '<button class="ytp-skip-ad-button">Skip</button>'); p.classList.add("ad-showing")`);
      await t.until("nhảy tới cuối", () => t.run("v.currentTime > 55"));
    } },
    { name: "YouTube: mở PiP giữa quảng cáo không kẹt 16x", run: async (t) => {
      await t.open(YT);
      await t.run(`p.classList.add("ad-showing")`);
      await t.until("đang tua quảng cáo", () => t.run("v.playbackRate === 16"));
      await t.openPip();
      await t.run(`p.classList.remove("ad-showing")`);
      await sleep(1500);
      check(await t.pip("!v.muted && v.playbackRate === 1"), "Kẹt tắt tiếng hoặc 16x");
    } },
    { name: "YouTube: bấm về trang chủ thì PiP vẫn chạy", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.page.locator("#logo").click();
      await t.until("về trang chủ", () => t.run(`location.pathname === "/"`));
      await sleep(300);
      const time = await t.pip("v.currentTime");
      await sleep(800);
      check(await t.pip(`!v.paused && v.currentTime > ${time}`), "Video bị dừng");
    } },
    { name: "Trang đổi cỡ video trong lúc PiP: trả về đúng cỡ mới", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.run(`(video.style.width = "320px", video.style.height = "180px", 0)`);
      await t.altP();
      await t.until("video về trang", () => t.run("video.ownerDocument === document"));
      check(await t.run("video.offsetWidth === 320 && video.offsetHeight === 180"), "Video về với cỡ cũ");
    } },
    { name: "Nhớ tốc độ qua video khác và khi trang kéo về 1x", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await (await t.pipPage()).locator(".rate-sel").selectOption("1.5");
      await t.pip("(v.src = v.src, v.play(), 0)");
      await t.until("1.5x sau khi đổi video", () => t.pip("v.playbackRate === 1.5"));
      await sleep(1600);
      await t.pip("(v.playbackRate = 1, 0)");
      await t.until("1.5x sau khi trang kéo về 1x", () => t.pip("v.playbackRate === 1.5"));
      await t.pip("(v.playbackRate = 0, 0)");
      await t.until("1.5x sau khi trang đặt về 0", () => t.pip("v.playbackRate === 1.5"));
    } },
    { name: "Kéo thanh tua chỉ tua khi thả tay", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.pip(`(d.querySelector(".seek").value = 40, d.querySelector(".seek").dispatchEvent(new Event("input")), 0)`);
      await sleep(300);
      check(await t.pip("v.currentTime < 20"), "Tua ngay khi đang kéo");
      await t.pip(`(d.querySelector(".seek").value = 40, d.querySelector(".seek").dispatchEvent(new Event("change")), 0)`);
      await t.until("tua tới giây 40", () => t.pip("v.currentTime >= 40"));
    } },
    { name: "Bấm vào video trên trang sau khi đóng PiP", run: async (t) => {
      await t.open(YT);
      await t.run(`v.addEventListener("click", () => (v.paused ? v.play() : v.pause()))`);
      await t.openPip();
      await t.altP();
      await t.until("đóng", async () => !(await t.isOpen()));
      await sleep(300);
      await t.page.mouse.click(200, 100);
      await t.until("video dừng", () => t.run("v.paused"), 2000);
    } },
    { name: "Bảng tin: lăn chuột chuyển video, giữ tiếng", run: async (t) => {
      await t.open(FEED);
      await t.openPip();
      await (await t.pipPage()).keyboard.press("m");
      for (const i of [1, 2]) {
        await sleep(800);
        await t.wheel(120);
        await t.until(`sang video ${i}`, () => t.pip(`vs.indexOf(v) === ${i}`));
        await sleep(1200);
        check(await t.pip("!v.muted && !v.paused"), `Video ${i} bị tắt tiếng hoặc dừng`);
      }
    } },
    { name: "Bảng tin: quay lại thì xem tiếp chỗ đang dở", run: async (t) => {
      await t.open(FEED);
      await t.openPip();
      await t.pip("(v.currentTime = 25, 0)");
      await sleep(2300);
      await t.wheel(120);
      await t.until("sang video 1", () => t.pip("vs.indexOf(v) === 1"));
      await sleep(1000);
      await t.wheel(-120);
      await t.until("về video 0", () => t.pip("vs.indexOf(v) === 0"));
      await t.until("xem tiếp từ giây 25", () => t.pip("v.currentTime > 25"), 3000);
    } },
    { name: "Reels: hết video tự sang video kế, tắt được", run: async (t) => {
      await t.open("https://www.facebook.com/reel/1000001");
      await t.openPip();
      await t.pip("(v.currentTime = v.duration - 1, 0)");
      await t.until("tự sang video kế", () => t.pip("vs.indexOf(v) === 1"));
      await t.settings({ autoNext: false });
      await sleep(3200);
      await t.pip("(v.currentTime = v.duration - 1, 0)");
      await sleep(3000);
      check(await t.pip("vs.indexOf(v) === 1"), "Vẫn tự chuyển dù đã tắt");
    } },
    { name: "Trang Tuỳ chọn lưu cài đặt", run: async (t) => {
      const id = new URL(t.sw.url()).host;
      await t.page.goto(`chrome-extension://${id}/options.html`);
      await sleep(300);
      await t.page.locator("#autoPip").uncheck();
      await t.until("lưu", async () => (await t.sw.evaluate(() => chrome.storage.sync.get("autoPip"))).autoPip === false);
    } }
  ];
};
