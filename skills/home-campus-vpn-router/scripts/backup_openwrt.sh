#!/bin/sh
# OpenWrt 改前安全备份脚本（BusyBox 兼容）
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY="

TS=$(date +%Y%m%d_%H%M%S 2>/dev/null || echo "now")
OUT="/tmp/openwrt-backup-${TS}.tar.gz"

echo "开始创建配置备份: ${OUT}"

if command -v sysupgrade >/dev/null 2>&1; then
    if sysupgrade -b "${OUT}" >/dev/null 2>&1 && [ -s "${OUT}" ]; then
        echo "[PASS] 已使用 sysupgrade 生成完整备份: ${OUT}"
        ls -lh "${OUT}"
        echo "如需还原，可执行: sysupgrade -r ${OUT} && reboot"
        echo "建议顺手用 scp 或 LuCI 网页把备份拷贝一份到电脑桌面留底。"
        exit 0
    fi
fi

if tar -czf "${OUT}" /etc/config 2>/dev/null && [ -s "${OUT}" ]; then
    echo "[PASS] 已打包 /etc/config 备份至: ${OUT}"
    ls -lh "${OUT}"
    echo "如需还原，可执行: tar -xzf ${OUT} -C / && reboot"
    exit 0
fi

echo "[FAIL] 备份创建失败，请检查 /tmp 剩余空间后在 LuCI「系统 → 备份与升级」手动下载备份。"
exit 1
