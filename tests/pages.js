// Các trang giả lập: tên miền thật nhưng nội dung do test trả về, không gọi ra Internet.

// File WAV im lặng, dùng làm video có thời lượng biết trước (không có hình)
function wav(seconds) {
  const n = 8000 * seconds;
  const b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return "data:audio/wav;base64," + b.toString("base64");
}

// clip(w, h, pillar): quay một đoạn video thật có hình; pillar = có viền đen hai bên
const CLIP = `
  async function clip(w, h, pillar) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d"); let i = 0;
    const timer = setInterval(() => {
      g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
      g.fillStyle = "hsl(" + (i++ * 5 % 360) + ",50%,45%)";
      const x = pillar ? w / 8 : 0; g.fillRect(x, 0, w - 2 * x, h);
    }, 40);
    const r = new MediaRecorder(c.captureStream(25)), parts = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.start(); await new Promise((z) => setTimeout(z, 1200));
    await new Promise((z) => { r.onstop = z; r.stop(); });
    clearInterval(timer);
    // Trình duyệt vừa mở có thể chưa quay được khung hình nào -> quay lại
    const blob = new Blob(parts, { type: "video/webm" });
    const test = document.createElement("video"); test.muted = true; test.src = URL.createObjectURL(blob);
    const ok = await new Promise((z) => {
      test.onloadeddata = () => z(true); test.onerror = () => z(false); setTimeout(() => z(false), 1500);
    });
    return ok ? test.src : clip(w, h, pillar);
  }`;
const html = (body) => `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>${body}`;

const single = (w, h, pillar) =>
  html(`<video id="v" muted loop style="width:640px;height:360px;display:block"></video>
  <script>${CLIP} clip(${w}, ${h}, ${!!pillar}).then((u) => { v.src = u; return v.play(); }).then(() => (window.ready = 1))</script>`);

const youtube = html(`<div class="html5-video-player" id="p">
  <video id="v" loop src="${wav(60)}" style="width:640px;height:360px;display:block"></video></div>
  <a id="logo" href="/" style="display:block;width:100px;height:30px">Trang chủ</a>
  <script>
    // Rời trang xem thì YouTube gỡ video, trừ khi đang ở trình phát thu nhỏ (phím "i")
    let mini = false;
    document.addEventListener("keydown", (e) => {
      if (e.keyCode === 73) { mini = true; history.pushState(0, "", "/feed/history"); }
    });
    logo.addEventListener("click", (e) => {
      e.preventDefault(); history.pushState(0, "", "/");
      const el = window.video; if (!mini) { el.removeAttribute("src"); el.load(); }
    });
    window.video = v;
  </script>
  <script>v.play().then(() => (window.ready = 1))</script>`);

// Bảng tin kiểu Facebook: mỗi video một thẻ, trang tự tắt tiếng lại và phát lại từ đầu
const feed = html(`<style>.p{height:100vh;display:flex;align-items:center;justify-content:center}
  video{width:400px;height:600px}</style>
  ${[60, 50, 40].map((s) => `<div class="p"><video muted src="${wav(s)}"></video></div>`).join("")}
  <script>
    window.vs = [...document.querySelectorAll("video")];
    const ps = [...document.querySelectorAll(".p")];
    vs.forEach((v) => v.addEventListener("playing", () => {
      for (const d of [0, 150, 600]) setTimeout(() => { if (!v.done) v.muted = true; }, d);
      setTimeout(() => (v.done = 1), 700);
    }));
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      const v = vs[ps.indexOf(e.target)];
      if (e.isIntersecting) { v.currentTime = 0; v.play(); } else v.pause();
    }), { threshold: 0.6 });
    ps.forEach((p) => io.observe(p)); window.ready = 1;
  </script>`);

// Trình xem Reels: có nút "Thẻ tiếp theo", hết video thì phát lại
const reel = html(`<style>video{width:400px;height:600px;display:none}video.on{display:block}</style>
  <div>${[20, 21, 22].map((s) => `<video src="${wav(s)}"></video>`).join("")}</div>
  <div role="button" aria-label="Thẻ tiếp theo" style="width:40px;height:40px" id="next"></div>
  <script>
    window.vs = [...document.querySelectorAll("video")]; let i = 0;
    const show = () => { vs.forEach((v, k) => v.classList.toggle("on", k === i)); vs[i].play(); };
    vs.forEach((v) => v.addEventListener("ended", () => { v.currentTime = 0; v.play(); }));
    next.onclick = () => { vs[i].pause(); i++; show(); };
    show(); window.ready = 1;
  </script>`);

const PAGES = {
  "https://wide.test/": single(480, 270),
  "https://tall.test/": single(270, 480),
  "https://bars.test/": single(480, 270, true),
  "https://empty.test/": html("trống"),
  "https://host.test/": html(`<iframe src="https://wide.test/" width="700" height="400"></iframe><script>window.ready=1</script>`),
  "https://www.youtube.com/watch": youtube,
  "https://www.facebook.com/feed": feed,
  "https://www.facebook.com/reel/1000001": reel
};

module.exports = { PAGES };
