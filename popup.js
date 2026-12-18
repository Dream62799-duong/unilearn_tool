const toggleBtn = document.getElementById("toggleBtn");
const apiKeyInput = document.getElementById("apiKey");
const showBtn = document.getElementById("showBtn");
const saveBtn = document.getElementById("saveBtn");
const modelInput = document.getElementById("modelInput");
const statusEl = document.getElementById("status");

let isEnabled = false;

function renderToggle() {
  toggleBtn.textContent = isEnabled ? "BẬT" : "TẮT";
  toggleBtn.classList.toggle("on", isEnabled);
}

chrome.storage.local.get(["enabled", "geminiApiKey", "geminiModel"], (data) => {
  isEnabled = Boolean(data.enabled);
  renderToggle();
  if (data.geminiApiKey) apiKeyInput.value = data.geminiApiKey;
  modelInput.value = (data.geminiModel || "gemini-hydrogen").trim();
});

toggleBtn.addEventListener("click", async () => {
  isEnabled = !isEnabled;
  await chrome.storage.local.set({ enabled: isEnabled });
  renderToggle();
  statusEl.textContent = isEnabled ? "Đã bật Ctrl+Q trên tab." : "Đã tắt.";
});

showBtn.addEventListener("click", () => {
  const isPass = apiKeyInput.type === "password";
  apiKeyInput.type = isPass ? "text" : "password";
  showBtn.textContent = isPass ? "Ẩn" : "Hiện";
});

async function saveConfig() {
  const geminiApiKey = apiKeyInput.value.trim();
  const geminiModel = (modelInput.value || "gemini-hydrogen").trim();
  await chrome.storage.local.set({ geminiApiKey, geminiModel });
  statusEl.textContent = geminiApiKey ? "Đã lưu key & model." : "Đã lưu model (chưa có key).";
}

saveBtn.addEventListener("click", saveConfig);
modelInput.addEventListener("change", saveConfig);
