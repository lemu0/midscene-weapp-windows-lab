# Windows Runner 视觉实验

工作流位于 `.github/workflows/weapp-windows.yml`，仅允许手动触发，使用 GitHub 托管的 `windows-2025`。不需要提供 AppID、GitHub 之外的凭据或模型 API。第一次验证只尝试访客项目。代码用像素颜色识别校准元素，尚未使用 AI 模型。

| 标记 | 验证范围 |
| --- | --- |
| electron.passed | 隐藏的普通 Electron 窗口能否通过 Connect 完成截图、焦点、中文录入和提交 |
| wechat.renderers | 微信 IDE 是否启动并暴露可连接的页面目标 |
| wechat.login / auto | 官方 CLI 是否可用，登录态和自动化接口能否支持访客项目 |
| wechat.guestForm | 如果 SDK 无法连接而测试窗口存在，检查能否从窗口截图完成一次表单输入与提交 |
| wechat.passed | SDK 连通，且小程序正反序输入、表单回调、弹窗确认与取消、背景拦截及阳性对照全部通过 |

只有最后一项为 true 时，完整微信测试才通过。单个 Electron 对照失败不会阻止尝试微信 IDE。未能进入小程序时，主任务按失败退出。诊断文件只写固定字段和独立 Electron 对照的合成截图，保留三天。微信截图和 CLI 原始输出不上传，不自动接受登录或权限请求。

Windows 安装包版本和散列来自 [Microsoft WinGet](https://github.com/microsoft/winget-pkgs/blob/master/manifests/t/Tencent/WeixinDevTools/2.02.2612010/Tencent.WeixinDevTools.installer.yaml)。仅限一次性托管虚拟机，工作流会关闭其自行安装的 IDE 实例。不要将安装脚本指向日常桌面。

使用 `node e2e/weapp/research/windows/stage.mjs <新目录> --publish` 可按文件清单生成隔离测试仓库内容。省略 --publish 时生成运行时目录，依赖由独立 npm 锁文件指定。输入操作不调用元素选择器或系统鼠标。
