Extension Chrome (Manifest V3) hỗ trợ chụp ảnh màn hình vào clipboard rồi gửi nhanh tới Gemini Vision API để đọc đề, tự phản biện 2 lượt, hiển thị kết quả trên panel nổi và tùy chọn tự chọn đáp án A–D trên trang[cite: 1, 4, 5].

---

## 1. Cấu trúc mã nguồn

| File | Vai trò chính |
| :--- | :--- |
| `manifest.json` | Khai báo Manifest V3, quyền `storage` / `activeTab`, `host_permissions` cho `generativelanguage.googleapis.com`, popup, service worker và content script chạy ở `document_idle` trên `<all_urls>`[cite: 1]. |
| `popup.html` & `popup.js` | Giao diện cấu hình bật/tắt (`enabled`), nhập/ẩn/hiện/lưu Gemini API Key (`geminiApiKey`) và model (`geminiModel`, mặc định hiển thị `gemini-hydrogen`) vào `chrome.storage.local`[cite: 2, 3]. |
| `background.js` | Service worker xử lý message `ASK_GEMINI_IMAGE`, gọi REST API `v1beta/models/{model}:generateContent`, áp dụng prompt kiểm tra 2 lượt, parse `ANS:`/`WHY:`/`STEP:` và fallback/retry model[cite: 4]. |
| `content.js` | Lắng nghe phím `Ctrl+Q` / `Ctrl+B` (hoặc `Cmd`), đọc ảnh từ clipboard / `paste`, dựng panel nổi `#__gsa_panel`, gửi ảnh sang `background.js` và tùy chọn tự click thẻ đáp án A–D[cite: 5]. |

---

## 2. Kiến trúc & Luồng hoạt động chi tiết

### 2.1. Đồng bộ trạng thái & cấu hình
* `popup.js` đọc và ghi `enabled`, `geminiApiKey`, `geminiModel` vào `chrome.storage.local`[cite: 3].
* `content.js` đọc `enabled` và `autoPick` lúc khởi tạo, đồng thời đăng ký `chrome.storage.onChanged` (với `area === "local"`) để ẩn panel ngay khi tắt `enabled` hoặc cập nhật badge `Ctrl+B: ON/OFF`[cite: 5].
* `background.js` đọc `geminiApiKey`, `geminiModel`, `speedMode` từ `chrome.storage.local` mỗi khi nhận `ASK_GEMINI_IMAGE` (ưu tiên giá trị gửi kèm trong message nếu có)[cite: 4].

### 2.2. Kích hoạt phím tắt & thu nhận ảnh (`content.js`)
* Khi `enabled === true`, listener `keydown` (capture phase) chặn các tổ hợp `Ctrl`/`Cmd` + phím (bỏ qua nếu kèm `Alt` hoặc `Shift`)[cite: 5]:
  * **`Ctrl+B` / `Cmd+B`**: Đảo trạng thái `autoPick`, lưu `chrome.storage.local`, mở panel `#__gsa_panel` và cập nhật badge[cite: 5].
  * **`Ctrl+Q` / `Cmd+Q`**: Mở panel `#__gsa_panel`, gọi `readClipboardImage()` qua `navigator.clipboard.read()` để tìm item có MIME `image/*`, chuyển sang base64 và gọi `sendImageToGemini()`[cite: 5].
  * **Fallback dán ảnh (`paste`)**: Nếu `Ctrl+Q` không đọc được ảnh từ clipboard, panel hướng dẫn click vào trang/panel rồi `Ctrl+V`; listener `paste` (chỉ khi `enabled && panel đang hiển thị`) đọc `ev.clipboardData.items` kiểu `image/*`, cập nhật ảnh xem trước và gửi đi[cite: 5].

### 2.3. Gọi Gemini Vision & cơ chế chịu lỗi (`background.js`)
1. **Kiểm tra đầu vào**: Từ chối nếu thiếu `base64` hoặc thiếu `geminiApiKey`[cite: 4].
2. **Xây dựng danh sách model ứng viên (`buildModelCandidates`)**:
   * Lọc bỏ `"gemini-hydrogen"` nếu người dùng đang để giá trị mặc định của popup[cite: 3, 4].
   * Ghép `preferredModel` (nếu có) lên đầu, sau đó bổ sung danh sách dự phòng theo `mode` (`"fast"` ưu tiên `gemini-2.5-flash`; mặc định `"accurate"` dùng `FALLBACK_MODELS`: `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-3.5-flash-lite`)[cite: 4].
