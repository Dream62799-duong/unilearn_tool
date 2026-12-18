(() => {
  let enabled = false;
  let autoPick = false; // Ctrl+B để bật/tắt tự chọn đáp án (không tự bấm Next)

  let panelEl = null;
  let previewEl = null;
  let answerBoxEl = null;
  let metaEl = null;
  let autoBadgeEl = null;
  let copyBtnEl = null;
  let pendingImage = null;
  let isLoading = false;

  chrome.storage.local.get(["enabled", "autoPick"], (data) => {
    enabled = Boolean(data.enabled);
    autoPick = Boolean(data.autoPick);
    syncBadge();
    if (!enabled && panelEl) panelEl.style.display = "none";
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.enabled) {
      enabled = Boolean(changes.enabled.newValue);
      if (!enabled && panelEl) panelEl.style.display = "none";
    }
    if (changes.autoPick) {
      autoPick = Boolean(changes.autoPick.newValue);
      syncBadge();
    }
  });

  function syncBadge() {
    if (!autoBadgeEl) return;
    autoBadgeEl.textContent = autoPick ? "Ctrl+B: ON" : "Ctrl+B: OFF";
    autoBadgeEl.style.background = autoPick ? "#16a34a" : "#374151";
    autoBadgeEl.style.color = "#fff";
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        const base64 = res.includes(",") ? res.split(",")[1] : res;
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function readClipboardImage() {
    if (!navigator.clipboard?.read) return null;
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (imgType) {
          const blob = await item.getType(imgType);
          const base64 = await blobToBase64(blob);
          return { base64, mimeType: imgType, dataUrl: URL.createObjectURL(blob) };
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  }

  function normalizeLetter(rawAnswer) {
    const s = String(rawAnswer || "").trim();
    const direct = s.match(/^(?:đáp án\s*)?([A-D])(?:\b|[\s).:-]|$)/i);
    if (direct) return direct[1].toUpperCase();
    return "";
  }

  function findOptionCards() {
    const scope =
      document.querySelector("main") ||
      document.querySelector('[role="main"]') ||
      document.body;

    const all = [...scope.querySelectorAll('button, [role="radio"], [role="checkbox"], label, div')];
    const cards = [];

    for (const el of all) {
      if (el.closest("#__gsa_panel")) continue;
      if (!isVisible(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.height < 42 || rect.height > 150 || rect.width < 220) continue;

      const text = (el.innerText || "").trim();
      if (!/^[A-D][\s\n\r\t]+.+/s.test(text)) continue;

      const childCount = cards.filter((c) => el.contains(c.el)).length;
      if (childCount > 0) continue;

      const letterMatch = text.match(/^([A-D])\b/);
      if (!letterMatch) continue;

      cards.push({ el, letter: letterMatch[1].toUpperCase(), text });
    }

    const byLetter = new Map();
    for (const c of cards) {
      const prev = byLetter.get(c.letter);
      if (!prev || c.el.innerText.length < prev.el.innerText.length) {
        byLetter.set(c.letter, c);
      }
    }
    return [...byLetter.values()];
  }

  function applyAnswerOnly(answerText) {
    const letter = normalizeLetter(answerText);
    const options = findOptionCards();
    let matched = null;

    if (letter) {
      matched = options.find((o) => o.letter === letter) || null;
    }

    if (!matched && answerText) {
      const normAns = String(answerText).trim().toLowerCase();
      matched = options.find((o) => o.text.toLowerCase().includes(normAns)) || null;
    }

    if (!matched) {
      return { picked: false, reason: "Không khớp nút A-D" };
    }

    const target = matched.el.closest('button, [role="radio"], a') || matched.el;
    target.click();
    matched.el.style.outline = "2px solid #16a34a";

    return { picked: true, reason: `Đã chọn ${matched.letter}` };
  }

  function ensurePanel() {
    if (panelEl) return;

    panelEl = document.createElement("div");
    panelEl.id = "__gsa_panel";
    Object.assign(panelEl.style, {
      position: "fixed",
      top: "8px",
      right: "14px",
      width: "320px",
      maxWidth: "calc(100vw - 28px)",
      background: "#111827",
      color: "#f9fafb",
      border: "1px solid #374151",
      borderRadius: "10px",
      boxShadow: "0 12px 30px rgba(0,0,0,0.35)",
      padding: "10px",
      zIndex: "2147483647",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      display: "none"
    });

    const header = document.createElement("div");
    Object.assign(header.style, {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: "6px",
      marginBottom: "6px",
      fontSize: "11px",
      color: "#9ca3af"
    });

    metaEl = document.createElement("span");
    metaEl.textContent = "Gemini Vision";
    metaEl.style.overflow = "hidden";
    metaEl.style.textOverflow = "ellipsis";
    metaEl.style.whiteSpace = "nowrap";

    const rightHeader = document.createElement("div");
    Object.assign(rightHeader.style, { display: "flex", alignItems: "center", gap: "6px" });

    autoBadgeEl = document.createElement("span");
    Object.assign(autoBadgeEl.style, {
      padding: "2px 6px",
      borderRadius: "999px",
      fontSize: "10px",
      fontWeight: "700",
      cursor: "pointer"
    });
    autoBadgeEl.title = "Bấm hoặc dùng Ctrl+B để bật/tắt tự chọn";
    autoBadgeEl.addEventListener("click", async () => {
      autoPick = !autoPick;
      await chrome.storage.local.set({ autoPick });
      syncBadge();
    });
    syncBadge();

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    Object.assign(closeBtn.style, {
      background: "transparent",
      border: "none",
      color: "#9ca3af",
      fontSize: "16px",
      cursor: "pointer"
    });
    closeBtn.addEventListener("click", () => {
      panelEl.style.display = "none";
    });

    rightHeader.append(autoBadgeEl, closeBtn);
    header.append(metaEl, rightHeader);

    previewEl = document.createElement("img");
    Object.assign(previewEl.style, {
      width: "100%",
      maxHeight: "120px",
      objectFit: "contain",
      borderRadius: "6px",
      background: "#030712",
      marginBottom: "6px",
      display: "none"
    });

    const row = document.createElement("div");
    Object.assign(row.style, { display: "flex", gap: "6px" });

    answerBoxEl = document.createElement("textarea");
    answerBoxEl.readOnly = true;
    answerBoxEl.rows = 2;
    Object.assign(answerBoxEl.style, {
      flex: "1",
      resize: "none",
      background: "#1f2937",
      color: "#ecfdf5",
      border: "1px solid #4b5563",
      borderRadius: "6px",
      padding: "7px 8px",
      fontSize: "13px",
      outline: "none"
    });

    copyBtnEl = document.createElement("button");
    copyBtnEl.type = "button";
    copyBtnEl.textContent = "Sao chép";
    Object.assign(copyBtnEl.style, {
      background: "#16a34a",
      color: "#fff",
      border: "none",
      borderRadius: "6px",
      padding: "0 10px",
      fontSize: "12px",
      fontWeight: "600",
      cursor: "pointer"
    });
    copyBtnEl.addEventListener("click", async () => {
      const val = answerBoxEl.value || "";
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
      } catch {
        answerBoxEl.select();
        document.execCommand("copy");
      }
      copyBtnEl.textContent = "Đã chép";
      setTimeout(() => (copyBtnEl.textContent = "Sao chép"), 1200);
    });

    row.append(answerBoxEl, copyBtnEl);
    panelEl.append(header, previewEl, row);
    document.documentElement.appendChild(panelEl);

    window.addEventListener("paste", async (ev) => {
      if (!enabled || panelEl.style.display === "none") return;
      const item = [...(ev.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
      if (!item) return;
      const blob = item.getAsFile();
      if (!blob) return;
      const base64 = await blobToBase64(blob);
      pendingImage = { base64, mimeType: blob.type || "image/png" };
      previewEl.src = URL.createObjectURL(blob);
      previewEl.style.display = "block";
      await sendImageToGemini(pendingImage);
    });
  }

  async function sendImageToGemini(img) {
    if (isLoading) return;
    isLoading = true;
    answerBoxEl.value = "...";
    metaEl.textContent = "Đang gửi ảnh...";
    try {
      const res = await chrome.runtime.sendMessage({
        type: "ASK_GEMINI_IMAGE",
        base64: img.base64,
        mimeType: img.mimeType
      });
      if (!res?.ok) {
        metaEl.textContent = "Lỗi";
        answerBoxEl.value = res?.error || "Không có phản hồi";
        return;
      }

      answerBoxEl.value = res.answer;

      if (autoPick) {
        const status = applyAnswerOnly(res.answer);
        metaEl.textContent = `${res.modelUsed} • ${status.reason}`;
      } else {
        metaEl.textContent = `Model: ${res.modelUsed}`;
      }
    } catch (err) {
      metaEl.textContent = "Lỗi";
      answerBoxEl.value = err?.message || String(err);
    } finally {
      isLoading = false;
    }
  }

  document.addEventListener(
    "keydown",
    async (e) => {
      if (!enabled) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;

      const key = e.key.toLowerCase();

      if (key === "b") {
        e.preventDefault();
        e.stopPropagation();
        autoPick = !autoPick;
        await chrome.storage.local.set({ autoPick });
        ensurePanel();
        panelEl.style.display = "block";
        syncBadge();
        metaEl.textContent = autoPick
          ? "Đã bật tự chọn (Ctrl+B)"
          : "Đã tắt tự chọn (Ctrl+B)";
        return;
      }

      if (key !== "q") return;

      e.preventDefault();
      e.stopPropagation();

      ensurePanel();
      panelEl.style.display = "block";

      const clipImg = await readClipboardImage();
      if (clipImg) {
        pendingImage = { base64: clipImg.base64, mimeType: clipImg.mimeType };
        previewEl.src = clipImg.dataUrl;
        previewEl.style.display = "block";
        await sendImageToGemini(pendingImage);
      } else {
        metaEl.textContent = "Chưa đọc được ảnh clipboard";
        answerBoxEl.value = "Click vào trang/panel rồi bấm Ctrl+V để dán ảnh vừa chụp.";
      }
    },
    true
  );
})();