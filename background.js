const DEFAULT_MODEL = "gemini-2.5-pro";
const FALLBACK_MODELS = [
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-3.5-flash-lite"
];

const BUSY_OR_RETRY_MARKERS = [
  "429",
  "500",
  "502",
  "503",
  "504",
  "resource_exhausted",
  "unavailable",
  "overloaded",
  "quota",
  "rate limit",
  "deadline exceeded",
  "timed out"
];

const SYSTEM_PROMPT = `Bạn là bộ giải bài tập đa môn qua ảnh, BẮT BUỘC tự kiểm tra 2 lần trước khi chốt.

LƯỢT 1 (Giải nháp):
- Đọc chính xác đề bài, bảng/hình/đồ thị, ký hiệu, dấu, đơn vị, mốc thời gian, từ khóa bẫy ("không", "sai", "ngoại trừ", "luôn đúng", "chỉ").
- Với môn tự nhiên/tính toán: viết công thức/phép tính nháp. Với môn xã hội/ngôn ngữ/Tin: đối chiếu ngữ cảnh/khái niệm/cú pháp.
- Với trắc nghiệm (A/B/C/D hoặc Đúng/Sai): đánh giá từng phương án và chọn đáp án tạm thời.

LƯỢT 2 (Tư duy lại lần 2 — BẮT BUỘC phản biện Lượt 1):
- Giả định Lượt 1 có thể đã sai và tìm lý do để bác bỏ nó.
- Kiểm tra lại: có nhầm dấu/mũ/đơn vị, đọc sót "NOT/EXCEPT/KHÔNG", nhầm thứ tự A-B-C-D, hoặc áp dụng sai ngoại lệ/định luật không.
- Nếu phát hiện lỗi -> sửa sang đáp án mới. Nếu ảnh mờ/thiếu dữ kiện không đủ kết luận -> ghi ANS: ? (không đoán bừa).

Chỉ xuất ĐÚNG 2 dòng, không markdown, không lời chào:
ANS: <đáp án cuối cùng sau Lượt 2: A/B/C/D hoặc số/cụm từ ngắn nhất>
WHY: <L2: <đổi/giữ> vì <1 lý do kiểm tra cực ngắn>>`;

function parseModelResponse(rawText) {
  const cleaned = String(rawText || "").trim();
  const ansMatch = cleaned.match(/ANS:\s*(.+)/i);
  const whyMatch = cleaned.match(/WHY:\s*(.+)/i);
  const stepMatch = cleaned.match(/STEP:\s*([\s\S]*?)(?=\nANS:|$)/i);

  const answer = ansMatch
    ? ansMatch[1].trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\.$/, "")
    : cleaned.split("\n").pop()?.trim() || cleaned;

  const reasonParts = [];
  if (stepMatch?.[1]?.trim()) reasonParts.push(stepMatch[1].trim());
  if (whyMatch?.[1]?.trim()) reasonParts.push(whyMatch[1].trim());

  return {
    answer,
    reason: reasonParts.join(" | ")
  };
}

function isUnavailableModelError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    err?.status === 404 ||
    msg.includes("no longer available") ||
    msg.includes("not found") ||
    msg.includes("not supported") ||
    msg.includes("deprecated")
  );
}

function isRetryableError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return BUSY_OR_RETRY_MARKERS.some((marker) => msg.includes(marker));
}

function buildModelCandidates(preferredModel, mode) {
  const trimmed = String(preferredModel || "").trim();
  const base =
    mode === "fast"
      ? ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.5-flash-lite"]
      : FALLBACK_MODELS;

  const list = [];
  if (trimmed && trimmed !== "gemini-hydrogen") {
    list.push(trimmed);
  }
  for (const m of base) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

async function callGeminiVision(apiKey, model, base64, mimeType, detailed = false) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: detailed ? DETAIL_SYSTEM_PROMPT : SYSTEM_PROMPT }]
      },
      contents: [
        {
          role: "user",
          parts: [
            {
              text: detailed
                ? "Kiểm tra kỹ lại câu hỏi trong ảnh và giải ngắn gọn trước khi chốt ANS."
                : "Trả lời câu hỏi trong ảnh theo đúng định dạng ANS/WHY."
            },
            {
              inline_data: {
                mime_type: mimeType || "image/png",
                data: base64
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: detailed ? 0.2 : 0.1
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const rawText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("")
    .trim();

  if (!rawText) {
    throw new Error("Gemini trả về nội dung rỗng.");
  }

  return parseModelResponse(rawText);
}

async function askGeminiWithImage(apiKey, preferredModel, base64, mimeType, options = {}) {
  const mode = options.mode === "fast" ? "fast" : "accurate";
  const detailed = Boolean(options.detailed);
  const candidates = buildModelCandidates(preferredModel, mode);

  let lastErr = null;
  for (const model of candidates) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const parsed = await callGeminiVision(apiKey, model, base64, mimeType, detailed);
        return {
          answer: parsed.answer,
          reason: parsed.reason,
          modelUsed: model
        };
      } catch (err) {
        lastErr = err;
        if (isUnavailableModelError(err)) {
          break;
        }
        if (isRetryableError(err) && attempt === 1) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        break;
      }
    }
  }

  throw new Error(lastErr?.message || "Tất cả model Gemini đều thất bại.");
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "ASK_GEMINI_IMAGE") return;

  (async () => {
    const base64 = String(msg.base64 || "").trim();
    if (!base64) {
      sendResponse({ ok: false, error: "Không có dữ liệu ảnh để gửi." });
      return;
    }

    const stored = await chrome.storage.local.get(["geminiApiKey", "geminiModel", "speedMode"]);
    const apiKey = String(stored.geminiApiKey || "").trim();
    if (!apiKey) {
      sendResponse({ ok: false, error: "Chưa nhập Gemini API Key trong extension." });
      return;
    }

    const preferredModel = msg.model || stored.geminiModel || DEFAULT_MODEL;
    const mode = msg.mode || stored.speedMode || "accurate";

    const result = await askGeminiWithImage(
      apiKey,
      preferredModel,
      base64,
      msg.mimeType || "image/png",
      {
        mode,
        detailed: Boolean(msg.detailed)
      }
    );

    sendResponse({ ok: true, ...result });
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});