3. **Prompt kiểm tra 2 lượt (`SYSTEM_PROMPT`)**:
   * **Lượt 1**: Đọc đề, bảng/hình/đồ thị, từ khóa bẫy, nháp lời giải/đáp án tạm[cite: 4].
   * **Lượt 2**: Phản biện Lượt 1, kiểm tra dấu/đơn vị/từ phủ định/ngoại lệ; thiếu dữ kiện thì `ANS: ?`[cite: 4].
   * Yêu cầu xuất 2 dòng `ANS:` và `WHY:` với `temperature` thấp (`0.1` cho chế độ chuẩn, `0.2` nếu `detailed: true`)[cite: 4].
4. **Retry & Fallback**:
   * Mỗi model thử tối đa **2 lần**[cite: 4].
   * Gặp lỗi model không khả dụng (`isUnavailableModelError`: HTTP `404`, `not found`, `not supported`, `deprecated`, `no longer available`) → chuyển ngay sang model kế tiếp[cite: 4].
   * Gặp lỗi tạm thời (`isRetryableError`: `429`, `500`, `502`, `503`, `504`, `resource_exhausted`, `unavailable`, `overloaded`, `quota`, `rate limit`, `deadline exceeded`, `timed out`) ở lần 1 → chờ `1500ms` rồi thử lại lần 2[cite: 4].
5. **Parse kết quả (`parseModelResponse`)**: Tách `ANS:`, `WHY:` và `STEP:` (nếu có), gộp phần giải thích vào `reason` và trả `{ ok: true, answer, reason, modelUsed }`[cite: 4].

### 2.4. Hiển thị & tự chọn đáp án (`content.js`)
* Khóa chống gửi trùng bằng cờ `isLoading`[cite: 5].
* Hiển thị `res.answer` trong `textarea` (có nút **Sao chép** với fallback `execCommand("copy")`)[cite: 5].
* Nếu `autoPick === true`, gọi `applyAnswerOnly(res.answer)`:
  * Quét các phần tử hiển thị trong `main` / `[role="main"]` / `body` (bỏ qua `#__gsa_panel`, kích thước chiều cao `42–150px`, chiều rộng `>= 220px`, nội dung bắt đầu bằng chữ cái `A–D`), khử trùng lặp theo chữ cái (ưu tiên phần tử có `innerText` ngắn nhất)[cite: 5].
  * Khớp theo chữ cái `A–D` (`normalizeLetter`), nếu không ra thì khớp chuỗi con trong `innerText`[cite: 5].
  * Click vào nút/radio/link gần nhất, vẽ viền `outline: 2px solid #16a34a` và cập nhật trạng thái trên `metaEl` (không tự bấm Next)[cite: 5].

---

## 3. Lưu ý kỹ thuật & điểm cần rà soát khi bảo trì

* **`DETAIL_SYSTEM_PROMPT` chưa được định nghĩa trong `background.js`**: Nhánh `detailed ? DETAIL_SYSTEM_PROMPT : SYSTEM_PROMPT` trong `callGeminiVision` sẽ tham chiếu biến chưa khai báo nếu `msg.detailed` được truyền `true`[cite: 4].
* **Giá trị model mặc định không đồng bộ**: `popup.html`/`popup.js` dùng `gemini-hydrogen` (bị `buildModelCandidates` loại bỏ), trong khi `background.js` dùng `gemini-2.5-pro` làm `DEFAULT_MODEL`[cite: 2, 3, 4].
* **Giới hạn của `findOptionCards()`**: Heuristic dựa trên kích thước thẻ và tiền tố `A–D` chỉ phù hợp với các giao diện trắc nghiệm dạng thẻ ngang; các layout bảng, danh sách dọc nhỏ hoặc đáp án tiếng Anh/ký hiệu đặc biệt có thể không khớp[cite: 5].
* **Bảo mật API Key**: Key được lưu ở `chrome.storage.local` và gửi trực tiếp qua query string `?key=...` tới Gemini API[cite: 1, 3, 4].