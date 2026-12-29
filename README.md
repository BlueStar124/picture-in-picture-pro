# PiP Pro - Enhanced Picture-in-Picture & YouTube Ad Skipper

Extension Chrome (Manifest V3) kết hợp **Picture-in-Picture nâng cao (Document PiP)** và **tự động bỏ qua/tua nhanh quảng cáo YouTube**.

## Tính năng chính
- **Document Picture-in-Picture ổn định**: Đưa video ra cửa sổ nổi kèm thanh tua (seekbar), nút `-10s` / `+10s`, chỉnh âm lượng, chỉnh tốc độ (`0.75x` – `2x`), nút quay lại tab gốc và phím tắt (`Space`, `←`, `→`, `↑`, `↓`, `M`, `Esc`).
- **Tự động Fallback sang Native PiP**: Nếu trang web hoặc trình duyệt không hỗ trợ Document PiP, tự động chuyển sang Native PiP (có hỗ trợ nút tua & Skip Ad qua Media Session API).
- **Hỗ trợ video nhúng trong iframe**: Tự chọn frame có video phù hợp nhất. Video trong iframe luôn dùng Native PiP vì trình duyệt chỉ cho mở Document PiP từ trang chính.
- **Báo rõ khi không bật được PiP**: Hiện thông báo ngay trên trang.
- **Một cú bấm**: Bấm icon PiP Pro là bật/tắt ngay, không qua menu.
- **Tự bật khi chuyển tab, tự đóng khi quay lại**: Cần Chrome 134+; trình duyệt có thể hỏi xin phép ở lần đầu.
- **Khung tự bo theo video**: Cửa sổ PiP luôn đúng tỉ lệ video, kể cả khi kéo giãn hoặc đổi video, và tự cắt viền đen nằm sẵn trong hình. Riêng TikTok giữ một khung dọc 9:16 cố định.
- **Nhớ tốc độ phát**: Tốc độ chọn trong cửa sổ PiP được dùng lại cho các video sau mở trong PiP.
- **Đi theo video mới**: Lướt sang video khác trên trang dạng TikTok / Facebook thì cửa sổ PiP tự đổi theo.
- **Thông báo ở chỗ trống**: Chỗ video trên trang gốc hiện "Đang phát ở cửa sổ nổi", bấm vào để đưa video về.
- **Xem tiếp chỗ đang dở**: Lỡ lướt sang video khác trên Facebook, TikTok rồi quay lại thì không phải xem lại từ đầu.
- **Tự sang video kế**: Hết video trên TikTok, Reels, Shorts thì cửa sổ PiP tự chuyển video tiếp theo (tắt được trong Tuỳ chọn).
- **Giữ âm thanh qua các video**: Bật/tắt tiếng hoặc chỉnh âm lượng một lần, các video sau trong cửa sổ PiP giữ nguyên.
- **Lướt ngay trong cửa sổ nổi**: Trên trang dạng lướt như TikTok, Facebook, lăn chuột trong cửa sổ PiP để chuyển video; hoặc dùng nút ⏮ ⏭, phím `Page Up` / `Page Down`.
- **Về trang chủ YouTube không bị dừng**: Đang mở cửa sổ PiP mà bấm sang trang chủ, kênh hay tìm kiếm thì video vẫn chạy.
- **Phụ đề YouTube** hiện ngay trong cửa sổ PiP, kèm nút video tiếp theo.
- **Cài đặt**: Chuột phải vào icon PiP Pro → **Tuỳ chọn (Options)**.
- **Skip quảng cáo YouTube ngay cả khi đang PiP**:
  - Tự động bấm nút **Bỏ qua quảng cáo (Skip Ad)**.
  - Tự động **tắt tiếng + tua nhanh 16x** với quảng cáo không bỏ qua được, rồi khôi phục âm lượng & tốc độ gốc ngay khi hết quảng cáo.
  - Có nút **⏭ Bỏ qua QC** thủ công ngay trên cửa sổ PiP.
- **Phím tắt toàn cục**: Nhấn `Alt + P` để bật/tắt PiP nhanh.

## Cách cài đặt (30 giây)
1. Mở Chrome / Edge / Brave và truy cập `chrome://extensions/`
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `pip-pro-extension`.
4. Ghim **PiP Pro** lên thanh công cụ hoặc nhấn `Alt + P` khi đang xem video.
