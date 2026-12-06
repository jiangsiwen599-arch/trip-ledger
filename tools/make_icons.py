from PIL import Image, ImageDraw

SIZE = 81
NORMAL = (142, 142, 147, 255)      # #8E8E93 systemGray
ACTIVE = (0, 122, 255, 255)        # #007AFF systemBlue
PAPER = (255, 255, 255, 255)
W = 5


def canvas():
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def icon_ledger(color, path):
    img, d = canvas()
    d.rounded_rectangle((19, 11, 62, 70), radius=9, outline=color, width=W)
    for y in (26, 37, 48, 59):
        x2 = 43 if y == 59 else 51
        d.line([(30, y), (x2, y)], fill=color, width=W - 1)
    img.save(path)


def icon_report(color, path):
    img, d = canvas()
    # 后一张纸
    d.rounded_rectangle((27, 11, 64, 58), radius=7, outline=color, width=W)
    # 前一张纸（白底遮住重叠部分）
    d.rounded_rectangle((16, 22, 53, 70), radius=7, fill=PAPER, outline=color, width=W)
    d.line([(25, 37), (44, 37)], fill=color, width=W - 1)
    d.line([(25, 48), (44, 48)], fill=color, width=W - 1)
    d.line([(25, 59), (37, 59)], fill=color, width=W - 1)
    img.save(path)


def icon_me(color, path):
    img, d = canvas()
    d.ellipse((29, 12, 53, 36), outline=color, width=W)
    d.arc((16, 42, 66, 92), start=200, end=340, fill=color, width=W)
    img.save(path)


if __name__ == "__main__":
    icon_ledger(NORMAL, "assets/tab-ledger.png")
    icon_ledger(ACTIVE, "assets/tab-ledger-on.png")
    icon_report(NORMAL, "assets/tab-report.png")
    icon_report(ACTIVE, "assets/tab-report-on.png")
    icon_me(NORMAL, "assets/tab-me.png")
    icon_me(ACTIVE, "assets/tab-me-on.png")
    print("icons written")
