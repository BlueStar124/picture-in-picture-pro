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
  } },
  { name: "YouTube thật: mở khung và nút video tiếp theo", run: async (t) => {
    await t.open("https://www.youtube.com/watch?v=aqz-KE-bpKQ", `document.querySelector("video")?.currentTime > 1 && !document.querySelector(".ad-showing")`);
    await t.openPip();
    const before = await t.run("location.search");
    check(await t.pip(`!d.querySelector(".next-btn").hidden`), "Không thấy nút video tiếp theo của YouTube");
    await (await t.pipPage()).locator(".next-btn").click();
    await t.until("sang video khác", async () => (await t.run("location.search")) !== before);
    await t.until("hết quảng cáo và phát", () => t.run(`!document.querySelector(".ad-showing") && !documentPictureInPicture.window.document.querySelector("video").paused`), 30000);
  } }
];
