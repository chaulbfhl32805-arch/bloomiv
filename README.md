# Bloomi

Ứng dụng hỗ trợ tự học cho học sinh Việt Nam (chọn việc ưu tiên mỗi ngày, Smart Pomodoro, chuỗi ngày học, vườn lúa 7 giai đoạn theo mùa/thời tiết, phân tích học tập, mức độ trì hoãn) tích hợp Trợ lý học tập BLOOMI AI.

## Cấu trúc thư mục

- `index.html`: Giao diện chính Bloomi tự chạy độc lập (Supabase Auth/PostgreSQL, màn hình đăng nhập mới, Pomodoro, Vườn lúa, Phân tích học tập, Quản trị viên, và Trợ lý Gemini AI gọi trực tiếp từ trình duyệt bằng model `gemini-3.5-flash-lite`).
- `src/streak.js`: Chuỗi ngày học theo múi giờ `Asia/Ho_Chi_Minh`, lịch học tháng, 6 mốc thành tích và hợp nhất đa thiết bị.
- `src/garden.js`: 4 mùa, 5 trạng thái thời tiết trang trí, bộ sưu tập 6 giống lúa theo độ hiếm và hộp thoại thu hoạch.
- `src/knowledge-base.js`: Kho kiến thức chuẩn đã kiểm duyệt kèm 7 trường siêu dữ liệu nguồn.
- `src/learning-ai.js`: Lớp kiểm soát phạm vi học tập, chống chèn lệnh, truy xuất tài liệu và kiểm duyệt trích dẫn đầu ra.
- `src/arena-questions.js`: Ngân hàng 144 câu hỏi học thuật đã kiểm chứng (9 môn × 4 mức độ) kèm giải thích và nguồn tham chiếu.
- `src/arena.js`: Đấu trường tri thức (PvP 1v1 phòng riêng, Ghép trận nhanh, Đấu với AI, báo cáo học tập & chế độ ôn lại).
- `src/voice-input.js`: Nhập nhiệm vụ nhanh bằng giọng nói tiếng Việt (Web Speech API `vi-VN`), tự tách tên việc, môn học, số phút và hạn ngày.
- `sql/arena_setup.sql`: Script SQL tạo bảng, RLS chống gian lận, RPC máy chủ và nạp 144 câu hỏi lên Supabase.
- `tests/`: Bộ kiểm thử tự động (`node --test tests/`).

## Cấu hình Supabase (`yqmdkpqrgzchsiigcpal`)

Dự án đã có sẵn bảng `public.bloomi_data` (`user_id`, `data`, `updated_at`). Để bật thêm **bảng Quản trị viên đọc toàn bộ học sinh**, **theo dõi lượt truy cập (`bloomi_visits`)** và **lưu Gemini API Key dùng chung (`bloomi_meta`)**, hãy mở **Supabase Dashboard → SQL Editor** và chạy đoạn SQL mẫu có sẵn trong trang Quản trị viên (`#admin`) hoặc Hồ sơ học tập.

### Bật Đăng nhập Google (tùy chọn)
1. Vào **Supabase Dashboard → Authentication → Providers → Google** và bật lên với Client ID / Secret từ Google Cloud Console.
2. Trong **Authentication → URL Configuration**, thêm `https://chaulbfhl32805-arch.github.io/bloomiv/` vào **Redirect URLs**.

### Bật Trợ lý Gemini AI mặc định cho tất cả mọi người
1. Chạy SQL tạo bảng `public.bloomi_meta`.
2. Mở trang Quản trị viên (`#admin`) → mục **Trợ lý AI (Gemini API Key)** → dán Gemini API Key (`AQ...` hoặc `AIza...` từ [Google AI Studio](https://aistudio.google.com/apikey)) → bấm **Lưu API Key**.
3. *(Khuyến nghị bảo mật)* Trong **Google Cloud Console**, giới hạn **HTTP referrers** của Gemini API key chỉ cho phép `https://chaulbfhl32805-arch.github.io/*`.

### Bật Đấu trường tri thức trực tuyến (`#arena`)
1. Chế độ **Đấu với AI (luyện tập trên máy)** hoạt động ngay mà không cần cấu hình thêm.
2. Để bật **PvP 1v1 phòng riêng**, **Ghép trận nhanh**, **chấm điểm máy chủ** và **Bảng xếp hạng tuần**, mở **Supabase Dashboard → SQL Editor** → dán toàn bộ nội dung file `sql/arena_setup.sql` (hoặc bấm nút **Sao chép SQL kích hoạt Đấu trường trực tuyến** ngay tại trang `#arena`) → bấm **Run**.

## Kiểm thử

```bash
node --test tests/
```
