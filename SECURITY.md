# Security reporting / 安全问题报告

## Affected releases

Please investigate on the latest stable release and, where practical, identify the earlier affected version. Security fixes are prioritized for the current supported release. Use the [release notes](docs/CHANGELOG.md) to find upgrade instructions.

## Report privately

Use the repository's **Security → Advisories → Report a vulnerability** form when it is enabled. If the private reporting form is not available, open a minimal issue asking for a private contact channel; do not post exploit details there. Include the affected version, relevant configuration without secrets, reproducible steps using test accounts, and the expected and observed security boundaries. If you can also identify a fix or regression case, that is helpful but not required.

Avoid sending live invitation URLs, appointment management links, account export files, session cookies, passwords, recovery codes, personal contact information or copies of production data. Please use an installation and test data you control. Do not test against other installations, real accounts or third-party data without their permission.

For deployment behavior, account/session security, storage, invitation and booking boundaries, read the [security guide](docs/SECURITY.md) and [deployment guide](docs/DEPLOYMENT.md). General usage questions and non-security defects belong in normal issues or community discussions when available.

## 中文

请通过仓库 Security → Advisories → Report a vulnerability 私下报告；若入口尚未开放，仅在公开 issue 中请求建立私下沟通渠道，不要发布漏洞利用步骤或真实用户资料。提供受影响版本、测试环境、使用虚构账号和数据的复现步骤。具体部署安全与数据边界见[安全说明](docs/SECURITY.md)。
