const DEFAULT_SETTINGS = {
  pipMode: "document", // "document" | "native"
  autoPip: true,
  autoNext: true,
  autoCrop: true,
  autoSkipAds: true,
  fastForwardAds: true
};

const pipModeEl = document.getElementById("pipMode");
const autoPipEl = document.getElementById("autoPip");
const autoNextEl = document.getElementById("autoNext");
const autoCropEl = document.getElementById("autoCrop");
const autoSkipAdsEl = document.getElementById("autoSkipAds");
const fastForwardAdsEl = document.getElementById("fastForwardAds");

chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
  pipModeEl.value = settings.pipMode;
  autoPipEl.checked = settings.autoPip;
  autoNextEl.checked = settings.autoNext;
  autoCropEl.checked = settings.autoCrop;
  autoSkipAdsEl.checked = settings.autoSkipAds;
  fastForwardAdsEl.checked = settings.fastForwardAds;
});

function saveSettings() {
  chrome.storage.sync.set({
    pipMode: pipModeEl.value,
    autoPip: autoPipEl.checked,
    autoNext: autoNextEl.checked,
    autoCrop: autoCropEl.checked,
    autoSkipAds: autoSkipAdsEl.checked,
    fastForwardAds: fastForwardAdsEl.checked
  });
}

pipModeEl.addEventListener("change", saveSettings);
autoPipEl.addEventListener("change", saveSettings);
autoNextEl.addEventListener("change", saveSettings);
autoCropEl.addEventListener("change", saveSettings);
autoSkipAdsEl.addEventListener("change", saveSettings);
fastForwardAdsEl.addEventListener("change", saveSettings);
