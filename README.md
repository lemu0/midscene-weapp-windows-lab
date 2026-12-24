# 微信小程序视觉 E2E · Windows Runner

GitHub 托管的 Windows Server 2025 在两次独立作业中跑通了微信开发者工具访客项目。使用同一提交 [97b3e9e](https://github.com/lemu0/midscene-weapp-windows-lab/commit/97b3e9e758ee8ebebc3984a8ebf64d380749e4fe)，两次运行都从初始虚拟机开始安装工具。

| 运行 | 从启动到更新完成 | 结果 |
| --- | ---: | --- |
| [#12](https://github.com/lemu0/midscene-weapp-windows-lab/actions/runs/51584920932) | 3 分 11 秒 | 5 项全部通过 |
| [#13](https://github.com/lemu0/midscene-weapp-windows-lab/actions/runs/51585542124) | 2 分 50 秒 | 5 项全部通过 |

在 [Actions](https://github.com/lemu0/midscene-weapp-windows-lab/actions/workflows/weapp-windows.yml) 里手动运行。使用 GitHub 托管的交互式 Windows 桌面，不配置微信账号、真实 AppID 或 AI 密钥。不要在个人桌面运行安装或输入脚本。

## 验证了什么

- 两次表单提交分别以名称、金额优先。页面核验聚焦、输入和失焦顺序及实际提交值。
- 两次真实 wx.showModal 分别触发确定和取消，均检查底层未被触发。
- 关闭后点击原背景位置，确认底层计数变为 1。

官方 CLI 拒绝了 touristappid 的自动化连接，但开发者工具仍渲染了项目。两次成功均为 guest-verified。Midscene Connect 通过 Electron CDP 截图，脚本按视觉标记定位，再对齐 Windows 客户区，发送系统鼠标和剪贴板粘贴。窗口截图为 404×655，检测到 26 像素垂直偏移。若 IDE 版本改变，允许访客渲染的行为可能变化。

当前验证不涵盖无图形会话、官方 Automator 接入、AI 自主规划、真实账号或支付。启动流程、诊断文件和限制见[实验说明](e2e/weapp/research/windows/README.md)。
