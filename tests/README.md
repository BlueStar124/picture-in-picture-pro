# Bộ test PiP Pro

Cần Node.js 18+ và Chromium của Playwright (Chrome bản thường không cho nạp extension bằng dòng lệnh).

## Cài một lần

```
cd tests
npm install
npx playwright-core install chromium
```

## Chạy

| Lệnh | Việc |
|---|---|
| `npm test` | Toàn bộ test trên trang giả lập, không cần mạng |
| `node run.js youtube` | Chỉ các test có chữ "youtube" trong tên |
| `node run.js --repeat=3` | Chạy lặp lại để tìm lỗi chập chờn |
| `npm run live` | Kiểm tra nhanh trên TikTok và YouTube thật |

Cửa sổ trình duyệt sẽ tự bật lên: **đừng chạm vào** cho tới khi chạy xong, lăn hay bấm chuột vào đó sẽ làm sai kết quả.

Biến môi trường tuỳ chọn: `CHROME_PATH` (đường dẫn Chromium khác), `PLAYWRIGHT_CORE` (đường dẫn thư viện), `EXTENSION_DIR` (test một bản khác của extension).

## Chưa kiểm được

Facebook khi đã đăng nhập, phụ đề YouTube thật, và việc YouTube có nhận cú bấm nút Skip hay không.
