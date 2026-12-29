// Bộ test cho PiP Pro. Xem README.md trong thư mục này.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { PAGES } = require("./pages");

const live = process.argv.includes("--live");
const option = (name, fallback) =>
  Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] || fallback);
const filter = process.argv.slice(2).find((a) => !a.startsWith("--"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILES = ["manifest.json", "background.js", "content.js", "options.html", "options.js", "icons"];

function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Chạy thử trên một bản sao, không đụng tới thư mục dự án
function copyExtension(dir) {
  const source = process.env.EXTENSION_DIR || path.join(__dirname, "..");
  for (const f of FILES) fs.cpSync(path.join(source, f), path.join(dir, f), { recursive: true });
}

async function openBrowser() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pip-pro-"));
  const ext = path.join(dir, "ext");
  fs.mkdirSync(ext);
  copyExtension(ext);
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: false,
    viewport: null,
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      "--autoplay-policy=no-user-gesture-required",
      "--mute-audio",
      "--disable-features=CalculateNativeWinOcclusion"
    ]
  });
  if (!live) {
    await ctx.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("chrome-extension:")) return route.continue();
      const body = PAGES[url];
      return body ? route.fulfill({ contentType: "text/html", body }) : route.abort();
    });
  }
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await sleep(2000); // Ngay sau khi mở, trình duyệt chưa nhận phím tắt của extension
  const close = async () => {
    await ctx.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  return { ctx, sw, close };
}

// Bộ công cụ cho mỗi test
async function createTools({ ctx, sw }) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const logs = [];
  page.on("console", (m) => m.text().includes("[PiP Pro]") && logs.push(m.text().split("\n")[0]));

  // KHÔNG dùng page.evaluate: Playwright tự cấp quyền "thao tác người dùng" cho trang, che mất
  // lỗi không mở được PiP khi người dùng chưa bấm vào trang.
  const run = async (expression, session = cdp) => {
    const r = await session.send("Runtime.evaluate", {
      expression, userGesture: false, awaitPromise: true, returnByValue: true
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || expression);
    return r.result.value;
  };
  const until = async (what, probe, timeout = 6000) => {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      last = await probe();
      if (last) return last;
      await sleep(100);
    }
    throw new Error(`Hết giờ chờ: ${what}`);
  };
  const PIP = "documentPictureInPicture.window?.document";
  const t = {
    ctx, sw, page, run, until, sleep,
    open: async (url, wait = "window.ready") => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.bringToFront();
      await until(`trang ${url}`, () => run(`!!(${wait})`), 25000);
      await sleep(400);
    },
    // Phím tắt thật của extension
    altP: async () => {
      for (const type of ["rawKeyDown", "keyUp"]) {
        await cdp.send("Input.dispatchKeyEvent", {
          type, modifiers: 1, key: "p", code: "KeyP", windowsVirtualKeyCode: 80, nativeVirtualKeyCode: 80
        });
      }
    },
    isOpen: () => run(`!!${PIP}?.querySelector("video")`),
    openPip: async () => {
      await sw.evaluate(() => {
        if (globalThis.commandCount === undefined) chrome.commands.onCommand.addListener(() => commandCount++);
        globalThis.commandCount = 0;
      });
      await t.altP();
      await until("mở cửa sổ PiP", t.isOpen).catch(async (e) => {
        const count = await sw.evaluate(() => commandCount);
        throw new Error(`${e.message} (extension nhận phím tắt ${count} lần) ${logs.join(" | ")}`);
      });
      await sleep(400);
    },
    pip: (expression) =>
      run(`(() => { const w = documentPictureInPicture.window, d = w.document, v = d.querySelector("video"); return ${expression}; })()`),
    pipPage: async () => {
      for (const p of ctx.pages()) {
        if (p !== page && (await p.evaluate(() => !!document.querySelector(".stage")).catch(() => false))) return p;
      }
      throw new Error("Không thấy cửa sổ PiP");
    },
    wheel: async (dy) => {
      const p = await t.pipPage();
      await p.mouse.move(100, 60);
      await p.mouse.wheel(0, dy);
    },
    settings: (values) => sw.evaluate((s) => chrome.storage.sync.set(s), values)
  };
  return t;
}

async function runTest(browser, test) {
  const started = Date.now();
  let t;
  let error;
  try {
    await browser.sw.evaluate(() => chrome.storage.sync.clear());
    t = await createTools(browser);
    await test.run(t);
  } catch (e) {
    error = e;
  }
  await t?.page.close().catch(() => {});
  const time = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${error ? "✗ HỎNG" : "✓ đạt "} ${test.name} (${time}s)`);
  if (error) console.log(`         ${String(error.message).split("\n")[0]}`);
  return !error;
}

(async () => {
  const files = live ? ["./live"] : ["./cases", "./cases-more"];
  const all = files.flatMap((f) => require(f)({ check, sleep }));
  const selected = all.filter((x) => !filter || x.name.toLowerCase().includes(filter.toLowerCase()));
  const queue = Array.from({ length: option("repeat", 1) }, () => selected).flat();
  const total = queue.length;
  let passed = 0;
  const worker = async () => {
    const browser = await openBrowser();
    while (queue.length) if (await runTest(browser, queue.shift())) passed++;
    await browser.close();
  };
  await Promise.all(Array.from({ length: Math.min(option("workers", live ? 1 : 3), total) }, worker));
  console.log(`\n${passed}/${total} đạt`);
  process.exit(passed === total && total ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
