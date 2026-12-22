# colormix-solver

Tool Playwright tự pha màu trên trang Colormatching (https://colormixing.aoidevlab.workers.dev/match/), mục tiêu MATCH 100%.

## Dùng nhanh trên Windows (bản release)

1. Cài **Node.js 18+** từ https://nodejs.org (nếu máy chưa có).
2. Tải file `colormix-solver-vX.Y.Z.zip` ở mục **Releases**, rồi giải nén.
3. Nhấp đúp `setup.bat` (chỉ cần lần đầu: cài thư viện + Chromium).
4. Nhấp đúp `run.bat`, nhập mã màu (ví dụ `E8456B`) rồi Enter.

Hoặc chạy từ PowerShell trong thư mục đã giải nén: `.\run.bat E8456B --headless`

## Cài đặt thủ công (mọi hệ điều hành)

```powershell
npm run setup
```

## Cách dùng

```powershell
node index.js E8456B              # nhập mã màu (có hoặc không có dấu #)
node index.js                     # giải đề đang hiện trên trang
node index.js E8456B --headless   # chạy ẩn trình duyệt (tự đóng khi xong)
node index.js E8456B --close      # tự đóng trình duyệt khi xong
node index.js E8456B --url=https://aoicolormixing.com/match/
```

Khi chạy xong, cửa sổ trình duyệt **vẫn mở**; đóng cửa sổ đó để kết thúc tool. (Đóng cửa sổ dòng lệnh hoặc bấm Ctrl+C cũng sẽ đóng trình duyệt.)

Tool lưu ảnh màn hình vào `result.png`. Nếu kết quả không phải 100%, tool thoát với mã lỗi 2.

## Cách hoạt động

1. Bấm **Pick a color**, nhập mã HEX rồi bấm **Play this color**. Trang sẽ đổi bộ 9 màu sơn cho hợp với màu đó.
2. Đọc mã màu của 9 lọ sơn (`.jar[data-pi]` → `img.blob[data-k]`).
3. `solver.js` tính lại công thức trộn của game:
   `kênh = 0.82·exp(−Σ c·(−ln max(v,0.02)) / n) + 0.18·Σ c·v / n`.
   Game chỉ cho 100% khi mã HEX trộn ra trùng khít mã HEX đề bài.
   - Duyệt mọi tổ hợp tối đa 10 giọt.
   - Nếu chưa trúng, thử thêm 1 lần **Toss half**: nhỏ giọt → bỏ một nửa → nhỏ thêm (tính theo đơn vị nửa giọt).
   - Chọn công thức đạt 100% mà ít lần bấm nhất. Mỗi công thức được kiểm tra lại đúng theo thứ tự cộng số thực của game.
4. Bấm liên tiếp vào các lọ sơn (nhiều giọt bay cùng lúc), rồi khuấy bằng chuột với bước kéo dài để nhanh hơn. Game trộn tại **mũi dao**, nằm lệch lên trái so với con trỏ. Vì vậy tool dò vùng có sơn trên canvas rồi quét mũi dao phủ kín vùng đó cho tới khi nút sáng lên.
5. Bấm **Done!** và đọc % trên trang.

Màu quá rực (ví dụ `00FF00`) thì chính trang cũng báo là không pha trúng được. Khi đó tool pha ra màu gần nhất có thể.
