# Cài VibeChem và mở lần đầu

[English](first-launch.en.md) · [日本語](first-launch.ja.md) · Tiếng Việt

Bộ cài của VibeChem chưa được ký bằng chứng chỉ nhà phát triển trả phí, nên Windows và macOS sẽ cảnh báo ở lần mở đầu tiên. Các bước dưới đây giúp bạn vượt qua cảnh báo đó. Chỉ làm vậy với tệp bạn tải từ [trang phát hành của VibeChem](https://github.com/PengooNg/VibeChem/releases).

Bạn không cần cài Python, và VibeChem chạy được khi không có mạng.

## Tải tệp nào

| Máy của bạn | Tệp |
|---|---|
| Windows (64 bit, Intel hoặc AMD) | `VibeChem-<phiên bản>-win-x64.exe` |
| Mac dùng chip Apple (M1 trở lên) | `VibeChem-<phiên bản>-mac-arm64.dmg` |
| Mac dùng bộ xử lý Intel | `VibeChem-<phiên bản>-mac-x64.dmg` |
| Ubuntu hoặc Debian | `VibeChem-<phiên bản>-linux-amd64.deb` |
| Linux khác | `VibeChem-<phiên bản>-linux-x86_64.AppImage` |

Trên Mac, mở menu Apple > **About This Mac** (Giới thiệu về máy Mac này): máy sẽ ghi "Chip: Apple …" hoặc "Processor: … Intel …".

## Windows

1. Nhấp đúp vào tệp `.exe`. Nếu trình duyệt báo tệp này ít người tải, hãy chọn giữ lại tệp.
2. Một cửa sổ màu xanh hiện ra với dòng **Windows protected your PC** (Windows đã bảo vệ máy của bạn). Bấm **More info** (Thông tin thêm).
3. Bấm **Run anyway** (Vẫn chạy).
4. Bộ cài chạy mà không hỏi gì thêm, rồi tự mở VibeChem.

Những lần sau, mở VibeChem từ menu Start. Cảnh báo không hiện lại nữa.

## macOS

1. Nhấp đúp vào tệp `.dmg` rồi kéo **VibeChem** vào thư mục **Applications** (Ứng dụng).
2. Mở VibeChem từ Applications. macOS báo rằng không kiểm tra được ứng dụng. Đóng thông báo bằng **Done** (Xong) hoặc **Cancel** (Hủy). Đừng chuyển ứng dụng vào Thùng rác.
3. Mở **System Settings > Privacy & Security** (Cài đặt hệ thống > Quyền riêng tư & Bảo mật) và cuộn xuống mục **Security** (Bảo mật).
4. Cạnh dòng nói về VibeChem, bấm **Open Anyway** (Vẫn mở), rồi xác nhận bằng mật khẩu.
5. Bấm **Open** (Mở) ở thông báo cuối cùng.

Với macOS 14 trở xuống, bạn cũng có thể giữ phím Control và nhấp vào VibeChem trong Applications, chọn **Open**, rồi bấm **Open** lần nữa.

## Linux

**Ubuntu hoặc Debian (`.deb`).** Mở terminal tại thư mục chứa tệp vừa tải và chạy:

```bash
sudo apt install "./VibeChem-<phiên bản>-linux-amd64.deb"
```

Sau đó mở VibeChem từ menu ứng dụng.

**AppImage.** Cấp quyền chạy cho tệp rồi mở:

```bash
chmod +x "VibeChem-<phiên bản>-linux-x86_64.AppImage"
"./VibeChem-<phiên bản>-linux-x86_64.AppImage"
```

Nếu thông báo lỗi nhắc đến `libfuse.so.2`, hãy cài bằng `sudo apt install libfuse2` (trên Ubuntu 24.04 trở lên, tên gói là `libfuse2t64`). Nếu AppImage vẫn không mở được, hãy dùng gói `.deb`.

## Vậy là xong

Cửa sổ đầu tiên trông như dưới đây. Để bắt đầu, bấm **Dự án mới** (biểu tượng trang giấy ở góc trên bên trái) và chọn một thư mục trống.

![Cửa sổ đầu tiên của VibeChem: danh sách khối bên trái, vùng vẽ trống, dòng "Chưa mở dự án" phía trên](img/first-window.vi.png)

Tiếp theo, bấm **Nhập dữ liệu** trên thanh trên cùng và chọn tệp phổ của bạn; VibeChem hiện bản xem trước và gợi ý vai trò cho từng cột. Trên vùng vẽ trống, **Bắt đầu từ mẫu** tạo sẵn một quy trình (ví dụ NIR PLS với kiểm định chéo lồng nhau) quanh dữ liệu của bạn. Nếu bạn thích danh sách từng bước hơn vùng vẽ, chuyển chế độ xem ở phía trên từ **Canvas** sang **Hướng dẫn**.

Bạn có thể đổi ngôn ngữ ở biểu tượng bánh răng góc trên bên phải.
