// Kiểm tra nhanh trên trang thật (cần mạng, không đăng nhập). Hỏng ở đây thường là do trang đổi giao diện.
module.exports = ({ check, sleep }) => [
  { name: "TikTok thật: lăn chuột chuyển 3 video, có hình và chạy", run: async (t) => {
    await t.open("https://www.tiktok.com/foryou", `[...document.querySelectorAll("video")].some((v) => v.currentTime > 1)`);
    await t.openPip();
    for (let i = 0; i < 3; i++) {
      const before = await t.pip("v.currentSrc");
      await t.wheel(120);
      await t.until(`chuyển video lần ${i + 1}`, async () => (await t.pip("v.currentSrc")) !== before);
      await sleep(2000);
      check(await t.pip(`!v.paused && w.getComputedStyle(v).opacity === "1"`), "Video dừng hoặc bị ẩn");
    }
    await t.altP();
    await sleep(1500);
    check(await t.run(`[...document.querySelectorAll("video")].some((v) => !v.paused && getComputedStyle(v).opacity === "1")`), "Đóng PiP xong trang bị đen");
    await t.openPip(); // Mở lại lần hai: các nút phải bấm được
    await (await t.pipPage()).locator(".play-btn").click({ timeout: 3000 });
    await t.until("nút dừng", () => t.pip("v.paused"), 3000);
  } },
  { name: "YouTube thật: mở khung và nút video tiếp theo", run: async (t) => {
    await t.open("https://www.youtube.com/watch?v=aqz-KE-bpKQ", `document.querySelector("video")?.currentTime > 1 && !document.querySelector(".ad-showing")`);
    await t.openPip();
    const before = await t.run("location.search");
    check(await t.pip(`!d.querySelector(".next-btn").hidden`), "Không thấy nút video tiếp theo của YouTube");
    await (await t.pipPage()).locator(".next-btn").click();
    await t.until("sang video khác", async () => (await t.run("location.search")) !== before);
    await t.until("hết quảng cáo và phát", () => t.run(`!document.querySelector(".ad-showing") && !documentPictureInPicture.window.document.querySelector("video").paused`), 30000);
  } },
  { name: "YouTube thật: về trang chủ vẫn chạy, đóng lại vừa khít", run: async (t) => {
    await t.open("https://www.youtube.com/watch?v=aqz-KE-bpKQ", `document.querySelector("video")?.currentTime > 1 && !document.querySelector(".ad-showing")`);
    await t.openPip();
    await t.page.locator("a#logo").first().click();
    await t.until("về trang chủ", () => t.run(`location.pathname === "/"`));
    await sleep(1500);
    const time = await t.pip("v.currentTime");
    await sleep(1500);
    check(await t.pip(`v.currentTime > ${time}`), "Video bị dừng khi về trang chủ");
    await t.altP();
    await sleep(1500);
    check(await t.run(`(() => {
      const v = document.querySelector(".html5-main-video"), p = v?.closest(".html5-video-player");
      return !!p && Math.abs(v.offsetWidth - p.offsetWidth) < 4 && Math.abs(v.offsetHeight - p.offsetHeight) < 4;
    })()`), "Video không khít trình phát thu nhỏ");
  } }
];
