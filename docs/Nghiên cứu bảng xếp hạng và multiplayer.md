# Cache Lăn: nghiên cứu bảng xếp hạng và multiplayer

_Ghi chú ngày 10/12/2026, Đội Core Service. Trạng thái: đề xuất, chưa sửa code._

## Tóm tắt

- **Làm trước:** bảng xếp hạng (khoảng 1–2 ngày công), dựng sao cho sau này lên multiplayer không phải làm lại.
- **Để sau:** multiplayer là việc lớn hơn nhiều (vài tuần), cần tách phần mô phỏng game khỏi phần vẽ trước.
- **Thứ tự đề xuất:**
  1. Thêm seed cố định cho thành phố, vì cả hai hướng đều cần.
  2. Làm bảng xếp hạng bằng Supabase, kèm kiểm tra điểm hợp lý.
  3. Multiplayer, nếu team quyết làm.

## 1. Bảng xếp hạng

### Lưu điểm ở đâu

Trang `cache-lan.onrender.com` hiện chỉ là trang tĩnh nên không lưu được điểm chung. Cần thêm một chỗ lưu.

| Lựa chọn | Ưu điểm | Điểm cần lưu ý |
|---|---|---|
| **Supabase (đề xuất)** | Game gọi thẳng từ trình duyệt, không cần dựng server. Có Postgres, API sẵn, và hàm phía server để kiểm tra điểm trước khi lưu. | Gói miễn phí tạm dừng project nếu ít hoạt động trong 7 ngày. Dữ liệu và cấu hình vẫn được giữ, bật lại từ dashboard. |
| Web service trên gói miễn phí của Render | Cùng chỗ với trang hiện tại. | Tự tắt sau 15 phút không có truy cập, mất khoảng 1 phút để bật lại: người đầu tiên gửi điểm phải chờ. Postgres miễn phí hết hạn sau 30 ngày. |
| Kho dữ liệu của artifact claude.ai | Không phải dựng gì thêm. | Chỉ dùng được với người đăng nhập claude.ai. Sinh viên chơi trên trang Render nên không dùng được. |

### Cách chơi cho có tính cạnh tranh

- **Danh tính:** chỉ cần biệt danh (tối đa khoảng 16 ký tự, có lọc từ xấu). Không hỏi số điện thoại hay mã sinh viên. Máy được nhớ qua một mã lưu trên trình duyệt.
- **Các bảng:**
  - "Hôm nay" (ngày sự kiện) và "Mọi lúc".
  - Mỗi người chỉ hiện điểm cao nhất.
- **Màn kết thúc:** hiện thứ hạng của bạn (ví dụ "#7/23"), kèm 2 người ngay trên và ngay dưới để thấy mình suýt vượt ai.
- **Màn chính:** thêm một liên kết "Bảng xếp hạng".
- **Công bằng:**
  - Cho mọi người cùng một "thành phố của ngày" (bản đồ cố định). Hiện mỗi ván sinh bản đồ ngẫu nhiên, nên điểm chênh nhau một phần do may mắn.
  - Để làm được, phải thay bộ ngẫu nhiên khi dựng thành phố bằng bộ có seed cố định. Việc này vừa phải và cần kiểm tra lại kỹ để không ảnh hưởng game chính.
  - Sau này multiplayer cũng cần đúng phần này.

### Dữ liệu một lượt chơi (gợi ý)

`id`, `player_id`, `nickname`, `size_m` (kích thước cuối), `rank` (D/C/B/A/S), `eaten_count`, `duration_s`, `swallowed` (bị nuốt hay không), `seed`, `game_version`, `created_at`.

### Chống gian lận

Game chạy hoàn toàn trên máy người chơi, ai biết mở devtools đều sửa được điểm. Có 3 mức:

1. **Kiểm tra hợp lý** (đủ cho sự kiện): server từ chối:
   - điểm vượt mức có thể đạt được,
   - ván ngắn bất thường,
   - phiên bản game cũ;

   và giới hạn số lần gửi điểm mỗi máy.
2. **Vé bắt đầu ván:** server cấp vé lúc bắt đầu chơi. Gửi điểm sớm hơn độ dài ván thì loại.
3. **Chơi lại để xác minh:** ghi lại thao tác cùng seed, server chạy lại ván để kiểm tra. Cần tách phần mô phỏng khỏi phần vẽ, đúng phần việc của multiplayer nên để sau.

### Ảnh hưởng tới quà

- Cho chơi nhiều lần thì người chơi sẽ quen tay hơn. Khi đó ước tính hiện tại (10–19 người nhận quà với mốc A 25 m / S 35 m) sẽ không còn đúng.
- Đề xuất:
  - Giữ quà dựa trên lượt chơi có người trông ở booth.
  - Bảng xếp hạng để vui.
  - Nếu muốn thêm giải top 3 thì xác minh tại chỗ, và chạy lại mô phỏng tỉ lệ.

## 2. Multiplayer (để sau)

- **Phải tách code trước:** logic game (thành phố, bóng, ăn, AI) đang nằm chung một file với phần vẽ three.js. Muốn có multiplayer thì phải tách phần mô phỏng ra để chạy được trên server bằng Node.
- **Mô hình:**
  - Phòng 4 người thay cho 4 bot hiện tại; thiếu người thì bot vào thay.
  - Server quyết định ai ăn gì.
  - Máy người chơi tự dựng thành phố từ cùng seed, nên server chỉ cần gửi vị trí bóng và danh sách đồ bị ăn hoặc mọc lại.
  - Máy người chơi tự dự đoán chuyển động bóng của mình, và làm mượt chuyển động bóng của người khác.
- **Phần khó nhất:** xe và người đi bộ đang di chuyển ngẫu nhiên, nên server cũng phải điều khiển chúng để việc ăn khớp nhau giữa các máy.
- **Công cụ:** Colyseus, framework Node.js mã nguồn mở (MIT) để làm server game có quyền quyết định cuối. Có sẵn phòng chơi, ghép trận, đồng bộ trạng thái theo thời gian thực qua WebSocket.
- **Hosting:**
  - Server phải chạy liên tục, nên cần gói trả phí. Gói miễn phí của Render tính cả tin nhắn WebSocket vào việc tắt sau 15 phút.
  - Nên đặt server ở Singapore cho gần người chơi Việt Nam.
- **Wi-Fi sự kiện:** cần thử với khoảng 20 điện thoại cùng lúc.
- **Khối lượng:** vài tuần.

## Cần team chốt

- [ ] Dùng Supabase hay một server riêng?
- [ ] Những bảng nào: "Hôm nay", "Mọi lúc", "Thành phố của ngày"?
- [ ] Bảng xếp hạng có ảnh hưởng tới quà không?
- [ ] Hạn chót là khi nào?
- [ ] Có làm multiplayer không, và khi nào?

## Nguồn

- [Render: Deploy for Free (giới hạn gói miễn phí)](https://render.com/docs/free)
- [Render changelog: Postgres miễn phí hết hạn sau 30 ngày](https://render.com/changelog/free-postgresql-instances-now-expire-after-30-days-previously-90)
- [Supabase: Project Pausing](https://supabase.com/docs/guides/platform/pausing)
- [Supabase: Do projects pause when they're inactive?](https://supabase.com/kb/faqs/platform/free-project-pausing)
- [Colyseus documentation](https://docs.colyseus.io/)
