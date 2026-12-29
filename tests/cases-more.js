// Kiểm tra theo tình huống: đóng/mở nhiều lần, bấm từng nút, và trang phải còn nguyên sau khi đóng.
module.exports = ({ check, sleep }) => {
  const FEED = "https://www.facebook.com/feed";
  const REEL = "https://www.facebook.com/reel/1000001";
  const YT = "https://www.youtube.com/watch";

  // Video đang phát trên trang: vị trí, kích thước, và thứ nằm trên cùng ở giữa video
  const SNAPSHOT = `(() => {
    const v = [...document.querySelectorAll("video")].find((x) => !x.paused) || document.querySelector("video");
    if (!v) return null;
    const r = v.getBoundingClientRect();
    return {
      rect: [r.x, r.y, r.width, r.height].map(Math.round).join(),
      onTop: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === v,
      opacity: getComputedStyle(v).opacity, paused: v.paused, muted: v.muted,
      divs: document.querySelectorAll("div").length
    };
  })()`;

  const closeAndWait = async (t, close) => {
    await close();
    await t.until("đóng PiP", async () => !(await t.isOpen()));
    await t.until("video về trang", () => t.run(`!!document.querySelector("video")`));
    await sleep(300);
  };

  const roundTrip = (name, url) => ({
    name: `Đóng mở 3 lần, trang còn nguyên: ${name}`,
    run: async (t) => {
      await t.open(url);
      await sleep(900);
      const before = JSON.stringify(await t.run(SNAPSHOT));
      for (let i = 1; i <= 3; i++) {
        await t.openPip();
        check(await t.pip(`v.getBoundingClientRect().height > 50 && w.getComputedStyle(v).opacity === "1"`), `Lần ${i}: không thấy hình trong PiP`);
        await closeAndWait(t, t.altP);
        const after = JSON.stringify(await t.run(SNAPSHOT));
        check(after === before, `Lần ${i}: trang bị đổi ${before} -> ${after}`);
      }
    }
  });

  const buttons = (name, url, ratio) => ({
    name: `Bấm từng nút bằng chuột, ở cả lần mở thứ hai: ${name}`,
    run: async (t) => {
      await t.open(url);
      for (let i = 1; i <= 2; i++) {
        await t.openPip();
        const p = await t.pipPage();
        await t.pip("(v.currentTime = 2, 0)");
        const click = (selector) => p.locator(selector).click({ timeout: 2000 });
        await click(".play-btn");
        await t.until(`lần ${i}: nút dừng`, () => t.pip("v.paused"), 2000);
        await click(".play-btn");
        await t.until(`lần ${i}: nút phát`, () => t.pip("!v.paused"), 2000);
        const muted = await t.pip("v.muted");
        await click(".mute-btn");
        await t.until(`lần ${i}: nút tiếng`, () => t.pip(`v.muted === ${!muted}`), 2000);
        if (await p.locator(".fwd-btn").isVisible()) {
          const time = await t.pip("v.currentTime");
          await click(".fwd-btn");
          await t.until(`lần ${i}: tới 10s`, () => t.pip(`v.currentTime >= ${time + 9}`), 2000);
          await click(".back-btn");
          await t.until(`lần ${i}: lùi 10s`, () => t.pip(`v.currentTime < ${time + 6}`), 2000);
        }
        const box = await p.locator(".seek").boundingBox();
        await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await t.until(`lần ${i}: bấm thanh tua`, () => t.pip("Math.abs(v.currentTime / v.duration - 0.5) < 0.1"), 2000);
        await closeAndWait(t, () => click(".return-btn"));
      }
    }
  });

  return [
    roundTrip("video ngang", "https://wide.test/"),
    roundTrip("video dọc", "https://tall.test/"),
    roundTrip("YouTube", YT),
    roundTrip("Reels", REEL),
    buttons("YouTube", YT),
    buttons("Reels", REEL),

    { name: "Mọi cách đóng PiP đều trả video về", run: async (t) => {
      await t.open(YT);
      const before = await t.run(`JSON.stringify([video.offsetWidth, video.offsetHeight])`);
      const ways = {
        "phím Esc": async () => (await t.pipPage()).keyboard.press("Escape").catch(() => {}),
        "nút X của cửa sổ": () => t.run("documentPictureInPicture.window.close()"),
        "ô thông báo trên trang": () => t.page.mouse.click(300, 180)
      };
      for (const [name, close] of Object.entries(ways)) {
        await t.openPip();
        await closeAndWait(t, close);
        check((await t.run(`JSON.stringify([video.offsetWidth, video.offsetHeight])`)) === before, `${name}: sai kích thước`);
        check(await t.run("!video.paused"), `${name}: video bị dừng`);
      }
    } },
    { name: "Phím tắt trong cửa sổ PiP", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.pip("(v.currentTime = 20, 0)");
      const keys = (await t.pipPage()).keyboard;
      await keys.press("ArrowDown");
      await t.until("↓ giảm âm lượng", () => t.pip("v.volume < 1"), 2000);
      await keys.press("ArrowUp");
      await t.until("↑ tăng âm lượng", () => t.pip("v.volume === 1"), 2000);
      await keys.press("ArrowRight");
      await t.until("→ tới 5s", () => t.pip("v.currentTime >= 25"), 2000);
      await keys.press("ArrowLeft");
      await t.until("← lùi 5s", () => t.pip("v.currentTime < 24"), 2000);
      await keys.press("m");
      await t.until("M tắt tiếng", () => t.pip("v.muted"), 2000);
      await keys.press(" ");
      await t.until("Space dừng", () => t.pip("v.paused"), 2000);
    } },
    { name: "Bấm Alt+P liên tục không làm mất video", run: async (t) => {
      await t.open(YT);
      for (let i = 0; i < 6; i++) {
        await t.altP();
        await sleep(120);
      }
      await sleep(1500);
      if (await t.isOpen()) await closeAndWait(t, t.altP);
      check(await t.run(`document.querySelectorAll("video").length === 1 && !!document.querySelector(".html5-video-player video")`), "Video không về đúng chỗ");
    } },
    { name: "Đóng PiP giữa quảng cáo không kẹt tắt tiếng", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.run(`p.classList.add("ad-showing")`);
      await t.until("đang tua quảng cáo", () => t.pip("v.muted"));
      await closeAndWait(t, t.altP);
      await t.run(`p.classList.remove("ad-showing")`);
      await t.until("trả lại tiếng và tốc độ", () => t.run("!video.muted && video.playbackRate === 1"));
    } },
    { name: "Lướt tới rồi đóng: video nào về chỗ nấy", run: async (t) => {
      await t.open(FEED);
      await t.openPip();
      for (const i of [1, 2, 1]) {
        await sleep(800);
        await t.wheel(i === 1 && (await t.pip("vs.indexOf(v)")) === 2 ? -120 : 120);
        await t.until(`sang video ${i}`, () => t.pip(`vs.indexOf(v) === ${i}`));
      }
      await closeAndWait(t, t.altP);
      check(await t.run(`vs.every((v, i) => v.parentNode === document.querySelectorAll(".p")[i])`), "Video về sai chỗ");
      check(await t.run(`[...document.querySelectorAll(".p")].every((p) => p.children.length === 1)`), "Còn sót ô thông báo");
    } },
    { name: "Trang gỡ khung chứa video lúc đang PiP: không lỗi, đóng được", run: async (t) => {
      await t.open(YT);
      await t.openPip();
      await t.run("(p.remove(), 0)");
      await sleep(300);
      check(await t.pip("!v.paused"), "Video bị dừng");
      await t.altP();
      await t.until("đóng PiP", async () => !(await t.isOpen()));
    } },
    { name: "Chế độ PiP gốc mở và đóng", run: async (t) => {
      await t.settings({ pipMode: "native" });
      await t.open("https://wide.test/");
      await t.altP();
      await t.until("mở PiP gốc", () => t.run("!!document.pictureInPictureElement"));
      check(!(await t.isOpen()), "Mở nhầm chế độ nâng cao");
      await t.altP();
      await t.until("đóng PiP gốc", () => t.run("!document.pictureInPictureElement"));
    } },
    { name: "YouTube: phụ đề và nút video tiếp theo", run: async (t) => {
      await t.open(YT);
      await t.run(`p.insertAdjacentHTML("beforeend", '<span class="caption-visual-line">Xin chào</span><button class="ytp-next-button" onclick="window.nexted=1"></button>')`);
      await t.openPip();
      await t.until("phụ đề", () => t.pip(`d.querySelector(".caption").textContent === "Xin chào"`));
      await (await t.pipPage()).locator(".next-btn").click({ timeout: 2000 });
      await t.until("video tiếp theo", () => t.run("window.nexted === 1"));
    } }
  ];
};
