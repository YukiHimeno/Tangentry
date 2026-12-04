# 发布签名

签名材料保存在构建者的私有存储，不提交到仓库。自签证书能够校验文件完整性，但不会自动获得操作系统信任；它不等同于 Apple Developer ID 或受 Windows 信任的代码签名证书。

## 桌面构建

发布工作流支持以下可选 GitHub Actions secrets：

- macOS：`APPLE_CERTIFICATE_P12_BASE64`、`APPLE_CERTIFICATE_PASSWORD` 和 `APPLE_SIGNING_IDENTITY`。要执行 Apple 公证，还需 `APPLE_NOTARY_API_KEY_P8_BASE64`、`APPLE_NOTARY_KEY_ID` 和 `APPLE_NOTARY_ISSUER_ID`（团队 App Store Connect API key）。缺少其中一组配置时构建会明确报错；完全未配置时使用 ad-hoc 签名并跳过公证。
- Windows：`WINDOWS_CERTIFICATE_PFX_BASE64` 和 `MYGO_WINDOWS_CERTIFICATE_PASSWORD`。Linux 构建机使用 `osslsigncode`；完全未配置时保留未签名构建。PFX 应使用 OpenSSL 3 支持的加密算法；旧式 RC2 容器可能无法读取。Actions 已使用配置的自签证书和 MyGo 相同的时间戳服务签署并验证测试程序，实际发布包仍需在发布构建中验证。自签证书不会消除 SmartScreen 提示。MyGo 调用签名工具时可能在进程参数中传入密码，应使用可信的短时构建机。
- Linux：`LINUX_SIGNING_PRIVATE_KEY` 为 PEM 私钥内容；签名步骤生成四个 `.sig`，用仓库中的 `src/updater/linux-release-cert.pem` 逐一校验后上传证书和签名。验证者应先通过可信的独立渠道核对证书指纹；自签证书本身不能证明发布者身份。它是附加的文件签名，并非系统软件仓库签名。
- 自动更新：`MYGO_UPDATER_PRIVATE_KEY` 为 MyGo Ed25519 私钥内容；工作流向 macOS、Windows 和 Linux 构建传递它。必须与现有 `src/updater/mygo-update.pub` 匹配。不要为了方便而替换已有公钥，否则已安装客户端无法验证使用新密钥签署的更新。

例如，核对 Linux 证书指纹和验证单个已下载文件：

```sh
openssl x509 -in linux-release-cert.pem -noout -fingerprint -sha256
openssl x509 -in linux-release-cert.pem -pubkey -noout > linux-release.pub
openssl dgst -sha256 -verify linux-release.pub -signature PACKAGE.sig PACKAGE
```

## 移动平台

实验性手动构建及其 secrets 名称、签名验证与限制见 [MOBILE.md](MOBILE.md)。Android 的安装包必须使用稳定保管的签名密钥，密钥丢失可能使后续更新无法安装；Play App Signing 的上传密钥和应用签名密钥可能不同。iOS 真机分发需要 Apple 签发的证书和匹配的 provisioning profile，普通自签证书无法替代。
