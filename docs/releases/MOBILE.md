# 移动端适配试验

当前项目使用 MyGo v0.5.5，尚未具备可发布的 Android 或 iOS 支持。上游 [移动端说明](https://github.com/egoist/mygo/blob/main/docs/mobile/README.md) 对应更新的框架版本，不能直接套用于项目当前版本。

隔离副本升级至 MyGo v0.11.1、Go 1.27.4 后，macOS Intel 上 `go test ./...` 通过；v0.11.1 要求至少 Go 1.27.3，现有 CI 的 1.27.1 也必须随之更新。此测试不证明移动端可运行，也未覆盖所有桌面平台。

尝试 `go tool mygo build -platform android/arm64` 和 `go tool mygo build -platform ios/simulator` 时，分别因缺少 Android SDK 和完整 Xcode/iOS SDK 停止；关闭 CGO 也无法编译移动宿主。没有生成、安装或运行 APK、AAB 或 iOS 应用。

## 实验性手动构建

`.github/workflows/mobile-experimental.yml` 仅支持手动触发，可选择 Android、iOS 或两者，分别尝试构建已签名的 Android arm64 APK/AAB 和 iOS App Store IPA。它只上传保留 7 天的 Actions artifact，不发布到商店或 GitHub Release。Android 的临时分支触发构建已生成 APK/AAB 并通过签名检查；iOS 构建和设备运行尚未验证。构建成功不代表应用能够启动或使用，不应作为正式发行包。GitHub 的手动触发入口需要该工作流存在于默认分支。

工作流在 runner 的临时工作副本执行 `go get github.com/egoist/mygo@v0.11.1` 和 `go mod tidy`，使用 Go 1.27.4；不会提交或修改仓库中的 `src/go.mod`、`src/go.sum`。依赖升级后的解析结果可能随间接依赖变化，应审查运行日志。`src/mygo.config.ts` 中的移动签名配置只在对应环境变量存在时启用。

在仓库 Actions secrets 中配置以下值，缺失任一项会使对应任务明确失败，不会退回 Android debug key：

- `ANDROID_KEYSTORE_BASE64`：既有独立 Android 签名 keystore 文件的 base64 内容。
- `ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_ALIAS`：该 keystore 的密码、私钥密码和 alias；即使两个密码相同也都要设置。
- `IOS_CERTIFICATE_BASE64`：包含私钥的 Apple Distribution `.p12` 文件的 base64 内容。
- `IOS_CERTIFICATE_PASSWORD`：该 `.p12` 的导出密码。
- `IOS_PROVISIONING_PROFILE_BASE64`：匹配 `dev.tangentry.desktop`、团队、证书及 App Store 分发方式的 `.mobileprovision` 的 base64 内容。
- `IOS_TEAM_ID`：Apple Developer Team ID。

Android 使用现有 keystore，APK 由 `apksigner` 检查，AAB 由 `jarsigner` 检查；iOS 使用临时 keychain 导入身份，并检查 IPA 内 app 的签名与内嵌 profile。这些检查不能证明商店接受产物，且没有设备运行验证。App Store profile 不能直接用于普通设备侧载；TestFlight 还需要另行上传和审核。

上游 v0.11.1 的 Android WebView 支持将自定义 scheme 映射到 `https://<scheme>.localhost` 并转发给 Go；这可能为迁移提供更安全的方向，但本应用目前使用实际的 loopback HTTP 服务，需先验证 API、流式响应及同源行为。上游 iOS 仅对设备调试构建自动设置 `NSAllowsLocalNetworking`；发布模式与当前 IP 地址的 ATS 行为仍需验证。本试验未全局放开明文网络。

## 尚需解决

1. 应用 WebView 目前连接动态 `http://127.0.0.1` 服务。Android 9 及以后默认限制明文流量，MyGo v0.11.1 的配置未暴露可验证的仅 loopback 例外；iOS ATS 在不同构建模式下也需实机验证。应采用框架支持的安全方案，不能为所有外部域名宽泛开放明文流量。
2. 适配移动生命周期、后台任务、文件选择、权限和触摸布局。菜单、托盘、Dock、全局快捷键及桌面更新器不能假定在手机上可用。
3. 视频处理与转录依赖的外部进程及运行时需要移动端实现；平台登录、WebView、音视频播放与平台网络访问需要设备测试。
4. Android 需要 SDK、NDK、JDK 和稳定保管的应用签名密钥；iOS 需要完整 Xcode、iOS SDK、Apple 签发的开发或分发身份及匹配的 provisioning profile。模拟器成功也不能替代真机验证。
5. 在独立分支升级框架后，运行桌面全量测试及各平台构建，并分别完成 Android 模拟器/真机和 iOS 模拟器/真机的启动、发现、阅读、播放和数据持久化检查，再发布移动安装包。
