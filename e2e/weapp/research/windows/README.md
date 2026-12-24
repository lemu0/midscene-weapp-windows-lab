# GitHub 托管 Windows 上的微信小程序视觉实验

在独立仓库的 Actions 里手动运行 WeChat Windows visual probe。工作流使用一次性的 `windows-2025`，没有定时或推送触发器。不要在日常开发机上运行安装脚本。只使用合成页面和访客 AppID，无真实账号、模型调用、支付或授权操作。

## 结果判读

| 证据 | 含义 |
| --- | --- |
| `electron.passed` | 普通 Electron 合成窗口的中文和金额输入、焦点及提交对照。与微信用例独立 |
| `wechat.entrance` | 入口窗口是否可截图、是否识别到访客文字。只保存布尔值和尺寸 |
| `wechat.setup` | 进入访客模式，使用 Windows 快捷键打开 IDE 设置，检查服务端口的标签、可见位置和开关状态 |
| `wechat.login`、`wechat.auto` | CLI 登录状态与自动化连接结果。即使返回代码 0，也检查 CLI 报告的错误 |
| `wechat.projectWindow` | 测试项目窗口是否存在。窗口存在不代表小程序已就绪 |
| `wechat.stage = verified` | Automator 连接和项目运行成功，并通过表单及弹窗检查 |
| `wechat.stage = guest-verified` | Automator 无法连接或读取页面，但实际渲染的小程序已在无 SDK 会话时通过视觉操作和回调检查。不能视作官方 Automator 接入成功 |
| `wechat.guestFrames.passed` | 访客路径逐步通过的检查。只要任一检查未完成，访客路线就不算通过 |

访客路径通过 Midscene Connect 获取实际模拟器外层窗口截图、发送鼠标与输入事件。页面先正序填写，再反序填写。只有两个输入框都按预期触发 focus、input、blur，表单提交的两个值也正确，测试页才会显示下一步标记。wx.showModal 必须分别产生确认和取消回调，遮罩下的背景触摸次数必须保持 0，关闭后点原位置才允许变为 1。识别只针对本测试页的颜色和几何特征，不代表任意业务页面或模型自主规划的通过率。

IDE 初始化可使用仅限托管 VM 的辅助功能标签和键盘快捷键。小程序交互不依赖 WXML 选择器、DOM 定位或 libnut。

官方 SDK 路径使用外层 CDP 鼠标和输入。独立访客实验使用外层 CDP 截图、Midscene Connect 和独占 Runner 的 Windows 鼠标及剪贴板粘贴合成文本，依赖交互式前台窗口。每次动作前检查进程、窗口尺寸、像素匹配和遮挡。普通 Electron 对照仍使用 CDP 发送鼠标和文本。访客实验的成功不能推断纯 CDP、锁屏或无图形环境下也可运行。
服务端口只在精确识别到标签和唯一关闭的对应开关后操作。若遇到需要用户确认的登录或授权界面，脚本不会批准或上传身份凭据。

## 隔离

Windows 安装包 2.02.2612010 及其 SHA-256 取自 [Microsoft WinGet 清单](https://github.com/microsoft/winget-pkgs/blob/master/manifests/t/Tencent/WeixinDevTools/2.02.2612010/Tencent.WeixinDevTools.installer.yaml)，另外检查 Authenticode 签名。Electron 调试端口只监听本机。实验完成后清理本次安装的 IDE 进程。

工作流只上传诊断 JSON 和独立 Electron 合成截图，保留 3 天。微信窗口截图、登录二维码、辅助功能原始文字和 CLI 原始输出不上传。

从本地项目根目录执行 `node e2e/weapp/research/windows/stage.mjs <新目录> --publish` 可按文件清单生成隔离仓库。不加 --publish 时生成运行时目录，使用独立 npm 锁文件。
